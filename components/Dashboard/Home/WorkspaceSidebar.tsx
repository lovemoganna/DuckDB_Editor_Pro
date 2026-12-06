import React,{useEffect,useState} from 'react';
import {Database,FolderOpen,Search,Table2} from 'lucide-react';
import type {TableItemDetail} from '../../../hooks/useDashboardWorkflow';
import type {AnalysisContextOption} from './HomeHeader';

interface Props {
  catalog:string;schema:string;tables:TableItemDetail[];contexts:AnalysisContextOption[];
  busy:boolean;error?:string;scopeControl:React.ReactNode;onManage?:()=>void;
  onTable:(name:string)=>void;
  onSchema:(schema:string)=>void;onRetry:()=>void;
}
export function WorkspaceDatabaseManagement({ onClick }: { onClick: () => void }) {
  return <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded px-2 text-[13px] text-monokai-fg-muted hover:bg-monokai-hover"
    aria-label="打开数据库管理" title="管理数据库" onClick={onClick}><FolderOpen size={16} aria-hidden="true" />管理</button>;
}
export function WorkspaceSidebar({catalog,schema,tables,contexts,busy,error,scopeControl,onManage,onTable,onSchema,onRetry}:Props){
  const [search,setSearch]=useState('');
  useEffect(()=>setSearch(''),[catalog,schema]);
  const schemas=contexts.filter(context=>context.kind==='schema');
  const filtered=tables.filter(table=>table.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  return <aside className="workspace-resource-sidebar" aria-label="工作区资源">
    {onManage && <header className="workspace-sidebar-heading"><h2><Database size={16} aria-hidden="true"/>资源</h2><WorkspaceDatabaseManagement onClick={onManage} /></header>}
    {scopeControl}
    <div id="workspace-resource-tree" aria-busy={busy}>
      <label className="workspace-resource-search"><Search size={15} aria-hidden="true"/><input type="search" aria-label="查找当前 Schema 的表" placeholder="查找数据表…" value={search} onChange={event=>setSearch(event.target.value)}/></label>
      <div className="workspace-schema-tree"><h3>Schema</h3>{schemas.length?schemas.map(context=><button type="button" key={context.id} disabled={busy} aria-current={context.id===schema?'true':undefined} onClick={()=>{if(context.id!==schema)onSchema(context.id);}}><span aria-hidden="true">▤</span><span>{context.id}</span></button>):<p>{schema}</p>}</div>
      <div className="workspace-table-tree"><h3>数据表与视图 <span>{busy?'读取中':tables.length}</span></h3>
        {error?<p role="alert">暂时无法读取资源。<button type="button" onClick={onRetry}>重试</button></p>:busy&&!tables.length?<p role="status">正在读取数据表…</p>:!tables.length?<p>当前 Schema 暂无数据表。</p>:!filtered.length?<p>没有匹配的数据表。<button type="button" onClick={()=>setSearch('')}>清除查找</button></p>:filtered.map(table=><button type="button" key={table.name} disabled={busy} onClick={()=>onTable(table.name)} title={table.name}><Table2 size={15} aria-hidden="true"/><span>{table.name}</span><small>{table.metadataStatus==='unavailable'?'未知':table.formattedRowCount||table.rowCount.toLocaleString()}</small></button>)}
      </div>
    </div>
    <p className="workspace-resource-footnote">资源属于当前数据库与 Schema。切换范围后，列表随之更新。</p>
  </aside>;
}
