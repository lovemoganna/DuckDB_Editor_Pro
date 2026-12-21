// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { lessonUrl, parseArticle, wechatUrl } from './articleImport';
import { extractSqlBlocksFromMarkdown } from './snippetMarkdownParser';

it('keeps one SQL block per WeChat pre and preserves line breaks',()=>{
  const url = wechatUrl('https://mp.weixin.qq.com/s/7xPIEM2_yEgfVsr6_oWmSg?utm_source=chatgpt.com');
  expect(url).toBe('https://mp.weixin.qq.com/s/7xPIEM2_yEgfVsr6_oWmSg');
  const note = parseArticle('<h1 id="activity-name">窗口计算</h1><span id="js_name">作者</span><div id="js_content"><p>练习</p><script>alert(1)</script><pre data-lang="sql"><code class="code-snippet__fix">SELECT 1</code><code class="code-snippet__fix">WHERE 1 &lt; 2;</code></pre><pre><code>SELECT<br>  2;</code></pre><pre data-lang="python">print(2)</pre></div>',url);
  expect(note.title).toBe('窗口计算');
  expect(note.summary).toContain('作者');
  expect(note.references).toEqual([url]);
  expect(note.content).not.toContain('alert');
  expect(extractSqlBlocksFromMarkdown(note.content)).toEqual(['SELECT 1\nWHERE 1 < 2;','SELECT\n  2;']);
});
it('never treats SQL quoted in a Markdown example as a runnable lesson',()=>{
  const html = '<article class="article-container"><pre class="src src-markdown">\x60\x60\x60sql\nSELECT 0;\n\x60\x60\x60</pre><pre class="src src-duckdb">SELECT 1;</pre></article>';
  const note = parseArticle(html,lessonUrl('pages/nested.html'),'note');
  expect(extractSqlBlocksFromMarkdown(note.content)).toEqual(['SELECT 1;']);
});

it('rejects challenges and foreign destinations',()=>{
  expect(()=>parseArticle('<title>环境异常</title>')).toThrow();
  expect(()=>wechatUrl('https://mp.weixin.qq.com.example.org/s/test')).toThrow();
  expect(()=>lessonUrl('pages/../../index.html')).toThrow();
  expect(()=>lessonUrl('pages/%2e%2e/index.html')).toThrow();
});
it('imports only the published article and excludes duplicated Org and navigation',()=>{
  const note = parseArticle('<article class="article-container"><h1 class="title">SQL</h1><section hidden>hidden</section><h2>练习</h2><pre class="src src-sql"><code>SELECT 42;</code></pre><div class="org-museum-nav-links">links</div></article>', lessonUrl('pages/example.html'),'note');
  expect(note.content).toContain('## 练习');
  expect(note.content).not.toMatch(/hidden|links/);
  expect(extractSqlBlocksFromMarkdown(note.content)).toEqual(['SELECT 42;']);
});
