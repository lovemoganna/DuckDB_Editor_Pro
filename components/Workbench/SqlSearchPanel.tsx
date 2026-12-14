import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EditorState } from '@codemirror/state';
import { keymap, runScopeHandlers, type EditorView } from '@codemirror/view';
import {
  closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext,
  search, searchKeymap, SearchQuery, selectMatches, setSearchQuery,
} from '@codemirror/search';
import { ArrowDown, ArrowUp, CaseSensitive, Regex, Replace, Search, WholeWord, X } from 'lucide-react';

type SearchPanel = { dom: HTMLElement; view: EditorView; state: EditorState };

// Keep the panel in CodeMirror's layout and lifecycle. React owns the controls,
// while CodeMirror owns matching, replacements, undo and keyboard navigation.
export function useSqlSearch() {
  const [active, setActive] = useState<SearchPanel | null>(null);
  // Use commands from the same module as the search state, even when Vite
  // prebundles UIW's default keymap separately.
  const extension = useMemo(() => [keymap.of(searchKeymap), search({
    literal: true,
    createPanel(view) {
      const dom = document.createElement('div');
      dom.className = 'wb-search-host';
      const refresh = () => setActive({ dom, view, state: view.state });
      return {
        dom,
        mount: refresh,
        update(update) {
          if (update.docChanged || update.selectionSet ||
              getSearchQuery(update.startState) !== getSearchQuery(update.state)) refresh();
        },
        destroy() { setActive(old => old?.dom === dom ? null : old); },
      };
    },
  })], []);
  return { extension, panel: active && createPortal(<SqlSearchPanel {...active} />, active.dom) };
}

const selectionLimit = 1000; // CodeMirror selectMatches limit
const countLimit = 10000;

function SqlSearchPanel({ view, state }: SearchPanel) {
  const input = useRef<HTMLTextAreaElement>(null);
  const query = getSearchQuery(state);
  const selection = state.selection.main;
  const [notice, setNotice] = useState('');
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const matches = useMemo(() => {
    const ranges: { from: number; to: number }[] = [];
    if (query.valid) {
      const cursor = query.getCursor(state);
      while (ranges.length <= countLimit) {
        const next = cursor.next();
        if (next.done) break;
        ranges.push({ from: next.value.from, to: next.value.to });
      }
    }
    return ranges;
  }, [state.doc, query.search, query.caseSensitive, query.wholeWord, query.regexp, query.valid]);

  const selected = matches.findIndex(m => m.from === selection.from && m.to === selection.to);
  const count = matches.length;
  const invalid = Boolean(query.search) && !query.valid;
  const countText = count > countLimit ? '10000+' : String(count);
  const status = !query.search ? '' : invalid ? '正则无效' : !count ? '无匹配'
    : selected < 0 ? countText + ' 处' : (selected + 1) + ' / ' + countText;

  const change = (fields: Partial<Pick<SearchQuery, 'search' | 'replace' | 'caseSensitive' | 'regexp' | 'wholeWord'>>) => {
    setNotice('');
    const next = new SearchQuery({ ...query, ...fields, literal: !(fields.regexp ?? query.regexp) });
    view.dispatch({ effects: setSearchQuery.of(next) });
  };
  const move = (back: boolean) => {
    setNotice('');
    if (count) (back ? findPrevious : findNext)(view);
  };
  const replace = (all: boolean) => {
    if (!count || state.readOnly) return;
    const before = view.state.doc;
    (all ? replaceAll : replaceNext)(view);
    setNotice(view.state.doc !== before ? (all ? '已全部替换' : '已替换一处') : '已定位匹配项');
  };
  const handleKey = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && event.target instanceof HTMLTextAreaElement) {
      event.preventDefault();
      if (event.target === input.current) move(event.shiftKey);
      else replace(false);
    } else if (runScopeHandlers(view, event.nativeEvent, 'search-panel')) {
      event.preventDefault();
    }
  };

  return <div className="cm-search wb-sql-search" role="search" aria-label="SQL 查找与替换" onKeyDown={handleKey}>
    <div className="wb-search-field">
      <Search size={15} aria-hidden />
      <textarea ref={input} main-field="true" rows={1} wrap="off" spellCheck={false} name="search"
        placeholder="查找 SQL" aria-label="查找 SQL" aria-invalid={invalid}
        value={query.search} onChange={event => change({search: event.target.value})} />
      <span role="status" className={invalid ? 'text-monokai-yellow' : 'text-monokai-fg-muted'}>{status}</span>
    </div>
    <div className="wb-search-actions">
      <button type="button" name="prev" title="上一个匹配项 (Shift+Enter)" aria-label="上一个匹配项" disabled={!count} onClick={() => move(true)}><ArrowUp /></button>
      <button type="button" name="next" title="下一个匹配项 (Enter)" aria-label="下一个匹配项" disabled={!count} onClick={() => move(false)}><ArrowDown /></button>
      <span aria-hidden className="mx-1 h-4 w-px bg-monokai-border" />
      <button type="button" title="区分大小写" aria-label="区分大小写" aria-pressed={query.caseSensitive}
        onClick={() => change({caseSensitive: !query.caseSensitive})}><CaseSensitive /></button>
      <button type="button" title="全词匹配" aria-label="全词匹配" aria-pressed={query.wholeWord}
        onClick={() => change({wholeWord: !query.wholeWord})}><WholeWord /></button>
      <button type="button" title="正则表达式" aria-label="正则表达式" aria-pressed={query.regexp}
        onClick={() => change({regexp: !query.regexp})}><Regex /></button>
      <button type="button" className="ml-auto" name="close" aria-label="关闭查找" title="关闭查找 (Esc)" onClick={() => closeSearchPanel(view)}><X /></button>
    </div>
    {!state.readOnly && <>
      <div className="wb-search-field">
        <Replace size={15} aria-hidden />
        <textarea rows={1} wrap="off" name="replace" spellCheck={false} placeholder="替换为" aria-label="替换为"
          value={query.replace} onChange={event => change({replace: event.target.value})} />
      </div>
      <div className="wb-search-actions">
        <button type="button" name="replace" disabled={!count} onClick={() => replace(false)}>替换</button>
        <button type="button" name="replaceAll" disabled={!count} onClick={() => replace(true)}>全部替换</button>
        <button type="button" name="select" disabled={!count || count > selectionLimit}
          title={count > selectionLimit ? '最多可同时选中 1000 处' : '选中全部匹配项'}
          onClick={() => { if (selectMatches(view)) view.focus(); }}>全选匹配</button>
        <span role="status" className="truncate text-monokai-cyan">{notice}</span>
      </div>
    </>}
  </div>;
}

