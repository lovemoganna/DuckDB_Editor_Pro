import { describe, expect, it } from 'vitest';
import { compareResultValues } from './resultSort';

describe('DuckDB result ordering', () => {
  it('orders signed decimal strings without rounding or changing the stored values', () => {
    const values = ['10.00', '-2.31', '-12.0', '2.1', '2.09', '-2.3', '0.00'];
    expect(values.sort((a, b) => compareResultValues(a, b, 'DECIMAL(38,12)')))
      .toEqual(['-12.0', '-2.31', '-2.3', '0.00', '2.09', '2.1', '10.00']);
    expect(compareResultValues('-0.00', '0', 'DECIMAL')).toBe(0);
    expect(compareResultValues('1.00000000000000001', '1.00000000000000002', 'DECIMAL')).toBeLessThan(0);
  });

  it('keeps adjacent large integers distinct and accepts mixed number/string storage', () => {
    expect(compareResultValues('9007199254740993', '9007199254740992', 'BIGINT')).toBeGreaterThan(0);
    expect(compareResultValues(9, '123456789012345678901', 'HUGEINT')).toBeLessThan(0);
    expect(compareResultValues('10', '2', 'VARCHAR')).toBeLessThan(0);
  });
});

