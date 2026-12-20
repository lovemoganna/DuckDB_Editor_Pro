import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const base=process.env.DASHBOARD_BASE_URL || 'http://127.0.0.1:5188/DuckDB_Editor_Pro/';
const output=path.resolve(process.env.DASHBOARD_OUTPUT || 'output/playwright/home-governance');
const catalog='home_governance';
let server,browser,context,page;
const checks=[],errors=[];
const check=name=>{checks.push(name);console.log(`PASS ${name}`);};
await mkdir(output,{recursive:true});
try {
  if(!process.env.DASHBOARD_BASE_URL) {
    server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5188','--strictPort'],{
      windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,VITE_ACCEPTANCE_CACHE_DIR:path.resolve('node_modules/.vite-home-acceptance')}
    });
    let log='';server.stdout.on('data',chunk=>{log+=chunk;});server.stderr.on('data',chunk=>{log+=chunk;});
    const deadline=Date.now()+60000;
    while(true){if(server.exitCode!==null)throw new Error(log);try{if((await fetch(base)).ok)break;}catch{}
      if(Date.now()>deadline)throw new Error(`Server startup timeout: ${log}`);await new Promise(resolve=>setTimeout(resolve,250));}
  }
  browser=await chromium.launch({headless:true,...(['127.0.0.1','localhost','[::1]'].includes(new URL(base).hostname)?{args:['--no-proxy-server']}:{})});
  context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.tracing.start({screenshots:true,snapshots:true});
  page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  // Real application entry, without replacing any service, engine or renderer.
  await page.goto(base,{waitUntil:'commit',timeout:60000});
  await page.getByRole('banner',{name:'全局工作区顶栏'}).waitFor({timeout:120000});
  const prefix=new URL(base).pathname;
  const sizes=[[1440,900],[1920,1080],[2560,1440],[1280,900],[1024,900],[768,1000],[390,844]];
  const button=name=>page.getByRole('button',{name,exact:true});
  const welcome=page.getByText('从数据开始',{exact:true});
  const home=()=>page.getByRole('tab',{name:/仪表盘/}).click();
  const editor=page.getByRole('textbox',{name:'SQL 查询编辑器'});
  const verifyEditor=async sql=>{
    await editor.waitFor();
    await page.waitForFunction(sql=>Array.from(document.querySelectorAll('.cm-content .cm-line'),el=>el.textContent).join('\n')===sql,sql);
  };
  const inspectWorkspace=async(state,controls)=>{
    for(const theme of ['dark','light']){
      const toggle=button(theme==='light'?'切换为浅色模式':'切换为深色模式');
      if(await toggle.count())await toggle.click();
      for(const [width,height] of sizes){
        await page.setViewportSize({width,height});
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
          [...document.querySelectorAll('.workspace-home-main,.workspace-resume')].every(el=>el.scrollWidth<=el.clientWidth+1)),state+' overflow '+width);
        for(const control of controls){
          const bounds=await control.boundingBox();
          assert.ok(bounds&&bounds.width&&bounds.x>=0&&bounds.x+bounds.width<=width+1&&
            (width<1280||(bounds.y>=0&&bounds.y+bounds.height<=height)),state+' unreachable control '+width+' '+control);
        }
        await page.screenshot({path:path.join(output,`workspace-${state}-${theme}-${width}.png`),animations:'disabled'});
      }
      await page.setViewportSize({width:1440,height:900});
    }
  };
  await welcome.waitFor();
  assert.equal(await page.title(),'DuckDB Studio');
  assert.equal(await page.locator('.studio-overview').count(),0);
  await button('新建查询').click();
  await editor.waitFor();
  const tabList=page.getByRole('tablist',{name:'SQL 查询标签页'});
  // The tab buttons are siblings referenced by aria-owns.
  const queryTabs=await tabList.evaluate(el=>(el.getAttribute('aria-owns')||'').split(' ').filter(Boolean)
    .map(id=>document.getElementById(id)?.getAttribute('aria-selected')));
  assert.deepEqual(queryTabs,['true']);
  await button('DuckDB Studio · 返回首页仪表盘').click();
  await welcome.waitFor();
  check('first new query uses one empty editor tab and brand returns home');
  await inspectWorkspace('fresh',[button('新建查询'),button('导入数据'),button('新建数据表')]);
  await page.setViewportSize({width:390,height:844});
  const more=button('更多工具');
  await more.waitFor();
  await page.setViewportSize({width:320,height:740});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(await page.locator('.workspace-topbar [role="tablist"]').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  assert.equal(await page.locator('.studio-actions button').evaluateAll(els=>new Set(els.map(el=>el.offsetTop)).size),1);
  await page.setViewportSize({width:390,height:844});
  await more.click();
  await button('AI 模型设置').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await more.evaluate(el=>document.activeElement===el));
  await more.click();
  await button('切换为深色模式').click();
  await more.click();
  await button('切换为浅色模式').click();
  await button('资源').click();
  const searchField=page.getByRole('searchbox',{name:'查找数据库、Schema、表和视图'});
  await searchField.waitFor();
  const contrast=await searchField.evaluate(el=>{
    const luminance=rgb=>rgb.match(/\d+/g).slice(0,3).map(n=>Number(n)/255)
      .map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
      .reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],.05);
    const fg=luminance(getComputedStyle(el,'::placeholder').color);
    const bg=luminance(getComputedStyle(el.closest('label')).backgroundColor);
    return Math.max(fg,bg)/Math.min(fg,bg);
  });
  assert.ok(contrast>=4.5);
  await page.keyboard.press('Escape');
  await searchField.waitFor({state:'hidden'});
  await page.setViewportSize({width:1440,height:900});
  check('compact tools, keyboard focus and light search contrast '+contrast.toFixed(2));
  await button('导入数据').click();
  await page.getByRole('heading',{name:/数据导入/}).waitFor();
  await button('取消').click();
  await button('新建数据表').click();
  await page.getByText('新建数据表 (Create Table)',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByText('新建数据表 (Create Table)',{exact:true}).waitFor({state:'hidden'});
  check('fresh workspace in both themes and seven sizes opens import and create table');
  const resources=page.locator('#home-resource-panel');
  const resource=name=>resources.getByText(name,{exact:true}).first();
  const createResource=sql=>page.evaluate(async({prefix,sql})=>{
    const {duckDBService}=await import(`${prefix}services/duckdbService.ts`);
    await duckDBService.query(sql);
    window.dispatchEvent(new CustomEvent('duckdb-schema-changed'));
  },{prefix,sql});
  await createResource('CREATE TABLE home_empty(sample INTEGER)');
  await resource('home_empty').waitFor();
  await welcome.waitFor({state:'hidden'});
  await createResource('CREATE VIEW home_projection AS SELECT * FROM home_empty');
  await resource('home_projection').waitFor();
  const search=resources.getByRole('searchbox');
  await search.fill('projection');
  await resource('home_empty').waitFor({state:'hidden'});
  await resource('home_projection').waitFor();
  await search.fill('');
  await button('数据表 1 当前 Schema').waitFor();
  await button('视图 1 当前 Schema').waitFor();
  await button('更多操作 home_empty').click();
  for (const label of ['查看结构', '查前 100 行', '分析']) {
    assert.ok(await button(label+' home_empty').isEnabled());
  }
  await button('查看结构 home_empty').click();
  await page.locator('.workspace-home-main').waitFor({state:'hidden'});
  await page.getByText('home_empty',{exact:true}).first().waitFor();
  await home();
  await resource('home_empty').waitFor();
  await button('资源').click();
  await resources.waitFor({state:'hidden'});
  await button('资源').click();
  await resource('home_empty').click();
  await page.locator('.workspace-home-main').waitFor({state:'hidden'});
  await page.getByText('home_empty',{exact:true}).first().waitFor();
  await home();
  await resource('home_empty').waitFor();
  check('zero-row table exits onboarding, opens the browser, and survives resource search alongside a view');

  // A write whose accidental replay can be detected in the engine even without a history entry.
  const writeSql='CREATE TABLE unintended_replay AS SELECT 1 AS value';
  await page.reload({waitUntil:'commit'});
  await welcome.waitFor({timeout:90000});
  await createResource('CREATE SCHEMA prior_work');
  await resources.getByRole('button',{name:'prior_work'}).waitFor();
  await page.evaluate(async({prefix,writeSql})=>{
    const {useSqlEditorStore}=await import(`${prefix}hooks/store/useSqlEditorStore.ts`);
    useSqlEditorStore.getState().addHistory({id:'home-write',sql:writeSql,status:'success',timestamp:Date.now(),databaseName:'memory',schemaName:'prior_work',executionTime:1,rowCount:1});
  },{prefix,writeSql});
  const restore=page.getByRole('button',{name:/载入查询 CREATE TABLE unintended_replay/});
  await restore.waitFor();
  await welcome.waitFor({state:'hidden'});
  await restore.click();
  await verifyEditor(writeSql);
  const currentScope=()=>page.evaluate(async prefix=>(await import(`${prefix}services/duckdbService.ts`)).duckDBService.getCurrentCatalogAndSchema(),prefix);
  assert.deepEqual(await currentScope(),{catalog:'memory',schema:'prior_work'});
  // Exercise delayed editor effects before changing the document or unmounting it.
  await page.waitForTimeout(500);
  const assertNotReplayed=async()=>assert.deepEqual(await page.evaluate(async prefix=>{
    const {duckDBService}=await import(`${prefix}services/duckdbService.ts`);
    const {useSqlEditorStore}=await import(`${prefix}hooks/store/useSqlEditorStore.ts`);
    const tables=await duckDBService.query("SELECT table_name FROM information_schema.tables WHERE table_name='unintended_replay'");
    return {tables,history:useSqlEditorStore.getState().history.length};
  },prefix),{tables:[],history:1});
  await assertNotReplayed();
  const draftSql='SELECT 75 AS restored_draft';
  await editor.fill(draftSql);
  await verifyEditor(draftSql);
  await home();
  const draft=page.getByRole('button',{name:/^继续编辑 /}).first();
  await draft.waitFor();
  await page.waitForFunction(async({prefix,draftSql})=>{
    const {dbService}=await import(`${prefix}services/dbService.ts`);
    return (await dbService.getDomainSetting('workbench-workspace','memory'))?.tabs.some(tab=>tab.isDirty&&tab.sql===draftSql);
  },{prefix,draftSql});
  await assertNotReplayed();
  await page.reload({waitUntil:'commit'});
  await draft.waitFor({timeout:90000});
  await welcome.waitFor({state:'hidden'});
  // The temporary schema is gone. A failed restore must not open the wrong schema.
  await draft.click();
  await page.getByText(/查询环境未能恢复/).first().waitFor();
  assert.equal((await currentScope()).schema,'main');
  await createResource('CREATE SCHEMA prior_work');
  await resources.getByRole('button',{name:'prior_work'}).waitFor();
  await page.locator('.resume-draft').getByText(draftSql,{exact:true}).waitFor();
  await inspectWorkspace('recent',[button('新建查询'),button('导入数据'),draft,restore]);
  await draft.click();
  await verifyEditor(draftSql);
  assert.equal((await currentScope()).schema,'prior_work');
  await home();
  await draft.waitFor();
  check('history-only workspace loads a write without replay and restores edited SQL after reload');
  await page.evaluate(async({prefix,catalog})=>{
    const {duckDBService:engine}=await import(`${prefix}services/duckdbService.ts`);
    const {dbService:db}=await import(`${prefix}services/dbService.ts`);
    const {loadDashboardFixture}=await import(`${prefix}test/dashboardFixture.ts`);
    const bytes=await loadDashboardFixture(location.href);
    await engine.registerFileBuffer('home-governance.duckdb',bytes);
    await engine.query(`ATTACH 'home-governance.duckdb' AS ${catalog} (READ_ONLY)`);
    const table=`${catalog}.main.fiat_transactions`,now=Date.now();
    const queries=[
      {id:'home-real-kpi',name:'真实记录数',sql:`SELECT COUNT(*) records FROM ${table}`,widgetType:'value',charts:[{id:'count',title:'真实记录数',type:'counter',xKey:'',yKeys:['records']}]},
      {id:'home-real-chart',name:'渠道金额 · 长标题与中文标签稳定性检查',sql:`SELECT channel,SUM(amount) amount FROM ${table} GROUP BY channel ORDER BY channel`,widgetType:'chart',charts:[{id:'channel',title:'渠道金额',type:'bar',xKey:'channel',yKeys:['amount'],showLegend:true}]},
      {id:'home-real-table',name:'真实订单',sql:`SELECT fiat_order_id,channel,amount FROM ${table} ORDER BY fiat_order_id`,widgetType:'table'},
      {id:'home-real-empty',name:'空结果',sql:`SELECT * FROM ${table} WHERE FALSE`,widgetType:'table'},
      {id:'home-real-error',name:'失败查询',sql:`SELECT missing_column_for_acceptance FROM ${table}`,widgetType:'table'},
    ];
    for(const query of queries)await db.saveQuery({...query,databaseName:catalog,createdAt:now});
    for(const count of [1,12,36])await db.saveDashboard({id:`home-real-${count}`,name:`真实 ${count} 组件`,databaseName:catalog,createdAt:now,updatedAt:now,formatVersion:2,layoutLocked:true,
      context:{filters:[],refreshSeconds:0},items:Array.from({length:count},(_,index)=>({i:`real-${index}`,savedQueryId:queries[index%3].id,x:(index%3)*4,y:Math.floor(index/3)*6,w:4,h:6}))});
    await db.saveDashboard({id:'home-real-states',name:'空与错误状态',databaseName:catalog,createdAt:now,updatedAt:now,formatVersion:2,layoutLocked:true,
      items:[{i:'empty',savedQueryId:'home-real-empty',x:0,y:0,w:6,h:6},{i:'error',savedQueryId:'home-real-error',x:6,y:0,w:6,h:6}]});
    await db.saveDashboard({id:'home-real-repair',name:'旧布局恢复验收',databaseName:catalog,createdAt:now,updatedAt:now,formatVersion:2,layoutLocked:true,
      items:[{i:'repair-a',savedQueryId:'home-real-kpi',x:0,y:0,w:6,h:6},{i:'repair-b',savedQueryId:'home-real-chart',x:0,y:0,w:6,h:6}]});
    await db.saveDomainSetting('active-home-view','home-real-1',catalog);
    window.dispatchEvent(new CustomEvent('duckdb-database-changed'));
    window.dispatchEvent(new CustomEvent('duckdb-schema-changed'));
  },{prefix,catalog});
  const selectDatabase=async name=>{
    await resources.locator('button[aria-haspopup="listbox"]').first().click();
    await page.getByRole('option').filter({hasText:name}).first().click();
  };
  await selectDatabase(catalog);
  const cards=page.locator('[data-widget-id]');
  const loaded=async count=>{
    await page.waitForFunction(count=>document.querySelectorAll('[data-widget-id] [data-result-at]').length===count &&
      ![...document.querySelectorAll('[data-widget-id] [role="status"]')].some(e=>e.textContent.includes('正在刷新')),count,{timeout:120000});
    assert.equal(await cards.count(),count);
  };
  await loaded(1);
  await page.locator('.studio-storage').getByText('只读',{exact:true}).waitFor();
  assert.equal(await button('导入数据').count(),0);
  assert.equal(await button('新建数据表').count(),0);
  assert.equal(await draft.count(),0);
  assert.equal(await restore.count(),0);
  await page.locator('.workspace-home-main').evaluate(el=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File(['id'], 'blocked.csv',{type:'text/csv'}));
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
  });
  await page.getByText('当前数据库只读，请切换到可写数据库后再导入',{exact:true}).first().waitFor();
  assert.equal(await page.getByRole('heading',{name:/数据导入/}).count(),0);
  check('read-only database switch hides the memory draft and query');
  assert.ok((await page.locator('[data-build-id]').first().getAttribute('data-build-id'))?.includes('-'));
  check('formal home loads its readonly DuckDB fixture and exposes build identity');
  const geometry=async()=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const rectangles=await cards.evaluateAll(es=>es.map(e=>({id:e.getAttribute('data-widget-id'),...e.getBoundingClientRect().toJSON()})));
    const viewport=page.viewportSize();
    for(const r of rectangles)assert.ok(r.width>0&&r.height>0&&r.x>=0&&r.right<=viewport.width+1,`outside viewport ${r.id}`);
    for(let i=0;i<rectangles.length;i++)for(let j=i+1;j<rectangles.length;j++){
      const a=rectangles[i],b=rectangles[j];assert.ok(a.right<=b.x+1||b.right<=a.x+1||a.bottom<=b.y+1||b.bottom<=a.y+1,`overlap ${a.id}/${b.id}`);
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const canvases=await cards.locator('canvas').evaluateAll(es=>es.map(c=>{
      const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let painted=0;for(let i=3;i<pixels.length;i+=64)if(pixels[i])painted++;
      return {width:c.width,height:c.height,painted};
    }));
    assert.ok(canvases.every(c=>c.width>0&&c.height>0&&c.painted>100),'undrawable canvas');
  };
  const selectView=async(count)=>{await page.getByRole('combobox',{name:'工作台视图'}).selectOption(`home-real-${count}`);await loaded(count);};
  for(const count of [1,12,36]) {
    await selectView(count);
    const saved=await page.evaluate(async({prefix,catalog,count})=>{
      const {dbService}=await import(`${prefix}services/dbService.ts`);return (await dbService.getDashboards(catalog)).find(b=>b.id===`home-real-${count}`).items;
    },{prefix,catalog,count});
    for(const theme of ['dark','light']) {
      const toggle=page.getByRole('button',{name:theme==='light'?'切换为浅色模式':'切换为深色模式',exact:true});
      if(await toggle.count())await toggle.click();
      for(const [width,height] of sizes) {
        await page.setViewportSize({width,height});await geometry();
        await page.screenshot({path:path.join(output,`home-${count}-${theme}-${width}.png`)});
      }
    }
    const after=await page.evaluate(async({prefix,catalog,count})=>{
      const {dbService}=await import(`${prefix}services/dbService.ts`);return (await dbService.getDashboards(catalog)).find(b=>b.id===`home-real-${count}`).items;
    },{prefix,catalog,count});
    assert.deepEqual(after,saved);
    check(`${count} real widgets: both themes, seven widths, painted charts, no overlap/overflow, saved layout unchanged`);
  }
  await page.setViewportSize({width:1440,height:1000});await selectView(12);
  await page.getByRole('button',{name:/AI 助手/}).first().click();
  await page.getByRole('complementary',{name:'AI Copilot 侧边栏'}).waitFor();await geometry();
  await page.getByRole('button',{name:'收起侧边栏',exact:true}).click();await geometry();
  await page.getByRole('button',{name:'新建查询',exact:true}).click();
  await page.getByRole('tab',{name:/仪表盘/}).click();await loaded(12);
  check('sidebar collapse/expand and SQL navigation return preserve the formal home');
  await page.locator('[data-widget-id="real-1"]').getByRole('button',{name:/更多组件选项/}).click();
  await page.getByRole('button',{name:'全屏查看',exact:true}).click();await page.getByRole('dialog').waitFor();
  await page.setViewportSize({width:390,height:1000});assert.ok(await page.getByRole('dialog').locator('canvas').evaluate(c=>c.width>0&&c.height>0));
  await page.getByRole('button',{name:'关闭全屏透视',exact:true}).click();await page.setViewportSize({width:1440,height:1000});
  await page.getByRole('button',{name:'编辑布局',exact:true}).click();
  const handle=page.locator('[data-widget-id="real-0"] .react-resizable-handle-se');await handle.scrollIntoViewIfNeeded();const box=await handle.boundingBox();assert.ok(box);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y+box.height/2+70,{steps:10});await page.mouse.up();
  await page.waitForFunction(async({prefix,catalog})=>{
    const {dbService}=await import(`${prefix}services/dbService.ts`);
    return (await dbService.getDashboards(catalog)).find(b=>b.id==='home-real-12').items.find(i=>i.i==='real-0').h>6;
  },{prefix,catalog},{timeout:60000});
  await page.getByRole('button',{name:'完成编辑',exact:true}).click();await page.getByRole('button',{name:'编辑布局',exact:true}).waitFor();
  const savedEdit=await page.evaluate(async({prefix,catalog})=>{
    const {dbService}=await import(`${prefix}services/dbService.ts`);return (await dbService.getDashboards(catalog)).find(b=>b.id==='home-real-12').items;
  },{prefix,catalog});
  await page.reload({waitUntil:'commit',timeout:60000});
  await page.getByRole('banner',{name:'全局工作区顶栏'}).waitFor({timeout:120000});
  // This is a buffered readonly source, intentionally not imported into OPFS.
  // Reattach the same bytes after reload; never recreate queries or board configuration.
  await page.evaluate(async({prefix,catalog})=>{
    const {duckDBService:engine}=await import(`${prefix}services/duckdbService.ts`);
    const {loadDashboardFixture}=await import(`${prefix}test/dashboardFixture.ts`);
    const bytes=await loadDashboardFixture(location.href);
    await engine.registerFileBuffer('home-governance.duckdb',bytes);
    await engine.query(`ATTACH 'home-governance.duckdb' AS ${catalog} (READ_ONLY)`);
    window.dispatchEvent(new CustomEvent('duckdb-database-changed'));
    window.dispatchEvent(new CustomEvent('duckdb-schema-changed'));
  },{prefix,catalog});
  await selectDatabase(catalog);await loaded(12);await geometry();
  assert.deepEqual(await page.evaluate(async({prefix,catalog})=>{
    const {dbService}=await import(`${prefix}services/dbService.ts`);return (await dbService.getDashboards(catalog)).find(b=>b.id==='home-real-12').items;
  },{prefix,catalog}),savedEdit);
  check('formal fullscreen, resize, save, lock and reload/reattach preserve saved geometry');
  await selectDatabase('memory');await cards.first().waitFor({state:'detached',timeout:60000});
  await draft.waitFor();await restore.waitFor();
  await selectDatabase(catalog);await loaded(12);
  assert.equal(await draft.count(),0);assert.equal(await restore.count(),0);
  check('database switch removes prior widgets and restores the selected persisted view');
  await page.getByRole('combobox',{name:'工作台视图'}).selectOption('home-real-repair');await loaded(2);await geometry();
  await page.getByRole('button',{name:'视图设置',exact:true}).click();
  await page.getByRole('button',{name:'恢复整理前配置',exact:true}).click();
  await page.getByTestId('readable-board').waitFor();await loaded(2);await geometry();
  assert.deepEqual(await page.evaluate(async({prefix,catalog})=>{
    const {dbService}=await import(`${prefix}services/dbService.ts`);return (await dbService.getDashboards(catalog)).find(b=>b.id==='home-real-repair').items.map(i=>i.y);
  },{prefix,catalog}),[0,0]);
  check('overlapping legacy view auto-repairs and restores through the formal UI without overlap');
  assert.deepEqual(errors,[]);
  await page.getByRole('combobox',{name:'工作台视图'}).selectOption('home-real-states');
  await page.waitForFunction(()=>document.querySelector('[data-widget-id="empty"] [data-result-total]')?.getAttribute('data-result-total')==='0',{},{timeout:60000});
  await page.getByRole('button',{name:'重试',exact:true}).waitFor();
  assert.equal(await cards.count(),2);await geometry();
  check('real empty result and SQL error remain confined to their cards');
  await createResource("ATTACH ':memory:' AS resume_catalog");
  await selectDatabase('resume_catalog');
  await page.locator('.workspace-active-path').filter({hasText:'resume_catalog'}).waitFor();
  await createResource("CREATE SCHEMA project_data");
  await resources.getByRole('button',{name:'project_data',exact:true}).click();
  await page.locator('.workspace-current-schema').getByText('project_data').waitFor();
  await createResource('CREATE TABLE scoped_asset(id INTEGER)');
  await resource('scoped_asset').waitFor();
  await selectDatabase('memory');
  await button('打开数据库 resume_catalog').click();
  await resource('scoped_asset').waitFor();
  assert.deepEqual(await currentScope(),{catalog:'resume_catalog',schema:'project_data'});
  check('recent database restores the last schema and its resources');
  await verifyImportResume(browser, base, output);
  check('CSV preview, inferred values, automatic analysis scope and history reuse');
  await writeFile(path.join(output,'results.json'),JSON.stringify({passed:true,checks,errors},null,2));
} catch(error) {
  await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  await writeFile(path.join(output,'failure.txt'),await page?.locator('body').innerText().catch(()=>'') || '');
  await writeFile(path.join(output,'results.json'),JSON.stringify({passed:false,checks,errors,error:String(error.stack||error)},null,2));
  console.error(error);process.exitCode=1;
} finally {await context?.tracing.stop({path:path.join(output,'trace.zip')}).catch(()=>{});await browser?.close();server?.kill();}

async function verifyImportResume(browser, url, output) {
  const flow = await browser.newPage({viewport:{width:1440,height:900}});
  const click = name => flow.getByRole('button',{name,exact:true}).click();
  const capture = name => flow.screenshot({path:path.join(output,'csv-'+name+'.png')});
  const home = () => click('DuckDB Studio · 返回首页仪表盘');
  try {
    await flow.goto(url,{waitUntil:'commit'});
    await flow.getByRole('heading',{name:'从数据开始'}).waitFor({timeout:120000});
    await click('导入数据');
    await flow.getByLabel('选择本地文件').setInputFiles({
      name:'stations.csv',mimeType:'text/csv',
      buffer:Buffer.from('station_id,site,temperature_c\n001,北站,18.5\n002,南站,21\n003,西站,\n'),
    });
    const field=flow.getByRole('textbox',{name:'station_id 的目标列名'});
    await field.waitFor();
    await capture('desktop');
    await flow.setViewportSize({width:390,height:844});
    await click('查看预览');
    await field.focus();
    for(const width of [390,320,768,1024]){
      await flow.setViewportSize({width,height:844});
      await flow.evaluate(()=>document.fonts.ready);
      const box=await field.boundingBox();
      assert.ok(box && box.width>=130 && box.x+box.width<=width,JSON.stringify(box));
      await capture(String(width));
    }
    await flow.setViewportSize({width:1440,height:900});
    await click('开始导入 Import');
    await flow.getByRole('dialog',{name:'数据导入'}).waitFor({state:'hidden'});
    await flow.getByRole('cell',{name:'001',exact:true}).waitFor();
    await flow.getByRole('cell',{name:'北站',exact:true}).waitFor();
    await flow.getByRole('cell',{name:'NULL',exact:true}).waitFor();
    await home();
    await flow.getByRole('button',{name:'已保存分析 0 当前 Schema'}).waitFor();
    await capture('resources');
    await click('更多操作 stations_imported');
    await click('查前 100 行 stations_imported');
    await flow.getByText('001',{exact:true}).first().waitFor();
    await home();
    for(let i=0;i<2;i++){
      await click('载入查询 查询结果');
      await flow.getByRole('textbox',{name:'SQL 查询编辑器'}).waitFor();
      await flow.waitForFunction(()=>document.querySelector('.cm-content')?.textContent==='SELECT * FROM "stations_imported" LIMIT 100;');
      await home();
      await flow.getByRole('button',{name:'执行记录 1 当前库'}).waitFor();
      await flow.getByRole('button',{name:'未完成草稿 1 当前库'}).waitFor();
      await flow.getByRole('button',{name:'已保存分析 0 当前 Schema'}).waitFor();
    }
    await capture('resumed');
  } catch(error) {
    await capture('failure');
    await writeFile(path.join(output,'csv-failure.txt'),await flow.locator('body').ariaSnapshot());
    throw error;
  } finally { await flow.close(); }
}
