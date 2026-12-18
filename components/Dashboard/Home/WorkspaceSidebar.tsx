import React, { useEffect, useState } from 'react';
import { ChartColumn, Database, Eye, FolderOpen, Layers, MoreHorizontal, Search, SquareTerminal, Table2, TableProperties } from 'lucide-react';
import type { TableItemDetail } from '../../../hooks/useDashboardWorkflow';
import type { AnalysisContextOption } from './HomeHeader';
import './WorkspaceSidebar.css';

interface Props {
  catalog: string;
  schema: string;
  tables: TableItemDetail[];
  contexts: AnalysisContextOption[];
  busy: boolean;
  error?: string;
  scopeControl: React.ReactNode;
  onManage?: () => void;
  onTable: (name: string) => void;
  onStructure?: (name: string) => void;
  onQuery?: (name: string) => void;
  onAnalysis?: (name: string) => void;
  onDatabase?: (catalog: string) => void;
  onSchema: (schema: string) => void;
  onRetry: () => void;
}

export function WorkspaceDatabaseManagement({ onClick }: { onClick: () => void }) {
  return <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded px-2 text-[13px] text-monokai-fg-muted hover:bg-monokai-hover"
    aria-label="打开数据库管理" title="管理数据库" onClick={onClick}><FolderOpen size={16} aria-hidden="true" />管理</button>;
}

export function WorkspaceSidebar({
  catalog, schema, tables, contexts, busy, error, scopeControl, onManage, onTable,
  onStructure, onQuery, onAnalysis, onDatabase, onSchema, onRetry,
}: Props) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  useEffect(() => {
    setSearch('');
    setExpanded(null);
  }, [catalog, schema]);

  const term = search.trim().toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(term);
  const databases = term && onDatabase
    ? contexts.filter(c => c.kind === 'database' && c.id !== catalog && matches(c.id))
    : [];
  // listAnalysisContexts omits main because the database picker implicitly selects it.
  const schemas = new Set(['main', ...contexts.filter(c => c.kind === 'schema').map(c => c.id)]);
  const alternatives = [...schemas].filter(name => name !== schema && matches(name));
  const filtered = tables.filter(table => matches(table.name));
  const actions = [
    { icon: TableProperties, label: '查看结构', open: onStructure },
    { icon: SquareTerminal, label: '查前 100 行', open: onQuery },
    { icon: ChartColumn, label: '分析', open: onAnalysis },
  ].filter(action => action.open);

  return <aside className="workspace-resource-sidebar" aria-label="工作区资源">
    {onManage && <header className="workspace-sidebar-heading">
      <h2><Database size={16} aria-hidden="true"/>资源</h2>
      <WorkspaceDatabaseManagement onClick={onManage} />
    </header>}
    {scopeControl}
    <div id="workspace-resource-tree" aria-busy={busy}>
      <label className="workspace-resource-search">
        <Search size={15} aria-hidden="true"/>
        <input type="search" aria-label="查找数据库、Schema、表和视图" placeholder="查找库、Schema、表或视图" value={search}
          onChange={event => { setSearch(event.target.value); setExpanded(null); }}/>
      </label>
      <div className="workspace-schema-tree">
        {databases.length > 0 && <>
          <h3>其他数据库</h3>
          {databases.map(db => <button type="button" key={db.id} disabled={busy} title={db.label} onClick={() => onDatabase?.(db.id)}>
            <Database size={15} aria-hidden="true"/><span>{db.label}</span>
          </button>)}
        </>}
        <h3>Schema</h3>
        <div className="workspace-schema-options custom-scrollbar">
          {alternatives.map(name => <button type="button" key={name} disabled={busy} title={name} onClick={() => onSchema(name)}>
            <Layers size={15} aria-hidden="true"/><span>{name}</span>
          </button>)}
        </div>
        <div className="workspace-current-schema" aria-current="true" title={schema}>
          <Layers size={15} aria-hidden="true"/><span>{schema}</span>
        </div>
      </div>
      <div className="workspace-table-tree">
        <h3>数据表与视图 <span>{error ? '未知' : busy ? '读取中' : term ? `${filtered.length} / ${tables.length}` : tables.length}</span></h3>
        {error ? <p role="alert">暂时无法读取资源。<button type="button" onClick={onRetry}>重试</button></p>
          : busy && !tables.length ? <p role="status">正在读取数据表…</p>
          : !tables.length ? <p>当前 Schema 暂无表或视图。</p>
          : !filtered.length ? <p>当前 Schema 无匹配项。<button type="button" onClick={() => setSearch('')}>清除查找</button></p>
          : filtered.map(table => {
            const isView = table.type === 'view';
            const Icon = isView ? Eye : Table2;
            const rows = Number.isFinite(table.rowCount) ? table.formattedRowCount || table.rowCount.toLocaleString() : '表';
            return <div key={table.name} className="workspace-asset">
              <div className="workspace-asset-row">
                <button type="button" disabled={busy} onClick={() => onTable(table.name)} aria-label={`浏览 ${table.name}`} title={table.name}>
                  <Icon size={15} aria-hidden="true"/><span>{table.name}</span>
                  <small>{isView ? '视图' : rows}</small>
                </button>
                {actions.length > 0 && <button type="button" disabled={busy} title="更多操作" aria-label={`更多操作 ${table.name}`}
                  aria-expanded={expanded === table.name} onClick={() => setExpanded(expanded === table.name ? null : table.name)}>
                  <MoreHorizontal size={16} aria-hidden="true"/>
                </button>}
              </div>
              {expanded === table.name && <div className="workspace-asset-actions">
                {actions.map(({ icon: ActionIcon, label, open }) =>
                  <button type="button" key={label} disabled={busy} aria-label={`${label} ${table.name}`} onClick={() => open?.(table.name)}>
                    <ActionIcon size={15} aria-hidden="true"/>{label}
                  </button>)}
              </div>}
            </div>;
          })}
      </div>
    </div>
  </aside>;
}
