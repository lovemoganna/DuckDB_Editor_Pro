import { describe, expect, it } from 'vitest';
import { summarizeInspectorColumn } from './inspectorStats';

const stats = (type: string, ...values: unknown[]) =>
  summarizeInspectorColumn(values.map(x => ({ x })), 'x', type);

describe('loaded column statistics', () => {
  it('excludes missing values from arithmetic, but counts them in the null rate', () => {
    expect(stats('INTEGER', 1, 2, null)).toMatchObject({
      avg: '1.5', median: '1.5', p25: '1.25', p75: '1.75', nullRate: '33.33%',
    });
    expect(stats('INTEGER', null)).toMatchObject({ avg: '—', nullRate: '100.00%', histogramBars: [] });
    expect(stats('INTEGER').nullRate).toBe('—');
  });

  it('keeps decimal, exponential and bigint precision', () => {
    expect(stats('DECIMAL(10,6)', '0.000001', '0.000002').avg).toBe('0.0000015');
    expect(stats('DOUBLE', -1e-7, 2e-7).median).toBe('0.00000005');
    expect(stats('BIGINT', 9007199254740993n, 9007199254740994n).avg).toBe('9007199254740993.5');
    expect(stats('INTEGER', 1, 0, 0).avg).toMatch(/^≈ /);
  });

  it('counts arbitrary strings without inherited keys or reserved display labels', () => {
    const result = stats('VARCHAR', '__proto__', 'constructor', 'constructor', '', 'NULL', null);
    expect(result.distinctCount).toBe(4);
    expect(result.topValues[0]).toMatchObject({ raw: 'constructor', count: 2, pct: '33.33' });
    expect(result.histogramBars).toEqual([100, 50, 50, 50]);
  });

  it('leaves empty buckets at zero and handles constant data', () => {
    expect(stats('INTEGER', 1, 1, 10).histogramBars).toContain(0);
    expect(stats('INTEGER', 1, 1).histogramBars).toEqual([100]);
  });
});

