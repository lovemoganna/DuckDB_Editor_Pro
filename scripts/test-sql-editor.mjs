import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/editor';
const base = process.env.SQL_DEBUGGER_BASE_URL || 'http://127.0.0.1:5197/DuckDB_Editor_Pro/';
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(30000)
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://fonts.loli.net/**',r=>r.abort()); await page.goto(base, { waitUntil: 'commit' });
  await page.getByRole('button', { name: '新建查询', exact: true }).first().click({ timeout: 90000 });
  const editor = page.getByRole('textbox', { name: 'SQL 查询编辑器' });
  const write = async sql => {
    await editor.press('Control+a');
    await page.keyboard.insertText(sql);
    await page.waitForFunction(sql => Array.from(document.querySelectorAll('.cm-content .cm-line'),el=>el.textContent).join('\n') === sql, sql);
  };
  const sql = 'select 11 as first_value;\nselect 22 as second_value;\nselect 33 as last_value;'
  const shot = name => page.screenshot({path:out+'/'+name+'.png',animations:'disabled',caret:'hide'})
  const current = () => editor.locator('.cm-line').allTextContents().then(lines => lines.join('\n'))
  const cursor = () => page.getByTitle('光标位置 (点击聚焦 SQL 编辑器)').innerText()
  const selectLine = async () => {
    await editor.press('Control+Home')
    await editor.press('ArrowDown')
    await editor.press('Home')
    await editor.press('Shift+End')
  }
  const add = () => page.getByTitle('新建查询标签页',{exact:true}).click()
  const tab = n => page.getByRole('tab',{name:new RegExp('查询 '+n+'(?![0-9])')})
  const settle = () => page.waitForTimeout(400)
  const btn = name => page.getByRole('button', { name, exact: true })
  const grid = page.locator('.result-data-grid')
  const expectResult = async (field, value) => {
    await grid.getByTitle(field, {exact:true}).waitFor()
    await grid.getByRole('cell', {name:value, exact:true}).last().waitFor()
  }

  await write(sql)
  const formatLeft = (await btn('格式化 SQL').boundingBox()).x
  await selectLine()
  await btn('运行选区').waitFor()
  assert.equal((await btn('格式化选区').boundingBox()).x,formatLeft)
  assert.match(await cursor(), /已选 26 字符/)
  await shot('selection')
  await add()
  await tab(3).waitFor()
  assert.doesNotMatch(await cursor(), /已选/)
  await write('select 99 as other_tab')
  for (let i=0; i<3; i++) {
    await tab(2).click()
    assert.equal(await current(),sql)
    assert.match(await cursor(), /已选 26 字符/)
    await tab(3).click()
    assert.equal(await current(),'select 99 as other_tab')
  }
  await tab(2).click()
  await shot('back')
  await editor.press('Control+Enter')
  await expectResult('second_value','22')
  await editor.press('Control+z')
  assert.equal((await current()).trim(),'')
  await editor.press('Control+y')
  assert.equal(await current(),sql)
  console.log('PASS repeated tab switches, selection execution and isolated undo/redo')

  await selectLine()
  await editor.press('Control+Shift+f')
  await settle()
  const formatted = await current()
  assert.match(formatted, /^select 11 as first_value;\nSELECT[\s\S]*22 AS second_value;\nselect 33 as last_value;$/)
  assert.equal(await page.locator('.cm-search').count(),0)
  await shot('format')
  await editor.press('Control+z')
  assert.equal(await current(),sql)
  await editor.press('Home')
  await btn('格式化 SQL').click()
  assert.match(await current(),/SELECT[\s\S]*33 AS last_value/)
  await editor.press('Control+Enter')
  await page.getByText('待重新运行',{exact:true}).waitFor({state:'hidden'})
  await expectResult('second_value','22')
  await editor.press('Control+Shift+Enter')
  await expectResult('last_value','33')
  console.log('PASS selected and full format, cursor statement and script execution')

  await write('select 1;\n\nselect\n  missing_key + 1 as x\nfrom range(5);')
  await editor.press('Control+Enter')
  const jump = btn('定位到编辑器第 4 行')
  await jump.waitFor()
  await shot('error')
  await jump.click()
  assert.ok(await editor.evaluate(el => document.activeElement === el))
  assert.match(await cursor(),/行\s*4\s*列\s*3/)
  await write('select 42 as recovered')
  await jump.waitFor({state:'hidden'})
  await editor.press('Control+Enter')
  await expectResult('recovered','42')
  console.log('PASS error line mapping, stale guard and recovery')

  const complete = async (text, label) => {
    await write(text)
    await editor.press('Control+Space')
    const popup = page.locator('.cm-tooltip-autocomplete')
    const selected = popup.locator('li[aria-selected=true] .cm-completionLabel')
    await selected.filter({hasText:label}).waitFor()
    assert.equal(await selected.textContent(),label)
    await settle()
    await shot('completion-'+label)
    await editor.press('Tab')
  }
  await complete('SEL','SELECT')
  assert.equal(await current(),'SELECT')
  await write('SEL')
  await editor.press('Control+Space')
  const list = page.locator('.cm-tooltip-autocomplete [role=listbox]')
  await list.waitFor()
  await settle()
  for (let i=0; i<14; i++) await editor.press('ArrowDown')
  await settle()
  assert.ok(await list.evaluate(el => {
    const selected = el.querySelector('[aria-selected=true]')
    if (!selected || document.activeElement.getAttribute('aria-activedescendant') !== selected.id) return false
    const box = el.getBoundingClientRect()
    const row = selected.getBoundingClientRect()
    return el.scrollTop > 0 && row.y >= box.y - 1 && row.bottom <= box.bottom + 1
  }))
  await editor.press('Escape')
  assert.equal(await current(),'SEL')
  await write('CREATE TABLE "probe table" AS SELECT 42 AS "metric value"')
  await editor.press('Control+Enter')
  await grid.getByTitle('Count',{exact:true}).waitFor()
  await settle()
  await complete('SELECT * FROM prob','probe table')
  assert.equal(await current(),'SELECT * FROM "probe table"')
  await editor.press('Control+Enter')
  await expectResult('metric value','42')
  console.log('PASS keyword and quoted table completion')
  await write("SELECT 'inside;value' AS quoted; SELECT 77 AS after_quote;")
  await editor.press('Control+Home')
  await editor.press('Control+Enter')
  await expectResult('quoted','inside;value')
  await editor.press('Control+End')
  await btn('运行语句').click()
  await expectResult('after_quote','77')
  await editor.press('Control+f')
  await page.locator('.cm-search').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.cm-search').waitFor({state:'hidden'})
  console.log('PASS quoted semicolon, toolbar scope and native find')
  for (const width of [1280,1440]) {
    await page.setViewportSize({width,height:900})
    await write(sql)
    await selectLine()
    await settle()
    assert.equal(await page.evaluate(()=>document.body.scrollWidth),width)
    const gutter = page.getByRole('button',{name:'运行语句 2',exact:true})
    assert.ok(await gutter.evaluate(el => {
      const r = el.getBoundingClientRect()
      return r.width >= 24 && r.height >= 24 && el.contains(document.elementFromPoint(r.x+12,r.y+12))
    }))
    await shot('editor-'+width)
  }
  await page.getByRole('button',{name:'运行语句 3',exact:true}).click()
  await expectResult('last_value','33')
  console.log('PASS keyboard scrolling, gutter hit areas and line execution')
  const draft = 'SELECT 88 AS unsaved_draft'
  await write(draft)
  await page.getByTitle('查询执行历史',{exact:true}).click()
  const snapshot = page.getByTitle('回填到编辑器',{exact:true}).filter({hasText:'last_value'}).first()
  await snapshot.click()
  assert.match(await current(), /last_value/)
  assert.ok(await editor.evaluate(el => document.activeElement === el))
  await editor.press('Control+z')
  assert.equal(await current(),draft)
  await page.getByTitle('查询执行历史',{exact:true}).click()
  await snapshot.locator('..').getByTitle('回填并立即运行').click()
  await page.getByText('待重新运行',{exact:true}).waitFor({state:'hidden'})
  await expectResult('last_value','33')
  await shot('history')
  console.log('PASS history focus, undo and immediate execution')
  assert.deepEqual(errors,[])
} finally { await browser.close() }

