import {chromium} from 'playwright';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const b=await chromium.launch({args:['--no-proxy-server']});
const p=await b.newPage({viewport:{width:1440,height:900}});
const dir='output/playwright/notes-'+(process.argv[2]?'live':'local')+'/';
fs.mkdirSync(dir,{recursive:true});
const shot=name=>p.screenshot({path:dir+name+'.png'});
const btn=name=>p.getByRole('button',{name,exact:true});
const create=()=>p.getByTitle('新建知识笔记',{exact:true}).first().click();
const field=name=>p.getByRole('textbox',{name,exact:true});
const enter=async()=>{
 await p.goto(process.argv[2]||'http://127.0.0.1:5197/DuckDB_Editor_Pro/',{waitUntil:'commit'});
 await p.getByLabel('切换功能领域').selectOption('knowledge',{timeout:90000});
 await p.getByTitle('新建知识笔记',{exact:true}).first().waitFor({timeout:60000});
};
p.on('pageerror',e=>console.log('ERROR',e.message));
p.on('response',r=>{if(r.url().includes('org-notes')) console.log(r.status(),r.url().slice(0,95))});
try {
 // Keep test assets inside the isolated browser profile, including on a dev server.
 await p.route('**/api/snippets',route=>route.request().method()==='POST'
   ? route.fulfill({status:200,json:{ok:true}}) : route.continue());
 await enter();
 const picker=p.waitForEvent('filechooser');
 await btn('导入 .md / .org').click();
 await (await picker).setFiles([
   {name:'first.ORG',mimeType:'text/plain',buffer:Buffer.from('#+TITLE: Org 批量导入\n* 结果\n批量正文')},
   {name:'broken.org',mimeType:'text/plain',buffer:Buffer.from('#+begin_src sql\nSELECT 1;')},
 ]);
 await p.getByText(/失败 1 个文件。broken.org/).first().waitFor();
 await p.getByText('Org 批量导入',{exact:true}).first().waitFor();
 await shot('batch');
 console.log('PASS mixed batch retains the valid Org file and identifies the bad file');
 await create();
 const local=async text=>p.locator('input[accept=".md,.markdown,.org"]').setInputFiles({name:'example.md',mimeType:'text/markdown',buffer:Buffer.from(text)});
 await local(' ');
 await p.getByRole('alert').filter({hasText:'没有正文'}).waitFor();
 await local('---\ntags: [DuckDB, 分析]\n---\n# 本地导入测试 ABC\n正文内容\n```sql\nSELECT 9;\n```');
 await p.getByText(/已载入「本地导入测试/).waitFor();
 assert.equal(await field('笔记标题').inputValue(),'本地导入测试 ABC');
 await local('# 其他内容');
 await btn('保留原稿').click();
 assert.equal(await field('笔记标题').inputValue(),'本地导入测试 ABC');
 await btn('预览 Markdown').click();await shot('markdown');
 await btn('保存知识资产').click();
 await btn('保存知识资产').waitFor({state:'hidden'});
 await p.getByText('本地导入测试 ABC',{exact:true}).first().waitFor();
 console.log('PASS Markdown');
 await create();
 await btn('远程 org-notes').click();
 await field('搜索远程笔记').fill('duckdb joins');
 const item=p.getByRole('button',{name:/duckdb-joins/}).first();
 await item.waitFor();await shot('tree');await item.click();
 await p.getByText(/已载入「DuckDB SQL/).waitFor();
 const sql=await field('笔记正文').inputValue();
 assert(sql.includes('```sql')&&sql.includes('note-assets')&&sql.includes('常规关联'));
 await shot('org');
 await p.setViewportSize({width:390,height:844});await shot('mobile');
 const saveBox=await btn('保存知识资产').boundingBox();
 assert(saveBox && saveBox.y+saveBox.height<=844);
 await btn('预览 Markdown').click();
 await p.getByRole('heading',{name:/常规关联/}).first().waitFor();
 await shot('mobile-preview');
 await p.setViewportSize({width:1440,height:900});
 await btn('保存知识资产').click();await btn('保存知识资产').waitFor({state:'hidden'});
 await enter();
 const saved=await p.evaluate(async()=>new Promise((resolve,reject)=>{
 const req=indexedDB.open('duckdb_knowledge_hub');
 req.onsuccess=()=>{const all=req.result.transaction('assets').objectStore('assets').getAll();
 all.onsuccess=()=>resolve(all.result.filter(x=>x.title==='Org 批量导入'||x.title==='本地导入测试 ABC'||x.title?.includes('JOIN · 横向关联')).map(x=>[x.title,x.tags,x.references?.[0]]));all.onerror=reject};
 }));
 console.log(saved);assert.equal(saved.length,3);
 await p.route('**/git/trees/main?recursive=1',route=>route.fulfill({status:403,headers:{'access-control-allow-origin':'*'}}));
 await p.route('https://raw.githubusercontent.com/**/*.org',route=>route.abort());
 await create();await btn('远程 org-notes').click();
 await p.getByText(/上次读取的目录/).waitFor();
 await item.waitFor();
 const fallback=p.waitForResponse(r=>r.url().includes('/contents/notes/programming/duckdb-joins/') && r.ok());
 await field('搜索远程笔记').fill('https://github.com/lovemoganna/org-notes/blob/main/notes/programming/duckdb-joins/f51fd02d-a7c2-57a2-a6a4-d1a6862cde9d.org');
 await btn('解析').click();await p.getByText(/已载入「DuckDB SQL/).waitFor();
 await fallback;
 await p.locator('input[accept=".md,.markdown,.org"]').setInputFiles({
   name:'draft.org', mimeType:'text/plain', buffer:Buffer.from('#+TITLE: 替换演示\n正文','utf8'),
 });
 await btn('确认替换').click();
 assert.equal(await field('笔记标题').inputValue(),'替换演示');
 console.log('PASS remote catalog, direct URL and reload');
} catch(error) {
 await shot('failure');fs.writeFileSync(dir+'failure.txt',await p.locator('body').ariaSnapshot());throw error;
} finally {await b.close()}
