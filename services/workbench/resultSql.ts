import { quoteIdent, quoteLiteral } from '../databaseCatalog';
import { requireAnalysisQuery } from '../analysis/readQueryGuard';
import { isNumericResultType, normalizeDuckDBType } from '../../utils/typeFormatter';
import type { QueryResult } from '../../types';

export function groupDefaults(result: Pick<QueryResult, 'columnTypes' | 'columnTypeMap' | 'rows'>, columns: string[]) {
  const numeric = new Set<string>();
  const sampleRows = result.rows.slice(0, 20);
  let measure: string | undefined;
  columns.forEach((column, index) => {
    const type = result.columnTypeMap?.[column] || result.columnTypes?.[index];
    const sample = type ? undefined : sampleRows.find(row => row[column] != null)?.[column];
    const kind = type ? normalizeDuckDBType(type) : typeof sample === 'number'
      ? Number.isInteger(sample) ? 'INTEGER' : 'DOUBLE' : '';
    if (!isNumericResultType(kind)) return;
    if (/^(FLOAT|DOUBLE|DECIMAL|NUMERIC)/.test(kind)) measure ??= column;
    numeric.add(column);
  });
  const group = columns.find(c => !numeric.has(c)) ?? columns[0];
  const column = (measure !== group && measure) || columns.find(c => c !== group && numeric.has(c))
    || columns.find(c => c !== group) || group;
  return { group, column, numeric };
}

export function resultSource(sql: string): string {
  try {
    return requireAnalysisQuery(sql);
  } catch {
    return '';
  }
}

export function resultPredicate(column: string, op: '=' | '!=', value: unknown, type = ''): string {
  const name = quoteIdent(column);
  if (value == null) return name + (op === '=' ? ' IS NULL' : ' IS NOT NULL');
  if (typeof value === 'object' && /^(?:LIST|STRUCT|MAP|ARRAY)\b|\[\]$/i.test(type)) {
    const json = JSON.stringify(value, (_, cell) => typeof cell === 'bigint' ? cell.toString() : cell);
    return `${name} ${op} cast_to_type(${quoteLiteral(json)}::JSON, ${name})`;
  }
  return name + ' ' + op + ' ' + quoteLiteral(String(value));
}

type Rule = {
  column: string;
  operator: '=' | '!=' | '>' | '>=' | '<' | '<=' | 'contains' | 'starts_with' | 'ends_with' | 'is_null' | 'is_not_null' | 'in' | 'between';
  value: string;
  value2?: string;
  conjunction: 'AND' | 'OR';
};

export function filterIssue(rule: Rule): string | undefined {
  if (!rule.column) return '请选择列';
  if (rule.operator === 'is_null' || rule.operator === 'is_not_null') return;
  if (!rule.value.trim()) return rule.operator === 'between' ? '请填写起始值' : '请填写筛选值';
  if (rule.operator === 'between' && !rule.value2?.trim()) return '请填写结束值';
  if (rule.operator === 'in' && rule.value.split(',').some(v => !v.trim())) return '请补全逗号分隔的值';
}

function predicate(rule: Rule): string {
  const name = quoteIdent(rule.column);
  const value = quoteLiteral(rule.value);
  switch (rule.operator) {
    case 'is_null': return name + ' IS NULL';
    case 'is_not_null': return name + ' IS NOT NULL';
    case 'in': return name + ' IN (' + rule.value.split(',').map(v => quoteLiteral(v.trim())).join(', ') + ')';
    case 'between': return name + ' BETWEEN ' + value + ' AND ' + quoteLiteral(rule.value2!);
    case 'contains':
    case 'starts_with':
    case 'ends_with':
      return rule.operator + '(lower(CAST(' + name + ' AS VARCHAR)), lower(' + value + '))';
    default: return name + ' ' + rule.operator + ' ' + value;
  }
}

export function filteredResultSql(source: string, rules: Rule[]): string {
  // Never silently drop an unfinished rule, especially in a mixed AND/OR expression.
  if (!source || !rules.length || rules.some(filterIssue)) return '';
  const condition = rules.reduce((previous, rule) =>
    previous ? '(' + previous + ') ' + rule.conjunction + ' ' + predicate(rule) : predicate(rule), '');
  return `SELECT *\nFROM (\n${source}\n)\nWHERE ${condition};`;
}

export function aggregateExpression(metric: { column: string; aggregator: string; alias?: string }): string {
  const column = quoteIdent(metric.column);
  const expression = metric.aggregator === 'COUNT(*)' ? 'COUNT(*)'
    : metric.aggregator === 'COUNT DISTINCT' ? 'COUNT(DISTINCT ' + column + ')'
    : metric.aggregator + '(' + column + ')';
  return expression + ' AS ' + quoteIdent(metric.alias || 'total');
}
