import React, {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,Database,History,Layers3,RefreshCw,SquareTerminal} from 'lucide-react';
import type {QueryHistoryItem,SavedQuery} from '../../../types';
import {isAutomaticAnalysis} from '../../../services/analysisOrigin';
import type {AnalysisRecord} from '../../../services/analysisObjects';
import {dbService} from '../../../services/dbService';
import {duckDBService} from '../../../services/duckdbService';
import {readWorkspaceVisits,WORKSPACE_VISITS_EVENT} from '../../../services/workspaceRecents';

import {DRAFT_STATE_EVENT,getDraftState,persistDraftWorkspace,renameDraftTab,removeDraftTab,type DraftWorkspace} from '../../../services/workbench/draftWorkspace';
import {toastService} from '../../../services/toastService';
type SectionKey='queries'|'analyses'|'workspace';
const sectionNames={queries:'最近保存的查询',analyses:'最近分析',workspace:'查询草稿'};
export interface ResumeSummary {
  hasWork: boolean;
  complete: boolean;
  drafts?: number;
  analyses?: number;
  executions: number;
}
interface Props {
  overview?: (summary: ResumeSummary) => React.ReactNode;
  catalog:string; schema:string; history:QueryHistoryItem[]; revision:number;
  contexts:Array<{id:string;kind:'schema'|'database'|'project';label:string;isCurrent:boolean}>;
  onDatabase:(catalog:string,schema?:string)=>void; onManageDatabases:()=>void;
  onQuery:(sql:string,schema?:string)=>void; onDraft?:(tabId:string,schema?:string)=>void; onAllQueries?:()=>void; onAllAnalyses?:()=>void; onAnalysis:(record:AnalysisRecord)=>void;
}
const date=(timestamp:number)=>new Date(timestamp).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

export function WorkspaceResume({overview,catalog,schema,history,revision,contexts,onDatabase,onManageDatabases,onQuery,onAnalysis,onDraft,onAllQueries,onAllAnalyses}:Props) {
  const [visits,setVisits]=useState(readWorkspaceVisits);
  const [retry,setRetry]=useState(0);
  const [expanded,setExpanded]=useState(false);
  const [renaming,setRenaming]=useState<{id:string;title:string}|null>(null);
  const [managing,setManaging]=useState(false);
  const manageLock=useRef(false);
  const manage=async(action:()=>Promise<boolean>)=>{
    if(manageLock.current)return;
    manageLock.current=true;setManaging(true);
    try {if(await action())setRenaming(null);}catch(error){toastService.error(error instanceof Error?error.message:'无法更新草稿');}
    finally {manageLock.current=false;setManaging(false);}
  };
  useEffect(()=>{setRenaming(null);setExpanded(false);},[catalog]);
  const [,setDraftRevision]=useState(0);
  useEffect(()=>{const update=()=>setDraftRevision(n=>n+1);window.addEventListener(DRAFT_STATE_EVENT,update);return()=>window.removeEventListener(DRAFT_STATE_EVENT,update);},[]);
  const [loaded,setLoaded]=useState<{scope:string;scopeFailed?:boolean;queries:SavedQuery[];analyses:AnalysisRecord[];workspace?:DraftWorkspace;errors:Partial<Record<SectionKey,string>>;pending:Record<SectionKey,boolean>}>();
  const scope=JSON.stringify([catalog,schema,revision,retry]);
  useEffect(()=>{
    const update=()=>setVisits(readWorkspaceVisits());
    window.addEventListener(WORKSPACE_VISITS_EVENT,update);window.addEventListener('storage',update);
    return ()=>{window.removeEventListener(WORKSPACE_VISITS_EVENT,update);window.removeEventListener('storage',update);};
  },[]);
  useEffect(()=>{
    let live=true;
    setLoaded({scope,queries:[],analyses:[],errors:{},pending:{queries:true,analyses:true,workspace:true}});
    const load=async(key:SectionKey,read:()=>Promise<unknown>)=>{
      try {
        const value=await read();
        if(live)setLoaded(prev=>prev?.scope===scope?{...prev,[key]:value|| (key==='workspace'?undefined:[]),pending:{...prev.pending,[key]:false}}:prev);
      }catch(error){
        if(live)setLoaded(prev=>prev?.scope===scope?{...prev,errors:{...prev.errors,[key]:sectionNames[key]+'暂时无法读取：'+String((error as Error).message || error)},pending:{...prev.pending,[key]:false}}:prev);
      }
    };
    void (async()=>{
      try {
        const actual=await duckDBService.getCurrentCatalogAndSchema();
        if(!live)return;
        if(actual.catalog!==catalog||actual.schema!==schema)throw new Error('分析范围已变化');
        void load('queries',()=>dbService.getQueries(catalog));
        void load('analyses',()=>dbService.getDomainSetting<AnalysisRecord[]>('linked-analyses',catalog));
        void load('workspace',()=>dbService.getDomainSetting<DraftWorkspace>('workbench-workspace',catalog));
      }catch{if(live)setLoaded({scope,queries:[],analyses:[],scopeFailed:true,errors:{workspace:'最近工作暂时无法读取，请核对分析范围'},pending:{queries:false,analyses:false,workspace:false}});}
    })();
    return ()=>{live=false;};
  },[scope]);
  const current=loaded?.scope===scope?loaded:undefined;
  const executed=history.filter(q=>q&&q.databaseName===catalog&&typeof q.sql==='string'&&q.sql.trim()&&Number.isFinite(q.timestamp)&&q.timestamp>0).sort((a,b)=>b.timestamp-a.timestamp);
  const candidates=[
    ...executed.map(q=>({id:'history-'+q.id,name:(q.title||q.sql.replace(/--[^\n]*/g,' ').replace(/\s+/g,' ').trim()).slice(0,64),sql:q.sql,at:q.timestamp,label:q.status==='error'?'执行失败':'执行成功',schema:q.schemaName})),
    ...(current?.queries||[]).filter(q=>q.databaseName===catalog&&q.sql?.trim()&&!q.analysisRef&&Number.isFinite(q.createdAt)).map(q=>({id:'saved-'+q.id,name:q.name.slice(0,64),sql:q.sql,at:q.createdAt,label:'最近保存',schema:undefined})),
  ].sort((a,b)=>b.at-a.at);
  const seen=new Set<string>();
  const queries=candidates.filter(q=>{const key=JSON.stringify([q.schema||'',q.sql]);if(seen.has(key))return false;seen.add(key);return true;}).slice(0,2);
  const allAnalyses=(current?.analyses||[]).filter(a=>!isAutomaticAnalysis(a)&&a.databaseName===catalog&&(a.schemaName||a.pivot?.source.schema)===schema).sort((a,b)=>b.savedAt-a.savedAt);
  const analyses=allAnalyses.slice(0,2);
  const databases=visits.filter(item=>item.catalog!==catalog).slice(0,2);
  const draftState=getDraftState(catalog);
  const workspace=draftState?.workspace||current?.workspace;
  const drafts=(workspace?.tabs||[]).filter(t=>t.sql?.trim()&&t.isDirty).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)||Number(b.id===workspace?.activeTabId)-Number(a.id===workspace?.activeTabId));
  function resumeQuery(item: typeof queries[number]) {
    const match = item.schema && drafts.find(tab => tab.schemaName === item.schema && tab.sql === item.sql);
    if (match && onDraft) return onDraft(match.id, item.schema);
    onQuery(item.sql, item.schema);
  }
  const empty=!databases.length&&!queries.length&&!analyses.length&&!drafts.length;
  const pending=current?Object.entries(current.pending).filter(([,value])=>value).map(([key])=>sectionNames[key as SectionKey]):Object.values(sectionNames);
  const errors=Object.values(current?.errors||{});
  const complete = !!current && !pending.length && !errors.length;
  const header = overview?.({
    hasWork: Boolean(queries.length || analyses.length || drafts.length),
    complete,
    drafts: draftState?.workspace || (current && !current.pending.workspace && !current.errors.workspace) ? drafts.length : undefined,
    analyses: current && !current.pending.analyses && !current.errors.analyses && !current.scopeFailed ? allAnalyses.length : undefined,
    executions: executed.length,
  });
  if(complete && empty) return header ?? null;
  return <>{header}<section className="workspace-resume" aria-labelledby="workspace-resume-title">
    <header><div><History size={16} aria-hidden="true"/><h2 id="workspace-resume-title">继续上次工作</h2></div><span>历史 SQL 仅载入，不自动执行</span></header>
    <div className="resume-grid">
      {!!pending.length&&<p className="resume-placeholder" role="status">正在读取：{pending.join('、')}…</p>}
      {!!drafts.length&&onDraft&&<div className="resume-group"><h3><SquareTerminal size={14} aria-hidden="true"/>未完成的草稿</h3>{(expanded?drafts:drafts.slice(0,3)).map(draft=><div className="resume-draft" key={draft.id}>
        <button type="button" disabled={managing} onClick={()=>onDraft(draft.id,draft.schemaName||workspace?.schemaName)} aria-label={`继续编辑 ${draft.title}`}><span><strong>{draft.title}{draft.id===workspace?.activeTabId?' · 上次编辑':''}</strong><span className="resume-sql-summary">{draft.sql.trim().slice(0,160).replace(/\s+/g,' ')}</span><small>{draftState?.status==='error'?'草稿暂未保存':draftState?.status==='saving'?'正在保留草稿…':'草稿已保留'} · {draft.schemaName||workspace?.schemaName||'Schema 未记录'}{draft.updatedAt?` · 修改于 ${date(draft.updatedAt)}`:''}</small></span><ArrowUpRight size={15} aria-hidden="true"/></button>
        {renaming?.id===draft.id?<form className="resume-draft-rename" onSubmit={event=>{event.preventDefault();void manage(()=>renameDraftTab(catalog,draft.id,renaming.title));}}><input aria-label="草稿名称" autoFocus maxLength={120} value={renaming.title} disabled={managing} onChange={event=>setRenaming({id:draft.id,title:event.target.value})} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();setRenaming(null);}}}/><button disabled={managing||!renaming.title.trim()} type="submit">保存名称</button><button type="button" disabled={managing} onClick={()=>setRenaming(null)}>取消</button></form>:<div className="resume-draft-actions"><button type="button" disabled={managing} aria-label={`重命名草稿 ${draft.title}`} onClick={()=>setRenaming({id:draft.id,title:draft.title})}>重命名</button><button type="button" disabled={managing} aria-label={`移除草稿 ${draft.title}`} onClick={()=>void manage(()=>removeDraftTab(catalog,draft.id))}>移除</button></div>}
      </div>)}
      {drafts.length>3&&<button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'收起草稿':`查看其余 ${drafts.length-3} 份草稿`}</button>}
      {draftState?.status==='error'&&<button type="button" onClick={()=>void persistDraftWorkspace(catalog,draftState.workspace)}>重试保存草稿</button>}</div>}
      {!!databases.length&&<div className="resume-group"><h3><Database size={14} aria-hidden="true"/>最近访问的数据库</h3>{databases.map(item=>{
        const available=contexts.some(c=>c.kind==='database'&&c.id===item.catalog);
        return <button type="button" key={item.catalog} onClick={()=>available?onDatabase(item.catalog,item.schema):onManageDatabases()} aria-label={`${available?'打开数据库':'管理未连接数据库'} ${item.catalog}`}><span><strong>{item.catalog}{item.schema && ' / '+item.schema}</strong><small>{available?'最近访问':'当前未连接，前往数据库管理'} · {date(item.visitedAt)}</small></span><ArrowUpRight size={15} aria-hidden="true"/></button>;
      })}</div>}
      {!!queries.length&&<div className="resume-group"><h3><SquareTerminal size={14} aria-hidden="true"/>最近查询{onAllQueries&&<button className="resume-all" type="button" onClick={onAllQueries} aria-label="查看全部查询">查看全部</button>}</h3>{queries.map(item=><div className="resume-query" key={item.id}><button type="button" onClick={()=>resumeQuery(item)} title="仅载入编辑器，不自动执行" aria-describedby={`resume-sql-${item.id}`} aria-label={`载入查询 ${item.name}`}><span><strong>{item.name}</strong><span id={`resume-sql-${item.id}`} className="resume-sql-summary" hidden={item.name===item.sql.trim()}>{item.sql.replace(/\s+/g,' ').trim().slice(0,110)}</span><small>{item.label} · {item.schema||'Schema 未记录，请核对'} · {date(item.at)}</small></span><ArrowUpRight size={15} aria-hidden="true"/></button><details><summary aria-label={`查看完整 SQL：${item.name}`}>SQL</summary><pre>{item.sql}</pre></details></div>)}</div>}
      {!!analyses.length&&<div className="resume-group"><h3><Layers3 size={14} aria-hidden="true"/>最近保存的分析{onAllAnalyses&&<button className="resume-all" type="button" onClick={onAllAnalyses} aria-label="查看全部分析">查看全部</button>}</h3>{analyses.map(item=><button type="button" key={item.id} onClick={()=>onAnalysis(item)} aria-label={`打开分析 ${item.title}`}><span><strong>{item.title}</strong><small>{schema} · {date(item.savedAt)}</small></span><ArrowUpRight size={15} aria-hidden="true"/></button>)}</div>}
    </div>
    {!!errors.length&&<p role="status" className="resume-error">{errors.join('；')}<button type="button" onClick={()=>setRetry(n=>n+1)}><RefreshCw size={13} aria-hidden="true"/>重试</button></p>}
  </section></>;
}
