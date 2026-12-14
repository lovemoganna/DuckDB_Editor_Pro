import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/result-cells';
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
  const run=async(sql,marker)=>{await write(sql);await editor.press('Control+Enter');await grid.getByTitle(marker,{exact:true}).waitFor({timeout:12000})}
  await page.context().grantPermissions(['clipboard-read','clipboard-write'], {origin:new URL(base).origin})
  const payload = '{"id":9007199254740993,"price":1.2300,"k":"first","k":"last"}'
  const rich = "SELECT i AS idx, CASE i WHEN 1 THEN '"+payload+"' ELSE '{\"seq\":2}' END AS payload, 'PROJECTION' AS category, '[internal]' AS team, DATE '2025-04-01' AS day, TIMESTAMP '2025-04-01 11:23:45' AS event_time FROM range(1,3) t(i)"
  await run(rich,'payload')
  const rows = grid.locator('tbody tr')
  const target = rows.first().locator('td').nth(2)
  await target.getByRole('button',{name:'展开'}).click()
  const full = await target.locator('[tabindex="0"]').innerText()
  assert.match(full, /9007199254740993/)
  assert.match(full, /1\.2300/)
  assert.match(full, /"first"[\s\S]*"last"/)
  assert.equal(await rows.first().locator('td').nth(3).innerText(), 'PROJECTION')
  assert.equal(await rows.first().locator('td').nth(4).innerText(), '[internal]')
  await target.getByTitle('复制全文').click()
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),payload)
  await shot('expanded')
  await grid.getByRole('button',{name:'排序 idx'}).click()
  await grid.getByRole('button',{name:'排序 idx'}).click()
  assert.equal(await target.locator('[aria-expanded]').getAttribute('aria-expanded'), 'false')
  assert.equal(await rows.nth(1).locator('td').nth(2).locator('[aria-expanded]').getAttribute('aria-expanded'), 'true')
  await shot('sorted')
  const search = page.getByRole('textbox',{name:'过滤当前结果'})
  await search.fill('11:23:45')
  assert.equal(await grid.getByText('2025-04-01 11:23:45', {exact:true}).count(), 2)
  console.log('PASS exact JSON, copy, sort identity, ordinary text and timestamp search')
  await shot('time')
  await search.fill('')
  await run("SELECT i AS sequence_num, 'raw' AS category, i+1 AS data FROM range(200) t(i)",'sequence_num')
  const drag = async (column, button, dx) => {
    const handle = grid.getByRole('separator', {name:'调整 '+column+' 列宽'})
    const b = await handle.boundingBox()
    const before = Number(await handle.getAttribute('aria-valuenow'))
    await page.mouse.move(b.x+4,b.y+12)
    await page.mouse.down({button})
    await page.mouse.move(b.x+4+dx,b.y+12,{steps:4})
    await page.mouse.up({button})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const delta = button === 'left' ? dx : 0
    const after = await handle.boundingBox({timeout:3000})
    assert.ok(Math.abs(after.x-b.x-delta)<1, 'dragged boundary must follow pointer')
    assert.equal(Number(await handle.getAttribute('aria-valuenow')), before+delta)
    console.log(column,button,b.x,after.x)
  }
  const first = grid.getByRole('separator',{name:'调整 sequence_num 列宽'})
  const original = await first.getAttribute('aria-valuenow')
  await drag('sequence_num','right',60)
  await drag('sequence_num','left',60)
  await first.press('Shift+ArrowLeft')
  assert.equal(Number(await first.getAttribute('aria-valuenow')), Number(original)+59)
  await first.press('Enter')
  assert.equal(await first.getAttribute('aria-valuenow'),original)
  await page.getByTitle(/当前: 智能紧凑/).click()
  await page.waitForFunction(()=>document.querySelector('.result-data-grid table')?.clientWidth >= document.querySelector('[data-testid=result-content-area]')?.clientWidth - 1)
  await drag('sequence_num','left',60)
  await first.dblclick()
  await drag('category','left',60)
  await shot('fill')
  await run("SELECT 'ok' AS explain_note",'explain_note')
  await grid.getByText('ok',{exact:true}).waitFor()
  await write('EXPLAIN SELECT 42 AS x')
  await editor.press('Control+Enter')
  await page.locator('[data-sql-results]').getByText('DUMMY_SCAN',{exact:true}).first().waitFor({timeout:12000})
  await shot('plan')
  assert.deepEqual(errors,[])
  console.log('PASS column resize, reset and EXPLAIN')
} finally {
  await browser.close()
}

