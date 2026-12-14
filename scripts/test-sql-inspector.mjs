import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/inspector';
const base = process.env.SQL_DEBUGGER_BASE_URL || 'http://127.0.0.1:5197/DuckDB_Editor_Pro/';
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://fonts.loli.net/**',r=>r.abort()); await page.goto(base, { waitUntil: 'commit' });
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
  const grid=page.locator('.result-data-grid')
  const run=async(sql,marker)=>{await write(sql);await editor.press('Control+Enter');await grid.getByTitle(marker,{exact:true}).waitFor()}
  const show=async()=>{if(await page.getByTitle('展开检查器',{exact:true}).isVisible())await page.getByTitle('展开检查器',{exact:true}).click();await page.getByText('常用操作',{exact:true}).waitFor()}
  const btn=name=>page.getByRole('button',{name,exact:true})
  await show()
  await btn('分布').click()
  await btn('高频值下一页').click()
  await btn('筛选等于 50').waitFor()
  assert.equal(await page.getByRole('button',{name:/^筛选等于 /}).count(),50)
  await btn('概览').click()
  const metrics=()=>page.getByText('常用操作',{exact:true}).evaluate(n=>n.parentElement.parentElement.innerText.slice(0,340))
  await run("SELECT i AS sample_count, i*0.000001::DECIMAL(10,6) AS tiny, 'a' AS tag FROM (VALUES(1),(2),(NULL)) t(i)",'sample_count')
  await show()
  assert.match(await metrics(), /平均值\s*1\.5[\s\S]*中位数\s*1\.5/)
  assert.match(await metrics(), /33\.33%/)
  await shot('integer')
  await grid.locator('tbody tr').first().locator('td').nth(2).click()
  await page.waitForTimeout(350)
  assert.match(await metrics(), /0\.0000015/)
  await shot('tiny')
  await run("SELECT * FROM (VALUES ('z'),('a'),('m'),('constructor'),('__proto__')) t(\"order key\")",'order key')
  await show()
  assert.match(await metrics(), /非空唯一值\s*5/)
  assert.doesNotMatch(await metrics(),/native code/)
  await shot('label')
  await write('SELECT 999 AS draft_value')
  await page.waitForTimeout(500)
  assert.ok(await btn('排序 (降序)').isDisabled())
  assert.equal(await editor.innerText(),'SELECT 999 AS draft_value')
  await shot('stale')
  await run("SELECT * FROM (VALUES ('z'),('a'),('a')) t(\"group \"\"id\")",'group "id')
  await show()
  await btn('按此列分组').click()
  await grid.getByTitle('count',{exact:true}).waitFor({timeout:10000})
  assert.match(await grid.innerText(),/a\s+2/)
  await btn('运行列汇总').click()
  await grid.getByTitle('column_name',{exact:true}).waitFor()
  assert.match(await grid.innerText(),/group "id/)
  await shot('full')
  await run("SELECT * FROM (VALUES ('O''Brien'),('other'),(NULL)) t(author)",'author')
  await show()
  await btn('筛选此列').click()
  await btn("筛选等于 O'Brien").click()
  await page.waitForFunction(()=>document.querySelector('.cm-content')?.textContent.includes('WHERE'))
  await grid.getByTitle('author',{exact:true}).waitFor()
  await page.waitForFunction(()=>document.querySelectorAll('.result-data-grid tbody tr').length===1)
  assert.match(await grid.innerText(), /O'Brien/)
  await btn('概览').click()
  await run("SELECT i AS sample_id, 'SCAN' AS event_type FROM range(10001) t(i)",'sample_id')
  for (const width of [1440,1280,768,360]) {
    await page.setViewportSize({width,height:width===360?740:900})
    await page.waitForTimeout(350)
    await show()
    const sort = btn('排序 (降序)')
    await sort.focus()
    await sort.scrollIntoViewIfNeeded()
    assert.ok(await sort.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return r.left>=0 && r.right<=innerWidth && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    }))
    await shot('inspector-'+width)
    const trigger = btn('切换列')
    await trigger.click()
    const option = page.locator('button[title="event_type"][aria-current], button[title="event_type"] span.truncate').last()
    const rect = await option.boundingBox()
    assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= width)
    await page.keyboard.press('Escape')
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
    assert.ok(await trigger.evaluate(el => el === document.activeElement))
    if (width === 360) {
      await trigger.click()
      await option.click()
      await btn('分布').click()
      await btn('筛选等于 SCAN').waitFor()
    }
    console.log(width,'inspector visible')
    if(await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape')
  }
  assert.deepEqual(errors,[])
}finally{await browser.close()}

