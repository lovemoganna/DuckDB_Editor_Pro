import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/sorting';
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
  const query = 'SELECT team, score, 1 AS field1, 2 AS field2, 3 AS field3, 4 AS field4, 5 AS field5, 6 AS field6, 7 AS field7, 8 AS field8, 9 AS field9, 10 AS field10, 11 AS field11, 12 AS field12, 13 AS field13 FROM (VALUES (2,42),(1,55),(2,11),(1,12)) t(team,score)';
  await write(query);
  await editor.press('Control+Enter');
  const cell = page.getByRole('cell', { name: '42', exact: true }).first();
  await cell.waitFor();
  await page.getByRole('tab', { name: /查询 2/, selected: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const shot = name => page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled', caret: 'hide' });
  const grid=page.locator('.result-data-grid')
  const rows=()=>grid.locator('tbody tr').evaluateAll(rs=>rs.map(r=>r.cells[1].innerText+':'+r.cells[2].innerText))
  const sort=page.getByTitle(/排序 — 多字段/)
  const header=grid.getByRole('button',{name:/^排序 team (?:\d+ )?INTEGER$/})
  const panel=page.getByRole('dialog',{name:'排序规则'})
  const hit=async locator=>locator.evaluate(n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})
  await page.setViewportSize({width:360,height:740})
  await page.waitForTimeout(350)
  await header.press('Enter')
  assert.equal(await page.getByRole('dialog',{name:'检查器'}).count(),0)
  await shot('header-mobile')
  await grid.locator('tbody tr').first().getByText('55',{exact:true}).click()
  const inspector=page.getByRole('dialog',{name:'检查器'})
  await inspector.waitFor()
  await page.keyboard.press('Escape')
  await inspector.waitFor({state:'hidden'})
  await page.setViewportSize({width:1440,height:900})
  await page.waitForTimeout(350)
  await sort.click()
  const flip=panel.getByRole('button',{name:/team 升序/})
  await flip.click()
  assert.deepEqual(await rows(),['2:42','2:11','1:55','1:12'])
  await panel.getByText('+ score',{exact:true}).click()
  assert.deepEqual(await rows(),['2:11','2:42','1:12','1:55'])
  assert.equal(await grid.getByRole('columnheader').nth(1).getAttribute('aria-sort'),'descending')
  assert.equal(await panel.getByText('+ field13',{exact:true}).count(),1)
  for(const width of [1440,1280,768,360]){
    await page.setViewportSize({width,height:width===768?420:width===360?740:900})
    await page.waitForTimeout(350)
    await shot('sort-'+width)
    assert.ok(await hit(panel.getByRole('button',{name:'关闭排序规则'})),'close '+width)
    assert.ok(await hit(panel.getByTitle('清除所有排序规则')),'clear '+width)
    assert.ok(await panel.evaluate(n=>n.scrollWidth===n.clientWidth))
  }
  await panel.getByText('+ field13',{exact:true}).click()
  await panel.getByRole('button',{name:'移除 field13 排序'}).click()
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  assert.ok(await sort.evaluate(n=>n===document.activeElement))
  await page.setViewportSize({width:1440,height:900})
  await sort.click()
  await panel.getByTitle('清除所有排序规则').click()
  await page.keyboard.press('Escape')
  assert.deepEqual(await rows(),['2:42','1:55','2:11','1:12'])
  await write("SELECT i::DECIMAL(8,2) AS cost FROM (VALUES (2),(10),(-2),(-12),(NULL)) t(i)")
  await editor.press('Control+Enter')
  await grid.getByRole('button',{name:'排序 cost'}).press('Space')
  const values=()=>grid.locator('tbody tr').evaluateAll(rs=>rs.map(r=>r.cells[1].innerText))
  assert.deepEqual(await values(),['-12.00','-2.00','2.00','10.00','NULL'])
  await shot('numbers')
  await grid.getByRole('button',{name:'排序 cost'}).press('Enter')
  assert.deepEqual(await values(),['10.00','2.00','-2.00','-12.00','NULL'])
  await page.getByTitle('全屏浏览结果集').click()
  await sort.click()
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  assert.ok(await page.getByTitle('退出全屏 (ESC)').isVisible())
  await page.keyboard.press('Escape')
  await page.getByTitle('全屏浏览结果集').waitFor()
  console.log('PASS exact numeric, nulls, multi-sort, clear, keyboard and fullscreen')
  const tab=page.getByRole('tab',{name:/查询 2/})
  await tab.dblclick()
  const edit=page.getByLabel('重命名查询标签')
  await edit.fill('项目进度_very_long_query_'.repeat(6))
  await edit.press('Enter')
  await page.setViewportSize({width:360,height:740})
  await page.waitForTimeout(400)
  const more=page.getByLabel('标签选项',{exact:true}).last()
  await more.click()
  const menu=page.getByRole('menu',{name:'标签页操作'})
  await menu.waitFor()
  await page.waitForTimeout(250)
  const items=menu.getByRole('menuitem')
  assert.ok(await items.first().evaluate(n=>n===document.activeElement))
  await page.keyboard.press('End')
  assert.ok(await items.last().evaluate(n=>n===document.activeElement))
  await page.keyboard.press('ArrowDown')
  assert.ok(await items.first().evaluate(n=>n===document.activeElement))
  await shot('tab')
  for (const width of [360,768,1280,1440]) {
    await page.setViewportSize({width,height:width===768?360:740})
    await page.waitForTimeout(300)
    const r=await menu.boundingBox()
    assert.ok(r.x>=0 && r.x+r.width<=width && r.y+r.height<=page.viewportSize().height)
    assert.ok(await hit(items.first()))
  }
  await page.keyboard.press('Escape')
  assert.ok(await more.evaluate(n=>n===document.activeElement))
  assert.deepEqual(errors,[])
  console.log('PASS long query tab, keyboard menu, responsive positioning')
}finally{await browser.close()}


