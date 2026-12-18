// @vitest-environment jsdom
import {beforeEach,expect,it,vi} from 'vitest';

beforeEach(()=>{localStorage.clear();vi.resetModules();});
it('persists only real analysis catalogs, deduplicates visits and caps the list',async()=>{
  const {recordWorkspaceVisit,readWorkspaceVisits}=await import('./workspaceRecents');
  for(const name of ['memory','temp','system','duckdb_manager_workspace'])recordWorkspaceVisit(name);
  expect(readWorkspaceVisits()).toEqual([]);
  for(let i=0;i<8;i++)recordWorkspaceVisit(`catalog_${i}`);
  recordWorkspaceVisit('catalog_2');recordWorkspaceVisit('catalog_2');
  expect(readWorkspaceVisits()).toHaveLength(6);
  expect(readWorkspaceVisits().filter(v=>v.catalog==='catalog_2')).toHaveLength(1);
  expect(readWorkspaceVisits()[0].catalog).toBe('catalog_2');
});
it('ignores malformed storage and rejects non-visit records',async()=>{
  const {readWorkspaceVisits}=await import('./workspaceRecents');
  localStorage.setItem('duckdb-workspace-visits-v1','{broken');expect(readWorkspaceVisits()).toEqual([]);
  localStorage.setItem('duckdb-workspace-visits-v1',JSON.stringify([null,{catalog:'A',visitedAt:'bad'},{catalog:'B',visitedAt:1},{catalog:'memory',visitedAt:2}]));
  expect(readWorkspaceVisits()).toEqual([{catalog:'B',visitedAt:1}]);
});
it('does not persist a late initial scope after the tracking subscription is removed',async()=>{
  const {trackWorkspaceVisits,readWorkspaceVisits}=await import('./workspaceRecents');
  let finish!:(scope:{catalog:string})=>void;
  const stop=trackWorkspaceVisits(()=>new Promise(resolve=>{finish=resolve;}));stop();
  finish({catalog:'stale'});await Promise.resolve();
  expect(readWorkspaceVisits()).toEqual([]);
  window.dispatchEvent(new CustomEvent('duckdb-database-changed',{detail:{catalog:'detached'}}));
  expect(readWorkspaceVisits()).toEqual([]);
});

it('records a real return after visiting temporary memory without listing that temporary space',async()=>{
  const clock=vi.spyOn(Date,'now');
  try {
    const {recordWorkspaceVisit,readWorkspaceVisits}=await import('./workspaceRecents');
    clock.mockReturnValue(100);recordWorkspaceVisit('research');
    recordWorkspaceVisit('memory');
    clock.mockReturnValue(200);recordWorkspaceVisit('research');
    expect(readWorkspaceVisits()).toEqual([{catalog:'research',visitedAt:200}]);
  }finally{clock.mockRestore();}
});

it('keeps the confirmed switch ahead of a slower initial catalog read',async()=>{
  const {trackWorkspaceVisits,readWorkspaceVisits}=await import('./workspaceRecents');
  let finish!:(scope:{catalog:string})=>void;
  const stop=trackWorkspaceVisits(()=>new Promise(resolve=>{finish=resolve;}));
  window.dispatchEvent(new CustomEvent('duckdb-database-changed',{detail:{catalog:'latest'}}));
  finish({catalog:'stale'});await Promise.resolve();stop();
  expect(readWorkspaceVisits().map(v=>v.catalog)).toEqual(['latest']);
});

it('tracks schema changes in a single catalog and keeps legacy records readable',async()=>{
  const {trackWorkspaceVisits,readWorkspaceVisits}=await import('./workspaceRecents');
  localStorage.setItem('duckdb-workspace-visits-v1',JSON.stringify([{catalog:'old',visitedAt:1}]));
  const stop=trackWorkspaceVisits(async()=>({catalog:'research',schema:'main'}));
  await Promise.resolve();
  window.dispatchEvent(new CustomEvent('duckdb-database-changed',{detail:{catalog:'research',schema:'sales data'}}));
  stop();
  expect(readWorkspaceVisits()).toEqual([expect.objectContaining({catalog:'research',schema:'sales data'}),{catalog:'old',visitedAt:1}]);
});
