/** Validate only. Re-serializing the parsed value would discard duplicate
 * members and convert DuckDB integers and decimals to JS numbers. */
export function isJsonContainer(value: string): boolean {
  const text = value.trim();
  if (!(text.startsWith('{') && text.endsWith('}')) &&
      !(text.startsWith('[') && text.endsWith(']'))) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** Only edit whitespace outside quoted strings in a validated JSON container. */
export function indentResultJson(text: string): string {
  if (text.length > 100_000) return text;
  let depth = 0;
  const newline = () => '\n' + '  '.repeat(Math.min(depth, 24));
  return text.replace(/"(?:[^"\\]|\\.)*"|\{\s*\}|\[\s*\]|\s+|[{}\[\],:]/g, token => {
    switch (token) {
      case '{': case '[': depth++; return token + newline();
      case '}': case ']': depth--; return newline() + token;
      case ',': return ',' + newline();
      case ':': return ': ';
      default: return token.trim();
    }
  });
}

