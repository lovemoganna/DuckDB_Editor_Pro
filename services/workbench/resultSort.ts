// Lossless DuckDB values can be strings even alongside safe JS integers.
// Compare magnitude and fractional digits without rounding through Number.
const exactType = /^(?:U?(?:BIG|HUGE)INT|DECIMAL|NUMERIC)(?:\(|$)/i;
const decimal = /^(-?)(\d+)(?:\.(\d+))?$/;

function compareExact(a: string, b: string): number {
  const left = decimal.exec(a);
  const right = decimal.exec(b);
  if (!left || !right) return a.localeCompare(b);
  const wholeA = left[2].replace(/^0+/, '');
  const wholeB = right[2].replace(/^0+/, '');
  const tailA = (left[3] || '').replace(/0+$/, '');
  const tailB = (right[3] || '').replace(/0+$/, '');
  const signA = left[1] && (wholeA || tailA) ? -1 : 1;
  const signB = right[1] && (wholeB || tailB) ? -1 : 1;
  if (signA !== signB) return signA - signB;
  const order = wholeA.length - wholeB.length ||
    (wholeA !== wholeB ? (wholeA < wholeB ? -1 : 1) : tailA === tailB ? 0 : tailA < tailB ? -1 : 1);
  return signA * order;
}

export function compareResultValues(a: unknown, b: unknown, type: string) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (exactType.test(type)) return compareExact(String(a), String(b));
  return String(a).localeCompare(String(b));
}

