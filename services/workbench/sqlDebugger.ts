import { requireAnalysisQuery } from '../analysis/readQueryGuard';
import { parseLogicalRelationFlow } from '../dataflow/logicalRelationFlowParser';
import { identifier, matchingParen, sourceSpan, splitSqlScript, SqlStructureError, tokenizeSql, type SqlToken } from '../dataflow/sqlStructure';
import type { SourceSpan } from '../dataflow/logicalRelationFlowTypes';

export interface SqlInspection {
  id: string;
  name: string;
  span: SourceSpan;
  sql?: string;
  reason?: string;
}

function parseEditorDocument(sql: string) {
  try { return { statements: splitSqlScript(sql), parsedThrough: sql.length }; }
  catch (error) {
    if (!(error instanceof SqlStructureError)) throw error;
    // Recover only statements with an unambiguous, top-level terminator.
    let depth = 0;
    let parsedThrough = 0;
    for (const token of tokenizeSql(sql.slice(0, error.offset))) {
      if (token.text === '(') depth++;
      else if (token.text === ')') depth--;
      else if (token.text === ';' && depth === 0) parsedThrough = token.end;
    }
    return { statements: splitSqlScript(sql.slice(0, parsedThrough)), parsedThrough };
  }
}

export function statementsForEditor(sql: string) {
  return parseEditorDocument(sql).statements;
}

export function statementAtCursor(sql: string, cursor: number) {
  const { statements, parsedThrough } = parseEditorDocument(sql);
  if (cursor > parsedThrough) return undefined;
  const nextIndex = statements.findIndex(statement => cursor < statement.sourceSpan.start);
  if (nextIndex < 0) return statements.at(-1);
  const previous = statements[nextIndex - 1];
  const startOfLine = sql.lastIndexOf('\n', cursor - 1) + 1;
  // A separator, comment, or trailing whitespace on the same line belongs to
  // the preceding statement until the cursor reaches the next statement.
  if (previous && previous.sourceSpan.end >= startOfLine) return previous;
  return statements[nextIndex];
}

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const pureCalls = new Set(
  'COUNT SUM AVG MIN MAX MEDIAN STDDEV STDDEV_POP STDDEV_SAMP VARIANCE VAR_POP VAR_SAMP ABS ROUND FLOOR CEIL LOWER UPPER TRIM LENGTH SUBSTRING CONCAT REPLACE COALESCE NULLIF CAST TRY_CAST DATE_TRUNC DATE_PART EXTRACT STRFTIME GREATEST LEAST LIST ARRAY_AGG STRING_AGG ROW_NUMBER RANK DENSE_RANK LAG LEAD FIRST_VALUE LAST_VALUE RANGE GENERATE_SERIES'.split(' '),
);
const nonCalls = new Set('AS IN OVER PARTITION FILTER WHERE SELECT HAVING AND OR NOT EXISTS CASE WHEN THEN ELSE FROM JOIN ON USING VALUES DISTINCT DECIMAL NUMERIC VARCHAR ORDER BY GROUP LIMIT OFFSET'.split(' '));

/** Guard generated inspection SQL again at the execution boundary. */
export function inspectionReadSet(sql: string): { tables: string[]; calls: string[] } {
  requireAnalysisQuery(sql);
  const statements = splitSqlScript(sql);
  if (statements.length !== 1) throw new Error('检查只允许一条只读查询');
  const { tokens } = statements[0];
  const flow = parseLogicalRelationFlow(sql);
  if (flow.status === 'parse_error' || flow.nodes.some(node => node.kind === 'unknown')) {
    throw new Error('此阶段的 SQL 结构无法安全检查');
  }
  const declarations = new Set(flow.boundaries.filter(boundary => boundary.kind === 'cte').map(boundary => boundary.name?.toUpperCase()));
  const calls = new Set<string>();
  tokens.forEach((token, index) => {
    if (tokens[index + 1]?.text !== '(' || !['word', 'quoted'].includes(token.kind)) return;
    const name = identifier(token).toUpperCase();
    if (token.kind === 'word' && nonCalls.has(name)) return;
    const after = matchingParen(tokens, index + 1) + 1;
    if (declarations.has(name) && tokens[after]?.upper === 'AS') return;
    if (tokens[index - 1]?.upper === 'AS'
      && tokens.slice(index + 2, after - 1).every(item => item.text === ',' || ['word', 'quoted'].includes(item.kind))) return;
    if (tokens[index - 1]?.text === '.' || !pureCalls.has(name)) throw new Error('检查不支持此函数：' + name);
    calls.add(name);
  });
  const tables = new Set<string>();
  for (const relation of flow.relations) {
    if (['table', 'temp_table', 'view'].includes(relation.sourceKind) && relation.name) tables.add(relation.name);
    if (['unknown', 'table_macro'].includes(relation.sourceKind)) throw new Error('检查无法确认该数据来源为只读');
    if (relation.sourceKind === 'table_function' && !/^(?:range|generate_series)\s*\(/i.test(relation.name || '')) {
      throw new Error('检查不支持此表函数或文件来源');
    }
  }
  return { tables: [...tables], calls: [...calls] };
}

export function planSqlInspections(document: string): SqlInspection[] {
  const stages: SqlInspection[] = [];
  for (const statement of statementsForEditor(document)) {
    const tokens = statement.tokens;
    if (tokens[0]?.upper !== 'WITH') continue;
    const recursive = tokens[1]?.upper === 'RECURSIVE';
    const definitions: { name: string; from: number; to: number; body: SqlToken[] }[] = [];
    let index = recursive ? 2 : 1;
    while (index < tokens.length && ['word', 'quoted'].includes(tokens[index].kind)) {
      const token = tokens[index++];
      if (tokens[index]?.text === '(') index = matchingParen(tokens, index) + 1;
      if (tokens[index++]?.upper !== 'AS') break;
      if (tokens[index]?.upper === 'NOT') index++;
      if (tokens[index]?.upper === 'MATERIALIZED') index++;
      if (tokens[index]?.text !== '(') break;
      const end = matchingParen(tokens, index);
      definitions.push({ name: identifier(token), from: token.start, to: tokens[end].end, body: tokens.slice(index + 1, end) });
      index = end + 1;
      if (tokens[index++]?.text !== ',') break;
    }

    const key = (name: string) => name.toLowerCase();
    const declared = new Set(definitions.map(def => key(def.name)));
    const earlier = new Map<string, { definitions: Set<number>; error?: string }>();
    definitions.forEach((definition, ordinal) => {
      const stage: SqlInspection = {
        id: 'cte:' + definition.from,
        name: definition.name,
        span: sourceSpan(document, definition.from, definition.to),
      };
      const needed = new Set([ordinal]);
      let error: string | undefined;
      try {
        if (recursive) throw new Error('递归 CTE 暂不支持独立检查');
        const body = definition.body;
        if (!['SELECT', 'VALUES'].includes(body[0]?.upper)
          || body.slice(1).some(token => ['SELECT', 'WITH', 'LATERAL'].includes(token.upper))) {
          throw new Error('含嵌套或相关查询的 CTE 暂不支持独立检查');
        }
        const bodySql = document.slice(body[0].start, body.at(-1)!.end);
        const flow = parseLogicalRelationFlow(bodySql);
        if (flow.status === 'parse_error') throw new Error('无法确定 CTE 依赖');
        for (const relation of flow.relations) {
          if (relation.sourceKind !== 'table' || !relation.name || !declared.has(key(relation.name))) continue;
          const upstream = earlier.get(key(relation.name));
          if (!upstream || upstream.error) throw new Error('依赖阶段不可独立检查：' + relation.name);
          upstream.definitions.forEach(value => needed.add(value));
        }
        const prefix = definitions.filter((_item, itemIndex) => needed.has(itemIndex))
          .map(item => document.slice(item.from, item.to)).join(',\n');
        const sql = 'WITH ' + prefix + '\nSELECT * FROM ' + quote(stage.name);
        inspectionReadSet(sql);
        stage.sql = sql;
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
        stage.reason = error;
      }
      earlier.set(key(stage.name), { definitions: needed, error });
      stages.push(stage);
    });
  }
  return stages;
}
