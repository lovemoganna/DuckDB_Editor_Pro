import type { NoteAsset } from '../types';
import { extractMarkdownTitle, parseSimpleYaml } from './snippetMarkdownParser';

export type ImportedNote = Pick<NoteAsset, 'title'|'content'|'topic'|'summary'|'tags'|'references'>;
export const repository = 'lovemoganna/org-notes';
const rawRoot = 'https://raw.githubusercontent.com/' + repository + '/';
const apiRoot = 'https://api.github.com/repos/' + repository;
const webRoot = 'https://github.com/' + repository + '/blob/';

export function orgSource(value: string) {
  let path = value.trim();
  let ref = 'main';
  if (path.startsWith('https://')) {
    const url = new URL(path);
    const base = url.origin + url.pathname;
    const root = [rawRoot, webRoot, webRoot.replace('/blob/', '/raw/')].find(prefix => base.startsWith(prefix));
    if (!root) throw new Error('请使用 lovemoganna/org-notes 的 GitHub 或 Raw 文件链接。');
    const parts = decodeURIComponent(base.slice(root.length)).replace(/^refs\/heads\//, '').split('/');
    ref = parts.shift() || '';
    path = parts.join('/');
  }
  if (!/^(main|[a-f0-9]{40})$/i.test(ref) || !/^(notes|pages)\/.+\.org$/i.test(path)
      || /[\\?#\x00-\x1f]/.test(path) || path.split('/').some(s => !s || s === '.' || s === '..')) {
    throw new Error('请选择 .org 笔记，或粘贴 main 分支的文件链接或路径。');
  }
  const suffix = ref + '/' + path.split('/').map(encodeURIComponent).join('/');
  return { path, raw: rawRoot + suffix, web: webRoot + suffix };
}

async function request(url: string, signal: AbortSignal, headers?: HeadersInit) {
  const res = await fetch(url, {signal, headers, credentials:'omit', referrerPolicy:'no-referrer'});
  if ([403,429].includes(res.status)) throw new Error('GitHub 限流，请稍后重试或直接粘贴文件链接。');
  if (!res.ok) throw new Error('无法读取 org-notes，HTTP ' + res.status + '。请检查文件地址。');
  return res;
}

export async function listOrgNotes(signal: AbortSignal): Promise<string[]> {
  const res = await request(apiRoot + '/git/trees/main?recursive=1',signal);
  const {tree, truncated} = await res.json();
  if (truncated || !Array.isArray(tree)) throw new Error('目录不完整，请直接粘贴文件链接。');
  return tree.filter(item => item.type === 'blob' && /^(notes|pages)\/.+\.org$/i.test(item.path)).map(item => item.path);
}

function orgMarkdown(text: string, paths: string[], source?: string) {
  const info: Record<string,string> = {};
  const body: string[] = [];
  const wiki = new Map(paths.map(path => [path.split('/').pop()!.slice(0,-4),path]));
  let block = '';
  let properties = false;
  for (const line of text.split('\n')) {
    if (block) {
      if (line.trim().toLowerCase() === '#+end_' + block) {
        body.push('```');
        block = '';
      } else body.push(line);
      continue;
    }
    const start = line.match(/^\s*#\+begin_(src|example|export)\b\s*([\w+-]*)/i);
    if (start) {
      block = start[1].toLowerCase();
      body.push('```' + (start[2] || 'text').toLowerCase());
      continue;
    }
    if (/^\s*:PROPERTIES:\s*$/i.test(line)) properties = true;
    if (properties) {
      if (/^\s*:END:\s*$/i.test(line)) properties = false;
      continue;
    }
    const header = line.match(/^#\+([\w-]+):\s*(.*)$/);
    if (header) {
      const key = header[1].toUpperCase();
      info[key] = header[2].trim();
      if (key === 'CAPTION') body.push(header[2]);
      continue;
    }
    if (/^\s*\|[-+|: ]+\|\s*$/.test(line)) {
      body.push(line.replace(/\+/g,'|'));
      continue;
    }
    body.push(line.replace(/^(\*+)\s+/, (_, stars) => '#'.repeat(Math.min(stars.length,6)) + ' ')
      .replace(/\[\[([^\]\n]+)\](?:\[([^\]\n]*)\])?\]/g, (original, link: string, label?: string) => {
        let url = link;
        if (/^(wiki|id):/.test(link)) {
          const target = wiki.get(link.split(':')[1]);
          if (!target) return original;
          url = orgSource(target).web;
        } else if (link.startsWith('file:') && source) {
          const file = new URL(link.slice(5),source);
          if (!file.href.startsWith(rawRoot)) return original;
          url = file.href;
        }
        if (!/^(https?:\/\/|#)/i.test(url)) return original;
        const image = /\.(png|jpe?g|gif|webp|svg)$/i.test(url);
        return (image ? '!' : '') + '[' + (label || (image ? '' : link)) + '](<' + url + '>)';
      }));
  }
  if (block || properties) throw new Error('Org 代码块或属性区未闭合，请检查源文件。');
  return {info,content:body.join('\n').trim()};
}

export function parseNote(text: string, name: string, paths: string[] = [], source?: ReturnType<typeof orgSource>): ImportedNote {
  if (text.includes('\0')) throw new Error('请选择 UTF-8 编码的文本笔记。');
  let content = text.replace(/^\uFEFF/, '').replace(/\r\n?/g,'\n').trim();
  let meta: Record<string,any> = {};
  if (/\.org$/i.test(name)) {
    const result = orgMarkdown(content,paths,source?.raw);
    const info = result.info;
    content = result.content;
    meta = {title:info.TITLE, summary:info.DESCRIPTION, tags:info.FILETAGS?.split(/[:\s]+/).filter(Boolean),
      references:info.SOURCE?.match(/https?:\/\/[^\s；，。]+/g)};
  } else {
    const front = content.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
    if (front && /^\w+:/m.test(front[1])) {
      meta = parseSimpleYaml(front[1]);
      content = content.slice(front[0].length).trim();
    }
  }
  if (!content) throw new Error('笔记没有正文，请选择其他文件。');
  const prose = content.replace(/^```.*\n[\s\S]*?^```.*$/gm,'').trim();
  const summary = prose.split('\n').find(line => line.trim() && !/^(#|!|\||---)/.test(line)) || '';
  return {
    title: String(meta.title || extractMarkdownTitle(prose,name.split('/').pop()!.replace(/\.[^.]+$/,''))),
    content, summary: String(meta.summary || meta.description || summary.slice(0,180)),
    topic: ['pitfall','optimization','best_practice','memo'].includes(meta.topic) ? meta.topic : 'memo',
    tags: [...new Set<string>((meta.tags || []).map(String))],
    references: [...new Set<string>([...(source ? [source.web] : []), ...(meta.references || []).map(String)])],
  };
}

function checkSize(bytes: number) {
  if (bytes > 2 * 1024 * 1024) throw new Error('笔记超过 2 MB，请拆分后再导入。');
}

export async function readNote(input: File | string, paths: string[], signal: AbortSignal) {
  const decode = async (file: Blob) => {
    checkSize(file.size);
    const bytes = await file.arrayBuffer();
    try {
      const [a,b] = new Uint8Array(bytes,0,Math.min(2,bytes.byteLength));
      const encoding = a === 255 && b === 254 ? 'utf-16le' : a === 254 && b === 255 ? 'utf-16be' : 'utf-8';
      return new TextDecoder(encoding, {fatal:true}).decode(bytes);
    } catch {
      throw new Error('文件编码有误，请转换为 UTF-8 后重试。');
    }
  };
  if (typeof input !== 'string') {
    if (!/\.(md|markdown|org)$/i.test(input.name)) throw new Error('请选择 .md、.markdown 或 .org 文件。');
    return parseNote(await decode(input),input.name,paths);
  }
  const source = orgSource(input);
  // Some networks block raw.githubusercontent.com but allow the GitHub contents API.
  const primary = new AbortController();
  const abort = () => primary.abort();
  signal.addEventListener('abort',abort,{once:true});
  const timer = setTimeout(abort,8000);
  const readSource = async (response: Response) => {
    if (/text\/html|application\/json/i.test(response.headers.get('content-type') || '')) {
      throw new Error('GitHub 未返回 Org 原文，请检查链接或改用本地导入。');
    }
    checkSize(Number(response.headers.get('content-length')));
    return decode(await response.blob());
  };
  let text: string;
  try {
    signal.throwIfAborted();
    text = await readSource(await request(source.raw,primary.signal));
  } catch {
    signal.throwIfAborted();
    const [ref,...parts] = source.raw.slice(rawRoot.length).split('/');
    text = await readSource(await request(apiRoot + '/contents/' + parts.join('/') + '?ref=' + ref,
      signal,{Accept:'application/vnd.github.raw+json'}));
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort',abort);
  }
  signal.throwIfAborted();
  return parseNote(text,source.path,paths,source);
}
