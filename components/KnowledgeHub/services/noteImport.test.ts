import { describe, expect, it, vi } from 'vitest';
import { parseNote, orgSource, readNote } from './noteImport';
import { serializeAssetToMarkdown, extractSqlBlocksFromMarkdown } from './snippetMarkdownParser';

describe('knowledge note import', () => {
  it('imports Markdown as a new note even with SQL and a foreign asset ID', () => {
    const note = parseNote('\uFEFF---\r\nid: old\r\ntags: [SQL, JOIN]\r\n---\r\n# My guide\r\n正文\n```sql\nSELECT 1;\n```','demo.md');
    expect(note).toMatchObject({title:'My guide', summary:'正文', tags:['SQL','JOIN'],topic:'memo'});
    expect(note).not.toHaveProperty('id');
    expect(extractSqlBlocksFromMarkdown(note.content)).toEqual(['SELECT 1;']);
  });

  it('keeps frontmatter from the existing note exporter', () => {
    const original = {title:'导入测试',topic:'memo' as const,summary:'摘要',tags:['一','二'],content:'原文',references:['https://example.org']};
    const raw = serializeAssetToMarkdown({...original,type:'note',id:'a',createdAt:'',updatedAt:'',isFavorite:false});
    expect(parseNote(raw,'test.md')).toEqual(original);
  });

  it('converts org-notes structure without rewriting SQL', () => {
    const source = orgSource('notes/programming/duckdb-joins/id.org');
    const raw = [
      '#+TITLE: JOIN', '#+FILETAGS: :sql:duckdb:', '#+SOURCE: https://example.org',
      '* 教程', ':PROPERTIES:', ':ID: x', ':END:', '正文', '** 示例',
      '[[file:../../../note-assets/a.png]]', '[[wiki:ref][更多]]',
      '| A | B |','|---+---|','| 1 | 2 |',
      '#+BEGIN_SRC sql :exports code', "SELECT '[[x]]';", '#+END_SRC',
    ].join('\n');
    const note = parseNote(raw,source.path,['notes/programming/other/ref.org'],source);
    expect(note).toMatchObject({title:'JOIN',tags:['sql','duckdb'],references:[source.web,'https://example.org']});
    expect(note.content).toContain('# 教程\n正文\n## 示例');
    expect(note.content).toContain('https://raw.githubusercontent.com/lovemoganna/org-notes/main/note-assets/a.png');
    expect(note.content).toContain('[更多](<https://github.com/lovemoganna/org-notes/blob/main/notes/programming/other/ref.org>)');
    expect(note.content).toContain('|---|---|');
    expect(extractSqlBlocksFromMarkdown(note.content)).toEqual(["SELECT '[[x]]';"]);
  });

  it('accepts raw and GitHub URLs and rejects unrelated sources', () => {
    const source = orgSource('notes/a b.org');
    expect(orgSource(source.web+'#L1')).toEqual(source);
    expect(orgSource(source.raw)).toEqual(source);
    for (const path of ['notes/../../x.org','https://example.org/notes/x.org','pages/list.html']) {
      expect(()=>orgSource(path)).toThrow();
    }
  });

  it('loads GitHub raw links through the contents API when the raw host is unreachable', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response('#+TITLE: Org title\n正文'));
    vi.stubGlobal('fetch',fetch);
    try {
      const note = await readNote('https://github.com/lovemoganna/org-notes/raw/refs/heads/main/notes/a.org',[],new AbortController().signal);
      expect(note.title).toBe('Org title');
      expect(fetch.mock.calls[1][0]).toBe('https://api.github.com/repos/lovemoganna/org-notes/contents/notes/a.org?ref=main');
    } finally { vi.unstubAllGlobals(); }
  });

  it('rejects empty, malformed or oversized notes before editing', async () => {
    expect(()=>parseNote('---\ntitle: Empty\n---','empty.md')).toThrow();
    expect(()=>parseNote('#+begin_src sql\nSELECT 1;','bad.org')).toThrow();
    const file = new File([new Uint8Array(2097153)],'big.md');
    await expect(readNote(file,[],new AbortController().signal)).rejects.toThrow('2 MB');
  });
});
