import type { ImportedNote } from './noteImport';
import { extractSqlBlocksFromMarkdown } from './snippetMarkdownParser';

export const notesRoot = 'https://lovemoganna.github.io/org-notes/';
export type Lesson = { path: string; title: string; count: number };

export function wechatUrl(input: string) {
  if (!/^https:\/\/mp\.weixin\.qq\.com\//i.test(input.trim()))
    throw new Error('请填写微信公众号文章的完整 HTTPS 地址。');
  const url = new URL(input.trim());
  if (url.origin !== 'https://mp.weixin.qq.com' || url.username || url.password ||
      !(/^\/s\/[\w-]+$/.test(url.pathname) || (url.pathname === '/s' && url.searchParams.has('__biz')))) {
    throw new Error('请使用微信公众号文章链接（mp.weixin.qq.com/s/…）。');
  }
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (!['__biz','mid','idx','sn','chksm'].includes(key)) url.searchParams.delete(key);
  }
  return url.href;
}

export function lessonUrl(path: string) {
  if (!/^pages\/[^?#\\%]+\.html$/.test(path) || path.split('/').some(s => !s || s === '..' || s === '.'))
    throw new Error('无效的教程路径。');
  return new URL(path, notesRoot).href;
}

async function download(url: string, signal: AbortSignal) {
  const res = await fetch(url, { signal, credentials:'omit', referrerPolicy:'no-referrer', redirect:'error' });
  if (!res.ok) throw new Error('无法读取文章或目录，HTTP ' + res.status);
  const blob = await res.blob();
  if (blob.size > 5*1024*1024) throw new Error('网页超过 5 MB，请复制正文导入。');
  return blob.text();
}

export async function catalog(signal: AbortSignal): Promise<Lesson[]> {
  const data = JSON.parse(await download(notesRoot + 'sql-tutorials.json', signal));
  if (!Array.isArray(data) || !data.every(item => typeof item?.path === 'string' &&
      typeof item.title === 'string' && Number.isInteger(item.count) && item.count > 0 && lessonUrl(item.path)))
    throw new Error('教程目录格式有误。');
  return data;
}

// Parse in an inert template. Never mount article markup or load WeChat tracking images.
export function parseArticle(html: string, source = '', kind: 'note'|'wechat'|'paste' = 'wechat'): ImportedNote {
  if (new Blob([html]).size > 5*1024*1024) throw new Error('网页超过 5 MB，请复制正文导入。');
  const template = document.createElement('template');
  template.innerHTML = html;
  const doc = template.content;
  const note = kind === 'note';
  const root = note ? doc.querySelector('article.article-container') :
    doc.querySelector('#js_content,.rich_media_content') || (kind === 'paste' ? doc : null);
  if (!root) throw new Error('未找到正文。请在浏览器打开文章后复制正文，或导入完整网页。');
  const title = doc.querySelector(note ? 'article h1.title' : '#activity-name,.rich_media_title,h1,title')?.textContent?.trim()
    || doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim();
  const author = !note && doc.querySelector('#js_name,#js_author')?.textContent?.trim();
  root.querySelectorAll('script,style,iframe,object,svg,noscript,form,button,template,[hidden],.museum-article-meta-disclosure,.museum-article-view-toolbar,.museum-next-learning-hub,nav,.museum-org-view,#table-of-contents,.museum-page-assets,.org-museum-nav-links,.org-museum-nav-backlinks,#local-graph-container,.code-snippet__line-index,.hljs-ln-numbers,#activity-name,.rich_media_title,article h1.title').forEach(e=>e.remove());
  const blank = '\n\n';
  const text = (el: Element) => (el.textContent || '').replace(/\u00a0/g,' ').replace(/\u200b/g,'');
  function render(node: Node): string {
    if (node.nodeType === 3) return (node.textContent || '').replace(/\s+/g,' ').replace(/([\\*_\x60\[\]<>])/g,'\\$1');
    if (node.nodeType !== 1) return '';
    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    if (tag === 'pre' || el.matches('code.code-snippet__fix:not(pre code)')) {
      el.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
      const lines = Array.from(el.querySelectorAll('code.code-snippet__fix,.hljs-ln-code'));
      const code = (lines.length ? lines.map(text).join('\n') : text(el)).replace(/^\n+|\n+$/g,'');
      if (!code.trim()) return '';
      const hint = (el.getAttribute('data-lang') || el.querySelector('[data-lang]')?.getAttribute('data-lang') ||
        (el.className+' '+el.querySelector('code')?.className).match(/(?:language-|lang-|src-)([\w+-]+)/i)?.[1] || '').toLowerCase();
      const sql = /^(sql|duckdb|mysql|pgsql|postgresql|sqlite|tsql|hive)$/.test(hint) ||
        (!note && /^(text|plaintext|plain|)$/.test(hint) && /^\s*(?:--[^\n]*\n\s*)*(select|with|from|create table|insert into|explain|pragma|show|describe)\b/i.test(code));
      let length = 3;
      for (const run of code.matchAll(/\x60+/g)) length = Math.max(length,run[0].length+1);
      const fence = '\x60'.repeat(length);
      return blank + fence + (sql ? 'sql' : /^[\w+-]+$/.test(hint) ? hint : 'text') + '\n' + code + '\n' + fence + blank;
    }
    if (tag === 'img' && note) {
      const src = el.getAttribute('src');
      if (src) {
        const url = new URL(src,source);
        if (url.href.startsWith(notesRoot)) return blank+'![插图](<'+url.href+'>)'+blank;
      }
    }
    if (tag === 'table') {
      const rows = Array.from(el.querySelectorAll('tr'), row=>Array.from(row.querySelectorAll('td,th'), c=>text(c).trim().replace(/\|/g,'\\|').replace(/\s+/g,' ')));
      if (!rows[0]?.length) return '';
      rows.splice(1,0,rows[0].map(()=>'---'));
      return blank+rows.map(row=>'| '+row.join(' | ')+' |').join('\n')+blank;
    }
    const body = Array.from(node.childNodes,render).join('');
    if (/^h[1-6]$/.test(tag)) return blank+'#'.repeat(Number(tag[1]))+' '+body.trim()+blank;
    if (tag === 'li') return '\n- '+body.trim()+'\n';
    if (tag === 'a' && note && el.getAttribute('href')) {
      const url = new URL(el.getAttribute('href')!,source);
      if (url.protocol === 'https:') return '['+body.trim()+'](<'+url.href+'>)';
    }
    return /^(p|section|div|blockquote|figure|ul|ol)$/.test(tag) ? blank+body.trim()+blank : body;
  }
  const content = Array.from(root.childNodes,render).join('').trim()
    .split(/(^\x60{3,}[^\n]*\n[\s\S]*?^\x60{3,}$)/gm)
    .map((s,i)=>i%2 ? s : s.replace(/\n[ \t\n]*\n/g,blank)).join('');
  if (!content || /环境异常|访问过于频繁|完成验证后即可继续访问/.test(content.slice(0,90)))
    throw new Error('没有可导入的正文，请复制文章内容重试。');
  const sqlCount = extractSqlBlocksFromMarkdown(content).length;
  return {title:title || content.split('\n')[0].slice(0,80), content, topic:'memo',
    summary:[author,sqlCount && sqlCount+' 段 SQL'].filter(Boolean).join(' · '),
    tags:[note?'org-notes':'微信公众号',...(sqlCount?['SQL']:[])], references:source?[source]:[]};
}

export async function fetchLesson(lesson: Lesson, signal: AbortSignal) {
  const url = lessonUrl(lesson.path);
  const note = parseArticle(await download(url,signal),url,'note');
  if (extractSqlBlocksFromMarkdown(note.content).length !== lesson.count)
    throw new Error('SQL 段数与目录不符，请刷新后重试。');
  return note;
}

export async function fetchWechat(url: string, signal: AbortSignal) {
  const source = wechatUrl(url);
  return parseArticle(await download(source,signal),source);
}
