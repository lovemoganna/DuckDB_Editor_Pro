import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.env.SQL_UI_OUTPUT || 'output/sql-loop/editor';
const base = process.env.SQL_DEBUGGER_BASE_URL || 'http://127.0.0.1:5197/DuckDB_Editor_Pro/';
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(60000)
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
  const sql = "SELECT 'C:\\new\\temp' AS path, id, ID, user_id FROM range(5) AS t(id);"
  const panel = page.getByRole('search', {name: 'SQL 查找与替换'})
  const toggle = page.getByRole('button',{name:'查找与替换',exact:true})
  const find = panel.getByRole('textbox', {name:'查找 SQL'})
  const replace = panel.getByRole('textbox', {name:'替换为'})
  const action = name => panel.getByRole('button', {name, exact:true})
  const current = () => editor.locator('.cm-line').allTextContents().then(lines => lines.join('\n'))
  const status = text => panel.getByText(text,{exact:true}).waitFor({timeout:5000})
  const shot = name => page.screenshot({path:out+'/'+name+'.png',animations:'disabled',caret:'hide'})
  await write(sql)
  await editor.press('Control+f')
  await find.waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'),'true')
  assert.ok(await find.evaluate(el=>el===document.activeElement))
  for (const width of [1440,1280]) {
    await page.setViewportSize({width,height:900})
    await find.fill('not_a_field')
    await status('无匹配')
    assert.ok(await action('全部替换').isDisabled())
    await shot('miss-'+width)
    await find.fill('id')
    await status('4 处')
    await find.press('Enter')
    await status('1 / 4')
    await find.press('Enter')
    await status('2 / 4')
    await find.press('Shift+Enter')
    await status('1 / 4')
    await action('全词匹配').click()
    await status('1 / 3')
    await action('区分大小写').click()
    await status('1 / 2')
    assert.ok(await panel.locator('button,textarea').evaluateAll(nodes=>nodes.every(el=>{
      const r=el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    })))
    await shot('found-'+width)
    await action('区分大小写').click()
    await action('全词匹配').click()
    await editor.press('Control+End')
    await editor.press('Control+f')
  }
  console.log('PASS keyboard navigation, count, case and whole word')
  await action('正则表达式').click()
  await find.fill('[')
  await status('正则无效')
  await find.press('Enter')
  assert.ok(await action('全部替换').isDisabled())
  assert.equal(await current(),sql)
  await shot('invalid')
  await find.fill('(user)_(id)')
  await replace.fill('$2_$1')
  await action('全部替换').click()
  assert.equal(await current(),sql.replace('user_id','id_user'))
  await action('正则表达式').click()
  await find.fill('C:\\new\\temp')
  await replace.fill('D:\\reports\\new')
  await action('全部替换').click()
  assert.equal(await current(),sql.replace('user_id','id_user').replace('C:\\new\\temp','D:\\reports\\new'))
  await shot('replaced')
  await find.press('Escape')
  await panel.waitFor({state:'hidden'})
  assert.ok(await editor.evaluate(el=>el===document.activeElement))
  await editor.press('Control+z')
  assert.equal(await current(),sql.replace('user_id','id_user'))
  await editor.press('Control+z')
  assert.equal(await current(),sql)
  console.log('PASS invalid regex, captures, literal paths, escape and undo')
  await toggle.click()
  await find.fill('user_id')
  await replace.fill('account_id')
  await find.press('Enter')
  await action('替换').click()
  assert.equal(await current(),sql.replace('user_id','account_id'))
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'),'false')
  await editor.press('Control+z')
  assert.equal(await current(),sql)
  await page.getByTitle('展开检查器',{exact:true}).click()
  await toggle.click()
  await find.fill('id')
  await status('4 处')
  await shot('two-sidebars')
  await action('全选匹配').click()
  assert.match(await page.getByTitle('光标位置 (点击聚焦 SQL 编辑器)').innerText(), /已选 8 字符/)
  await editor.press('Escape')
  await panel.waitFor({state:'hidden',timeout:5000})
  assert.match(await page.getByTitle('光标位置 (点击聚焦 SQL 编辑器)').innerText(), /已选 8 字符/)
  await editor.press('Escape')
  assert.match(await page.getByTitle('光标位置 (点击聚焦 SQL 编辑器)').innerText(), /已选 2 字符/)
  console.log('PASS toolbar entry, replace one and multiple selections')
  await write("SELECT 'C:\\new\\temp' AS exact_path")
  await editor.press('Control+f')
  await find.fill('C:\\new\\temp')
  await replace.fill('D:\\reports\\new')
  await action('全部替换').click()
  await action('关闭查找').click()
  await editor.press('Control+Enter')
  await page.locator('.result-data-grid').getByText('D:\\reports\\new',{exact:true}).waitFor({timeout:15000})
  await shot('executed')
  console.log('PASS literal replacement executed in DuckDB')
  assert.deepEqual(errors,[])
} finally {await browser.close()}

