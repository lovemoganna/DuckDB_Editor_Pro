import {
  DuckDBAccessMode,
  type AsyncDuckDB,
  type DuckDBConfig,
} from '@duckdb/duckdb-wasm';
import { WORKSPACE_DATABASE_FILE_NAME } from './workspaceDatabaseFile';
import { Type } from 'apache-arrow';

export type DuckDBStorageMode = 'opfs' | 'memory';
export const WORKSPACE_DATABASE_PATH = `opfs://${WORKSPACE_DATABASE_FILE_NAME}`;

export interface WorkspaceOpenResult {
  mode: DuckDBStorageMode;
  persistenceError?: Error;
}

type OpenableDuckDB = Pick<AsyncDuckDB, 'open'>;

export interface RuntimeConnection {
  query(sql: string): Promise<unknown>;
  cancelSent(): Promise<boolean> | boolean;
}

export interface PreparedRuntimeConnection extends RuntimeConnection {
  prepare(sql: string): Promise<{
    query(...params: unknown[]): Promise<unknown>;
    close(): Promise<void>;
  }>;
}

type RuntimeRow = Record<string, unknown>;

function isDecimalLike(value: Record<string, unknown>): boolean {
  const constructorName = value.constructor?.name ?? '';
  return 'scale' in value
    || constructorName.includes('Decimal')
    || constructorName.includes('Numeric');
}

export function normalizeDuckDBValue(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value === null || value === undefined || value instanceof Date) return value ?? null;
  if (Array.isArray(value)) return value.map(normalizeDuckDBValue);
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (isDecimalLike(record) && typeof value.toString === 'function') {
      return value.toString();
    }
    return Object.fromEntries(
      Object.entries(record).map(([key, nested]) => [key, normalizeDuckDBValue(nested)]),
    );
  }
  return value;
}

// Arrow decimal128 stores an unscaled signed integer in little-endian words.
// Scale belongs to the column type, rather than the cell value.
function decimalText(value: unknown, scale: number): unknown {
  if (value == null) return null;
  let integer: bigint;
  if (typeof value === 'bigint') integer = value;
  else if (value instanceof Uint32Array || value instanceof Int32Array) {
    integer = 0n;
    for (let i = value.length - 1; i >= 0; i--) {
      integer = (integer << 32n) + BigInt(value[i] >>> 0);
    }
    if (value.length && (value[value.length - 1] >>> 31)) {
      integer -= 1n << BigInt(value.length * 32);
    }
  } else return normalizeDuckDBValue(value);
  const negative = integer < 0n;
  const digits = (negative ? -integer : integer).toString();
  if (scale <= 0) return `${negative ? '-' : ''}${digits}${'0'.repeat(-scale)}`;
  const padded = digits.padStart(scale + 1, '0');
  return `${negative ? '-' : ''}${padded.slice(0, -scale)}.${padded.slice(-scale)}`;
}

// Arrow TIME holds ticks since midnight, not a Unix timestamp. Use its
// declared unit even for values very close to midnight.
function timeText(value: unknown, unit: number): unknown {
  if (typeof value !== 'number' && typeof value !== 'bigint') return value;
  const ticks = Number(value);
  const precision = unit * 3;
  const scale = 10 ** precision;
  const seconds = Math.floor(ticks / scale);
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
  const fraction = ticks % scale;
  return fraction ? clock + '.' + String(fraction).padStart(precision, '0').replace(/0+$/, '') : clock;
}

type ResultField = {
  name: string;
  type: { typeId?: number; scale?: number; byteWidth?: number; unit?: number; children?: ResultField[] };
};

function hugeInteger(cell: unknown): unknown {
  if (!(cell instanceof Uint8Array) || cell.length !== 16) return cell;
  let integer = 0n;
  for (let i = 15; i >= 0; i--) integer = (integer << 8n) + BigInt(cell[i]);
  integer = BigInt.asIntN(128, integer);
  const number = Number(integer);
  return Number.isSafeInteger(number) ? number : integer.toString();
}

// Decode Arrow vectors and row proxies before they reach JSON, search or export.
// Use the child schema so decimal scale and time units survive nesting.
function nestedValue(value: unknown, field: ResultField, normalize: (value: unknown) => unknown): unknown {
  if (value == null) return null;
  const { typeId, children, unit, scale, byteWidth } = field.type;
  if ((typeId === Type.List || typeId === Type.FixedSizeList) && children?.[0]) {
    return Array.from(value as Iterable<unknown>, cell => nestedValue(cell, children[0], normalize));
  }
  if (typeId === Type.Struct && children) {
    const row = value as Record<string, unknown>;
    return Object.fromEntries(children.map(child => [child.name, nestedValue(row[child.name], child, normalize)]));
  }
  if (typeId === Type.Map && children?.[0]?.type.children) {
    const [key, item] = children[0].type.children;
    return Object.fromEntries(Array.from(value as Iterable<[unknown, unknown]>, ([k, v]) =>
      [String(nestedValue(k, key, normalize)), nestedValue(v, item, normalize)]));
  }
  if (typeId === Type.Decimal && scale != null) return decimalText(value, scale);
  if (typeId === Type.Time && unit != null) return timeText(value, unit);
  if (typeId === Type.FixedSizeBinary && byteWidth === 16) return hugeInteger(value);
  return normalize(value);
}

export function duckDBResultToRows(
  result: unknown,
  normalizeValue: (value: unknown) => unknown = normalizeDuckDBValue,
): RuntimeRow[] {
  if (!result || typeof (result as { toArray?: unknown }).toArray !== 'function') return [];
  const values = (result as { toArray(): unknown[] }).toArray();
  const fields = (result as { schema?: { fields?: ResultField[] } }).schema?.fields ?? [];
  const nested = new Map(fields.filter(field => field.type.children?.length).map(field => [field.name, field]));
  const timeUnits = new Map(fields.filter(field => field.type.typeId === 9 && [0, 1, 2, 3].includes(field.type.unit!))
    .map(field => [field.name, field.type.unit!]));
  const decimalScales = new Map(fields
    .filter(field => field.type.typeId === 7 && Number.isInteger(field.type.scale))
    .map(field => [field.name, field.type.scale!]));
  // DuckDB-Wasm exposes HUGEINT as signed little-endian Arrow FixedSizeBinary.
  // Variable-width Binary (BLOB) retains its original value.
  const hugeInts = new Set(fields.filter(field => field.type.typeId === 15 && field.type.byteWidth === 16).map(field => field.name));
  const hasSpecialColumns = decimalScales.size > 0 || hugeInts.size > 0;
  const numRows = values.length;
  const outRows: RuntimeRow[] = new Array(numRows);

  for (let r = 0; r < numRows; r++) {
    const value = values[r];
    const row = value && typeof (value as { toJSON?: unknown }).toJSON === 'function'
      ? (value as { toJSON(): RuntimeRow }).toJSON()
      : value as RuntimeRow;

    if (!row || typeof row !== 'object') {
      outRows[r] = row;
      continue;
    }

    const rowKeys = Object.keys(row);
    const cleanedRow: RuntimeRow = {};

    for (let k = 0; k < rowKeys.length; k++) {
      const key = rowKeys[k];
      const cell = (row as Record<string, unknown>)[key];

      if (hasSpecialColumns && hugeInts.has(key) && cell instanceof Uint8Array && cell.length === 16) {
        cleanedRow[key] = hugeInteger(cell);
      } else if (nested.size && nested.has(key)) {
        cleanedRow[key] = nestedValue(cell, nested.get(key)!, normalizeValue);
      } else if (timeUnits.size && timeUnits.has(key)) {
        cleanedRow[key] = timeText(cell, timeUnits.get(key)!);
      } else if (hasSpecialColumns && decimalScales.has(key)) {
        cleanedRow[key] = decimalText(cell, decimalScales.get(key)!);
      } else {
        cleanedRow[key] = normalizeValue(cell);
      }
    }

    outRows[r] = cleanedRow;
  }

  return outRows;
}

export async function verifyDuckDBReadiness(
  connection: RuntimeConnection,
): Promise<void> {
  const rows = duckDBResultToRows(
    await connection.query('SELECT 42::INTEGER AS readiness_check'),
  );
  if (rows.length !== 1 || Number(rows[0].readiness_check) !== 42) {
    throw new Error('DuckDB readiness probe returned an unexpected result');
  }
}

/**
 * Owns query result conversion, active-query cancellation, and transaction
 * lifecycle. Higher-level services may serialize work, but do not need to know
 * the worker cancellation or Arrow conversion details.
 */
export class DuckDBRuntime {
  private active: { connection: RuntimeConnection; token: symbol } | null = null;

  async executeArrow(connection: RuntimeConnection, sql: string): Promise<unknown> {
    const token = Symbol('duckdb-query');
    this.active = { connection, token };
    try {
      return await connection.query(sql);
    } finally {
      if (this.active?.token === token) {
        this.active = null;
      }
    }
  }

  async execute(connection: RuntimeConnection, sql: string): Promise<RuntimeRow[]> {
    return duckDBResultToRows(await this.executeArrow(connection, sql));
  }

  async executePrepared(
    connection: PreparedRuntimeConnection,
    sql: string,
    params: unknown[],
  ): Promise<RuntimeRow[]> {
    const token = Symbol('duckdb-prepared-query');
    this.active = { connection, token };
    let statement: Awaited<ReturnType<PreparedRuntimeConnection['prepare']>> | null = null;
    try {
      statement = await connection.prepare(sql);
      return duckDBResultToRows(await statement.query(...params));
    } finally {
      if (statement) {
        try {
          await statement.close();
        } catch {
          // Statement cleanup must not mask the query result or original error.
        }
      }
      if (this.active?.token === token) {
        this.active = null;
      }
    }
  }

  async cancelActiveQuery(): Promise<boolean> {
    const active = this.active;
    if (!active) return false;
    return Boolean(await active.connection.cancelSent());
  }

  async transaction<T>(
    connection: RuntimeConnection,
    operation: (execute: (sql: string) => Promise<RuntimeRow[]>) => Promise<T>,
  ): Promise<T> {
    await this.execute(connection, 'BEGIN TRANSACTION');
    try {
      const result = await operation(sql => this.execute(connection, sql));
      await this.execute(connection, 'COMMIT');
      return result;
    } catch (error) {
      try {
        await this.execute(connection, 'ROLLBACK');
      } catch {
        // Preserve the original operation error.
      }
      throw error;
    }
  }
}

export function createWorkspaceOpenConfig(useOPFS: boolean): DuckDBConfig {
  const shared = {
    accessMode: DuckDBAccessMode.READ_WRITE,
    arrowLosslessConversion: true,
    query: {
      castBigIntToDouble: false,
      castDecimalToDouble: false,
      castTimestampToDate: false,
    },
  } satisfies DuckDBConfig;

  if (useOPFS) {
    return {
      ...shared,
      path: WORKSPACE_DATABASE_PATH,
      opfs: { fileHandling: 'auto' },
    };
  }

  return { ...shared, path: ':memory:' };
}

export async function openWorkspaceDatabase(
  database: OpenableDuckDB,
  useOPFS: boolean,
  preparePersistentFile?: () => Promise<string>,
): Promise<WorkspaceOpenResult> {
  if (!useOPFS) {
    await database.open(createWorkspaceOpenConfig(false));
    return { mode: 'memory' };
  }

  try {
    const config = createWorkspaceOpenConfig(true);
    // Use the registered writable VFS path, not an unregistered opfs URL.
    if (preparePersistentFile) config.path = await preparePersistentFile();
    await database.open(config);
    return { mode: 'opfs' };
  } catch (error) {
    await database.open(createWorkspaceOpenConfig(false));
    return {
      mode: 'memory',
      persistenceError: error instanceof Error ? error : new Error(String(error)),
    };
  }
}
