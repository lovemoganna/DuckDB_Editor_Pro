import React, { useEffect, useRef, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { ModalShell } from '../../ui/Workbench';
import { catalog, fetchLesson, fetchWechat, parseArticle, wechatUrl, type Lesson } from '../services/articleImport';
import { parseNote, type ImportedNote } from '../services/noteImport';

const button = 'rounded-md border border-monokai-border px-3 py-2 hover:bg-monokai-hover disabled:opacity-50';
const field = 'w-full rounded-md border border-monokai-border bg-monokai-bg p-2 focus:border-monokai-accent';

export function ArticleImporter({ initial, onClose, onLoad }: {
  initial: string; onClose: () => void;
  onLoad: (note: ImportedNote, signal: AbortSignal) => Promise<void>;
}) {
  const [wechat,setWechat] = useState(false);
  const [items,setItems] = useState<Lesson[]>([]);
  const [query,setQuery] = useState('');
  const [url,setUrl] = useState('');
  const [body,setBody] = useState('');
  const [preview,setPreview] = useState<ImportedNote>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState('');
  const request = useRef<AbortController | null>(null);
  const file = useRef<HTMLInputElement>(null);

  function cancel() {
    request.current?.abort();
    setBusy('');
    setError('');
  }
  async function run(message: string, action: (signal: AbortSignal)=>Promise<void>) {
    cancel();
    const controller = new AbortController();
    request.current = controller;
    setBusy(message);
    const timer = setTimeout(()=>controller.abort('timeout'),15000);
    try {
      await action(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof TypeError ?
        (message === '读取微信文章' ? '微信限制了直接读取。请打开原文，复制正文到下方或导入网页。' : '读取失败，请检查网络后重试。')
        : (e as Error).message);
    } finally {
      clearTimeout(timer);
      if (controller === request.current) {
        setBusy('');
        if (controller.signal.reason === 'timeout') setError('读取超时，请重试或粘贴正文。');
      }
    }
  }
  async function open(item: Lesson, signal: AbortSignal) {
    const note = await fetchLesson(item,signal);
    signal.throwIfAborted();
    await onLoad(note,signal);
  }
  function list(path = '') {
    void run('读取 SQL 教程',async signal=>{
      const lessons = await catalog(signal);
      signal.throwIfAborted();
      setItems(lessons);
      if (path) {
        const found = lessons.find(l=>l.path === path);
        if (!found) throw new Error('这篇文章不在已发布的 SQL 教程中，请从列表选择。');
        await open(found,signal);
      }
    });
  }
  useEffect(()=>{
    list(initial);
    return ()=>request.current?.abort();
  },[]);
  function parse(input?: File|string) {
    setPreview(undefined);
    void run(!body && !input ? '读取微信文章' : '解析正文',async signal=>{
      const source = url.trim() ? wechatUrl(url) : '';
      let note: ImportedNote;
      if (input instanceof File) {
        if (input.size > 5*1024*1024) throw new Error('网页超过 5 MB，请复制正文。');
        note = parseArticle(await input.text(),source);
      } else if (input || /^\s*<(?:!doctype|html|div|section|p|pre|article|h1)\b/i.test(body)) {
        note = parseArticle(input || body,source,'paste');
      } else if (body.trim()) {
        if (/^https?:\/\/\S+$/.test(body.trim())) throw new Error('请将链接填入上方地址栏。');
        note = parseNote(body,'微信文章.md',[]);
        note.references = source ? [source] : [];
        note.tags = ['微信公众号'];
      } else {
        if (!source) throw new Error('请粘贴公众号链接或正文。');
        note = await fetchWechat(source,signal);
      }
      signal.throwIfAborted();
      setPreview(note);
    });
  }
  const matches = items.filter(item=>item.title.toLowerCase().includes(query.trim().toLowerCase()));
  let original = '';
  try {original=wechatUrl(url);} catch { /* optional source */ }
  return <ModalShell open onClose={()=>{cancel();onClose();}} title="载入学习文章" icon={BookOpen}
    description="保存到本机知识资产，SQL 由你逐段运行。" size="md">
    <div className="space-y-3 text-sm text-monokai-fg">
      <div className="flex gap-2">
        {['SQL 教程','微信文章'].map((name,i)=><button key={name} type="button" aria-pressed={wechat===!!i}
          className={button+(wechat===!!i?' bg-monokai-hover text-monokai-accent':'')}
          onClick={()=>{cancel();setWechat(!!i);if(!i&&!items.length)list();}}>{name}</button>)}
      </div>
      {!wechat ? <>
        <input aria-label="搜索 SQL 教程" className={field} placeholder="搜索教程标题" value={query} onChange={e=>setQuery(e.target.value)}/>
        <div className="max-h-[48vh] divide-y divide-monokai-border overflow-auto">
          {matches.map(item=><button key={item.path} type="button" disabled={!!busy}
            className="flex w-full items-center justify-between gap-3 rounded px-2 py-3 text-left hover:bg-monokai-hover"
            onClick={()=>void run('载入教程',s=>open(item,s))}>
            <span>{item.title}</span><span className="shrink-0 text-xs text-monokai-cyan">{item.count} 段 SQL</span>
          </button>)}
          {!matches.length&&!busy&&<button type="button" className={button} onClick={()=>{setQuery('');list();}}>刷新教程目录</button>}
        </div>
      </> : <>
        <input className={field} aria-label="微信文章链接" placeholder="https://mp.weixin.qq.com/s/…" value={url}
          onChange={e=>{cancel();setUrl(e.target.value);setPreview(undefined);}}/>
        <p className="text-xs text-monokai-fg-muted">若微信限制读取，请复制包含代码的正文粘贴到下方，或选择浏览器另存的 HTML 文件。</p>
        {original&&<a className="text-monokai-cyan" href={original} rel="noreferrer" target="_blank">打开微信原文 ↗</a>}
        <textarea className={field} rows={4} aria-label="微信文章正文" placeholder="粘贴正文、Markdown 或 HTML"
          value={body} onChange={e=>{cancel();setBody(e.target.value);setPreview(undefined);}}
          onPaste={e=>{
            const html=e.clipboardData.getData('text/html');
            if (/<(?:pre|section|p|div)\b/i.test(html) && !body) {
              e.preventDefault();
              setBody(e.clipboardData.getData('text/plain'));
              parse(html);
            }
          }}/>
        <div className="flex flex-wrap gap-2">
          <input hidden type="file" ref={file} accept=".html,.htm" aria-label="微信网页文件"
            onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f){setBody('');parse(f);}}}/>
          <button type="button" className={button} onClick={()=>file.current?.click()}>导入网页</button>
          <button type="button" className={button} disabled={!!busy} onClick={()=>parse()}>{body?'解析正文':'解析链接'}</button>
        </div>
        {preview&&<div className="space-y-2 border-t border-monokai-border pt-3">
          <input className={field} aria-label="文章标题" value={preview.title} onChange={e=>setPreview({...preview,title:e.target.value})}/>
          <div className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs">{preview.content}</div>
          <button type="button" className={button+' text-monokai-accent'} disabled={!!busy||!preview.title.trim()}
            onClick={()=>void run('载入微信文章',s=>onLoad(preview,s))}>载入知识资产</button>
        </div>}
      </>}
      {busy&&<p role="status">{busy}…</p>}
      {error&&<p role="alert" className="text-monokai-pink">{error}</p>}
    </div>
  </ModalShell>;
}
