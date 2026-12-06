// @vitest-environment jsdom
import {it,expect,vi} from 'vitest';
const api=vi.hoisted(()=>({save:vi.fn(),read:vi.fn(),notify:vi.fn()}));
vi.mock('../dbService',()=>({dbService:{saveDomainSetting:api.save,getDomainSetting:api.read}}));
vi.mock('../toastService',()=>({toastService:{show:api.notify}}));
import {persistDraftWorkspace,getDraftState,activateDraftTab,renameDraftTab,removeDraftTab} from './draftWorkspace';
const draft=(sql:string)=>({tabs:[{id:'one',title:'one.sql',sql,isDirty:true,schemaName:'sales'}],activeTabId:'one'});
it('serializes writes and retains the newest SQL',async()=>{
 let finish!:()=>void;api.save.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;})).mockResolvedValue(undefined);
 const first=persistDraftWorkspace('serial',draft('SELECT 1'));
 await vi.waitFor(()=>expect(api.save).toHaveBeenCalledOnce());
 const second=persistDraftWorkspace('serial',draft('SELECT 2'));
 expect(getDraftState('serial')?.workspace.tabs[0].sql).toBe('SELECT 2');
 finish();await first;await second;
 expect(api.save.mock.calls.at(-1)?.[1].tabs[0].sql).toBe('SELECT 2');expect(getDraftState('serial')?.status).toBe('saved');
});
it('keeps failed drafts in memory and retries through the visible notification action',async()=>{
 api.save.mockRejectedValueOnce(new Error('disk full'));
 expect(await persistDraftWorkspace('failure',draft('SELECT 3'))).toBe(false);
 expect(getDraftState('failure')).toMatchObject({status:'error',workspace:draft('SELECT 3')});
 const actions=api.notify.mock.calls.at(-1)?.[4];expect(actions[0].label).toBe('重试保存');actions[0].onClick();
 await vi.waitFor(()=>expect(getDraftState('failure')?.status).toBe('saved'));
});
it('activates the requested tab without duplicating or replacing the other drafts',async()=>{
 const workspace={tabs:[...draft('SELECT 1').tabs,{id:'two',title:'two.sql',sql:'SELECT 2',schemaName:'private',isDirty:true}],activeTabId:'one'};
 api.read.mockResolvedValue(workspace);await activateDraftTab('choose','two');
 expect(getDraftState('choose')?.workspace).toEqual({...workspace,activeTabId:'two'});
});

it('renames with a modification time and rejects empty names without replacing SQL',async()=>{
 api.read.mockResolvedValue(draft('SELECT 44'));await renameDraftTab('rename','one','  renamed.sql  ');
 expect(getDraftState('rename')?.workspace.tabs[0]).toMatchObject({title:'renamed.sql',sql:'SELECT 44',updatedAt:expect.any(Number)});
 await expect(renameDraftTab('rename','one','   ')).rejects.toThrow('1 至 120');
});
it('undoes removal by merging with newer edits instead of restoring an old workspace',async()=>{
 const workspace={tabs:[...draft('SELECT 1').tabs,{id:'two',title:'two.sql',sql:'SELECT 2',isDirty:true}],activeTabId:'one'};
 api.read.mockResolvedValue(workspace);await removeDraftTab('undo','one');
 const undo=api.notify.mock.calls.at(-1)?.[4][0];expect(undo.label).toBe('撤销移除');
 const current=getDraftState('undo')!.workspace;await persistDraftWorkspace('undo',{...current,tabs:[{...current.tabs[0],sql:'SELECT 200'}]});undo.onClick();
 await vi.waitFor(()=>expect(getDraftState('undo')?.workspace.tabs).toHaveLength(2));
 expect(getDraftState('undo')?.workspace.tabs.map(tab=>tab.sql)).toEqual(['SELECT 1','SELECT 200']);expect(getDraftState('undo')?.workspace.activeTabId).toBe('two');
});
