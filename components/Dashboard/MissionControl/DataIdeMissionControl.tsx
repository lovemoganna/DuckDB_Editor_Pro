import React, { useEffect, useState } from 'react';
import { Tab, QueryHistoryItem, Dashboard } from '../../../types';
import { duckDBService, type DuckDBRuntimeInfo } from '../../../services/duckdbService';
import {
  type TableItemDetail,
  type RecentQueryDisplayItem,
  type DashboardDbMetrics,
  type RecentImportItem,
} from '../../../hooks/useDashboardWorkflow';
import {
  HomeHeader,
  HomeBoardCanvas,
  type BoardBrushFilter,
} from '../Home';
import { useCopilotStore } from '../../../hooks/store/useCopilotStore';
import { useAppStore } from '../../../hooks/store/useAppStore';
import { useAnalysisWorkspace } from '../../../hooks/store/useAnalysisWorkspace';
import { useDataInspection } from '../../../hooks/store/useDataInspection';
import { toastService } from '../../../services/toastService';
import {activateDraftTab} from '../../../services/workbench/draftWorkspace';
import { WorkspaceResume } from '../Home/WorkspaceResume';
import { openAnalysis } from '../../../hooks/store/useAnalysisWorkspace';
import { WorkspaceDatabaseManagement, WorkspaceSidebar } from '../Home/WorkspaceSidebar';
import { WorkspaceWelcome } from '../Home/WorkspaceWelcome';
import { WorkspacePanelToggle, WorkspaceSidePanel } from '../../ui/WorkspaceSidePanel';
import { useWorkspacePanels } from '../../../hooks/useWorkspacePanels';

export interface DataIdeMissionControlProps {
  dataLoading?: boolean;
  dataError?: string;
  tables: TableItemDetail[];
  queries: RecentQueryDisplayItem[];
  allHistoryItems?: QueryHistoryItem[];
  recentImports?: RecentImportItem[];
  growthData?: unknown[];
  latencyData?: unknown[];
  metrics: DashboardDbMetrics;
  runtimeInfo?: DuckDBRuntimeInfo;
  homeDashboard?: Dashboard | null;
  homeBoardLoading?: boolean;
  homeBoardError?: string;
  dashboardRefreshTrigger?: number;
  tableUsageFrequency?: Array<{ name: string; count: number }>;
  onHomeDashboardChange?: (dashboard: Dashboard) => void;
  onRefreshHomeDashboard?: () => void;
  onNavigate: (tab: Tab) => void;
  onSelectTable?: (tableName: string) => void;
  onSelectTableStructure?: (tableName: string, focusTab?: 'profile' | 'add' | 'ddl') => void;
  onSelectTableAnalysis?: (tableName: string) => void;
  onSelectTableMetrics?: (tableName: string) => void;
  onSelectTableDataFlow?: (tableName: string) => void;
  onPeekTable?: (tableName: string) => void;
  onQuickQuery?: (tableName: string) => void;
  onSelectQuery?: (sql: string, executeDirectly?: boolean) => void;
  onOpenImport: () => void;
  onOpenCreate: () => void;
  onOpenSettings: () => void;
  onOpenExport?: () => void;
  onRefresh: () => void;
  analysisContexts?: Array<{ id: string; label: string; kind: 'schema' | 'database' | 'project'; isCurrent: boolean }>;
  onSwitchAnalysisContext?: (target: { id: string; schema?: string; kind: 'schema' | 'database' | 'project' }) => void | Promise<void>;
  isRefreshing?: boolean;
  onShrinkMemory?: () => void;
}

/**
 * Analysis Home — Dune-inspired entry:
 * assets → SQL → results → charts → board → drill-down.
 */
export const DataIdeMissionControl: React.FC<DataIdeMissionControlProps> = ({
  dataLoading = false,
  dataError = '',
  tables = [],
  queries = [],
  allHistoryItems = [],
  metrics,
  runtimeInfo,
  homeDashboard = null,
  homeBoardLoading = false,
  homeBoardError = '',
  dashboardRefreshTrigger = 0,
  tableUsageFrequency = [],
  recentImports = [],
  onHomeDashboardChange,
  onRefreshHomeDashboard,
  onNavigate,
  onSelectTable,
  onSelectTableStructure,
  onSelectTableAnalysis,
  onSelectTableMetrics,
  onPeekTable,
  onQuickQuery,
  onSelectQuery,
  onSelectTableDataFlow,
  onOpenImport,
  onOpenCreate,
  onRefresh,
  analysisContexts = [],
  onSwitchAnalysisContext,
  isRefreshing = false,
  onShrinkMemory,
}) => {
  const [brushFilter, setBrushFilter] = useState<BoardBrushFilter | null>(null);
  const currentDatabase = useAppStore((s) => s.currentDatabase);

  useEffect(() => {
    setBrushFilter(null);
  }, [currentDatabase, homeDashboard?.id]);

  const changeBrushFilter = (next: BoardBrushFilter | null) => {
    setBrushFilter(next);
  };

  const setPendingChartConfig = useAppStore((s) => s.setPendingChartConfig);
  const setPendingSql = useAppStore((s) => s.setPendingSql);
  const setContext = useCopilotStore((s) => s.setContext);

  const handleGenerateChart = () => {
    const candidate =
      queries.find((q) => q.status === 'success' && (q.vizHint === 'strong' || q.vizHint === 'weak')) ||
      queries.find((q) => q.status === 'success');
    if (!candidate) {
      useAppStore.getState().clearPending();
      useAppStore.getState().setPendingNewQuery(true);
      onNavigate(Tab.SQL);
      toastService.info('请先执行一条查询，再生成图表');
      return;
    }
    setPendingSql(candidate.sql);
    setPendingChartConfig({
      id: `chart-${Date.now()}`,
      title: '未命名图表',
      type: 'bar',
      xKey: '',
      yKeys: [],
      source: 'manual',
    });
    onNavigate(Tab.SQL);
    toastService.info('已载入查询并打开结果图表视图，配置后可「加入看板」');
  };

  const handleContinueAnalysis = () => {
    const hot = tableUsageFrequency[0]?.name || tables[0]?.name;
    if (hot && onSelectTableAnalysis) onSelectTableAnalysis(hot);
    else onNavigate(Tab.ANALYSIS_HUB);
  };

  const handleNewQuery = () => {
    useAppStore.getState().clearPending();
    useAppStore.getState().setPendingNewQuery(true);
    onNavigate(Tab.SQL);
  };

  // Inject Copilot context from home board + recent SQL + hot tables
  useEffect(() => {
    if (metrics.databaseName && metrics.databaseName !== currentDatabase) {
      setContext({table:null,tables:[],tab:Tab.DASHBOARD,pin:false});
      return;
    }
    const hotTables = tableUsageFrequency.slice(0, 3).map((t) => t.name);
    const seed = hotTables[0] || tables[0]?.name || null;

    setContext({
      table: seed,
      tables: hotTables.length > 0 ? hotTables : seed ? [seed] : [],
      tab: Tab.DASHBOARD,
      pin: false,
    });
  }, [homeDashboard?.id, homeDashboard?.items.length, queries[0]?.id, tables, tableUsageFrequency, setContext, metrics.databaseName, currentDatabase]);

  const contextMismatch = Boolean(
    (metrics.databaseName && metrics.databaseName !== currentDatabase) ||
    (homeDashboard?.databaseName && homeDashboard.databaseName !== currentDatabase),
  );
  const loading = dataLoading || homeBoardLoading || contextMismatch;
  const unavailable = tables.filter(table => table.metadataStatus === 'unavailable');
  const inspectionReports = useDataInspection(state => state.reports);
  const checked = Object.values(inspectionReports).filter(report => report.catalog === metrics.databaseName && report.schema === metrics.schemaName && tables.some(table => table.name === report.table));
  const inspectionProblem = checked.find(report => ['issues', 'failed', 'unavailable'].includes(report.status));
  const engineReady = runtimeInfo?.ready !== false;
  const hasAssets = tables.length > 0;
  const hasBoard = Boolean(homeDashboard?.items.length);
  const hasContent = hasAssets || hasBoard;
  const [boardOpen, setBoardOpen] = useState(false);
  useEffect(() => setBoardOpen(false), [currentDatabase]);
  const scopeContexts = contextMismatch ? [] : analysisContexts;
  const panels = useWorkspacePanels('home', 900);
  const resourceId = 'home-resource-panel';
  const closeResources = () => panels.setOpen('left', false);
  const openDatabaseManagement = () => {
    if (panels.compact) panels.setOpen('left', false, false);
    window.dispatchEvent(new CustomEvent('open-project-manager-modal'));
  };
  const restoreQueryScope = async (schema?: string): Promise<boolean> => {
    try {
      let actual = await duckDBService.getCurrentCatalogAndSchema();
      if (actual.catalog !== currentDatabase) throw new Error('数据库已切换');
      if (schema && actual.schema !== schema) {
        await onSwitchAnalysisContext?.({kind:'schema',id:schema});
        actual = await duckDBService.getCurrentCatalogAndSchema();
      }
      if (actual.catalog !== currentDatabase || (schema && actual.schema !== schema)) throw new Error('Schema 未恢复');
      return true;
    } catch {
      toastService.warning('查询环境未能恢复，请先核对分析范围');
      return false;
    }
  };

  return (
    <div className={`analysis-home workspace-shell w-full font-sans${panels.open.left && !panels.compact ? ' workspace-shell-with-resources' : ''}`}>
      <WorkspaceSidePanel id={resourceId} label="资源" side="left" open={panels.open.left} compact={panels.compact} onClose={closeResources}
        className="min-w-0" drawerActions={<WorkspaceDatabaseManagement onClick={openDatabaseManagement} />}>
        <WorkspaceSidebar catalog={currentDatabase} schema={contextMismatch?'…':metrics.schemaName||'main'} tables={contextMismatch?[]:tables} contexts={scopeContexts} busy={!engineReady||dataLoading||contextMismatch||isRefreshing} error={dataError}
        scopeControl={<HomeHeader compact metrics={contextMismatch?{...metrics,databaseName:currentDatabase,schemaName:'…'}:metrics} analysisContexts={scopeContexts} onSwitchAnalysisContext={onSwitchAnalysisContext} onNavigate={onNavigate} isRefreshing={isRefreshing}/>}
        onManage={panels.compact ? undefined : openDatabaseManagement} onRetry={onRefresh}
        onStructure={onSelectTableStructure} onQuery={onQuickQuery} onAnalysis={onSelectTableAnalysis}
        onDatabase={id=>void onSwitchAnalysisContext?.({kind:'database',id})}
        onTable={name=>onSelectTable ? onSelectTable(name) : onNavigate(Tab.DATA)} onSchema={id=>void onSwitchAnalysisContext?.({kind:'schema',id})}/>
      </WorkspaceSidePanel>
      <div className="workspace-home-main">

      <HomeHeader scopeInSidebar
        metrics={contextMismatch ? {...metrics,databaseName:currentDatabase,schemaName:'…',formattedTotalRows:'未知'} : metrics}
        tables={contextMismatch ? [] : tables}
        runtimeInfo={runtimeInfo}
        analysisContexts={scopeContexts}
        onSwitchAnalysisContext={onSwitchAnalysisContext}
        onNavigate={onNavigate}
        onGenerateChart={handleGenerateChart}
        onContinueAnalysis={handleContinueAnalysis}
        onRefresh={onRefresh}
        panelControl={<WorkspacePanelToggle ref={panels.leftTrigger} id={resourceId} label="资源" side="left" open={panels.open.left} onClick={() => panels.setOpen('left', !panels.open.left)} />}
        isRefreshing={isRefreshing}
      />


      {homeBoardError && <div role="alert" className="text-monokai-pink">分析读取失败：{homeBoardError}<button className="ml-2 underline" onClick={onRefresh}>重试</button></div>}
      {dataError && <div role="alert" className="text-monokai-pink">数据集元数据读取失败：{dataError}<button className="ml-2 underline" onClick={onRefresh}>重试读取元数据</button></div>}
      {!engineReady && <p role="alert">引擎未就绪 <button onClick={onRefresh}>重新连接</button></p>}
      {runtimeInfo?.persistenceError && <p role="alert">存储异常：{runtimeInfo.persistenceError} <button onClick={openDatabaseManagement}>检查数据库</button></p>}
      {!contextMismatch && metrics.historyError && <p role="alert">历史读取失败：{metrics.historyError} <button onClick={onRefresh}>重试</button></p>}
      {engineReady && !contextMismatch && <WorkspaceResume catalog={currentDatabase} schema={metrics.schemaName || 'main'} history={allHistoryItems} revision={dashboardRefreshTrigger}
        overview={summary => <WorkspaceWelcome
          showWelcome={summary.complete && !summary.hasWork && !hasAssets && !hasBoard && !loading && !isRefreshing && !dataError && !homeBoardError && !metrics.historyError && metrics.readOnly === false}
          tables={dataError || (dataLoading && !hasAssets) ? undefined : tables}
          metrics={metrics} summary={summary} onManage={openDatabaseManagement}
          onImport={onOpenImport} onNewQuery={handleNewQuery} onCreate={onOpenCreate} onNavigate={onNavigate}
        />}
        contexts={scopeContexts} onDatabase={(catalog,schema)=>onSwitchAnalysisContext?.({kind:'database',id:catalog,schema})}
        onManageDatabases={()=>window.dispatchEvent(new CustomEvent('open-project-manager-modal'))}
        onDraft={async (tabId,draftSchema)=>{
          if (!await restoreQueryScope(draftSchema)) return;
          try {if(!await activateDraftTab(currentDatabase,tabId))return;}
          catch {toastService.warning('无法恢复该草稿，请刷新后重试');return;}
          if (useAppStore.getState().currentDatabase !== currentDatabase) return;
          useAppStore.getState().clearPending();
          onNavigate(Tab.SQL);
        }}
        onAllQueries={()=>onNavigate(Tab.HISTORY)} onAllAnalyses={()=>onNavigate(Tab.ANALYSIS_HUB)}
        onQuery={async (sql,querySchema)=>{
          if (!await restoreQueryScope(querySchema)) return;
          useAppStore.getState().clearPending();
          if(!querySchema) toastService.info('此历史查询未记录 Schema，执行前请核对分析范围');
          onSelectQuery?.(sql,false);
        }} onAnalysis={record=>openAnalysis({...record,analysisId:record.id})}/> }
      {(loading || isRefreshing) && (
        <div className={`workspace-load-state ${hasContent && !contextMismatch ? 'workspace-load-state-refresh' : ''}`}>
          <p role="status" className="text-monokai-fg-muted">
            {hasContent && !contextMismatch ? '正在更新分析，当前视图保持可用…' : contextMismatch ? '正在切换数据源，加载分析…' : '正在加载分析工作台…'}
          </p>
          {contextMismatch && <div className="workspace-load-placeholder" aria-hidden="true">
            <div /><div /><div />
          </div>}
        </div>
      )}
      {engineReady && !contextMismatch && homeDashboard && !hasBoard && !boardOpen &&
        <button type="button" className="studio-board-toggle" onClick={() => setBoardOpen(true)}>创建或打开分析看板</button>}
      {engineReady && !contextMismatch && (hasBoard || boardOpen) && homeDashboard && (

      <HomeBoardCanvas
        key={currentDatabase}
        dashboard={homeDashboard} loading={homeBoardLoading} refreshTrigger={dashboardRefreshTrigger}
        brushFilter={brushFilter} onBrushFilterChange={changeBrushFilter}
        onDashboardChange={(d) => onHomeDashboardChange?.(d)} onNavigate={onNavigate}
        onGenerateChart={handleGenerateChart}
        onSelectTable={onSelectTable} onSelectTableStructure={onSelectTableStructure} onSelectTableDataFlow={onSelectTableDataFlow}
      />

      )}
      {hasAssets && !contextMismatch && <>
      <nav aria-label="数据状态与详情" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-monokai-border pt-2 text-monokai-comment">
        {checked.length > 0 && <span className={inspectionProblem ? 'text-monokai-pink' : undefined}>
          最近检查：{checked.length} / {tables.length} 个数据集 · {inspectionProblem ? inspectionProblem.status === 'issues' ? '发现规则失败' : '检查未完成' : '已检查范围未发现规则失败'}
        </span>}
        <button className="text-monokai-cyan" onClick={() => onNavigate(Tab.DATA)}>管理数据</button>
        <button className="text-monokai-cyan" onClick={() => onNavigate(Tab.STRUCTURE)}>查看 Schema</button>
        <button className="text-monokai-cyan" onClick={() => { useAnalysisWorkspace.getState().requestInspection(); const table = inspectionProblem?.table || tables[0]?.name; if (onSelectTableAnalysis && table) onSelectTableAnalysis(table); else onNavigate(Tab.ANALYSIS_HUB); }}>{inspectionProblem ? '处理检查问题' : '查看数据检查'}</button>
      </nav>
      {!!unavailable.length && <div role="alert" className="text-monokai-pink">{unavailable.length} 个数据集的元数据未完整获取，无法获取的统计标为未知。<button className="ml-2 underline" onClick={onRefresh}>重新读取元数据</button>
        <details><summary>查看失败原因</summary>{unavailable.map(table => <p key={table.name}>{table.name}：{table.metadataError}</p>)}</details>
      </div>}
      </>}
      {!contextMismatch && !hasContent && metrics.errorCount > 0 && <button className="text-monokai-pink" onClick={() => onNavigate(Tab.HISTORY)}>查看失败查询（{metrics.errorCount}）</button>}
      </div>
    </div>
  );
};
