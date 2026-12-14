import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.SQL_DEBUGGER_BASE_URL || 'http://127.0.0.1:5197/DuckDB_Editor_Pro/';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base, { waitUntil: 'commit' });
  await page.getByRole('button', { name: '新建查询', exact: true }).first().click({ timeout: 90000 });
  const editor = page.getByRole('textbox', { name: 'SQL 查询编辑器' });
  const write = async sql => {
    await editor.press('Control+a');
    await page.keyboard.insertText(sql);
    await page.waitForFunction(sql => document.querySelector('.cm-content')?.textContent === sql, sql);
  };
  const grid = page.locator('.result-data-grid');
  const shot = name => page.screenshot({path:'output/sql-loop/'+name+'.png',animations:'disabled',caret:'hide'});
  const run = async (sql, marker) => {
    await write(sql);
    await editor.press('Control+Shift+Enter');
    await grid.getByText(marker, {exact:true}).first().waitFor();
  };
  await run("SELECT i AS seq, CASE WHEN i%5=0 THEN NULL ELSE i%3=0 END AS flag, -7::TINYINT AS tiny, 123456789012345678901::HUGEINT AS huge, 10.01::DECIMAL(6,2) AS cost FROM range(10001) t(i)", 'seq');
  const cells = () => grid.locator('tbody tr').evaluateAll(rows => rows.map(row => [...row.cells].map(c => c.innerText.trim())));
  const verify = async () => {
    const rows = await cells();
    assert.ok(rows.length);
    for (const [,id,flag,tiny,huge,cost] of rows) {
      const i = Number(id);
      assert.equal(flag.toLowerCase(), i%5===0 ? 'null' : String(i%3===0), 'flag at row '+id+' was '+flag);
      assert.deepEqual([tiny,huge,cost],['-7','123456789012345678901','10.01']);
    }
  };
  await verify();
  assert.match(await grid.innerText(),/BOOLEAN/);
  await shot('boolean-fixed');
  await page.getByLabel('每页行数').selectOption('1000');
  await grid.getByRole('cell',{name:'999',exact:true}).first().waitFor();
  await verify();
  await page.getByTitle('下一页', { exact: true }).click();
  await page.getByTitle('下一页', { exact: true }).click();
  await grid.getByRole('cell',{name:'2048',exact:true}).first().waitFor();
  await verify();
  await page.getByTitle('最后一页', { exact: true }).click();
  await grid.getByRole('cell',{name:'10000',exact:true}).first().waitFor();
  await verify();
  await run("SELECT 123 AS marker; SELECT TRUE AS yes_value, FALSE AS no_value, NULL::BOOLEAN AS null_value, 42::TINYINT AS normal_byte", 'yes_value');
  assert.deepEqual((await cells())[0].slice(1).map(x=>x.toLowerCase()),['true','false','null','42']);
  await run("SELECT 42::TINYINT AS normal_byte, 0.000012345::DOUBLE AS ratio, NULL AS status, TIME '12:34:56' AS clock_value, TIMESTAMP '2024-12-31 12:34:56' AS stamp, TIME '00:00:00.000001' AS tick", 'clock_value');
  assert.deepEqual((await cells())[0].slice(1), ['42','0.000012345','NULL','12:34:56','2024-12-31 12:34:56','00:00:00.000001']);
  await shot('types-fixed');
  const stamp = grid.getByRole('cell', {name:'2024-12-31 12:34:56',exact:true});
  assert.ok(await stamp.evaluate(node => node.scrollWidth <= node.clientWidth));
  await run("SELECT [true,false,NULL,true] AS flags, {'ok':false,'n':3} AS obj, MAP(['a','b'],[true,false]) AS attrs, MAP(['a','b'],[1::TINYINT,0::TINYINT]) AS bytes", 'flags');
  assert.deepEqual((await cells())[0].slice(1).map(v => JSON.parse(v)), [
    [true,false,null,true], {ok:false,n:3}, {a:true,b:false}, {a:1,b:0},
  ]);
  await shot('nested-flags');
  await run("SELECT [1.23::DECIMAL(8,2),NULL] AS prices, [123456789012345678901::HUGEINT] AS huge, [TIME '12:34:56'] AS clocks, {'id':9007199254740993::BIGINT} AS item", 'prices');
  assert.deepEqual((await cells())[0].slice(1).map(v => JSON.parse(v)), [
    ['1.23',null], ['123456789012345678901'], ['12:34:56'], {id:'9007199254740993'},
  ]);
  await run("SELECT * FROM (VALUES ('O''Brien', NULL), ('second', 17)) AS t(\"person name\", \"order\")", 'person name');
  const value = grid.getByRole('cell', {name:"O'Brien",exact:true});
  await value.click({button:'right'});
  await page.getByRole('button', {name:"筛选 = O'Brien",exact:true}).click();
  await page.getByRole('tab', {name:/筛选 person name/,selected:true}).waitFor();
  await value.waitFor();
  assert.equal((await cells()).length,1);
  await grid.getByRole('cell',{name:'NULL',exact:true}).click({button:'right'});
  await page.getByRole('button',{name:'筛选空值',exact:true}).click();
  await page.getByRole('tab',{name:/筛选 order/,selected:true}).waitFor();
  await value.waitFor();
  await shot('cell-filter-fixed');
  const draft = await editor.innerText();
  await page.setViewportSize({width:360,height:740});
  const trigger = page.getByRole('button',{name:'筛选',exact:true});
  const dialog = page.getByRole('dialog',{name:'条件筛选'});
  await trigger.press('Control+Shift+F');
  await dialog.waitFor();
  const input = dialog.getByPlaceholder('输入值...').last();
  await dialog.getByText('+ person name',{exact:true}).click();
  await input.fill("O'Brien");
  const box = await input.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 360);
  await input.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await editor.innerText(),draft);
  await trigger.click();
  await dialog.getByText('+ person name',{exact:true}).click();
  assert.equal(await input.inputValue(),'');
  await input.fill("O'Brien");
  await dialog.getByRole('button',{name:'应用筛选'}).click();
  await page.getByRole('tab',{name:/筛选查询/,selected:true}).waitFor();
  await value.waitFor();
  assert.equal((await cells()).length,1);
  await page.setViewportSize({width:1440,height:900});
  await value.click({button:'right'});
  await page.getByRole('button',{name:'按 person name 分组计数'}).click();
  await page.getByRole('tab',{name:/按 person name 分组/,selected:true}).waitFor();
  await value.waitFor();
  assert.equal((await cells())[0].at(-1),'1');
  await write('select 1 as a, 2 as b from range(2)');
  const changed = await editor.innerText();
  await trigger.press('Control+Shift+f');
  await dialog.getByText('+ person name',{exact:true}).click();
  await input.fill("O'Brien");
  assert.ok(await dialog.getByRole('button',{name:'应用筛选'}).isDisabled());
  await input.press('Escape');
  assert.equal(await editor.innerText(),changed);
  await run("SELECT {'label':'needle_835','items':range(40)} AS details UNION ALL SELECT {'label':'other','items':[]} AS details", 'details');
  const search = page.getByRole('textbox',{name:'过滤当前结果'});
  await search.fill('needle_835');
  await grid.getByRole('button',{name:'展开'}).click();
  assert.equal((await cells()).length,1);
  assert.match(await grid.innerText(),/39\s*\]/);
  const content = grid.getByRole('region',{name:/details 完整内容/});
  await page.keyboard.press('Tab'); // Copy button
  await page.keyboard.press('Tab');
  assert.ok(await content.evaluate(node => node === document.activeElement));
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.activeElement?.scrollTop > 0);
  await grid.getByRole('button',{name:'收起'}).click();
  await search.clear();
  await grid.getByText(/other/).waitFor();
  assert.equal((await cells()).length,2);
  assert.deepEqual(errors,[]);
  console.log('PASS booleans across batches, nested types, exact numbers, time, timestamps, quoted names, NULL filtering, search and expansion');
} finally { await browser.close(); }
