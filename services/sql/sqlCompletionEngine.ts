/**
 * sqlCompletionEngine.ts — Dynamic Schema-Aware & Context-Intelligent SQL Autocompletion Engine
 *
 * Requirements fulfilled:
 * 1. Visual consistency & rich metadata:
 *    - Uses semantic types: table ('class'), column ('property'), keyword ('keyword'), function ('function')
 *    - Detail chips for column data types (VARCHAR, BIGINT, TIMESTAMP, etc.)
 *    - Rich documentation in completion info (signature, description, column details)
 * 2. Dynamic schema perception:
 *    - Queries DuckDB information_schema / PRAGMA in real-time
 *    - Subscribes to 'duckdb-schema-changed' event for instant synchronization
 *    - Never uses hardcoded table or column names
 * 3. Intelligent context perception:
 *    - Table context: after FROM, JOIN, INTO, UPDATE, TABLE, SUMMARIZE, DESCRIBE -> suggests tables & TVFs with high priority
 *    - Dotted identifier: after `<table_or_alias>.` -> resolves alias/table, suggests specifically its columns with high priority
 *    - Query context: inside SELECT, WHERE, ON, GROUP BY, ORDER BY -> prioritizes columns of tables referenced in the query
 *    - Preserves rich SQL keywords and DuckDB functions
 */

import type { CompletionContext, CompletionResult, Completion, CompletionSource } from '@codemirror/autocomplete';
import { duckDBService } from '../duckdbService';
import { quoteIdent } from '../databaseCatalog';
import { defaultDuckDbVocabulary, inDuckDbTypePosition, inSqlLiteralOrComment, type DuckDbVocabulary } from './duckdbDialect';

export interface TableColumn {
  name: string;
  type: string;
  nullable?: boolean;
  pk?: boolean;
}

export type SchemaTree = Record<string, TableColumn[]>;

const SQL_CLAUSE_KEYWORDS = new Set([
  'as', 'join', 'left', 'right', 'inner', 'outer', 'cross', 'natural', 'full',
  'where', 'group', 'order', 'limit', 'offset', 'on', 'using', 'union', 'select',
  'and', 'or', 'set', 'by', 'having', 'with', 'from', 'table', 'values', 'into',
  'qualify', 'asof', 'semi', 'anti', 'positional', 'pivot', 'unpivot', 'sample', 'tablesample', 'using'
]);

/**
 * Parses table aliases declared in current SQL string.
 * Supports:
 *   - FROM users u
 *   - FROM users AS u
 *   - JOIN orders o ON ...
 *   - WITH cte AS (...)
 */
export function extractTableAliases(sqlText: string): Record<string, string> {
  const aliases: Record<string, string> = Object.create(null);

  // 1. CTE expressions: WITH cte_name AS (...)
  const cteRegex = /\bwith\s+([a-zA-Z0-9_]+)\s+as\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = cteRegex.exec(sqlText)) !== null) {
    const cte = match[1].toLowerCase();
    aliases[cte] = cte;
  }

  // 2. FROM / JOIN table [AS] alias
  const aliasRegex = /\b(?:from|join)\s+([a-zA-Z0-9_.]+)(?:\s+as)?\s+([a-zA-Z0-9_]+)/gi;
  while ((match = aliasRegex.exec(sqlText)) !== null) {
    const table = match[1];
    const alias = match[2].toLowerCase();
    if (!SQL_CLAUSE_KEYWORDS.has(alias)) {
      aliases[alias] = table;
    }
  }

  return aliases;
}

/**
 * Extracts all table names referenced in FROM or JOIN clauses of the query.
 */
export function extractReferencedTables(sqlText: string): string[] {
  const tables = new Set<string>();
  const tableRegex = /\b(?:from|join|into|update)\s+([a-zA-Z0-9_.]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = tableRegex.exec(sqlText)) !== null) {
    const rawName = match[1].replace(/["`]/g, '');
    // Exclude table-valued functions
    if (!/^\s*\(/.test(sqlText.slice(match.index + match[0].length))) {
      tables.add(rawName);
      // Also add schema-stripped name if "memory.my_table"
      const dot = rawName.indexOf('.');
      if (dot !== -1) {
        tables.add(rawName.substring(dot + 1));
      }
    }
  }
  return Array.from(tables);
}

/**
 * Checks if the position immediately precedes a table name (after FROM, JOIN, INTO, etc.)
 */
export function isTableContext(textBeforeCursor: string): boolean {
  return /\b(?:from|join|inner\s+join|left\s+join|right\s+join|full\s+join|cross\s+join|into|update|table|truncate|describe|summarize|from\s+only)\s+([a-zA-Z0-9_]*)$/i.test(textBeforeCursor);
}

/**
 * Resolves an identifier (could be alias, table name, or schema-prefixed name)
 * to an entry in schemaTree.
 */
export function resolveTableKey(
  identifier: string,
  aliases: Record<string, string>,
  schemaTree: SchemaTree
): string | null {
  const lowerIdent = identifier.toLowerCase();
  
  // 1. Check if identifier is an alias
  const mapped = Object.hasOwn(aliases, lowerIdent) ? aliases[lowerIdent] : undefined;
  const targetName = (mapped || identifier).toLowerCase();

  // 2. Direct match or dot-suffix match in schemaTree
  const keys = Object.keys(schemaTree);
  for (const k of keys) {
    const kLower = k.toLowerCase();
    if (kLower === targetName) return k;
    if (kLower.endsWith('.' + targetName)) return k;
    const dotIdx = kLower.indexOf('.');
    if (dotIdx !== -1 && kLower.substring(dotIdx + 1) === targetName) return k;
  }

  return null;
}

// ============================================================================
// 3. CodeMirror 6 Completion Source
// ============================================================================

/**
 * Builds a context-intelligent, schema-aware CodeMirror 6 CompletionSource.
 */
export function createSqlCompletionSource(getSchemaTree: () => SchemaTree, vocabulary: DuckDbVocabulary = defaultDuckDbVocabulary): CompletionSource {
  const reserved = new Set(vocabulary.reserved.map(name => name.toLowerCase()));
  const identifierText = (name: string) =>
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !reserved.has(name.toLowerCase()) ? name : quoteIdent(name);
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const schemaTree = getSchemaTree();
    const doc = context.state.doc;
    const pos = context.pos;
    if (typeof context.state.field === 'function' && inSqlLiteralOrComment(context.state, pos)) return null;
    const line = doc.lineAt(pos);
    const textBeforeCursor = line.text.slice(0, pos - line.from);
    const fullSql = doc.toString();

    // ────────────────────────────────────────────────────────────────────────
    // CASE A: Dotted Identifier (<table_or_alias>.<column_prefix>)
    // ────────────────────────────────────────────────────────────────────────
    const dottedMatch = textBeforeCursor.match(/([a-zA-Z0-9_]+)\.([a-zA-Z0-9_]*)$/);
    if (dottedMatch) {
      const identifier = dottedMatch[1];
      const columnPrefix = dottedMatch[2];
      const fromPos = pos - columnPrefix.length;

      const aliases = extractTableAliases(fullSql);
      const matchedTableKey = resolveTableKey(identifier, aliases, schemaTree);

      if (matchedTableKey && schemaTree[matchedTableKey]) {
        const columns = schemaTree[matchedTableKey];
        const options: Completion[] = columns.map((col, idx) => ({
          label: col.name,
          apply: identifierText(col.name),
          type: 'property', // Styled with green [COL] badge in sqlAutocompleteTheme
          detail: col.type,
          boost: 100 - idx * 0.1, // Highest priority
          info: `表: ${matchedTableKey}\n字段: ${col.name}\n类型: ${col.type}${col.pk ? ' (主键)' : ''}${col.nullable === false ? ' (NOT NULL)' : ''}`,
        }));

        return {
          from: fromPos,
          to: pos,
          options,
          validFor: /^[a-zA-Z0-9_]*$/,
        };
      }

      // If identifier didn't match a table, check if identifier is a schema (e.g. "main.")
      const schemaTables = Object.keys(schemaTree).filter(t =>
        t.toLowerCase().startsWith(identifier.toLowerCase() + '.')
      );
      if (schemaTables.length > 0) {
        const options: Completion[] = schemaTables.map(t => {
          const shortName = t.split('.').slice(1).join('.');
          return {
            label: shortName,
            apply: identifierText(shortName),
            type: 'class', // Styled with cyan [TBL] badge
            detail: 'TABLE',
            boost: 90,
            info: `Schema: ${identifier}\n表名: ${shortName}`,
          };
        });
        return {
          from: fromPos,
          to: pos,
          options,
          validFor: /^[a-zA-Z0-9_]*$/,
        };
      }
    }

    // ────────────────────────────────────────────────────────────────────────
    // CASE B: Standard Word Matching & Context Inference
    // ────────────────────────────────────────────────────────────────────────
    const word = context.matchBefore(/[a-zA-Z0-9_]+/);
    // Trigger if explicit or word length >= 1
    if (!word && !context.explicit) {
      return null;
    }

    const fromPos = word ? word.from : pos;
    const isAfterTableKeyword = isTableContext(textBeforeCursor);
    const referencedTables = extractReferencedTables(fullSql);
    const tableKeys = Object.keys(schemaTree);

    const options: Completion[] = [];

    // 1. Table suggestions
    for (const tableKey of tableKeys) {
      const cols = schemaTree[tableKey] || [];
      const colSummary = cols.slice(0, 5).map(c => `${c.name} (${c.type})`).join(', ');
      const extra = cols.length > 5 ? ` 等 ${cols.length} 个字段` : '';

      options.push({
        label: tableKey,
        apply: identifierText(tableKey),
        type: 'class', // [TBL]
        detail: 'TABLE',
        boost: isAfterTableKeyword ? 95 : 25, // Strong boost when after FROM/JOIN
        info: `表名: ${tableKey}\n字段数量: ${cols.length}\n结构: ${colSummary || '无字段'}${extra}`,
      });

      // Also suggest schema-stripped table name if prefixed (e.g. "my_table" for "memory.my_table")
      const dotIdx = tableKey.indexOf('.');
      if (dotIdx !== -1) {
        const shortName = tableKey.substring(dotIdx + 1);
        options.push({
          label: shortName,
          apply: identifierText(shortName),
          type: 'class',
          detail: 'TABLE',
          boost: isAfterTableKeyword ? 94 : 24,
          info: `表名: ${tableKey} (简写: ${shortName})\n字段数量: ${cols.length}\n结构: ${colSummary || '无字段'}${extra}`,
        });
      }
    }

    // 3. Column suggestions (boosted if not in table context, especially for referenced tables)
    if (!isAfterTableKeyword) {
      const addedCols = new Set<string>();

      // First: Columns from explicitly referenced tables in the query (highest expression priority)
      for (const refTable of referencedTables) {
        const aliases = extractTableAliases(fullSql);
        const resolvedKey = resolveTableKey(refTable, aliases, schemaTree);
        if (resolvedKey && schemaTree[resolvedKey]) {
          for (const col of schemaTree[resolvedKey]) {
            const key = `${col.name}::${col.type}`;
            if (!addedCols.has(key)) {
              addedCols.add(key);
              options.push({
                label: col.name,
                apply: identifierText(col.name),
                type: 'property', // [COL]
                detail: `${col.type} · ${resolvedKey}`,
                boost: 65,
                info: `字段: ${col.name}\n类型: ${col.type}\n所属表: ${resolvedKey} (当前查询已引用)`,
              });
            }
          }
        }
      }

      // Second: Columns across all other tables in database
      for (const tableKey of tableKeys) {
        for (const col of schemaTree[tableKey] || []) {
          const key = `${col.name}::${col.type}`;
          if (!addedCols.has(key)) {
            addedCols.add(key);
            options.push({
              label: col.name,
              apply: identifierText(col.name),
              type: 'property',
              detail: col.type,
              boost: 20,
              info: `字段: ${col.name}\n类型: ${col.type}\n所属表: ${tableKey}`,
            });
          }
        }
      }
    }

    const before = doc.toString().slice(Math.max(0, pos - 768), pos);
    const typeContext = inDuckDbTypePosition(before);
    if (typeContext) {
      const compound = before.match(/\b(?:(?:timestamp|time)\s+(?:with(?:\s+time)?|without(?:\s+time)?)|double|character)\s+\w*$/i);
      return {
        from: compound ? pos - compound[0].length : fromPos,
        to: pos,
        options: [...vocabulary.types].map(label => ({ label, type: 'type', detail: 'DuckDB 类型' })),
        validFor: /^[\w ]*$/,
      };
    }

    for (const [name, fn] of vocabulary.functions) {
      if (!fn.table && !fn.expression) continue;
      const isTableFunction = fn.table && (isAfterTableKeyword || !fn.expression);
      options.push({
        label: name,
        type: 'function',
        detail: isTableFunction ? 'TABLE FUNC' : 'FUNC',
        boost: isTableFunction ? (isAfterTableKeyword ? 85 : 35) : (isAfterTableKeyword ? 10 : 45),
        info: [...[...fn.signatures].sort().slice(0, 6), fn.description].filter(Boolean).join('\n'),
      });
    }

    const functionNames = vocabulary.functions;
    for (const label of vocabulary.completions) {
      if (functionNames.has(label.toLowerCase()) && !vocabulary.reserved.includes(label.toLowerCase())) continue;
      options.push({ label, type: 'keyword', detail: 'KEYWORD', boost: isAfterTableKeyword ? 15 : 30 });
    }

    return {
      from: fromPos,
      to: pos,
      options,
      validFor: /^[a-zA-Z0-9_]*$/,
    };
  };
}

// ============================================================================
// 4. Live Schema Cache & Synchronization Provider
// ============================================================================

class SqlSchemaCache {
  private schemaTree: SchemaTree = {};
  private listeners: Set<(tree: SchemaTree) => void> = new Set();
  private isFetching = false;
  private isInitialized = false;
  private generation = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('duckdb-schema-changed', () => {
        void this.refreshSchema();
      });
      window.addEventListener('duckdb-database-changed', () => {
        this.generation += 1;
        this.isFetching = false;
        this.setSchema({});
        void this.refreshSchema();
      });
    }
  }

  getSchema(): SchemaTree {
    return this.schemaTree;
  }

  setSchema(tree: SchemaTree) {
    this.schemaTree = tree;
    this.notify();
  }

  subscribe(fn: (tree: SchemaTree) => void): () => void {
    this.listeners.add(fn);
    if (this.isInitialized) {
      fn(this.schemaTree);
    } else {
      void this.refreshSchema();
    }
    return () => this.listeners.delete(fn);
  }

  private notify() {
    for (const fn of this.listeners) {
      try { fn(this.schemaTree); } catch (e) { console.error(e); }
    }
  }

  async refreshSchema(): Promise<SchemaTree> {
    if (this.isFetching) return this.schemaTree;
    this.isFetching = true;
    const generation = this.generation;
    const catalog = duckDBService.getRuntimeInfo().currentDatabase;
    const stillCurrent = () => generation === this.generation && duckDBService.getRuntimeInfo().currentDatabase === catalog;

    try {
      const tree: SchemaTree = Object.create(null);

      // Approach 1: Fast batch query on information_schema.columns
      try {
        const rows = await duckDBService.query(`
          SELECT table_name, column_name, data_type, is_nullable
          FROM information_schema.columns 
          WHERE table_catalog = current_database() AND table_schema = current_schema()
          ORDER BY table_name, ordinal_position
        `);

        if (rows && rows.length > 0) {
          for (const r of rows) {
            const tbl = String(r.table_name || '');
            if (!tbl || tbl.startsWith('_sys_')) continue;
            if (!tree[tbl]) tree[tbl] = [];
            tree[tbl].push({
              name: String(r.column_name || ''),
              type: String(r.data_type || 'VARCHAR').toUpperCase(),
              nullable: r.is_nullable === 'YES',
            });
          }
          if (!stillCurrent()) return this.schemaTree;
          this.schemaTree = tree;
          this.isInitialized = true;
          this.notify();
          return tree;
        }
      } catch {
        // Fallback below
      }

      // Approach 2: Table-by-table inspection via getTables & getTableSchema
      const tables = await duckDBService.getTables();
      for (const t of tables) {
        if (t.startsWith('_sys_')) continue;
        try {
          const cols = await duckDBService.getTableSchema(t);
          tree[t] = cols.map((c: any) => ({
            name: c.name || String(c),
            type: (c.type || 'VARCHAR').toUpperCase(),
            pk: Boolean(c.pk),
            nullable: c.notnull === 0 || c.nullable === true,
          }));
        } catch {
          tree[t] = [];
        }
      }

      if (!stillCurrent()) return this.schemaTree;
      this.schemaTree = tree;
      this.isInitialized = true;
      this.notify();
      return tree;
    } catch (e) {
      console.warn('[sqlCompletionEngine] Failed to refresh schema:', e);
      return this.schemaTree;
    } finally {
      if (generation === this.generation) this.isFetching = false;
    }
  }
}

export const sqlSchemaCache = new SqlSchemaCache();
