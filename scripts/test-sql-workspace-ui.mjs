import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/final';
const base = process.env.SQL_DEBUGGER_BASE_URL || 'http://127.0.0.1:5197/DuckDB_Editor_Pro/';
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base, { waitUntil: 'commit' });
  await page.getByRole('button', { name: '新建查询', exact: true }).first().click({ timeout: 90000 });
  const editor = page.getByRole('textbox', { name: 'SQL 查询编辑器' });
  const toolbar = page.getByRole('toolbar', { name: 'SQL 工作区工具栏' });
  const button = name => toolbar.getByRole('button', {
    name: name === '查询执行历史' ? /^查询执行历史 \d+ 条$/ : name, exact: true,
  });
  const write = async sql => {
    await editor.press('Control+a');
    await page.keyboard.insertText(sql);
    await page.waitForFunction(sql => document.querySelector('.cm-content')?.textContent === sql, sql);
  };
  // Intentionally type at the earliest opportunity, before waiting for the new tab.
  const query = 'SELECT 42 AS answer, NULL AS missing';
  await write(query);
  await editor.press('Control+Enter');
  const cell = page.getByRole('cell', { name: '42', exact: true }).first();
  await cell.waitFor();
  await page.getByRole('tab', { name: /查询 2/, selected: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const shot = name => page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled', caret: 'hide' });
  const hit = locator => locator.evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }));
  for (const width of [360, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 900 });
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width);
    assert.deepEqual(await hit(cell), [true]);
    assert.deepEqual(await hit(page.getByRole('tab', { name: /查询 2/, selected: true })), [true]);
    await shot(width + '-result');
    for (const name of ['更多执行选项', '流程图模式选项', '查询执行历史']) {
      const trigger = button(name);
      const start = Date.now();
      await trigger.click();
      const popup = toolbar.locator('[role=menu],[role=dialog]');
      await popup.waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const elapsed = Date.now() - start;
      await page.waitForTimeout(220);
      const targets = await hit(popup.locator('button'));
      assert.ok(targets.length && targets.every(Boolean), name + ' has obscured actions');
      console.log(width, name, elapsed, 'ms', targets.length, 'targets');
      await shot(width + '-' + name);
      await page.keyboard.press('Escape');
      assert.ok(await trigger.evaluate(node => node === document.activeElement));
    }
  }

  await write('SELECT 17 AS first_value; SELECT 92 AS last_value');
  await button('更多执行选项').click();
  await page.getByRole('menuitem', { name: /运行全文/ }).click();
  await page.getByRole('cell', { name: '92', exact: true }).first().waitFor();
  await button('查询执行历史').click();
  // Execution timestamps and duration can also contain "42".
  await page.getByTitle('回填到编辑器', { exact: true }).filter({ hasText: query }).first().click();
  await page.waitForFunction(sql => document.querySelector('.cm-content')?.textContent === sql, query);
  await button('流程图模式选项').click();
  await page.getByRole('menuitem', { name: /对照分屏/ }).click();
  await page.getByTestId('dataflow-split-divider').waitFor();
  await button('收起流程图').click();
  await editor.waitFor();
  // Hit-test before Playwright can scroll clipped controls into view.
  await write('SELECT i AS page_value FROM range(250) t(i)');
  await editor.press('Control+Enter');
  const grid = page.locator('.result-data-grid');
  await grid.getByText('page_value', {exact:true}).waitFor();
  const pager = page.getByRole('group', { name: '结果分页' });
  const next = pager.getByTitle('下一页', {exact:true});
  const previous = pager.getByTitle('上一页', {exact:true});
  const viewport = page.getByTestId('result-content-area');
  for (const width of [360, 768, 1280, 1440]) {
    await page.setViewportSize({width, height: width === 360 ? 740 : 900});
    await page.waitForTimeout(500);
    await shot(width + '-pagination');
    assert.deepEqual(await hit(next), [true], 'Next page covered at ' + width);
    assert.deepEqual(await hit(pager.getByLabel('每页行数')), [true]);
    await viewport.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await next.click();
    await grid.locator('tbody tr').first().getByText('100', {exact:true}).waitFor();
    assert.equal(await viewport.evaluate(node => node.scrollTop), 0);
    assert.deepEqual(await hit(previous), [true]);
    await previous.click();
    await grid.locator('tbody tr').first().getByText('0', {exact:true}).waitFor();
  }
  const create = page.getByRole('button', {name:'新建数据表', exact:true});
  await page.keyboard.press('Tab');
  await create.focus();
  await page.waitForFunction(() => getComputedStyle(document.activeElement).opacity === '1');
  assert.ok(await create.evaluate(node => node === document.activeElement && node.offsetWidth >= 24));
  console.log('PASS visible pagination, scroll reset and keyboard-visible resource action');
  assert.deepEqual(errors, []);
  console.log('PASS immediate input, menu execution, history restore, flowchart split and return');
} finally {
  await browser.close();
}
