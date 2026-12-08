import { describe, expect, it } from 'vitest';
import { inspectionReadSet, planSqlInspections, statementAtCursor, statementsForEditor } from './sqlDebugger';

describe('SQL debugging ranges and read-only stages', () => {
  it('resolves the cursor in scripts with comments, nested calls and literal semicolons', () => {
    const sql = "/* ; */ SELECT concat('a;b', lower('C'));\n-- ;\nSELECT 2";
    expect(statementsForEditor(sql)).toHaveLength(2);
    expect(statementAtCursor(sql, sql.indexOf('lower'))?.sql).toBe("SELECT concat('a;b', lower('C'))");
    expect(statementAtCursor(sql, sql.length)?.sql).toBe('SELECT 2');
    const afterSemicolon = sql.indexOf('\n');
    expect(statementAtCursor(sql, afterSemicolon)?.sql).toBe("SELECT concat('a;b', lower('C'))");
    expect(statementAtCursor(sql, sql.indexOf('--'))?.sql).toBe('SELECT 2');
    expect(statementAtCursor('SELECT 1; SELECT 2', 10)?.sql).toBe('SELECT 2');
  });

  it.each(['SELECT (', "SELECT 'unterminated", 'SELECT 2 /* unfinished'])(
    'keeps completed statements available before an unfinished suffix %s', suffix => {
      const sql = 'SELECT 301;\n' + suffix;
      expect(statementsForEditor(sql).map(statement => statement.sql)).toEqual(['SELECT 301']);
      expect(statementAtCursor(sql, 3)?.sql).toBe('SELECT 301');
      expect(statementAtCursor(sql, sql.length)).toBeUndefined();
    },
  );

  it('keeps only transitive CTE dependencies and preserves definitions and original coordinates', () => {
    const sql = 'CREATE TABLE original(i int);\nWITH source AS (SELECT 2 AS n), ignored AS (SELECT nextval(\'sequence\')), grouped AS (SELECT SUM(n) AS n FROM source), final AS (SELECT n FROM grouped) SELECT * FROM final';
    const [source, ignored, grouped, final] = planSqlInspections(sql);
    expect(ignored.sql).toBeUndefined();
    expect(source.sql).toContain('SELECT * FROM "source"');
    expect(grouped.sql).toContain('SUM(n)');
    expect(final.sql).toContain('source AS (SELECT 2 AS n)');
    expect(final.sql).toContain('grouped AS (SELECT SUM(n)');
    expect(final.sql).not.toContain('ignored');
    expect(final.sql).not.toContain('CREATE TABLE');
    expect(sql.slice(final.span.start, final.span.end)).toBe('final AS (SELECT n FROM grouped)');
  });

  it('declines recursive, correlated and unknown-function inspections', () => {
    expect(planSqlInspections('WITH RECURSIVE r AS (SELECT 1) SELECT * FROM r')[0].reason).toMatch(/递归/);
    expect(planSqlInspections('WITH r AS (SELECT (SELECT 1)) SELECT * FROM r')[0].reason).toMatch(/嵌套/);
    expect(() => inspectionReadSet("SELECT nextval('owned_sequence')")).toThrow();
    expect(() => inspectionReadSet('SELECT 1; DELETE FROM data')).toThrow();
  });
});
