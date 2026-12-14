import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const out=process.env.SQL_DEBUGGER_OUTPUT || 'output/playwright/sql-debugger';
const base=process.env.SQL_DEBUGGER_BASE_URL || 'http://127.0.0.1:5197/DuckDB_Editor_Pro/';
await mkdir(out,{recursive:true});
const browser=await chromium.launch({args:['--no-proxy-server']});
try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const failures=[];
  page.on('pageerror',error=>failures.push(error.message));
  await page.goto(base,{waitUntil:'commit'});
  await page.getByRole('button',{name:'新建查询',exact:true}).first().click({timeout:60000});
  const editor=page.getByRole('textbox',{name:'SQL 查询编辑器',exact:true});
  const toolbar=page.getByRole('toolbar',{name:'SQL 工作区工具栏'});
  await page.getByRole('tab',{name:/查询 2/,selected:true}).waitFor();
  assert.equal(await editor.evaluate(el=>getComputedStyle(el).fontSize),'10px');
  const write=async sql=>{
    await editor.click();
    await editor.press('Control+a');
    await page.keyboard.insertText(sql);
    await page.waitForFunction(sql=>document.querySelector('[aria-label="SQL 查询编辑器"]')?.textContent===sql.replaceAll('\n',''),sql);
  };
  const cell=value=>page.getByRole('cell',{name:String(value),exact:true}).first();
  const stages=page.getByRole('combobox',{name:'执行阶段',exact:true});
  const waitStage=async text=>{await page.waitForFunction(text=>[...document.querySelectorAll('select option')].some(el=>el.textContent.includes(text)),text);};
  const waitForIdle=()=>toolbar.getByRole('button',{name:'停止',exact:true}).and(page.locator(':disabled')).waitFor();
  const runAll=()=>editor.press('Control+Shift+Enter');
  await write("SELECT concat('a;b', lower('C')) AS scoped_result;\n-- ; skipped separator\nSELECT 91 AS cursor_result");
  await page.locator('.cm-line').filter({hasText:'scoped_result'}).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  assert.match(await page.evaluate(()=>window.getSelection()?.toString()),/scoped_result/);
  await editor.press('Control+Enter');
  await cell('a;bc').waitFor();
  assert.equal(await cell(91).count(),0);
  await page.locator('.cm-line').filter({hasText:'cursor_result'}).click();
  await editor.press('Control+Enter');
  await cell(91).waitFor();
  const firstRun=page.getByRole('button',{name:'运行语句 1',exact:true});
  await firstRun.focus();
  await firstRun.press('Enter');
  await cell('a;bc').waitFor();
  await runAll();
  await cell(91).waitFor();
  await page.waitForFunction(()=>document.querySelector('button[aria-label="停止"]')?.disabled===true);
  await stages.selectOption({label:'第 1 行 · SQL · 成功'});
  await cell('a;bc').waitFor();
  await page.screenshot({path:`${out}/02-statement-results.png`,animations:'disabled'});
  console.log('PASS 10px, selection, cursor, gutter, full execution, cached stage switch');

  await write('SELECT 301 AS complete_statement;\nSELECT (');
  await page.locator('.cm-line').filter({hasText:'complete_statement'}).click();
  await page.keyboard.press('Home');
  await editor.press('Control+Enter');
  await cell(301).waitFor();
  await runAll();
  await page.getByText('未闭合的括号',{exact:true}).waitFor();
  await page.locator('.cm-sql-failed').first().waitFor();
  console.log('PASS a complete statement runs beside an unfinished one, and Run All locates the parse error');

  await write('CREATE TABLE debug_orders(qty INTEGER);\nINSERT INTO debug_orders VALUES (1), (2), (3);\nSELECT CAST(COUNT(*) AS INTEGER) AS original_rows FROM debug_orders');
  await runAll();
  await cell(3).waitFor();
  const withSql="WITH seed AS (SELECT * FROM debug_orders WHERE qty > 1),\nignored AS (SELECT nextval('never_created')),\ntotal AS (SELECT SUM(qty) AS inspection_total FROM seed)\nSELECT * FROM total";
  await write(withSql);
  await editor.press('Escape');
  assert.equal(await page.getByRole('button',{name:'检查 CTE ignored',exact:true}).isDisabled(),true);
  await page.getByRole('button',{name:'检查 CTE total',exact:true}).click();
  await cell(5).waitFor();
  assert.equal(await editor.evaluate(e=>e.textContent),withSql.replaceAll('\n',''));
  await page.getByText('实际执行的 SQL',{exact:true}).click();
  const detail=page.locator('details[open]').filter({hasText:'实际执行的 SQL'});
  assert.match(await detail.textContent(),/WITH seed/);
  assert.doesNotMatch(await detail.textContent(),/never_created/);
  await page.getByRole('status').filter({hasText:'结果可能已失效'}).waitFor({state:'hidden'});
  await page.screenshot({path:`${out}/03-cte-inspection.png`,animations:'disabled'});
  await toolbar.getByRole('button',{name:'更多执行选项'}).click();
  await toolbar.getByRole('menuitem',{name:/下一步/}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('select option')].some(el=>el.textContent.includes('第 1 行 · CTE seed · 成功')));
  console.log('PASS CTE transitive dependency, denied sequence, retained source and stepping');

  await write('SELECT 7 AS first_ok;\nSELECT missing_value FROM debug_orders;\nSELECT 812 AS must_skip');
  await runAll();
  await page.getByText(/Referenced column.*missing_value|Binder Error/).first().waitFor();
  await waitStage('第 3 行 · SQL · 跳过');
  assert.equal(await cell(812).count(),0);
  await page.locator('.cm-sql-failed').first().waitFor();
  assert.match(await page.getByTitle('失败阶段在编辑器中的起始行').textContent(),/2/);
  await page.screenshot({path:`${out}/04-duckdb-error.png`,animations:'disabled'});
  await page.getByRole('button',{name:'AI 智能修复建议',exact:true}).click();
  await page.getByTestId('ai-tab-analyze').waitFor();
  await page.getByRole('button',{name:'检查器',exact:true}).click();
  await page.getByRole('button',{name:/查看上次成功查询结果/}).click();
  await stages.selectOption({label:'第 1 行 · SQL · 成功'});
  await cell(7).waitFor();
  await editor.press('Control+End');
  await page.keyboard.insertText(' -- edit');
  await page.getByRole('status').filter({hasText:'结果可能已失效'}).first().waitFor();
  console.log('PASS original error, failing scope, skip, earlier result and stale result');

  await write('SELECT SUM(SQRT(i)) FROM range(300000000) r(i);\nINSERT INTO debug_orders VALUES (999)');
  await runAll();
  await waitStage('第 1 行 · SQL · 执行中');
  await toolbar.getByRole('button',{name:'停止',exact:true}).click();
  await page.getByRole('status').filter({hasText:'正在停止'}).waitFor();
  await waitStage('第 2 行 · SQL · 跳过');
  await write('SELECT CAST(COUNT(*) AS INTEGER) AS after_stop FROM debug_orders');
  await editor.press('Control+Enter');
  await cell(3).waitFor();
  await page.getByRole('button',{name:'新建查询标签页'}).click();
  await page.getByRole('tab',{name:/查询 3/,selected:true}).waitFor();
  assert.equal(await cell(3).count(),0);
  assert.equal(await stages.count(),0);
  await write('SELECT 222 AS other_tab');
  await editor.press('Control+Enter');
  await cell(222).waitFor();
  await page.getByRole('tab',{name:/查询 2/}).click();
  await cell(3).waitFor();
  assert.equal(await cell(222).count(),0);
  console.log('PASS deferred cancellation prevents writes and query tabs retain distinct results');

  await page.getByRole('tab',{name:/查询 3/}).click();
  await write('WITH additional AS (SELECT 4 AS qty) INSERT INTO debug_orders SELECT qty FROM additional');
  await editor.press('Control+Enter');
  await waitStage('SQL · 成功');
  await page.getByRole('tab',{name:/查询 2/}).click();
  await cell(3).waitFor();
  await page.getByRole('status').filter({hasText:'结果可能已失效'}).waitFor();
  console.log('PASS a successful write marks cached results in another SQL tab stale');

  await write('WITH old_stage AS (SELECT SUM(qty) AS cached_total FROM debug_orders),\nfresh_stage AS (SELECT CAST(COUNT(*) AS INTEGER) AS fresh_value FROM debug_orders)\nSELECT * FROM old_stage');
  const inspectOldStage=page.getByRole('button',{name:'检查 CTE old_stage',exact:true});
  await inspectOldStage.click();
  await cell(10).waitFor();
  await page.getByRole('tab',{name:/查询 3/}).click();
  await write('INSERT INTO debug_orders VALUES (20)');
  await editor.press('Control+Enter');
  await waitStage('SQL · 成功');
  await waitForIdle();
  await page.getByRole('tab',{name:/查询 2/}).click();
  await page.getByRole('button',{name:'检查 CTE fresh_stage',exact:true}).click();
  await cell(5).waitFor();
  await inspectOldStage.click();
  await cell(30).waitFor();
  console.log('PASS re-inspecting a stale CTE refreshes it even when the selected stage is fresh');

  await write("ATTACH ':memory:' AS debug_scope");
  await editor.press('Control+Enter');
  await waitStage('SQL · 成功');
  const banner=page.getByRole('banner',{name:'全局工作区顶栏'});
  await write('USE debug_scope;\nSELECT 777 AS should_not_run');
  await runAll();
  await page.getByText(/请先单独执行改变数据库或 Schema 的语句/).first().waitFor();
  await banner.getByRole('button',{name:/memory 临时分析空间/}).waitFor();
  await write('USE debug_scope');
  await editor.press('Control+Enter');
  await banner.getByRole('button',{name:/debug_scope/}).waitFor();
  await editor.waitFor();
  await write('SELECT current_database() AS actual_catalog, 777 AS scope_value');
  await editor.press('Control+Enter');
  await cell('debug_scope').waitFor();
  await cell(777).waitFor();
  assert.equal(await cell(222).count(),0);
  await page.screenshot({path:`${out}/05-database-scope.png`,animations:'disabled'});
  console.log('PASS attached catalog selection and isolated result history');

  await write('SELECT SUM(i) FROM range(10) AS values_to_sum(i);\nCREATE TABLE debug_profile_unwanted(i INTEGER)');
  await page.locator('.cm-line').filter({hasText:'values_to_sum'}).click();
  await page.keyboard.press('Home');
  await toolbar.getByRole('button',{name:'更多执行选项'}).click();
  await toolbar.getByRole('menuitem',{name:/执行计划/}).click();
  const resultViews=page.getByRole('tablist',{name:'查询结果视图切换'});
  await resultViews.getByRole('tab',{name:'执行计划',selected:true}).waitFor();
  const aggregateOperator=page.getByRole('button',{name:/UNGROUPED_AGGREGATE/});
  await aggregateOperator.waitFor();
  await page.waitForTimeout(500); // Verify the debounced live refresh preserves the scoped plan.
  assert.equal(await aggregateOperator.count(),1);
  await page.getByRole('button',{name:'重新获取执行计划',exact:true}).click();
  await aggregateOperator.waitFor();
  await toolbar.getByRole('button',{name:'更多执行选项'}).click();
  await toolbar.getByRole('menuitem',{name:/深度剖析/}).click();
  await toolbar.getByRole('button',{name:'停止',exact:true}).and(page.locator(':disabled')).waitFor();
  await resultViews.getByRole('tab',{name:/^数据/}).click();
  await page.getByRole('cell',{name:/analyzed_plan/}).waitFor();
  await page.screenshot({path:`${out}/06-duckdb-profiling.png`,animations:'disabled'});
  await write("SELECT CAST(COUNT(*) AS INTEGER) AS profile_guard_rows FROM information_schema.tables WHERE table_name = 'debug_profile_unwanted'");
  await editor.press('Control+Enter');
  await cell(0).waitFor();
  console.log('PASS DuckDB EXPLAIN and EXPLAIN ANALYZE regression');

  const next=async ()=>{
    await toolbar.getByRole('button',{name:'更多执行选项'}).click();
    await toolbar.getByRole('menuitem',{name:/下一步/}).click();
  };
  await write('CREATE TABLE debug_steps (i INTEGER);\nINSERT INTO debug_steps VALUES (17);\nSELECT i AS step_value FROM debug_steps');
  await page.getByRole('button',{name:'运行语句 1',exact:true}).click();
  await waitStage('第 1 行 · SQL · 成功');
  await toolbar.getByRole('button',{name:'停止',exact:true}).and(page.locator(':disabled')).waitFor();
  await next();
  await page.getByText('此语句需要通过「运行」显式执行',{exact:true}).waitFor();
  assert.equal(await stages.getByRole('option',{name:/第 2 行/}).count(),0);
  await page.getByRole('button',{name:'运行语句 2',exact:true}).click();
  await waitStage('第 2 行 · SQL · 成功');
  await toolbar.getByRole('button',{name:'停止',exact:true}).and(page.locator(':disabled')).waitFor();
  await next();
  await resultViews.getByRole('tab',{name:/^数据/}).click();
  await cell(17).waitFor();
  await waitStage('第 3 行 · SQL · 成功');
  for (const line of [1, 2]) {
    assert.equal(await stages.getByRole('option',{name:new RegExp(`第 ${line} 行 · SQL · 成功`)}).count(),1);
  }
  console.log('PASS explicitly executed write stages retain their history and Next Step advances');

  await write('CREATE SEQUENCE debug_step_seq');
  await editor.press('Control+Enter');
  await waitStage('SQL · 成功');
  await waitForIdle();
  await write("SELECT nextval('debug_step_seq')");
  await next();
  await page.getByText('此语句需要通过「运行」显式执行',{exact:true}).last().waitFor();
  await write("SELECT COALESCE(CAST(last_value AS INTEGER), 0) AS sequence_value FROM duckdb_sequences() WHERE sequence_name = 'debug_step_seq'");
  await editor.press('Control+Enter');
  await cell(0).waitFor();
  console.log('PASS Next Step does not invoke a side-effecting SELECT');

  await banner.getByRole('button',{name:/^项目/}).click();
  const project=page.getByRole('dialog',{name:'数据库管理'});
  await project.getByPlaceholder('新数据库名称…').fill('sql_debugger_opfs');
  await project.getByRole('checkbox',{name:/持久化保存/}).check();
  await project.getByRole('button',{name:'创建并打开'}).click();
  await project.waitFor({state:'hidden',timeout:60000});
  await banner.getByRole('button',{name:/sql_debugger_opfs.*OPFS|持久库 · sql_debugger_opfs/}).waitFor();
  const sqlTab=page.getByRole('tab',{name:'SQL',exact:true});
  await sqlTab.click();
  const savedDraft = 'CREATE TABLE debugger_saved (i INTEGER);\nINSERT INTO debugger_saved VALUES (408);\nSELECT i FROM debugger_saved';
  await page.evaluate(expected => {
    const trackDraftSave = () => {
      const editor = document.querySelector('[aria-label="SQL 查询编辑器"]');
      if (editor?.textContent !== expected) return;
      const root = document.documentElement;
      root.dataset.testDraftUpdates = String(Number(root.dataset.testDraftUpdates || 0) + 1);
    };
    window.addEventListener('workbench-draft-state', trackDraftSave);
  }, savedDraft.replaceAll('\n', ''));
  await write(savedDraft);
  await runAll();
  await cell(408).waitFor();
  await waitStage('第 3 行 · SQL · 成功');
  await page.waitForFunction(() => Number(document.documentElement.dataset.testDraftUpdates) >= 2);
  await page.reload({waitUntil:'commit'});
  await page.getByRole('button',{name:'新建查询',exact:true}).first().click({timeout:60000});
  await banner.getByRole('button',{name:/sql_debugger_opfs.*OPFS|持久库 · sql_debugger_opfs/}).waitFor();
  await sqlTab.click();
  const inspectionSql = 'WITH saved AS (SELECT i FROM debugger_saved) SELECT * FROM saved';
  await write(inspectionSql);
  await page.getByRole('button',{name:'检查 CTE saved'}).click();
  await cell(408).waitFor();
  assert.match(await stages.locator('option:checked').textContent(),/CTE saved · 成功/);
  await page.screenshot({path:`${out}/07-opfs-reload.png`,animations:'disabled'});
  const queryTabs = page.getByRole('tablist', { name: 'SQL 查询标签页' });
  assert.equal(await queryTabs.getByRole('tab', { name: /查询 2/, selected: true }).count(), 1);
  assert.equal(await editor.textContent(), inspectionSql);
  await queryTabs.getByRole('tab', { name: /query_1.sql/ }).click();
  await page.waitForFunction(expected =>
    document.querySelector('[aria-label="SQL 查询编辑器"]')?.textContent === expected,
    savedDraft.replaceAll('\n', ''),
  );
  await page.getByRole('button',{name:'在数据流画布中定位表 debugger_saved',exact:true}).click();
  await page.getByRole('tab',{name:'数据流',exact:true,selected:true}).waitFor();
  await page.getByRole('button',{name:'全库表与视图血缘',exact:true,pressed:true}).waitFor();
  const source=page.locator('.react-flow__node.selected').filter({hasText:'debugger_saved'});
  await source.click();
  await source.waitFor();
  await page.screenshot({path:`${out}/08-dataflow-table.png`,animations:'disabled'});
  await sqlTab.click();
  await page.waitForFunction(expected =>
    document.querySelector('[aria-label="SQL 查询编辑器"]')?.textContent === expected,
    savedDraft.replaceAll('\n', ''),
  );
  console.log('PASS the SQL resource sidebar focuses its table in the catalog canvas and returns to the same draft');
  assert.deepEqual(failures,[]);
  console.log('PASS OPFS create, Run All write, reload, CTE inspection of persisted row 408, and unchanged restored draft');
} catch(error) {
  const page=browser.contexts()[0]?.pages()[0];
  if(page){console.log((await page.locator('body').ariaSnapshot()).slice(-6800)); await page.screenshot({path:`${out}/failure.png`});}
  throw error;
} finally { await browser.close(); }
