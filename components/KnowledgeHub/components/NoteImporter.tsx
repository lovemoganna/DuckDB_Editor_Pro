import React, { useEffect, useRef, useState } from 'react';
import { Github, Upload, X } from 'lucide-react';
import { listOrgNotes, readNote, repository, type ImportedNote } from '../services/noteImport';

const button = 'flex items-center justify-center gap-1.5 rounded-md border border-monokai-border px-3 py-2 hover:bg-monokai-hover focus-visible:outline-monokai-accent disabled:opacity-50';

export function NoteImporter({ onImport, hasDraft }: { onImport: (note: ImportedNote) => void; hasDraft: boolean }) {
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [paths,setPaths] = useState<string[]>([]);
  const [open,setOpen] = useState(false);
  const [query,setQuery] = useState('');
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const [pending,setPending] = useState<ImportedNote>();
  const [loaded,setLoaded] = useState('');
  const draft = useRef(hasDraft);
  draft.current = hasDraft;
  useEffect(() => () => request.current?.abort(), []);

  function cancel() {
    request.current?.abort();
    setBusy('');
    setError('');
    setPending(undefined);
  }

  function apply(note: ImportedNote) {
    onImport(note);
    setPending(undefined);
    setOpen(false);
    setLoaded(note.title);
    setQuery('');
  }

  async function load(input?: File | string) {
    cancel();
    setLoaded('');
    const controller = new AbortController();
    request.current = controller;
    const {signal} = controller;
    const timer = setTimeout(() => controller.abort('timeout'),20000);
    setBusy(input ? '正在解析笔记…' : '正在读取目录…');
    try {
      if (!input) {
        const items = await listOrgNotes(signal);
        if (!signal.aborted) {
          setPaths(items);
          try { localStorage.setItem(repository + '/paths', JSON.stringify(items)); } catch { /* optional cache */ }
        }
      } else {
        const note = await readNote(input,paths,signal);
        if (!signal.aborted) {
          if (draft.current) setPending(note);
          else apply(note);
        }
      }
    } catch (err) {
      if (!signal.aborted) {
        let message = err instanceof TypeError ? '读取失败，请检查网络或文件后重试。' : String((err as Error).message);
        if (!input) {
          try {
            const cached = JSON.parse(localStorage.getItem(repository + '/paths') || '[]');
            if (Array.isArray(cached) && cached.length && cached.every(path => typeof path === 'string')) {
              setPaths(cached);
              message += ' 当前显示上次读取的目录。';
            }
          } catch { /* storage unavailable */ }
        }
        setError(message);
      }
    } finally {
      clearTimeout(timer);
      if (request.current === controller && signal.reason === 'timeout') setError('读取超时，请重试。');
      if (request.current === controller) setBusy('');
    }
  }

  const term = query.trim();
  const direct = /^(https:\/\/|notes\/|pages\/)/i.test(term) && /\.org(?:[?#].*)?$/i.test(term);
  const matches = paths.filter(path => term.toLowerCase().split(/\s+/).every(word => path.toLowerCase().includes(word)));

  return <section aria-label="导入笔记" className="space-y-2 text-xs text-monokai-fg">
    <input hidden ref={picker} type="file" accept=".md,.markdown,.org" aria-label="选择笔记文件"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void load(file);
      }}/>
    <div className="flex items-center flex-wrap gap-2">
      <button type="button" className={button} onClick={() => picker.current?.click()}>
        <Upload size={14} className="text-monokai-accent"/>导入 Markdown / Org
      </button>
      <button type="button" className={button} aria-expanded={open} onClick={() => {
        cancel();
        setOpen(!open);
        if (!open && !paths.length) void load();
      }}><Github size={14}/>远程 org-notes</button>
      {!open && !busy && !loaded && <span className="text-monokai-fg-muted">单个文件 ≤ 2 MB</span>}
    </div>
    {open && <div className="space-y-2 rounded-lg border border-monokai-border p-3 bg-monokai-bg">
      <div className="flex items-center justify-between gap-2">
        <span>{repository} · main</span>
        <button type="button" className="text-monokai-cyan" disabled={!!busy} onClick={() => void load()}>刷新目录</button>
      </div>
      <div className="flex gap-2">
        <input className="min-w-0 flex-1 bg-monokai-surface rounded-md border border-monokai-border px-2 py-2 focus:border-monokai-accent"
          aria-label="搜索远程笔记" placeholder="搜索主题路径、ID 或粘贴 .org 链接" value={query}
          onKeyDown={e => { if (e.key === 'Enter') {e.preventDefault(); if (direct && !e.nativeEvent.isComposing) void load(term);} }}
          onChange={e => {setQuery(e.target.value); setPending(undefined);}}/>
        {direct && <button type="button" className={button} onClick={()=>void load(term)}>解析</button>}
      </div>
      {!direct && !pending && !busy && <div className="max-h-44 overflow-y-auto divide-y divide-monokai-border">
        {matches.map(path => {
          const parts = path.split('/');
          const title = parts[0] === 'notes' ? parts[2] : parts.at(-1)?.slice(0,-4);
          return <button type="button" key={path} title={path} onClick={() => void load(path)}
            className="flex w-full flex-wrap items-center justify-between gap-1 py-2 px-1 text-left hover:bg-monokai-hover">
            <span className="break-all text-monokai-fg">{title}</span>
            <span className="text-monokai-fg-muted">{parts[1]} · {parts.at(-1)?.slice(0,8)}</span>
          </button>;
        })}
        {!matches.length && !error && <p>未找到匹配的 .org 文件。</p>}
      </div>}
    </div>}
    {busy && <div role="status" className="flex items-center gap-2">{busy}<button type="button" aria-label="停止读取" onClick={cancel}><X size={14}/></button></div>}
    {error && <p role="alert" className="text-monokai-pink">{error}</p>}
    {loaded && !open && <p role="status" className="break-all text-monokai-accent">已载入「{loaded}」，请核对后保存。</p>}
    {pending && <div role="alert" className="flex flex-wrap items-center gap-2">
      <span className="break-all">用「{pending.title}」替换当前未保存的笔记？</span>
      <button type="button" className={button} onClick={()=>apply(pending)}>确认替换</button>
      <button type="button" className={button} onClick={cancel}>保留原稿</button>
    </div>}
  </section>;
}
