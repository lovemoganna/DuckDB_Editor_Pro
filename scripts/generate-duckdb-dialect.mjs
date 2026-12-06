import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const dist = dirname(require.resolve('@duckdb/duckdb-wasm'));
const duckdb = require(join(dist, 'duckdb-node-blocking.cjs'));
const bundles = Object.fromEntries(['eh', 'mvp'].map(name => [name, { mainModule: join(dist, `duckdb-${name}.wasm`) }]));
const db = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
await db.instantiate();
const connection = db.connect();
try {
  const query = sql => connection.query(sql).toArray().map(row => row.toJSON());
  const [{ version }] = query('SELECT version() AS version');
  const keywords = query('SELECT keyword_name, keyword_category FROM duckdb_keywords() ORDER BY 1');
  const functions = query(`SELECT function_name, function_type, description, cast(parameter_types AS VARCHAR[]) AS parameter_types, return_type
    FROM duckdb_functions() WHERE internal AND function_type IN ('scalar', 'aggregate', 'table', 'macro', 'table_macro', 'pragma')
    QUALIFY row_number() OVER (PARTITION BY function_name, function_type ORDER BY len(parameter_types), cast(parameter_types AS VARCHAR), description, return_type) = 1
    ORDER BY 1, 2`);
  const types = query('SELECT DISTINCT type_name FROM duckdb_types() WHERE internal ORDER BY 1');
  await writeFile(new URL('../services/sql/duckdbDialectCatalog.json', import.meta.url), JSON.stringify({ version, keywords, functions, types }, (_key, value) => value?.constructor?.name === 'Vector' ? value.toArray() : value, 2) + '\n');
} finally {
  connection.close();
}
