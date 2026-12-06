import {dbService} from '../dbService';
import {toastService} from '../toastService';

export interface DraftTab {id:string;title:string;sql:string;isDirty?:boolean;savedSql?:string;schemaName?:string;updatedAt?:number}
export interface DraftWorkspace {tabs:DraftTab[];activeTabId:string;schemaName?:string}
export const DRAFT_STATE_EVENT='workbench-draft-state';
type DraftState={workspace:DraftWorkspace;status:'saving'|'saved'|'error';revision:number};
const states=new Map<string,DraftState>();
const queues=new Map<string,Promise<boolean>>();
export const getDraftState=(catalog:string)=>states.get(catalog);
const emit=()=>{if(typeof window!=='undefined')window.dispatchEvent(new Event(DRAFT_STATE_EVENT));};

/** Serialize writes so an older debounce can never replace a newer draft. */
export function persistDraftWorkspace(catalog:string,workspace:DraftWorkspace):Promise<boolean> {
  const revision=(states.get(catalog)?.revision||0)+1;
  states.set(catalog,{workspace,status:'saving',revision});emit();
  const pending=(queues.get(catalog)||Promise.resolve(true)).then(async()=>{
    try {
      await dbService.saveDomainSetting('workbench-workspace',workspace,catalog);
      if(states.get(catalog)?.revision===revision){states.set(catalog,{workspace,status:'saved',revision});emit();}
      return true;
    } catch {
      if(states.get(catalog)?.revision===revision){
        states.set(catalog,{workspace,status:'error',revision});emit();
        toastService.show('草稿暂未保存，输入仍保留在当前会话','warning','请重试保存后再关闭浏览器',12000,[{label:'重试保存',onClick:()=>{void persistDraftWorkspace(catalog,states.get(catalog)!.workspace);}}]);
      }
      return false;
    }
  });
  queues.set(catalog,pending);
  return pending;
}

export async function activateDraftTab(catalog:string,tabId:string):Promise<boolean> {
  await queues.get(catalog);
  const workspace=(states.get(catalog)?.status!=='saved'?states.get(catalog)?.workspace:undefined)||await dbService.getDomainSetting<DraftWorkspace>('workbench-workspace',catalog);
  if(!workspace?.tabs.some(tab=>tab.id===tabId))throw new Error('该草稿已不存在，请刷新最近工作');
  return persistDraftWorkspace(catalog,{...workspace,activeTabId:tabId});
}

async function editableWorkspace(catalog:string):Promise<DraftWorkspace> {
  await queues.get(catalog);
  const workspace=states.get(catalog)?.workspace||await dbService.getDomainSetting<DraftWorkspace>('workbench-workspace',catalog);
  if(!workspace)throw new Error('没有可管理的草稿，请刷新后重试');
  return workspace;
}

export async function renameDraftTab(catalog:string,id:string,title:string):Promise<boolean> {
  const name=title.trim();
  if(!name || name.length>120)throw new Error('草稿名称须为 1 至 120 个字符');
  const workspace=await editableWorkspace(catalog);
  if(!workspace.tabs.some(tab=>tab.id===id))throw new Error('该草稿已不存在');
  return persistDraftWorkspace(catalog,{...workspace,tabs:workspace.tabs.map(tab=>tab.id===id?{...tab,title:name,updatedAt:Date.now()}:tab)});
}

export async function removeDraftTab(catalog:string,id:string):Promise<boolean> {
  const workspace=await editableWorkspace(catalog);
  const index=workspace.tabs.findIndex(tab=>tab.id===id);
  if(index<0)throw new Error('该草稿已不存在');
  const removed=workspace.tabs[index];
  const tabs=workspace.tabs.filter(tab=>tab.id!==id);
  if(!tabs.length)tabs.push({id:crypto.randomUUID(),title:'query_1.sql',sql:'',isDirty:false});
  const next={...workspace,tabs,activeTabId:workspace.activeTabId===id?tabs[Math.min(index,tabs.length-1)].id:workspace.activeTabId};
  const saved=await persistDraftWorkspace(catalog,next);
  // Undo merges into the latest workspace so edits made after removal are retained.
  toastService.show(`已移除草稿「${removed.title}」`,'info',saved?undefined:'更改暂未写入，仍可撤销',12000,[{label:'撤销移除',onClick:()=>{
    void (async()=>{
      const latest=await editableWorkspace(catalog);
      if(latest.tabs.some(tab=>tab.id===id))return;
      const restored=[...latest.tabs];restored.splice(Math.min(index,restored.length),0,removed);
      await persistDraftWorkspace(catalog,{...latest,tabs:restored});
    })().catch(()=>toastService.error('撤销失败，请重试保存草稿'));
  }}]);
  return saved;
}
