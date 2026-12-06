import { SQLDialect, sql } from '@codemirror/lang-sql';
import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { EditorState, Range } from '@codemirror/state';
import seed from './duckdbDialectCatalog.json';

export interface DuckDbFunctionRow {
  function_name: string;
  function_type: string;
  description: string | null;
  parameter_types: string[] | null;
  return_type: string | null;
}

const identifier = /^[a-z_][a-z0-9_]*$/i;
const literalNames = new Set(['true', 'false', 'null', 'unknown']);
const phraseKeywords = [
  'ASOF JOIN', 'ANTI JOIN', 'SEMI JOIN', 'POSITIONAL JOIN', 'GROUP BY ALL', 'ORDER BY ALL',
  'UNION ALL BY NAME', 'UNION BY NAME', 'USING SAMPLE', 'CREATE OR REPLACE', 'CREATE MACRO',
  'CREATE TABLE', 'CREATE VIEW', 'CREATE SCHEMA', 'DROP TABLE', 'ALTER TABLE', 'INSERT INTO',
  'EXPORT DATABASE', 'IMPORT DATABASE', 'EXPLAIN ANALYZE', 'IS NOT NULL', 'GROUP BY', 'ORDER BY',
  'PARTITION BY', 'LEFT JOIN', 'RIGHT JOIN', 'FULL OUTER JOIN', 'CROSS JOIN', 'UNION ALL',
];
// Parser constructs and window functions do not all have catalog entries.
const syntaxWords = 'asof positional semi anti qualify pivot unpivot summarize sample tablesample unnest try_cast lambda exclude replace rename columns macro attach detach pragma'.split(' ');
const statementWords = new Set('alter analyze attach begin call checkpoint comment commit copy delete detach execute explain export import insert install load merge pragma prepare reset rollback set truncate update use vacuum'.split(' '));
const windowFunctions = 'row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value fill'.split(' ');
const specialFunctions = ['cast', 'try_cast', 'coalesce', 'nullif', 'unnest', 'columns'];
const typeSyntax = ['ARRAY', 'BIGINT[]', 'DOUBLE PRECISION', 'TIMESTAMP WITH TIME ZONE', 'TIME WITH TIME ZONE', 'CHARACTER VARYING'];

export function buildDuckDbVocabulary(functionRows: DuckDbFunctionRow[], typeRows: { type_name: string }[]) {
  const functions = new Map<string, { table: boolean; expression: boolean; signatures: Set<string>; description?: string }>();
  for (const row of [...functionRows, ...[...windowFunctions, ...specialFunctions].map(function_name => ({
    function_name, function_type: 'syntax', description: null, parameter_types: null, return_type: null,
  }))]) {
    if (!identifier.test(row.function_name)) continue;
    const name = row.function_name.toLowerCase();
    const entry = functions.get(name) ?? { table: false, expression: false, signatures: new Set<string>() };
    if (row.function_type === 'table' || row.function_type === 'table_macro') entry.table = true;
    else if (row.function_type !== 'pragma') entry.expression = true;
    if (Array.isArray(row.parameter_types)) {
      entry.signatures.add(`${name}(${row.parameter_types.join(', ')})${row.return_type ? ` → ${row.return_type}` : ''}`);
    }
    entry.description ??= row.description || undefined;
    functions.set(name, entry);
  }
  const types = new Set(typeRows.map(row => row.type_name.toUpperCase()).filter(name => identifier.test(name) && !literalNames.has(name.toLowerCase()) && !['ANY', 'LAMBDA', 'UNKNOWN'].includes(name)));
  typeSyntax.forEach(type => types.add(type));
  // DuckDB declares LIST columns with element_type[], rather than the catalog's internal name.
  types.delete('LIST');
  const keywords = new Set([...seed.keywords.map(row => row.keyword_name), ...syntaxWords]);
  const reserved = seed.keywords.filter(row => row.keyword_category === 'reserved' && !literalNames.has(row.keyword_name)).map(row => row.keyword_name);
  return { functions, types, keywords, reserved, completions: [...keywords].map(word => word.toUpperCase()).concat(phraseKeywords) };
}

export const defaultDuckDbVocabulary = buildDuckDbVocabulary(seed.functions, seed.types);
export type DuckDbVocabulary = ReturnType<typeof buildDuckDbVocabulary>;

const typePrefix = '(?:(?:timestamp|time)\\s+(?:with(?:out)?(?:\\s+time)?\\s+)?|(?:double|character)\\s+)?\\w*';
const column = '(?:"(?:[^"]|"")*"|\\w+)\\s+';
const typeStart = [
  '::\\s*',
  '\\b(?:try_)?cast\\((?:[^();]|\\([^()]*\\))*\\bas\\s+',
  `\\bcreate\\s+(?:or\\s+replace\\s+)?(?:temp(?:orary)?\\s+)?table\\b[^;]*[(,]\\s*${column}`,
  `\\balter\\s+table\\b[^;]*\\b(?:type\\s+|add\\s+(?:column\\s+)?${column})`,
].join('|');
const typePosition = new RegExp(`(?:${typeStart})${typePrefix}$`, 'i');
export function inDuckDbTypePosition(before: string): boolean { return typePosition.test(before); }

export function inSqlLiteralOrComment(state: EditorState, pos: number): boolean {
  // Completion at the right edge of a quoted token also belongs to that token.
  const node = syntaxTree(state).resolveInner(pos, -1);
  return /^(?:String|QuotedIdentifier|LineComment|BlockComment|Bytes)$/.test(node.name);
}

const functionMark = Decoration.mark({ class: 'cm-duckdb-function' });
const typeMark = Decoration.mark({ class: 'cm-duckdb-type' });
const keywordMark = Decoration.mark({ class: 'cm-duckdb-keyword' });
const contextualSyntax = new Set([...syntaxWords, ...statementWords, 'by', 'name', 'range', 'rows', 'groups']);
const statementPrefix = /(?:^|;)(?:\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*(?:explain\s+(?:analyze\s+)?|with\b[^;]*\)\s*)?$/i;

export function duckDbTokenRole(name: string, before: string, after: string, vocabulary: DuckDbVocabulary): 'type' | 'function' | 'keyword' | undefined {
  if (/\.\s*$/.test(before) || /^\s*\./.test(after)) return undefined;
  if (vocabulary.types.has(name.toUpperCase()) && inDuckDbTypePosition(before)) return 'type';
  if (vocabulary.functions.has(name) && /^\s*\(/.test(after) && !/\b(?:table|view|schema|macro|function|as|with)\s*$/i.test(before)) return 'function';
  if (!contextualSyntax.has(name)) return undefined;
  if (statementWords.has(name)) return statementPrefix.test(before) ? 'keyword' : undefined;
  if (name === 'asof' || name === 'positional' || name === 'semi' || name === 'anti') {
    return /^\s+(?:(?:left|right|outer)\s+)*join\b/i.test(after) ? 'keyword' : undefined;
  }
  if (name === 'macro') return /\b(?:create|replace|drop)\s*$/i.test(before) ? 'keyword' : undefined;
  if (name === 'sample') return /\busing\s*$/i.test(before) ? 'keyword' : undefined;
  if (name === 'by') return /\b(?:group|order|partition|union(?:\s+all)?)\s*$/i.test(before) ? 'keyword' : undefined;
  if (name === 'name') return /\bunion(?:\s+all)?\s+by\s*$/i.test(before) ? 'keyword' : undefined;
  if (name === 'range' || name === 'rows' || name === 'groups') {
    return /\bover\s*\([^)]*$/i.test(before) && /^\s+(?:between|unbounded|current|\d)/i.test(after) ? 'keyword' : undefined;
  }
  if (name === 'exclude' || name === 'replace' || name === 'rename') return /\*[^;]*$/i.test(before) && /^\s*\(/.test(after) ? 'keyword' : undefined;
  return vocabulary.reserved.includes(name) || /(?:^|;)\s*$/.test(before) ? 'keyword' : undefined;
}

export function duckDbLanguage(vocabulary: DuckDbVocabulary) {
  const dialect = SQLDialect.define({
    keywords: vocabulary.reserved.join(' '),
    caseInsensitiveIdentifiers: true,
    doubleDollarQuotedStrings: true,
    specialVar: '?$',
    operatorChars: '*+-\\%<>!=&|~^/:',
  });
  function decorate(view: EditorView) {
    const ranges: Range<Decoration>[] = [];
    const tree = syntaxTree(view.state);
    for (const { from, to } of view.visibleRanges) {
      tree.iterate({ from, to, enter: node => {
        if (node.name !== 'Identifier' && node.name !== 'Keyword') return;
        const name = view.state.sliceDoc(node.from, node.to).toLowerCase();
        if (!vocabulary.types.has(name.toUpperCase()) && !vocabulary.functions.has(name) && !contextualSyntax.has(name)) return;
        const before = view.state.sliceDoc(Math.max(0, node.from - 768), node.from);
        const after = view.state.sliceDoc(node.to, Math.min(view.state.doc.length, node.to + 48));
        const role = duckDbTokenRole(name, before, after, vocabulary);
        if (role) ranges.push((role === 'type' ? typeMark : role === 'function' ? functionMark : keywordMark).range(node.from, node.to));
      } });
    }
    return Decoration.set(ranges, true);
  }
  return [sql({ dialect }), ViewPlugin.fromClass(class {
    decorations;
    constructor(view: EditorView) { this.decorations = decorate(view); }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = decorate(update.view);
      }
    }
  }, { decorations: plugin => plugin.decorations }), EditorView.baseTheme({
    '.cm-content .cm-duckdb-function, .cm-content .cm-duckdb-function > span': { color: 'var(--monokai-cyan)' },
    '.cm-content .cm-duckdb-type, .cm-content .cm-duckdb-type > span': { color: 'var(--monokai-purple)' },
    '.cm-content .cm-duckdb-keyword, .cm-content .cm-duckdb-keyword > span': { color: 'var(--monokai-pink)' },
  })];
}
