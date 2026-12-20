import { Database, History, Layers3, SquareTerminal, Table2, TableProperties, Upload } from 'lucide-react';
import { Tab } from '../../../types';
import type { DashboardDbMetrics, TableItemDetail } from '../../../hooks/useDashboardWorkflow';
import type { ResumeSummary } from './WorkspaceResume';
import './WorkspaceWelcome.css';

interface Props {
  showWelcome: boolean;
  metrics: DashboardDbMetrics;
  tables?: TableItemDetail[];
  summary: ResumeSummary;
  onImport: () => void;
  onNewQuery: () => void;
  onCreate: () => void;
  onNavigate: (tab: Tab) => void;
  onManage: () => void;
}

export function WorkspaceWelcome({ showWelcome, metrics, tables, summary, onImport, onNewQuery, onCreate, onNavigate, onManage }: Props) {
  const memory = metrics.databaseName === 'memory' || metrics.catalogStorage === 'memory';
  const storage = memory ? '临时内存库' : metrics.catalogStorage === 'opfs' ? '持久库 · OPFS'
    : metrics.catalogStorage === 'file' ? metrics.readOnly ? '挂载文件' : '持久库 · 文件' : '存储未知';
  const views = tables?.filter(t => t.type === 'view').length;
  const links = [
    { label: '数据表', scope: '当前 Schema', value: tables ? tables.length - (views ?? 0) : undefined, icon: Table2, tab: Tab.DATA },
    { label: '视图', scope: '当前 Schema', value: views, icon: TableProperties, tab: Tab.STRUCTURE },
    { label: '执行记录', scope: '当前库', value: metrics.historyError ? undefined : summary.executions, icon: History, tab: Tab.HISTORY },
    { label: '未完成草稿', scope: '当前库', value: summary.drafts, icon: SquareTerminal, tab: Tab.SQL },
    { label: '已保存分析', scope: '当前 Schema', value: summary.analyses, icon: Layers3, tab: Tab.ANALYSIS_HUB },
  ];
  return <>
    <section className="studio-start" aria-label="工作环境与操作">
      <div>
        <div className="studio-storage"><Database size={16} aria-hidden="true"/>{storage}
          {metrics.readOnly && <strong>只读</strong>}
          <button type="button" onClick={onManage}>切换数据库</button>
        </div>
        {memory && <p>刷新会清空表数据。草稿仅保存 SQL 文本，保留数据请导出数据库文件。</p>}
        {metrics.readOnly && <p>可查询和分析。导入或建表前，请切换到可写数据库。</p>}
      </div>
      <div className="studio-actions">
        <button type="button" className="studio-primary" onClick={onNewQuery}><SquareTerminal size={16}/>新建查询</button>
        {metrics.readOnly === false && <>
          <button type="button" onClick={onImport}><Upload size={16}/>导入数据</button>
          <button type="button" onClick={onCreate}><Table2 size={16}/>新建数据表</button>
        </>}
      </div>
    </section>
    {showWelcome && <section className="studio-guide">
      <h2>从数据开始</h2>
      <p>拖入 CSV、Excel、JSON 或 Parquet 文件，预览字段后导入。也可以新建空表，或直接编写 SQL。</p>
    </section>}
    {!showWelcome && <nav className="studio-overview" aria-label="工作区概览">
      {links.map(({label,scope,value,icon:Icon,tab}) =>
        <button type="button" key={label} aria-label={`${label} ${value ?? '未知'} ${scope}`} onClick={() => onNavigate(tab)}>
          <span><Icon size={15} aria-hidden="true"/>{label}</span>
          <strong>{value?.toLocaleString() ?? '未知'}</strong><small>{scope}</small>
        </button>)}
    </nav>}
  </>;
}
