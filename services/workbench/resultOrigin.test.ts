import { describe, expect, it } from 'vitest';
import { resultOrigin } from './resultOrigin';

describe('SQL result origin', () => {
  it('labels a remote Excel sheet without revealing the URL or query parameters', () => {
    expect(resultOrigin(`SELECT * FROM read_xlsx(
      'https://example.org/export?secret=token', sheet = 'O''Brien', header = true
    ) LIMIT 10;`)).toEqual({ label: "远程 Excel · O'Brien", suggestedName: "O'Brien" });
  });

  it('distinguishes readers, quoted relations and SQL expressions', () => {
    expect(resultOrigin("SELECT * FROM read_csv_auto('local.csv')").label).toBe('文件 · CSV');
    expect(resultOrigin("SELECT * FROM 's3://bucket/path/data.parquet'").label).toBe('远程 Parquet');
    expect(resultOrigin('SELECT * FROM main."a b"').label).toBe('表或视图 · main."a b"');
    expect(resultOrigin("SELECT 'FROM a' /* FROM b */").label).toBe('SQL 查询');
    expect(resultOrigin('SELECT * FROM a JOIN b USING(id)').label).toBe('多来源查询');
  });
});
