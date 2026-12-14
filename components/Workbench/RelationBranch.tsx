import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { duckDBService } from '../../services/duckdbService';

type Props = {
  name: string;
  qualified: string;
  revision: number;
  insert?: (name: string) => void;
  children: React.ReactNode;
};

const pageSize = 40;

export function RelationBranch({ name, qualified, revision, insert, children }: Props) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const action = (open ? '收起字段 ' : '展开字段 ') + name;
  return (
    <div onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target as HTMLElement;
      const row = event.currentTarget.querySelector<HTMLElement>('.wb-relation');
      if (target !== row && target !== toggle.current) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        if (open && event.key === 'ArrowRight') {
          event.currentTarget.querySelector<HTMLElement>('[role="group"] :is(input,button:enabled)')?.focus();
        } else setOpen(event.key === 'ArrowRight');
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const sibling = event.key === 'ArrowUp'
          ? event.currentTarget.previousElementSibling : event.currentTarget.nextElementSibling;
        const next = sibling?.querySelector<HTMLElement>('.wb-relation');
        if (next) {
          event.preventDefault();
          next.focus();
        }
      }
    }}>
      <div className="flex items-center -ml-3">
        <button ref={toggle} type="button" aria-expanded={open} aria-label={action} title={action}
          className="grid h-7 w-6 shrink-0 place-items-center rounded text-monokai-fg-muted hover:bg-monokai-elevated hover:text-monokai-fg"
          onClick={() => setOpen(value => !value)}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        {children}
      </div>
      {open && <Fields key={revision} name={name} qualified={qualified} insert={insert}
        back={() => { setOpen(false); toggle.current?.focus(); }} />}
    </div>
  );
}

function Fields({ name, qualified, insert, back }: Pick<Props, 'name' | 'qualified' | 'insert'> & { back: () => void }) {
  const [fields, setFields] = useState<Array<{ name: string; type: string }>>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  useEffect(() => {
    let active = true;
    duckDBService.getTableSchema(qualified).then(rows => {
      if (active) setFields(rows.map(row => ({ name: row.name, type: row.type })));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [qualified, attempt]);

  const term = query.trim().toLowerCase();
  const matches = term ? fields?.filter(field => field.name.toLowerCase().includes(term)) : fields;
  return (
    <div role="group" aria-label={name + ' 的字段'} className="my-1 border-l border-monokai-border pl-2 ml-3"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input,button:enabled'));
          const current = controls.indexOf(event.target as HTMLElement);
          const next = controls[current + (event.key === 'ArrowDown' ? 1 : -1)];
          if (next) {
            event.preventDefault();
            next.focus();
          }
          return;
        }
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        if (query) { setQuery(''); setLimit(pageSize); }
        else back();
      }}>
      {failed ? <button type="button" className="min-h-6 text-monokai-yellow"
        onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>字段加载失败，点击重试</button>
        : !fields ? <span role="status">正在读取字段…</span>
        : fields.length > 12 && (
          <label className="flex h-7 items-center gap-1 rounded border border-monokai-border px-2 focus-within:border-monokai-cyan">
            <Search size={12} className="shrink-0 text-monokai-comment" />
            <input aria-label={'筛选字段 ' + name} value={query} placeholder="筛选字段"
              className="min-w-0 flex-1 bg-transparent font-sans outline-none"
              onChange={event => { setQuery(event.target.value); setLimit(pageSize); }} />
            <span role="status" className="text-monokai-fg-muted">{matches?.length}/{fields.length}</span>
          </label>
        )}
      {matches?.length === 0 && <p role="status" className="py-1 text-monokai-fg-muted">{term ? '没有匹配字段' : '暂无字段'}</p>}
      {matches?.slice(0, limit).map(field => (
        <button key={field.name} type="button" disabled={!insert} onClick={() => insert?.(field.name)}
          title={field.name + ' · ' + field.type + ' · 点击插入 SQL'} aria-label={'插入字段 ' + field.name}
          aria-description={field.type}
          className="flex h-6 w-full items-center justify-between gap-2 rounded px-2 hover:bg-monokai-elevated focus-visible:bg-monokai-elevated">
          <span className="truncate">{field.name}</span>
          <span className="max-w-[42%] shrink-0 truncate text-[10px] text-monokai-cyan">{field.type}</span>
        </button>
      ))}
      {matches && matches.length > limit && (
        <button type="button" className="min-h-6 px-2 text-monokai-fg-muted hover:text-monokai-fg"
          onClick={event => {
            const group = event.currentTarget.parentElement;
            setLimit(value => value + pageSize);
            if (event.detail === 0) requestAnimationFrame(() => {
              group?.querySelectorAll<HTMLButtonElement>('button')[limit]?.focus();
            });
          }}>显示更多字段（剩余 {matches.length - limit}）</button>
      )}
    </div>
  );
}
