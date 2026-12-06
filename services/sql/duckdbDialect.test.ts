// @vitest-environment jsdom
import { CompletionContext } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { buildDuckDbVocabulary, defaultDuckDbVocabulary, duckDbLanguage, duckDbTokenRole } from './duckdbDialect';
import { createSqlCompletionSource } from './sqlCompletionEngine';

const vocabulary = defaultDuckDbVocabulary;
const extension = duckDbLanguage(vocabulary);
const state = (doc: string) => EditorState.create({ doc, extensions: extension });
const options = async (doc: string) => {
  const result = await createSqlCompletionSource(() => ({ records: [{ name: 'range', type: 'INTEGER' }] }), vocabulary)(
    new CompletionContext(state(doc), doc.length, true),
  );
  return result?.options;
};

describe('DuckDB editor dialect', () => {
  it('uses the same language state for parsed identifiers and rendered semantic marks', () => {
    const doc = 'SELECT range, list_transform([1], lambda x: x + 1), 1::UHUGEINT, "list_transform" -- list_transform\nFROM range(2) AS t;';
    const editor = new EditorView({ state: state(doc), parent: document.body });
    try {
      expect(syntaxTree(editor.state).toString()).toContain('QuotedIdentifier');
      const marks = (role: string) => Array.from(editor.dom.querySelectorAll(`.cm-duckdb-${role}`), item => item.textContent);
      expect(marks('function')).toEqual(['list_transform', 'range']);
      expect(marks('type')).toEqual(['UHUGEINT']);
    } finally { editor.destroy(); }
  });

  it('completes native clauses, contextual functions and types', async () => {
    expect(await options('ASO')).toContainEqual(expect.objectContaining({ label: 'ASOF JOIN', type: 'keyword' }));
    expect(await options('FROM ran')).toContainEqual(expect.objectContaining({ label: 'range', type: 'function', detail: 'TABLE FUNC' }));
    expect(await options('SELECT ran')).toContainEqual(expect.objectContaining({ label: 'range', type: 'function', detail: 'FUNC' }));
    for (const doc of ['SELECT 1::UHUG', 'SELECT CAST(1 AS UHUG', 'CREATE TABLE t (value UHUG', 'CREATE TABLE t (nested STRUCT(value UHUG']) {
      expect(await options(doc)).toContainEqual(expect.objectContaining({ label: 'UHUGEINT', type: 'type' }));
    }
    expect(await options('SELECT 1::INT AS rang')).toContainEqual(expect.objectContaining({ label: 'range', type: 'function' }));
    expect(await options("SELECT 'range")).toBeUndefined();
  });

  it('distinguishes ASOF JOIN and UNION types from identifiers and clauses', () => {
    expect(duckDbTokenRole('asof', 'FROM trades ', ' LEFT JOIN prices', vocabulary)).toBe('keyword');
    expect(duckDbTokenRole('asof', 'SELECT ', ' FROM trades', vocabulary)).toBeUndefined();
    expect(duckDbTokenRole('union', 'CREATE TABLE t (value ', '(n INT, s VARCHAR))', vocabulary)).toBe('type');
    expect(duckDbTokenRole('union', 'SELECT a ', ' SELECT b', vocabulary)).toBeUndefined();
    expect(duckDbTokenRole('copy', '-- export batch\n', ' records TO', vocabulary)).toBe('keyword');
    expect(duckDbTokenRole('copy', 'SELECT ', ' FROM records', vocabulary)).toBeUndefined();
    expect(duckDbTokenRole('range', 'CREATE TABLE ', '(value INT)', vocabulary)).toBeUndefined();
  });

  it('folds runtime overloads into one entry without losing table and scalar roles', () => {
    const live = buildDuckDbVocabulary([
      { function_name: 'demo_lookup', function_type: 'table', parameter_types: ['VARCHAR'], return_type: null, description: 'Lookup' },
      { function_name: 'demo_lookup', function_type: 'scalar', parameter_types: ['INTEGER'], return_type: 'INTEGER', description: null },
    ], [{ type_name: 'demo_type' }]);
    expect(live.functions.get('demo_lookup')).toMatchObject({ table: true, expression: true, signatures: new Set(['demo_lookup(VARCHAR)', 'demo_lookup(INTEGER) → INTEGER']) });
    expect(live.types.has('DEMO_TYPE')).toBe(true);
    expect(vocabulary.functions.has('demo_lookup')).toBe(false);
  });
});
