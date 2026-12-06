import {pivotDrafts,pivotToSpec,pivotDefinitionKey,type PivotDefinition,type PivotDraft} from './pivotExperience';
const storageKey='duckdb-pivot-drafts-v1';
type Stored={version:1;entries:Array<{key:string;draft:PivotDraft}>};
function read():Stored {
  const raw=localStorage.getItem(storageKey);
  if(!raw)return {version:1,entries:[]};
  const value=JSON.parse(raw);
  if(value?.version!==1||!Array.isArray(value.entries))throw new Error('草稿存储格式无法识别');
  return value;
}
export function restorePivotDraft(key:string,initial:PivotDefinition,initialId?:string):{draft?:PivotDraft;notice?:string} {
  try {
    const cached=pivotDrafts.get(key)||read().entries.find(entry=>entry.key===key)?.draft;
    if(!cached)return {};
    const previous=cached.definition.source;
    if(previous.catalog!==initial.source.catalog||previous.schema!==initial.source.schema||previous.sql!==initial.source.sql)throw new Error('草稿来源不一致');
    if(cached.savedKey) {
      const saved=JSON.parse(cached.savedKey);
      pivotToSpec({...saved,source:initial.source});
    }
    if(initialId&&cached.savedKey!==pivotDefinitionKey(initial))return {notice:'分析已在其他位置更新，旧草稿未自动恢复。'};
    // The source comes only from the currently validated dataset, never stored SQL.
    const definition={...cached.definition,source:initial.source};
    pivotToSpec(definition);
    const appliedDefinition=cached.appliedDefinition?{...cached.appliedDefinition,source:initial.source}:definition;
    pivotToSpec(appliedDefinition);
    return {draft:{...cached,definition,appliedDefinition}};
  }catch{return {notice:'草稿无法恢复，来源字段可能已变化；旧草稿仍保留。'};}
}
export function retainPivotDraft(key:string,draft:PivotDraft):boolean {
  pivotDrafts.set(key,draft);
  try {
    const stored=read();
    stored.entries=[{key,draft:{...draft,updatedAt:Date.now()}},...stored.entries.filter(entry=>entry.key!==key)].slice(0,40);
    localStorage.setItem(storageKey,JSON.stringify(stored));return true;
  }catch{return false;}
}
export function discardPivotDraft(key:string):boolean {
  try {const stored=read();stored.entries=stored.entries.filter(entry=>entry.key!==key);localStorage.setItem(storageKey,JSON.stringify(stored));pivotDrafts.delete(key);return true;}catch{return false;}
}
