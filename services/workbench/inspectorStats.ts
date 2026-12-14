import { formatCellValue, isNumericResultType } from '../../utils/typeFormatter';

export function inspectorText(value: unknown, type: string): string {
  if (value == null) return 'NULL';
  if (value === '') return "''";
  if (type.startsWith('TIMESTAMP') && typeof value === 'number') return formatCellValue(new Date(value), type);
  return formatCellValue(value, type);
}

// Keep DuckDB integer and decimal digits intact through interpolation. Only
// non-terminating means need a display precision limit.
function fixedText(value: bigint, scale: number, divisor = 1n): string {
  const negative = value < 0n;
  let digits = negative ? -value : value;
  const limit = scale + 12;
  while (digits % divisor && scale < limit) {
    digits *= 10n;
    scale++;
  }
  const approximate = digits % divisor !== 0n;
  const text = ((digits + divisor / 2n) / divisor).toString().padStart(scale + 1, '0');
  const fraction = scale ? text.slice(-scale).replace(/0+$/, '') : '';
  return (approximate ? '≈ ' : '') + (negative ? '-' : '') +
    (scale ? text.slice(0, -scale) : text) + (fraction ? '.' + fraction : '');
}

function numericSummary(values: string[]) {
  // DuckDB FLOAT and DOUBLE may use exponential notation.
  const parts = values.map(value => /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value));
  if (!parts.length || parts.some(p => !p)) return;
  let scale = 0;
  for (const p of parts) scale = Math.max(scale, (p![3]?.length ?? 0) - Number(p![4] ?? 0));
  const sorted = parts.map(p => {
    const [, sign, integer, fraction = '', exponent = '0'] = p!;
    return BigInt(sign + integer + fraction) * 10n ** BigInt(scale - fraction.length + Number(exponent));
  }).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const low = sorted[0], high = sorted[sorted.length - 1];
  const quantile = (percent: number) => {
    const position = (sorted.length - 1) * percent;
    const index = Math.floor(position / 100);
    const weight = BigInt(position % 100);
    const a = sorted[index], b = sorted[index + 1] ?? a;
    return fixedText(100n * a + weight * (b - a), scale, 100n);
  };
  const size = high === low ? 1 : Math.min(20, sorted.length);
  const counts = new Array<number>(size).fill(0);
  const width = high - low;
  for (const v of sorted) {
    const bin = width ? Number((v - low) * BigInt(size) / width) : 0;
    counts[Math.min(size - 1, bin)]++;
  }
  const min = fixedText(low, scale), max = fixedText(high, scale);
  return {
    min, max, counts, ticks: size === 1 ? [min] : [min, max],
    avg: fixedText(sorted.reduce((sum, n) => sum + n, 0n), scale, BigInt(sorted.length)),
    median: quantile(50), p25: quantile(25), p75: quantile(75), p95: quantile(95),
  };
}

export function summarizeInspectorColumn(rows: Record<string, unknown>[], column: string, declared?: string) {
  const sample = declared ? undefined : rows.find(row => row[column] != null)?.[column];
  const type = declared || (typeof sample === 'number' ? 'DOUBLE' : typeof sample === 'bigint' ? 'BIGINT' : 'VARCHAR');
  const numeric = isNumericResultType(type);
  const frequencies = new Map<string, { raw: unknown; count: number }>();
  const numbers: string[] = [];
  let nullCount = 0;
  for (const row of rows) {
    const raw = row[column];
    if (raw == null) { nullCount++; continue; }
    const key = typeof raw === 'object' ? JSON.stringify(raw, (_, v) => typeof v === 'bigint' ? String(v) : v) : String(raw);
    const entry = frequencies.get(key);
    if (entry) entry.count++;
    else frequencies.set(key, { raw, count: 1 });
    if (numeric) numbers.push(key);
  }
  const topValues = [...frequencies.values()].sort((a, b) => b.count - a.count).map(({ raw, count }) => ({
    raw, value: inspectorText(raw, type), count, pct: (count / rows.length * 100).toFixed(2),
  }));
  const summary = numeric ? numericSummary(numbers) : undefined;
  const categories = topValues.slice(0, 10);
  const counts = summary?.counts ?? categories.map(item => item.count);
  const peak = Math.max(1, ...counts);
  return {
    type, nullCount, distinctCount: frequencies.size, topValues,
    nullRate: rows.length ? (100 * nullCount / rows.length).toFixed(2) + '%' : '—',
    isNumeric: !!summary, min: summary?.min ?? '—', max: summary?.max ?? '—',
    avg: summary?.avg ?? '—', median: summary?.median ?? '—',
    p25: summary?.p25, p75: summary?.p75, p95: summary?.p95,
    histogramBars: counts.map(count => 100 * count / peak),
    histogramLabels: counts.map((count, i) => (summary ? '区间 ' + (i + 1) : categories[i].value) + ' · ' + count + ' 行'),
    ticks: summary?.ticks ?? [],
  };
}

