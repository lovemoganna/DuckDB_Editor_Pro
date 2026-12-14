import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/desktop';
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
  const show=async()=>{if(await page.getByTitle('展开检查器',{exact:true}).isVisible())await page.getByTitle('展开检查器',{exact:true}).click();await page.getByText('常用操作',{exact:true}).waitFor()}
  const btn=name=>page.getByRole('button',{name,exact:true})
  await show()
  const left = page.locator('#sql-workspace-data-panel')
  const right = page.locator('#sql-workspace-inspector-panel')
  const measure = async () => [await left.boundingBox(),await right.boundingBox()].map(r=>Math.round(r.width))
  const search=page.getByRole('textbox',{name:'过滤当前结果'})
  const metrics=async()=>page.locator('[data-sql-results]').evaluate(root=>{
    const v=root.querySelector('[data-testid=result-content-area]').getBoundingClientRect()
    return [root.firstElementChild.offsetHeight,v.height,[...root.querySelectorAll('tbody tr')].filter(row=>row.getBoundingClientRect().bottom<=v.bottom).length]
  })
  for(const width of [1440,1280]){
    await page.setViewportSize({width,height:900})
    await page.waitForTimeout(400)
    const [header, height, rows] = await metrics()
    console.log(width, {header, height, rows})
    assert.ok(rows >= (width === 1440 ? 4 : 3))
    assert.ok(await search.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await shot('desktop-'+width)
  }
  const separator = name => page.getByRole('separator', {name})
  const source = separator('调整数据源宽度')
  const inspector = separator('调整检查器宽度')
  const initial = await measure()
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const drag = async (target, delta, button = 'left') => {
    const box = await target.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + 140
    await page.mouse.move(x, y)
    await page.mouse.down({button})
    await page.mouse.move(x + delta, y, {steps: 6})
    await page.mouse.up({button})
    await settle()
  }
  await drag(inspector, 94, 'right')
  assert.deepEqual(await measure(), initial)
  await drag(inspector, 60)
  assert.equal((await measure())[1], initial[1] - 60)
  await inspector.press('ArrowLeft')
  assert.equal((await measure())[1], initial[1] - 44)
  await inspector.press('Enter')
  await source.press('Home')
  assert.equal((await measure())[0], 280)
  await source.press('Shift+ArrowRight')
  assert.equal((await measure())[0], 281)
  await source.press('End')
  assert.equal((await measure())[0], Number(await source.getAttribute('aria-valuemax')))
  await source.dblclick()
  await settle()
  assert.deepEqual(await measure(), initial)
  await source.press('ArrowLeft')
  await shot('separator')
  await source.press('Enter')
  await btn('下一页').click()
  await search.fill('1')
  assert.equal(await grid.locator('tbody tr').first().locator('td').nth(1).innerText(), '1')
  await search.fill('impossibleMatch')
  await page.getByText('没有匹配的行', {exact: true}).waitFor()
  await shot('no-match')
  await btn('清空结果搜索').click()
  assert.ok(await search.evaluate(el => el === document.activeElement))
  await page.getByTitle('全屏浏览结果集').click()
  await search.fill('abc')
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  await page.getByTitle('退出全屏 (ESC)').click()
  await search.fill('impossibleMatch')
  await run("SELECT 'alpha' AS next_key", 'next_key')
  assert.equal(await search.inputValue(), '')
  await grid.getByText('alpha', {exact: true}).waitFor()
  await shot('search')
  await run('SELECT i AS empty_col FROM range(0) t(i)', 'empty_col')
  await page.getByText('查询返回 0 行', {exact: true}).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS desktop resize, keyboard, search, empty states and new results')
} finally {
  await browser.close()
}

