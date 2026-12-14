import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/group-export';
const base = process.env.SQL_DEBUGGER_BASE_URL || 'http://127.0.0.1:5197/DuckDB_Editor_Pro/';
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://fonts.loli.net/**',r=>r.abort());
  await page.goto(base, { waitUntil: 'commit' });
  await page.getByRole('button', { name: '新建查询', exact: true }).first().click({ timeout: 90000 });
  const editor = page.getByRole('textbox', { name: 'SQL 查询编辑器' });
  const write = async sql => {
    await editor.press('Control+a');
    await page.keyboard.insertText(sql);
    await page.waitForFunction(sql => document.querySelector('.cm-content')?.textContent === sql, sql);
  };
  // Intentionally type at the earliest opportunity, before waiting for the new tab.
  const query = 'SELECT i AS answer, NULL AS missing FROM range(250) t(i)';
  await write(query);
  await editor.press('Control+Enter');
  const cell = page.getByRole('cell', { name: '42', exact: true }).first();
  await cell.waitFor();
  await page.getByRole('tab', { name: /查询 2/, selected: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const shot = name => page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled', caret: 'hide' });
  const btn=name=>page.getByRole('button',{name,exact:true})
  const stages=page.getByRole('combobox',{name:'执行阶段',exact:true})
  await stages.selectOption('')
  await page.waitForTimeout(350)
  const dialog=page.getByRole('dialog',{name:'导出数据'})
  await btn('导出').click()
  assert.ok(await btn('导出 CSV').isEnabled())
  await shot('available')
  assert.ok(await btn('Parquet').isVisible())
  await btn('Parquet').click()
  const file=page.waitForEvent('download',{timeout:12000})
  await btn('导出 PARQUET').click()
  await (await file).saveAs(out+'/actual.parquet')
  await dialog.waitFor({state:'hidden'})
  await write("SELECT 999 AS edited_value")
  await page.waitForTimeout(450)
  await btn('导出').click()
  await shot('stale')
  assert.ok(await btn('Parquet（暂不可用）').isDisabled())
  await btn('JSON').click()
  const json=page.waitForEvent('download')
  await btn('导出 JSON').click()
  await (await json).saveAs(out+'/cached.json')
  assert.deepEqual(JSON.parse(await readFile(out+'/cached.json','utf8')),Array.from({length:250},(_,answer)=>({answer,missing:null})))
  const bytes=await readFile(out+'/actual.parquet')
  assert.equal(bytes.subarray(0,4).toString(),'PAR1')
  assert.equal(bytes.subarray(-4).toString(),'PAR1')
  console.log('PASS Parquet, stale draft protection, cached JSON')
  const grid=page.locator('.result-data-grid')
  const run=async(sql,marker)=>{await write(sql);await editor.press('Control+Enter');await grid.getByTitle(marker,{exact:true}).waitFor()}
  await run("SELECT area, amount, n, {'tag':area} AS data, [n,NULL] AS items FROM (VALUES ('west','ok',-20),('east','no',11),('west','ok',-7)) t(area,amount,n)",'area')
  const hit=el=>el.evaluate(n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})
  for(const width of [360,768,1280,1440]){
    await page.setViewportSize({width,height:width===360?740:900})
    await page.waitForTimeout(350)
    await btn('导出').click()
    await dialog.waitFor()
    assert.ok(await btn('Parquet（暂不可用）').isDisabled())
    assert.equal(await btn('CSV').getAttribute('aria-pressed'),'true')
    assert.ok(await hit(btn('导出 CSV')))
    await shot(width+'-export')
    if(width===1440){
      const dl=page.waitForEvent('download')
      await btn('导出 CSV').click()
      await (await dl).saveAs(out+'/export.csv')
    }else await page.keyboard.press('Escape')
    await btn('分组').click()
    const group=page.getByRole('dialog',{name:'分组聚合操作'})
    const metric=group.getByLabel('聚合列 1',{exact:true})
    await metric.waitFor()
    assert.equal(await metric.inputValue(),'n')
    await metric.selectOption('amount')
    assert.equal(await group.getByRole('tab',{name:'SUM'}).count(),0)
    assert.equal(await group.getByRole('tab',{name:'COUNT'}).getAttribute('aria-selected'),'true')
    await metric.selectOption('n')
    await group.getByRole('tab',{name:'SUM'}).click()
    const alias=group.getByLabel('指标别名 1')
    await alias.fill('AREA')
    assert.ok(await btn('应用').isDisabled())
    await alias.fill('净值')
    await btn('添加指标').click()
    await group.getByLabel('指标别名 2').fill('净值')
    assert.ok(await btn('应用').isDisabled())
    await group.getByLabel('删除指标 2').click()
    assert.ok(await btn('应用').isEnabled())
    assert.ok(await hit(btn('应用')))
    assert.ok(await group.evaluate(n=>n.scrollWidth===n.clientWidth))
    await shot(width+'-group')
    if(width!==1440) await page.keyboard.press('Escape')
  }
  await btn('应用').click()
  await grid.getByTitle('净值',{exact:true}).waitFor()
  const rows=await grid.locator('tbody tr').evaluateAll(rs=>rs.map(r=>[r.cells[1].innerText,r.cells[2].innerText]))
  assert.deepEqual(Object.fromEntries(rows),{west:'-27',east:'11'})
  await shot('applied')
  const csv=await readFile(out+'/export.csv','utf8')
  assert.ok(csv.includes('"west","ok","-20","{""tag"":""west""}","[-20,null]"'))
  console.log('PASS typed grouping, text COUNT, custom alias, duplicates, four widths, CSV')
  await run("SELECT label, amount FROM (VALUES ('west','ok'),('east','no')) t(label,amount)",'label')
  await btn('分组').press('Control+Shift+G')
  await page.getByRole('dialog',{name:'分组聚合操作'}).waitFor()
  await shot('text-only')
  assert.equal(await page.getByRole('tab',{name:'COUNT',exact:true}).getAttribute('aria-selected'),'true')
  await btn('应用').click()
  await grid.getByTitle('amount_count',{exact:true}).waitFor()
  console.log('PASS keyboard group shortcut on text-only schema')
  assert.deepEqual(errors,[])
}finally{await browser.close()}


