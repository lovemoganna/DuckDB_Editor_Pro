import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/cell-actions';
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
  const query = 'SELECT i AS answer, NULL AS missing FROM range(250) t(i)';
  await write(query);
  await editor.press('Control+Enter');
  await page.locator('.result-data-grid').getByTitle('answer',{exact:true}).waitFor();
  await page.getByRole('tab', { name: /查询 2/, selected: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const shot = name => page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled', caret: 'hide' });
  const grid = page.locator('.result-data-grid');
  const menu = page.getByRole('group',{name:'单元格操作'});
  const rows = grid.locator('tbody tr');
  const first = rows.first().locator('td').nth(1);
  const focused = node => node.evaluate(n => n === document.activeElement);
  const assertHit = async target => {
    assert.ok(await target.evaluate(n => {
      const r = n.getBoundingClientRect();
      return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }));
  };
  await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:new URL(base).origin});
  await page.getByTitle('全屏浏览结果集').click();
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  assert.ok(await focused(rows.nth(1).locator('td').nth(2)));
  await page.keyboard.press('Shift+F10');
  await menu.waitFor();
  await page.keyboard.press('End');
  assert.ok(await focused(menu.getByRole('button',{name:'复制列名'})));
  await page.keyboard.press('Escape');
  assert.ok(await page.getByTitle('退出全屏 (ESC)').isVisible());
  assert.ok(await focused(rows.nth(1).locator('td').nth(2)));
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+F10');
  await menu.getByText('复制单元格值').click();
  await page.waitForFunction(async () => await navigator.clipboard.readText() === '1');
  await page.keyboard.press('Escape');
  await page.getByTitle('全屏浏览结果集').waitFor();
  console.log('PASS keyboard navigation, copy and layered Escape');
  const run = async (sql,marker) => {
    await write(sql);
    await editor.press('Control+Enter');
    await grid.getByTitle(marker,{exact:true}).waitFor();
  };
  await run("SELECT i AS id, {'code':'test','details':range(22)} AS info, i::DECIMAL(8,2) AS cost FROM (VALUES (10),(20),(NULL),(42)) t(i)",'info');
  const trigger = page.getByRole('button',{name:'筛选',exact:true});
  const dialog = page.getByRole('dialog',{name:'条件筛选'});
  const apply = dialog.getByRole('button',{name:'应用筛选'});
  for (const width of [360,768,1280,1440]) {
    await page.setViewportSize({width,height:width===360?740:900});
    await page.waitForTimeout(350);
    await first.click({button:'right'});
    await menu.waitFor();
    await assertHit(menu.getByText('复制列名'));
    await shot(width+'-menu');
    await page.keyboard.press('Escape');
    await trigger.click();
    await dialog.getByText('+ id',{exact:true}).click();
    await dialog.getByLabel('条件 1 的运算符').selectOption('between');
    await dialog.getByPlaceholder('起始值').fill('10');
    assert.ok(await apply.isDisabled());
    assert.ok(await dialog.getByText(/请填写结束值/).isVisible());
    await shot(width+'-between');
    await dialog.getByPlaceholder('结束值').fill('20');
    await dialog.getByText('+ cost',{exact:true}).click();
    assert.ok(await apply.isDisabled());
    await dialog.getByPlaceholder('输入值...').fill('10');
    assert.ok(await apply.isEnabled());
    assert.equal(await rows.count(),4);
    assert.ok(await dialog.evaluate(n=>n.scrollWidth===n.clientWidth));
    assert.ok(await dialog.getByRole('combobox').evaluateAll(nodes =>
      nodes.every(node => node.clientWidth >= 70)), 'Column and operator must remain readable');
    await assertHit(apply);
    await assertHit(dialog.getByRole('button',{name:'删除条件 2'}));
    await shot(width+'-complete');
    if(width!==1440) await page.keyboard.press('Escape');
  }
  await apply.click();
  await page.getByRole('tab',{name:/筛选查询/,selected:true}).waitFor();
  await grid.getByTitle('info',{exact:true}).waitFor();
  assert.equal(await rows.count(),1);
  assert.equal(await first.innerText(),'10');
  console.log('PASS 4 widths, incomplete ranges, mixed rules and exact decimal filtering');
  for (const [name,expr] of [
    ['details',"{'name':'O''Brien','code':i}"],
    ['prices','[i::DECIMAL(8,2),NULL]'],
    ['flags',"MAP(['ready'],[i=1])"],
  ]) {
    await run(`SELECT ${expr} AS ${name}, i AS ref FROM (VALUES(1),(2)) t(i)`,name);
    await first.click({button:'right'});
    await menu.getByRole('button',{name:/^筛选 =/}).click();
    await page.getByRole('tab',{name:new RegExp('筛选 '+name),selected:true}).waitFor();
    await grid.getByTitle(name,{exact:true}).waitFor();
    assert.equal(await rows.count(),1);
    assert.equal(await rows.first().locator('td').nth(2).innerText(),'1');
    await shot(name);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS nested STRUCT, LIST and MAP predicates');
} finally { await browser.close(); }


