import { describe, expect, it } from 'vitest';
import { aggregateExpression, filteredResultSql, groupDefaults, resultPredicate, resultSource } from './resultSql';

describe('SQL generated from result cells', () => {
  it('selects numeric measures from schema even when names suggest the opposite', () => {
    const { group, column, numeric } = groupDefaults({
      rows: [], columnTypes: ['VARCHAR', 'DECIMAL(9,2)[]', 'DECIMAL(9,2)'],
    }, ['amount', 'samples', '流量']);
    expect([group, column]).toEqual(['amount', '流量']);
    expect([...numeric]).toEqual(['流量']);
    expect(groupDefaults({ rows: [], columnTypes: ['VARCHAR'] }, ['cost']).numeric.size).toBe(0);
  });
  it('quotes names and apostrophes and distinguishes null from text', () => {
    expect(resultPredicate('a"b', '=', "O'Brien")).toBe('"a""b" = \'O\'\'Brien\'');
    expect(resultPredicate('order', '=', null)).toBe('"order" IS NULL');
    expect(resultPredicate('order', '!=', null)).toBe('"order" IS NOT NULL');
    expect(resultPredicate('order', '=', 'null')).toBe('"order" = \'null\'');
  });
  it('rejects missing, multi-statement and write sources', () => {
    for (const sql of ['', 'SELECT 1; SELECT 2', 'CREATE TABLE t(i INT)']) expect(resultSource(sql)).toBe('');
  });
  it('retains leading zeroes, literal wildcards and left-to-right grouping', () => {
    const sql = filteredResultSql('SELECT * FROM t', [
      { column: 'id', operator: '=', value: '001', conjunction: 'AND' },
      { column: 'id', operator: 'is_null', value: '', conjunction: 'OR' },
      { column: 'tag', operator: 'contains', value: '%_', conjunction: 'AND' },
    ]);
    expect(sql).toContain(`WHERE (("id" = '001') OR "id" IS NULL) AND contains(lower(CAST("tag" AS VARCHAR)), lower('%_'))`);
  });
  it('emits valid count expressions', () => {
    expect(aggregateExpression({column:'first name', aggregator:'COUNT DISTINCT'})).toBe('COUNT(DISTINCT "first name") AS "total"');
    expect(aggregateExpression({column:'v', aggregator:'COUNT(*)', alias:'row count'})).toBe('COUNT(*) AS "row count"');
  });
  it('requires both bounds and never drops a partially entered condition', () => {
    const source = 'SELECT * FROM t';
    const range = { column: 'n', operator: 'between', value: '0', conjunction: 'AND' } as const;
    expect(filteredResultSql(source, [range])).toBe('');
    const complete = { ...range, value2: '10' };
    expect(filteredResultSql(source, [complete])).toContain(`"n" BETWEEN '0' AND '10'`);
    expect(filteredResultSql(source, [complete, { ...range, conjunction: 'OR' }])).toBe('');
    expect(filteredResultSql(source, [{ ...range, operator: 'in', value: 'x,,y' }])).toBe('');
    expect(filteredResultSql(source, [{ ...range, operator: 'is_null', value: '' }])).toContain('"n" IS NULL');
  });
  it('round-trips structured values without coercing text or losing apostrophes', () => {
    expect(resultPredicate('detail', '=', { name: "O'Brien" }, 'STRUCT'))
      .toBe(`"detail" = cast_to_type('{"name":"O''Brien"}'::JSON, "detail")`);
    expect(resultPredicate('items', '!=', [true, null], 'LIST'))
      .toBe(`"items" != cast_to_type('[true,null]'::JSON, "items")`);
    expect(resultPredicate('str', '=', '[true,null]', 'VARCHAR')).toBe(`"str" = '[true,null]'`);
  });
});
