// @vitest-environment jsdom
import React from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
const api=vi.hoisted(()=>({scope:{catalog:'A',schema:'main'},getQueries:vi.fn(),getAnalyses:vi.fn(),getWorkspace:vi.fn(),save:vi.fn()}));
vi.mock('../../../services/duckdbService',()=>({duckDBService:{getCurrentCatalogAndSchema:async()=>api.scope}}));
vi.mock('../../../services/dbService',()=>({dbService:{saveDomainSetting:api.save,getQueries:(...args:unknown[])=>api.getQueries(...args),getDomainSetting:(key:string,...args:unknown[])=>key==='workbench-workspace'?api.getWorkspace(...args):api.getAnalyses(key,...args)}}));
import {WorkspaceResume} from './WorkspaceResume';
const props={catalog:'A',schema:'main',history:[],revision:0,contexts:[],onDatabase:vi.fn(),onManageDatabases:vi.fn(),onQuery:vi.fn(),onAnalysis:vi.fn()};
beforeEach(()=>{localStorage.clear();vi.clearAllMocks();api.scope={catalog:'A',schema:'main'};api.save.mockResolvedValue(undefined);api.getWorkspace.mockResolvedValue(undefined);api.getQueries.mockResolvedValue([]);api.getAnalyses.mockResolvedValue([]);});
afterEach(cleanup);
it('loads only the current database query and opens it through the editor callback',async()=>{
  render(<WorkspaceResume {...props} history={[{id:'a',databaseName:'A',sql:'SELECT 42',timestamp:1,status:'success'},{id:'b',databaseName:'B',sql:'SELECT secret',timestamp:2,status:'success'}]}/>);
  fireEvent.click(screen.getByRole('button',{name:'载入查询 SELECT 42'}));
  expect(props.onQuery).toHaveBeenCalledWith('SELECT 42',undefined);
  expect(screen.queryByRole('button',{name:/secret/})).toBeNull();
  await waitFor(()=>expect(api.getQueries).toHaveBeenCalledWith('A'));
});
it('rejects an old catalog response and keeps saved analyses in their own schema',async()=>{
  let finish!:(value:any[])=>void;api.getAnalyses.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(<WorkspaceResume {...props}/>);
  await waitFor(()=>expect(api.getAnalyses).toHaveBeenCalledOnce());
  api.scope={catalog:'B',schema:'main'};
  api.getAnalyses.mockResolvedValue([{id:'b',title:'B analysis',databaseName:'B',schemaName:'main',savedAt:2},{id:'other',title:'Private schema',databaseName:'B',schemaName:'private',savedAt:3}]);
  view.rerender(<WorkspaceResume {...props} catalog="B"/>);
  await screen.findByRole('button',{name:'打开分析 B analysis'});
  finish([{id:'a',title:'Stale A',databaseName:'A',schemaName:'main',savedAt:1}]);
  await waitFor(()=>expect(screen.queryByText('Stale A')).toBeNull());
  expect(screen.queryByText('Private schema')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'打开分析 B analysis'}));expect(props.onAnalysis).toHaveBeenCalledWith(expect.objectContaining({id:'b'}));
});
it('sends an unavailable recent database to management instead of creating or guessing a connection',async()=>{
  localStorage.setItem('duckdb-workspace-visits-v1',JSON.stringify([{catalog:'offline',visitedAt:1}]));
  render(<WorkspaceResume {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'管理未连接数据库 offline'}));
  expect(props.onManageDatabases).toHaveBeenCalledOnce();expect(props.onDatabase).not.toHaveBeenCalled();
  await waitFor(()=>expect(api.getQueries).toHaveBeenCalledOnce());
});

it('resumes the persisted active dirty tab without injecting SQL into a new tab',async()=>{
 api.getWorkspace.mockResolvedValue({tabs:[{id:'one',title:'old.sql',sql:'SELECT 1',isDirty:true},{id:'two',title:'draft.sql',sql:'SELECT 2',isDirty:true}],activeTabId:'two',schemaName:'sales'});
 const onDraft=vi.fn();render(<WorkspaceResume {...props} onDraft={onDraft}/>);
 fireEvent.click(await screen.findByRole('button',{name:'继续编辑 draft.sql'}));
 expect(onDraft).toHaveBeenCalledWith('two','sales');expect(props.onQuery).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'继续编辑 old.sql'})).toBeTruthy();
});
it('shows status, schema and bounded query names, preserves full SQL and opens full lists',async()=>{
 const sql='SELECT '+Array(80).fill('value').join(',');const onAllQueries=vi.fn(),onAllAnalyses=vi.fn();
 api.getAnalyses.mockResolvedValue([{id:'analysis',title:'Actual analysis',databaseName:'A',schemaName:'main',savedAt:1}]);
 render(<WorkspaceResume {...props} onAllQueries={onAllQueries} onAllAnalyses={onAllAnalyses} history={[{id:'q',databaseName:'A',schemaName:'sales',title:'review.sql',sql,timestamp:1,status:'error'}]}/>);
 fireEvent.click(screen.getByRole('button',{name:'载入查询 review.sql'}));expect(props.onQuery).toHaveBeenCalledWith(sql,'sales');
 expect(screen.getByText(/执行失败 · sales/)).toBeTruthy();expect(screen.getByText(sql)).toBeTruthy();
 fireEvent.click(await screen.findByRole('button',{name:'查看全部查询'}));fireEvent.click(await screen.findByRole('button',{name:'查看全部分析'}));
 expect(onAllQueries).toHaveBeenCalledOnce();expect(onAllAnalyses).toHaveBeenCalledOnce();
});
it('keeps a loading region and clears it after an empty read',async()=>{
 render(<WorkspaceResume {...props}/>);expect(screen.getByRole('status').textContent).toContain('正在读取');
 await waitFor(()=>expect(screen.queryByRole('heading',{name:'继续上次工作'})).toBeNull());expect(screen.queryByRole('status')).toBeNull();
});

it('keeps identical SQL from different schemas as distinct recent work',async()=>{
 render(<WorkspaceResume {...props} history={[{id:'a',databaseName:'A',schemaName:'sales',sql:'SELECT 1',timestamp:1,status:'success'},{id:'b',databaseName:'A',schemaName:'private',sql:'SELECT 1',timestamp:2,status:'success'}]}/>);
 expect(screen.getAllByRole('button',{name:'载入查询 SELECT 1'})).toHaveLength(2);
 await waitFor(()=>expect(api.getQueries).toHaveBeenCalledOnce());
});

it('keeps other dirty tabs visible when the last active tab is blank and preserves each schema',async()=>{
 api.getWorkspace.mockResolvedValue({tabs:[{id:'blank',title:'blank.sql',sql:''},{id:'a',title:'a.sql',sql:'SELECT 1',schemaName:'sales',isDirty:true},{id:'b',title:'b.sql',sql:'SELECT 2',schemaName:'private',isDirty:true}],activeTabId:'blank',schemaName:'main'});
 const onDraft=vi.fn();render(<WorkspaceResume {...props} onDraft={onDraft}/>);
 fireEvent.click(await screen.findByRole('button',{name:'继续编辑 b.sql'}));expect(onDraft).toHaveBeenCalledWith('b','private');
 expect(screen.getAllByText(/草稿已保留/)).toHaveLength(2);
});
it('keeps analyses and drafts visible when saved queries fail, then retries the failed read',async()=>{
 api.getQueries.mockRejectedValueOnce(new Error('unavailable'));
 api.getAnalyses.mockResolvedValue([{id:'ok',title:'Preserved analysis',databaseName:'A',schemaName:'main',savedAt:1}]);
 api.getWorkspace.mockResolvedValue({tabs:[{id:'a',title:'a.sql',sql:'SELECT 1',isDirty:true}],activeTabId:'a'});
 render(<WorkspaceResume {...props} onDraft={vi.fn()}/>);
 await screen.findByRole('button',{name:'打开分析 Preserved analysis'});expect(screen.getByRole('button',{name:'继续编辑 a.sql'})).toBeTruthy();
 expect(screen.getByRole('status').textContent).toContain('最近保存的查询暂时无法读取');
 fireEvent.click(screen.getByRole('button',{name:'重试'}));await waitFor(()=>expect(screen.queryByRole('status')).toBeNull());
});

it('merges saved and executed queries by time before taking the two most recent',async()=>{
 api.getQueries.mockResolvedValue([{id:'saved',databaseName:'A',name:'Just saved',sql:'SELECT 3',createdAt:300}]);
 render(<WorkspaceResume {...props} history={[{id:'old',databaseName:'A',sql:'SELECT 1',timestamp:100,status:'success'},{id:'middle',databaseName:'A',sql:'SELECT 2',timestamp:200,status:'success'}]}/>);
 await screen.findByRole('button',{name:'载入查询 Just saved'});expect(screen.queryByRole('button',{name:'载入查询 SELECT 1'})).toBeNull();
 const buttons=screen.getAllByRole('button',{name:/载入查询/});expect(buttons[0].getAttribute('aria-label')).toBe('载入查询 Just saved');
});
it('shows analyses immediately while the saved-query read is still pending',async()=>{
 let finish!:(rows:unknown[])=>void;api.getQueries.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 api.getAnalyses.mockResolvedValue([{id:'fast',title:'Fast analysis',databaseName:'A',schemaName:'main',savedAt:1}]);
 render(<WorkspaceResume {...props}/>);await screen.findByRole('button',{name:'打开分析 Fast analysis'});expect(screen.getByRole('status').textContent).toContain('最近保存的查询');
 finish([]);await waitFor(()=>expect(screen.queryByRole('status')).toBeNull());
});
it('limits drafts to three, expands the rest and renames without changing SQL',async()=>{
 api.scope={catalog:'Manage',schema:'main'};const tabs=Array.from({length:4},(_,i)=>({id:String(i),title:'draft'+i,sql:'SELECT '+i,isDirty:true,updatedAt:100+i,schemaName:'main'}));api.getWorkspace.mockResolvedValue({tabs,activeTabId:'0'});
 render(<WorkspaceResume {...props} catalog="Manage" onDraft={vi.fn()}/>);
 await screen.findByRole('button',{name:'继续编辑 draft3'});expect(screen.getAllByRole('button',{name:/继续编辑/})).toHaveLength(3);
 fireEvent.click(screen.getByRole('button',{name:'查看其余 1 份草稿'}));expect(screen.getAllByRole('button',{name:/继续编辑/})).toHaveLength(4);
 fireEvent.click(screen.getByRole('button',{name:'重命名草稿 draft3'}));fireEvent.change(screen.getByRole('textbox',{name:'草稿名称'}),{target:{value:'Monthly review'}});fireEvent.click(screen.getByRole('button',{name:'保存名称'}));
 await screen.findByRole('button',{name:'继续编辑 Monthly review'});expect(api.save.mock.calls.at(-1)?.[1].tabs.find((t:any)=>t.id==='3').sql).toBe('SELECT 3');
});

it('counts explicit saves while excluding generated and legacy suggestions',async()=>{
  const base={databaseName:'A',schemaName:'main',savedAt:1,note:'数据概况：3 条记录'};
  api.getAnalyses.mockResolvedValue([
    {...base,id:'analysis:discovered:A:main:x:count',title:'Legacy'},
    {...base,id:'auto',origin:'automatic',title:'Suggested'},
    {...base,id:'analysis:discovered:A:main:y:count',origin:'user',title:'Saved'},
  ]);
  render(<WorkspaceResume {...props}/>);
  await screen.findByRole('button',{name:'打开分析 Saved'});
  expect(screen.getAllByRole('button',{name:/打开分析/})).toHaveLength(1);
});
it('resumes an exact history match only within its recorded schema',async()=>{
  const onDraft=vi.fn();
  api.getWorkspace.mockResolvedValue({tabs:[{id:'one',title:'Edited name',schemaName:'main',sql:'SELECT 9',isDirty:true}]});
  const query={id:'q',databaseName:'A',sql:'SELECT 9',timestamp:1,status:'success' as const};
  const view=render(<WorkspaceResume {...props} onDraft={onDraft} history={[{...query,schemaName:'main'}]}/>);
  await screen.findByRole('button',{name:'继续编辑 Edited name'});
  fireEvent.click(screen.getByRole('button',{name:'载入查询 SELECT 9'}));
  expect(onDraft).toHaveBeenCalledWith('one','main');
  view.rerender(<WorkspaceResume {...props} onDraft={onDraft} history={[{...query,schemaName:'other'}]}/>);
  fireEvent.click(screen.getByRole('button',{name:'载入查询 SELECT 9'}));
  expect(props.onQuery).toHaveBeenCalledWith('SELECT 9','other');
});
