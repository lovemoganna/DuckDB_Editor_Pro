import { matchingParen, splitSqlScript, topLevelIndices } from '../dataflow/sqlStructure';

const readers = new Map([
  ['READ_XLSX', 'Excel'], ['READ_CSV', 'CSV'], ['READ_CSV_AUTO', 'CSV'],
  ['READ_PARQUET', 'Parquet'], ['PARQUET_SCAN', 'Parquet'],
  ['READ_JSON', 'JSON'], ['READ_JSON_AUTO', 'JSON'],
]);

// Describe the executed statement, without exposing URLs, credentials or local paths.
export function resultOrigin(sql: string) {
  const fallback = { label: 'SQL 查询', suggestedName: 'query_result' };
  try {
    const statements = splitSqlScript(sql);
    if (statements.length !== 1) return fallback;
    const tokens = statements[0].tokens;
    if (tokens[0].upper === 'WITH') return fallback;
    const indices = topLevelIndices(tokens);
    const relations = indices.filter(i => ['FROM', 'JOIN'].includes(tokens[i].upper));
    if (relations.length > 1) return { ...fallback, label: '多来源查询' };
    if (!relations.length) return fallback;
    const i = relations[0] + 1;
    for (const index of indices) {
      if (index < i) continue;
      if (['WHERE', 'GROUP', 'ORDER', 'LIMIT', 'QUALIFY', 'HAVING'].includes(tokens[index].upper)) break;
      if (tokens[index].text === ',') return { ...fallback, label: '多来源查询' };
    }
    const literal = (text: string) => text.slice(1, -1).replace(/''/g, "'");
    const path = tokens[i].kind === 'string' ? literal(tokens[i].text)
      : tokens[i + 1]?.text === '(' && tokens[i + 2]?.kind === 'string' ? literal(tokens[i + 2].text) : '';
    if (path) {
      const extension = path.split(/[?#]/)[0].split('.').pop()?.toLowerCase();
      const format = readers.get(tokens[i].upper) ?? readers.get('READ_' + extension?.toUpperCase());
      if (!format) return fallback;
      const end = tokens[i + 1]?.text === '(' ? matchingParen(tokens, i + 1) : i;
      const sheet = tokens.findIndex((token, j) => j > i && j < end && token.upper === 'SHEET'
        && tokens[j + 1]?.text === '=' && tokens[j + 2]?.kind === 'string');
      const name = format === 'Excel' && sheet >= 0 ? literal(tokens[sheet + 2].text) : '';
      const location = /^(https?|s3|gs|azure):\/\//i.test(path) ? '远程 ' : '文件 · ';
      return { label: location + format + (name ? ' · ' + name : ''), suggestedName: name || 'query_result' };
    }
    if (tokens[i + 1]?.text === '(' || !['word', 'quoted'].includes(tokens[i].kind)) return fallback;
    let end = i;
    while (tokens[end + 1]?.text === '.' && tokens[end + 2]) end += 2;
    const relation = tokens.slice(i, end + 1).map(token => token.text).join('');
    return { ...fallback, label: '表或视图 · ' + relation };
  } catch {
    return fallback;
  }
}
