import { dispatchFocusSqlEditor } from '../../services/dataflow/dataflowEvents';
import type { StatementExecutionEvent } from '../../services/dataflow/sqlScriptExecution';
import type { SqlInspection } from '../../services/workbench/sqlDebugger';
import { SqlSidePanel } from './SqlSidePanel';
import { WorkspacePanelToggle } from '../ui/WorkspaceSidePanel';
import { useWorkspacePanels, useWorkspacePreference } from '../../hooks/useWorkspacePanels';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { SaveResultDialog } from './SaveResultDialog';
import { resultOrigin } from '../../services/workbench/resultOrigin';
import { DataExplorerPanel } from './DataExplorerPanel';
import { SqlWorkspacePanel, SqlQueryTab } from './SqlWorkspacePanel';
import { InspectorPanel, TableProfileData } from './InspectorPanel';
import { AiAssistantPanel } from './AiAssistantPanel';
import { WorkbenchStatusBar } from './WorkbenchStatusBar';
import { WorkbenchFeedbackModal } from './WorkbenchFeedbackModal';
import { RuntimeCenterModal } from './RuntimeCenterModal';
import { CommandPaletteModal } from './CommandPaletteModal';
import { WorkspaceRecoveryModal } from './WorkspaceRecoveryModal';
import { duckDBService, type DuckDBRuntimeInfo } from '../../services/duckdbService';
import { persistDraftWorkspace } from '../../services/workbench/draftWorkspace';
import { queryExecutionService } from '../../services/workbench/queryExecutionService';
import { querySnapshotManager } from '../../services/workbench/querySnapshotManager';
import { columnProfiler } from '../../services/workbench/columnProfiler';
import { quoteIdent } from '../../services/databaseCatalog';
import { inspectorText } from '../../services/workbench/inspectorStats';
import type { QueryResult, ColumnInfo, ObjectRef } from '../../types';
import type { ColumnAiProfile } from '../../types/ai';
import { aiService } from '../../services/aiService';
import { resultPredicate, resultSource } from '../../services/workbench/resultSql';
import { exportCsv, exportJson, downloadBlob } from '../../utils/sqlExporter';
import {
  Save,
  PanelLeft,
  PanelLeftClose,
  ChevronUp,
  ChevronDown,
  History,
  AlertCircle,
  Activity,
  X,
  Upload,
  FolderPlus,
} from 'lucide-react';
import { toastService } from '../../services/toastService';
import { useAppStore } from '../../hooks/store/useAppStore';
import {datasetFromQueryResult} from '../../services/workbench/currentDataset';
import { dbService } from '../../services/dbService';
import { useWorkflowStore } from '../../services/dataflow/workflowStore';

interface WorkbenchViewProps {
  tables: string[];
  currentTable: string | null;
  runtimeInfo: DuckDBRuntimeInfo;
  onRefreshTables: () => Promise<void>;
  onSelectTable: (name: string) => void;
  onOpenFile: () => void;
  onAttachDatabase: () => void;
  onAddDataSource: () => void;
  schema?: ColumnInfo[];
  profileData?: any;
  initialDataFlowActive?: boolean;
  onNavigateToDataFlow?: (tableName?: string) => void;
  onWorkspaceChange?: (tabs: SqlQueryTab[], activeTabId: string) => void;
}

interface DebugRun {
  document: string;
  connectionRevision?: number;
  stages: (StatementExecutionEvent & { dataRevision: number })[];
}

export const WorkbenchView: React.FC<WorkbenchViewProps> = ({
  tables,
  currentTable = '',
  runtimeInfo,
  onRefreshTables,
  onSelectTable,
  onOpenFile,
  onAttachDatabase,
  onAddDataSource,
  schema = [],
  initialDataFlowActive = false,
  onNavigateToDataFlow,
  onWorkspaceChange,
}) => {
  // DataFlow Canvas integration within SQL tab (split mode)
  const [isDataFlowActive, setIsDataFlowActive] = useState<boolean>(initialDataFlowActive);

  // Panel dimensions and collapse state — left sidebar sized so table names (e.g. life_introspection) stay readable
  const panels = useWorkspacePanels('sql', 1200);
  const leftPanelId = 'sql-workspace-data-panel';
  const rightPanelId = 'sql-workspace-inspector-panel';
  const { open, setOpen } = panels;
  const [editorCursor, setEditorCursor] = useState<{ line: number; col: number; selectedChars?: number }>({
    line: 1,
    col: 1,
    selectedChars: 0,
  });

  const lastInjectedRef = useRef<{ sql: string; time: number } | null>(null);

  // Right panel mode: Column Inspector (default) or AI Assistant ('explain' | 'analyze')
  const [rightPanelMode, setRightPanelMode] = useWorkspacePreference<'ai' | 'inspector'>('duckdb-sql-right-mode', 'inspector', value => value === 'ai' || value === 'inspector');
  const [aiSubTab, setAiSubTab] = useWorkspacePreference<'explain' | 'analyze'>('duckdb-sql-right-ai-tab', 'explain', value => value === 'explain' || value === 'analyze');
  /** Operator / plan snippet sent from ExplainPlanView → AI analyze focus. */
  const [aiPlanFocus, setAiPlanFocus] = useState<string | null>(null);

  // Global Store integration
  const pendingSql = useAppStore(s => s.pendingSql);
  const pendingNewQuery = useAppStore(s => s.pendingNewQuery);
  const setPendingSql = useAppStore(s => s.setPendingSql);
  const pendingAiPanel = useAppStore(s => s.pendingAiPanel);
  const setPendingAiPanel = useAppStore(s => s.setPendingAiPanel);

  // Inspector Mode & Selection Sync
  const [selectedColumnName, setSelectedColumnName] = useState<string | null>(null);
  const [activeTableProfile, setActiveTableProfile] = useState<TableProfileData | null>(null);

  // T-06: AI Column Profile — 全局面板状态（跨 AiAssistantPanel + InspectorPanel 共享）
  const [columnAiProfiles, setColumnAiProfiles] = useState<Map<string, ColumnAiProfile>>(new Map());
  const [isProfilingColumn, setIsProfilingColumn] = useState<boolean>(false);
  const [columnProfileError, setColumnProfileError] = useState<string | null>(null);
  const profileDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const profileCallIdRef = useRef<number>(0);

  // Catalog & Schema context
  const [catalogContext, setCatalogContext] = useState<{ catalog: string; schema: string }>({
    catalog: 'memory',
    schema: 'main',
  });
  const activeCatalog = useAppStore((state) => state.currentDatabase);
  const catalogGeneration = useRef(0);
  const executionRequestRef=useRef(0);

  useEffect(() => {
    catalogGeneration.current += 1;
    querySnapshotManager.clearAll();
    if (runningTab.current) queryExecutionService.cancelTabExecution(runningTab.current);
    else setIsRunning(false);
    setCatalogContext({ catalog: activeCatalog || 'memory', schema: 'main' });
    setQueryResults({});
    setPreviousResults({});
    setViewingPreviousByTab({});
    setSelectedObjectRef(null);
    setSelectedColumnName(null);
    setActiveTableProfile(null);
    setColumnAiProfiles(new Map());
    profileCallIdRef.current += 1;
  }, [activeCatalog]);

  // Workspace Recovery Dialog state (silent by default, manually summonable if needed)
  const [showRecoveryDialog, setShowRecoveryDialog] = useState<boolean>(false);

  // Runtime Center Modal state (已抽取为独立组件，状态移入 RuntimeCenterModal)
  const [showRuntimeCenterModal, setShowRuntimeCenterModal] = useState<boolean>(false);

  // Command Palette state (已抽取为独立组件，状态移入 CommandPaletteModal)
  const [showCommandPalette, setShowCommandPalette] = useState<boolean>(false);

  // Project Manager Modal state
  const [showProjectsModal, setShowProjectsModal] = useState<boolean>(false);

  // Linear Feedback & Issue Tracking Modal state
  const [showFeedbackModal, setShowFeedbackModal] = useState<boolean>(false);

  // Query Tabs state
  const [tabs, setTabs] = useState<SqlQueryTab[]>([{ id: 'tab-1', title: 'query_1.sql', sql: '', isDirty: false }]);
  const [activeTabId, setActiveTabId] = useState<string>('tab-1');
  const [loadedCatalog, setLoadedCatalog] = useState<string | null>(null);
  const [failedCatalog, setFailedCatalog] = useState<string | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoadedCatalog(null);
    setFailedCatalog(null);
    setTabs([{ id: 'tab-1', title: 'query_1.sql', sql: '', isDirty: false }]);
    setActiveTabId('tab-1');
    void dbService.getDomainSetting<{ tabs: SqlQueryTab[]; activeTabId: string; schemaName?:string }>('workbench-workspace', activeCatalog)
      .then(async (saved) => {
        if (!active) return;
        let workspace = saved;
        if (!workspace && activeCatalog === 'duckdb_manager_workspace') {
          try {
            const legacy = JSON.parse(localStorage.getItem('workbench_workspace_snapshot') || 'null');
            if (Array.isArray(legacy?.tabs) && legacy.tabs.length) {
              workspace = { tabs: legacy.tabs, activeTabId: legacy.activeTabId || legacy.tabs[0].id };
              await dbService.saveDomainSetting('workbench-workspace', workspace, activeCatalog);
            }
          } catch { /* legacy draft remains untouched */ }
        }
        if (!active) return;
        if (workspace?.tabs?.length) {
          const cleanTabs = workspace.tabs.map((tab) => ({ ...tab, schemaName:tab.schemaName||workspace?.schemaName, result: null }));
          setTabs(cleanTabs);
          setActiveTabId(cleanTabs.some((tab) => tab.id === workspace!.activeTabId) ? workspace.activeTabId : cleanTabs[0].id);
        } else if (useAppStore.getState().pendingNewQuery) {
          // The untouched bootstrap tab already satisfies the first home request.
          useAppStore.getState().setPendingNewQuery(false);
        }
        setLoadedCatalog(activeCatalog);
      })
      .catch((error) => {
        if (!active) return;
        console.warn('[Workbench] Saved workspace could not be loaded', error);
        setFailedCatalog(activeCatalog);
      });
    return () => { active = false; };
  }, [activeCatalog, restoreAttempt]);

  // Execution state & Results
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [queryResults, setQueryResults] = useState<Record<string, QueryResult>>({});
  const [previousResults, setPreviousResults] = useState<Record<string, QueryResult>>({});
  const [viewingPreviousByTab, setViewingPreviousByTab] = useState<Record<string, boolean>>({});

  const [debugRuns, setDebugRuns] = useState<Record<string, DebugRun>>({});
  const [debugSelection, setDebugSelection] = useState<Record<string, string>>({});
  const [stopping, setStopping] = useState(false);
  const runningTab = useRef<string | null>(null);
  const [, refreshDataRevision] = useState(0);
  useEffect(() => {
    const invalidate = () => refreshDataRevision(value => value + 1);
    window.addEventListener('duckdb-schema-changed', invalidate);
    window.addEventListener('duckdb-kernel-restarted', invalidate);
    return () => {
      window.removeEventListener('duckdb-schema-changed', invalidate);
      window.removeEventListener('duckdb-kernel-restarted', invalidate);
    };
  }, []);
  const debugKey = JSON.stringify([catalogContext.catalog, catalogContext.schema, activeTabId]);
  const debugRun = debugRuns[debugKey];
  const activeStage = debugRun?.stages.find(stage => stage.statementId === debugSelection[debugKey]);
  const stageSourceStale = Boolean(debugRun && (debugRun.document !== tabs.find(tab => tab.id === activeTabId)?.sql
    || debugRun.connectionRevision !== duckDBService.getRuntimeInfo().databaseContextRevision));
  const stageStale = stageSourceStale || Boolean(activeStage
    && activeStage.dataRevision !== (duckDBService.getSqlDataRevision?.() ?? 0));
  const stageResult = activeStage ? {
    ...(activeStage.result as QueryResult | undefined),
    resultId: activeStage.runId + activeStage.statementId,
    columns: (activeStage.result as QueryResult | undefined)?.columns ?? [],
    rows: (activeStage.result as QueryResult | undefined)?.rows ?? [],
    executionTime: activeStage.durationMs ?? 0,
    error: activeStage.status === 'failed' ? activeStage.error : undefined,
    executedSql: activeStage.sql,
    executedDocumentSql: debugRun?.document,
    isStale: stageStale || activeStage.rolledBack,
  } : null;
  const activeQueryResult = queryResults[activeTabId] || null;
  const activePreviousResult = previousResults[activeTabId] || null;
  const isViewingPrevious = Boolean(viewingPreviousByTab[activeTabId]);
  const displayedQueryResult =
    isViewingPrevious && activePreviousResult && !activePreviousResult.error
      ? activePreviousResult
      : stageResult ?? activeQueryResult;

  const selectDebugStage = (id: string) => {
    setViewingPreviousByTab(previous => ({ ...previous, [activeTabId]: false }));
    setDebugSelection(previous => ({ ...previous, [debugKey]: id }));
  };

  const [selectedObjectRef, setSelectedObjectRef] = useState<ObjectRef | null>(null);

  // Sync catalog & schema from DuckDB session
  const updateCatalogContext = useCallback(async () => {
    try {
      const ctx = await duckDBService.getCurrentCatalogAndSchema();
      setCatalogContext(ctx);
    } catch (e) {
      console.warn('Failed to get catalog context', e);
    }
  }, []);

  // Global Shortcuts: Ctrl+K, ?
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette(prev => !prev);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setOpen('left', !open.left);
      }
      if (e.key === '?' && !(e.target as HTMLElement)?.isContentEditable && !['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('open-keyboard-shortcuts'));
      }

    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open.left, setOpen]);

  // Publish live drafts for the standalone DataFlow route before persistence debounce.
  useEffect(() => {
    if (loadedCatalog === activeCatalog) onWorkspaceChange?.(tabs, activeTabId);
  }, [tabs, activeTabId, loadedCatalog, activeCatalog, onWorkspaceChange]);

  useEffect(() => {
    const selectTab = (event: Event) => {
      const tabId = (event as CustomEvent<{ tabId: string }>).detail?.tabId;
      if (tabs.some(tab => tab.id === tabId)) setActiveTabId(tabId);
    };
    window.addEventListener('workbench_select_tab', selectTab);
    return () => window.removeEventListener('workbench_select_tab', selectTab);
  }, [tabs]);

  const latestDraft = useRef<{ catalog:string; tabs:SqlQueryTab[]; activeTabId:string; schemaName:string } | null>(null);
  useEffect(() => {
    if (loadedCatalog === activeCatalog) latestDraft.current = {catalog:activeCatalog,tabs:tabs.map(t=>({id:t.id,title:t.title,sql:t.sql,isDirty:t.isDirty,savedSql:t.savedSql,schemaName:t.schemaName,updatedAt:t.updatedAt})),activeTabId,schemaName:catalogContext.schema};
  }, [tabs,activeTabId,loadedCatalog,activeCatalog,catalogContext.schema]);
  useEffect(() => () => {
    const draft=latestDraft.current;
    if (draft?.catalog === activeCatalog) void persistDraftWorkspace(draft.catalog,{tabs:draft.tabs,activeTabId:draft.activeTabId,schemaName:draft.schemaName});
  }, [activeCatalog]);

  // Draft SQL tabs belong to the current DuckDB catalog and travel with its file.
  useEffect(() => {
    if (loadedCatalog !== activeCatalog) return;
    const timer = setTimeout(() => {
      void persistDraftWorkspace(activeCatalog, {
        tabs: tabs.map(t => ({ id: t.id, title: t.title, sql: t.sql, isDirty: t.isDirty, savedSql: t.savedSql, schemaName:t.schemaName,updatedAt:t.updatedAt })),
        activeTabId,
        schemaName: catalogContext.schema,
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [tabs, activeTabId, activeCatalog, loadedCatalog, catalogContext.schema]);

  // T-06: Auto-trigger AI column profile when selectedColumnName changes (debounce 500ms)
  useEffect(() => {
    if (!selectedColumnName) return;
    if (!activeQueryResult || activeQueryResult.rows.length === 0) return;

    // Clear previous debounce timer
    if (profileDebounceRef.current) {
      clearTimeout(profileDebounceRef.current);
    }

    // Skip if already have profile for this column (unless it was an error state)
    const existing = columnAiProfiles.get(selectedColumnName);
    if (existing && !columnProfileError) return;

    profileDebounceRef.current = setTimeout(() => {
      void profileCurrentColumn(selectedColumnName);
    }, 500);

    return () => {
      if (profileDebounceRef.current) {
        clearTimeout(profileDebounceRef.current);
      }
    };
  }, [selectedColumnName, activeQueryResult?.resultId]); // eslint-disable-line react-hooks/exhaustive-deps

  // T-06: profileCurrentColumn — 调用 DuckDB 统计 + AI 列画像，写入 columnAiProfiles Map
  const profileCurrentColumn = useCallback(async (colName: string) => {
    if (!aiService.isConfigured()) {
      return; // silent skip when AI not configured
    }
    if (!activeQueryResult || activeQueryResult.rows.length === 0) {
      return;
    }

    const callId = ++profileCallIdRef.current;
    setIsProfilingColumn(true);
    setColumnProfileError(null);

    try {
      const snapshot = columnProfiler.profileColumn(
        {
          snapshotId: `wb-${activeTabId}-${Date.now()}`,
          executionId: activeTabId,
          tabId: activeTabId,
          title: tabs.find(t => t.id === activeTabId)?.title || 'query',
          sql: tabs.find(t => t.id === activeTabId)?.sql || '',
          columns: activeQueryResult.columns,
          columnTypes: activeQueryResult.columns.map(c => (activeQueryResult.columnTypeMap?.[c] || 'VARCHAR')),
          columnTypeMap: activeQueryResult.columnTypeMap || {},
          rows: activeQueryResult.rows,
          totalRowCount: activeQueryResult.totalRows ?? activeQueryResult.rows.length,
          executionTime: activeQueryResult.executionTime ?? 0,
          executedAt: activeQueryResult.executedAt || new Date().toISOString(),
        },
        colName,
      );

      const profile = await aiService.profileColumn(colName, {
        columnType: snapshot.columnType || 'VARCHAR',
        isNumeric: snapshot.isNumeric,
        isDate: snapshot.isDate,
        totalRows: snapshot.totalRows,
        nullCount: snapshot.nullCount,
        nullPct: snapshot.nullPct,
        distinctCount: snapshot.distinctCount,
        distinctPct: snapshot.distinctPct,
        min: snapshot.min,
        max: snapshot.max,
        avg: snapshot.avg,
        median: snapshot.median,
        sum: snapshot.sum,
        topValues: (snapshot.topValues || []).slice(0, 8),
        sampleValues: (activeQueryResult.rows || []).slice(0, 5).map(r => r?.[colName]),
      });

      if (callId !== profileCallIdRef.current) return; // stale
      setColumnAiProfiles(prev => {
        const next = new Map(prev);
        next.set(colName, profile);
        return next;
      });
    } catch (e: any) {
      if (callId !== profileCallIdRef.current) return;
      setColumnProfileError(e?.message || 'AI 列画像生成失败');
      toastService.error(e?.message || 'AI 列画像生成失败');
    } finally {
      if (callId === profileCallIdRef.current) setIsProfilingColumn(false);
    }
  }, [activeTabId, tabs, activeQueryResult]); // eslint-disable-line react-hooks/exhaustive-deps

  // Execute SQL query via Backend QueryExecutionService
  const handleExecuteQuery = useCallback(async (sqlToRun: string, explain = false, isProfile = false, targetTabId?: string, customTitle?: string, baseOffset = 0, inspection?: SqlInspection, documentOverride?: string, readOnly?: boolean) => {
    if (!sqlToRun.trim() || runningTab.current) return;
    const request=++executionRequestRef.current;
    const generation = catalogGeneration.current;
    const catalog = duckDBService.getRuntimeInfo().currentDatabase;
    const contextRevision=duckDBService.getRuntimeInfo().databaseContextRevision;
    const stillCurrent = () => request===executionRequestRef.current && generation === catalogGeneration.current && duckDBService.getRuntimeInfo().databaseContextRevision === contextRevision;
    const tabId = targetTabId || activeTabId;
    runningTab.current = tabId;
    setIsRunning(true);
    setStopping(false);
    setViewingPreviousByTab(prev => ({ ...prev, [tabId]: false }));
    const currentTabObj = tabs.find(t => t.id === tabId);
    const title = customTitle || currentTabObj?.title || '查询结果';
    const documentSql = documentOverride ?? currentTabObj?.sql ?? sqlToRun;
    const stageKey = JSON.stringify([catalog, catalogContext.schema, tabId]);
    const debug = !explain && !isProfile;
    const collectStage = (event: StatementExecutionEvent) => {
      if (!stillCurrent()) return;
      const dataRevision = duckDBService.getSqlDataRevision?.() ?? 0;
      setDebugRuns(previous => {
        const run = previous[stageKey];
        const stages = run?.document === documentSql && run.connectionRevision === contextRevision ? run.stages : [];
        const existing = stages.find(stage => stage.statementId === event.statementId);
        const stage = { ...event, dataRevision, label: inspection?.name ?? event.label };
        const merged = existing?.runId === event.runId ? { ...existing, ...stage } : stage;
        return { ...previous, [stageKey]: {
          document: documentSql, connectionRevision: contextRevision,
          stages: [...stages.filter(stage => stage.statementId !== event.statementId), merged]
            .sort((a, b) => a.sourceSpan.start - b.sourceSpan.start),
        } };
      });
      if (['running', 'failed'].includes(event.status)) {
        setDebugSelection(previous => ({ ...previous, [stageKey]: event.statementId }));
      }
    };
    setDebugSelection(previous => ({ ...previous, [stageKey]: '' }));

    const publishQueryError=(error:string)=>{
      const app=useAppStore.getState();
      if(stillCurrent() && app.activeDataset?.id===`sql:${tabId}`)app.setActiveDataset({...app.activeDataset,error});
    };

    try {
      if(debug && !inspection) {
        try {const dataset=datasetFromQueryResult({executedSql:sqlToRun,databaseName:catalog,schemaName:catalogContext.schema,columns:[],rows:[],executionTime:0},tabId,title);
          useAppStore.getState().setActiveDataset({...dataset,error:'正在执行当前查询，请稍候'});
        }catch { /* Mutation scripts have no reusable dataset context. */ }
      }
      const { snapshot: rawSnapshot, task } = await queryExecutionService.executeQuery(tabId, sqlToRun, title, { explain, isProfile, executionContext: { tabId, documentSql, baseOffset, readOnly, inspectionSpan: inspection?.span, onStatement: debug ? collectStage : undefined } });
      if (!stillCurrent()) return;
      if (inspection) {
        if (task.status === 'failed' && task.error) collectStage({
          runId: task.taskId, tabId, documentVersion: '', connectionId: catalog,
          statementId: inspection.id, sourceSpan: inspection.span,
          sql: sqlToRun, status: 'failed', error: task.error, durationMs: task.duration,
        });
        return;
      }
      const snapshot=rawSnapshot ? {...rawSnapshot,executedSql:sqlToRun,executedDocumentSql:documentSql,databaseName:catalog,schemaName:catalogContext.schema} : undefined;
      if (snapshot) {
        setQueryResults(prev => ({ ...prev, [tabId]: snapshot }));
        // Keep last successful snapshot for error recovery ("view previous")
        if (!snapshot.error) {
          setPreviousResults(prev => ({ ...prev, [tabId]: snapshot }));
          if(!explain && !isProfile) {
            try {useAppStore.getState().setActiveDataset(datasetFromQueryResult(snapshot,tabId,title));}catch { /* Non-read queries are not reusable datasets. */ }
          }
        }
        setTabs(prev =>
          prev.map(t => (t.id === tabId ? { ...t, result: snapshot } : t))
        );
        if (snapshot.columns.length > 0 && !snapshot.columns.includes(selectedColumnName)) {
          setSelectedColumnName(snapshot.columns[0]);
        }
        // Sync live query execution result to DataFlow Canvas with real DuckDB intermediate materialization
        useWorkflowStore.getState().syncExecutionResult(title, snapshot, sqlToRun);
      } else if (task.status === 'failed' && task.error) {
        publishQueryError(task.error);
        const errorResult: QueryResult = {
          resultId: `err_${Date.now()}`,
          queryTitle: title,
          columns: [],
          rows: [],
          executionTime: task.duration || 0,
          error: task.error,
          executedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        };
        setQueryResults(prev => ({ ...prev, [tabId]: errorResult }));
        useWorkflowStore.getState().syncExecutionResult(title, errorResult, sqlToRun);
      } else if(task.status==='cancelled') {
        publishQueryError('当前查询已取消，请重新执行');
      }
    } catch (err: any) {
      if (!stillCurrent()) return;
      publishQueryError(err.message || String(err));
      const errorResult: QueryResult = {
        resultId: `err_${Date.now()}`,
        queryTitle: title,
        columns: [],
        rows: [],
        executionTime: 0,
        error: err.message || String(err),
        executedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      };
      setQueryResults(prev => ({ ...prev, [tabId]: errorResult }));
      useWorkflowStore.getState().syncExecutionResult(title, errorResult, sqlToRun);
    } finally {
      if (runningTab.current === tabId) {
        runningTab.current = null;
        setIsRunning(false);
        setStopping(false);
      }
    }
  }, [activeTabId, tabs, selectedColumnName, onRefreshTables, activeCatalog, catalogContext.schema]);

  const handleExecuteSelection = useCallback(async (selectedSql?: string, baseOffset = 0, documentSql?: string, readOnly?: boolean) => {
    const active = tabs.find(t => t.id === activeTabId);
    if (!active) return;
    const sqlToRun = selectedSql ?? active.sql;
    if (!sqlToRun.trim()) return;
    const title = sqlToRun === (documentSql ?? active.sql) ? active.title : `[分段] ${active.title}`;
    await handleExecuteQuery(sqlToRun, false, false, activeTabId, title, baseOffset, undefined, documentSql, readOnly);
  }, [tabs, activeTabId, handleExecuteQuery]);

  const handleStopQuery = () => {
    if (runningTab.current && queryExecutionService.cancelTabExecution(runningTab.current)) {
      setStopping(true);
    }
  };

  // T-06: 手动重跑当前选中列的 AI 列画像（InspectorPanel 触发）
  const handleRerunColumnProfile = useCallback(() => {
    if (!selectedColumnName) {
      toastService.warning('请先选中一列');
      return;
    }
    // 清除该列的旧画像，强制重跑
    setColumnAiProfiles(prev => {
      const next = new Map(prev);
      next.delete(selectedColumnName);
      return next;
    });
    setColumnProfileError(null);
    void profileCurrentColumn(selectedColumnName);
    toastService.info(`正在为列 "${selectedColumnName}" 重新生成 AI 解读…`);
  }, [selectedColumnName, profileCurrentColumn]);

  // Read the active DuckDB Catalog for the workbench context.
  useEffect(() => {
    const initializeWorkbench = async () => {
      try {
        await updateCatalogContext();
      } catch (e) {
        console.warn('Catalog context load failed', e);
      }
    };
    initializeWorkbench();
  }, [updateCatalogContext]);

  const handleUpdateTabSql = (tabId: string, sql: string) => {
    querySnapshotManager.markTabStale(tabId, true);
    setTabs(prev =>
      prev.map(t => {
        if (t.id !== tabId) return t;
        const savedSql = t.savedSql ?? (t.isDirty ? '' : t.sql);
        return { ...t, sql, savedSql, schemaName:catalogContext.schema, updatedAt:Date.now(), isDirty: sql !== savedSql };
      })
    );
  };

  const handleAddTab = useCallback((initialSql?: string, customTitle?: string, autoRun = false, explain = false) => {
    if (initialSql) {
      const trimmed = initialSql.trim();
      if (
        lastInjectedRef.current &&
        lastInjectedRef.current.sql === trimmed &&
        Date.now() - lastInjectedRef.current.time < 300
      ) {
        return;
      }
      lastInjectedRef.current = { sql: trimmed, time: Date.now() };
    }
    const newId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const newTab: SqlQueryTab = {
      id: newId,
      title: customTitle || `查询 ${tabs.length + 1}`,
      schemaName:catalogContext.schema,
      updatedAt:Date.now(),
      sql: initialSql || '',
      savedSql: '',
      isDirty: Boolean(initialSql),
    };
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newId);
    if (autoRun && initialSql) {
      setTimeout(() => {
        void handleExecuteQuery(initialSql, explain, false, newId);
      }, 50);
    }
  }, [tabs.length, handleExecuteQuery, catalogContext.schema]);

  useEffect(() => {
    if (loadedCatalog !== activeCatalog || !pendingNewQuery) return;
    handleAddTab();
    useAppStore.getState().setPendingNewQuery(false);
  }, [loadedCatalog, activeCatalog, pendingNewQuery, handleAddTab]);

  // Sync and consume pendingSql from other tabs/navigation.
  // When paired with pendingAiPanel (Dashboard → AI 解释), load SQL without auto-run
  // so the user can read the explanation without a noisy re-execution (esp. failed queries).
  // When pendingChartConfig is set (Analysis Home → 生成图表), auto-run then open chart tab.
  useEffect(() => {
    if (loadedCatalog === activeCatalog && pendingSql && pendingSql.trim()) {
      const sqlToInject = pendingSql;
      const preview = /^SELECT \* FROM "((?:[^"]|"")+)" LIMIT 100;$/.exec(sqlToInject);
      const title = preview ? `${preview[1].replace(/""/g, '"')} · 前 100 行` : '载入的查询';
      const openForAi = Boolean(useAppStore.getState().pendingAiPanel);
      const openForChart = Boolean(useAppStore.getState().pendingChartConfig);
      handleAddTab(
        sqlToInject,
        openForChart ? '可视化查询' : openForAi ? '待解释查询' : title,
        !openForAi && useAppStore.getState().pendingSqlAutoRun,
      );
      setPendingSql('');
      if (openForChart) {
        useAppStore.getState().setPendingChartConfig(null);
        // Wait for query result panel to mount, then switch to chart subtab
        setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('duckdb_switch_subtab', { detail: { subTab: 'chart' } }),
          );
        }, 450);
      }
    }
  }, [pendingSql, setPendingSql, handleAddTab, loadedCatalog, activeCatalog]);

  // Consume pending AI panel intent from Dashboard / other surfaces
  useEffect(() => {
    if (!pendingAiPanel) return;
    const panel = pendingAiPanel;
    setOpen('right', true);
    setRightPanelMode('ai');
    setAiSubTab(panel);
    setPendingAiPanel(null);
    toastService.info(panel === 'explain' ? '已打开 AI 解释面板' : '已打开 AI 分析面板');
  }, [pendingAiPanel, setPendingAiPanel]);

  // Global cross-tab event listeners (duckdb_execute_sql, duckdb_execute_capability, duckdb-schema-changed, workbench_switch_ai_panel)
  useEffect(() => {
    const handleExecuteSqlEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ sql: string; autoRun?: boolean; title?: string; explain?: boolean }>;
      if (customEvent.detail?.sql) {
        handleAddTab(
          customEvent.detail.sql,
          customEvent.detail.title || '注入查询',
          customEvent.detail.autoRun !== false,
          customEvent.detail.explain || false
        );
      }
    };

    const handleExecuteCapabilityEvent = (e: Event) => {
      const customEvent = e as CustomEvent<{ capability: any }>;
      const cap = customEvent.detail?.capability;
      if (cap) {
        const rawContent = cap.sqlTemplate || cap.promptTemplate || cap.prompt || '';
        let sql = rawContent;
        const sqlMatch = rawContent.match(/```sql\s*([\s\S]*?)\s*```/i);
        if (sqlMatch && sqlMatch[1]) {
          sql = sqlMatch[1].trim();
        }
        if (!sql && cap.name) {
          sql = `-- AI 能力: ${cap.name}\n-- 用途: ${cap.purpose || cap.description || ''}`;
        }
        const isExecutable = !!cap.sqlTemplate || /^\s*(SELECT|WITH|CREATE|INSERT|UPDATE|DELETE|DESCRIBE|EXPLAIN)/i.test(sql);
        handleAddTab(sql, cap.name || 'AI 能力', isExecutable);
      }
    };

    const handleSchemaChange = () => {
      void onRefreshTables();
      void updateCatalogContext();
    };

    // Cross-component AI panel switch event from ResultSection → WorkbenchView → AiAssistantPanel
    const handleSwitchAiPanel = (e: Event) => {
      const customEvent = e as CustomEvent<{ tab: 'explain' | 'analyze'; planFocus?: string }>;
      setOpen('right', true);
      setRightPanelMode('ai');
      if (customEvent.detail?.tab) {
        setAiSubTab(customEvent.detail.tab);
      }
      if (typeof customEvent.detail?.planFocus === 'string' && customEvent.detail.planFocus.trim()) {
        setAiPlanFocus(customEvent.detail.planFocus.trim());
        toastService.info('已打开 AI 分析，并附带所选算子上下文');
      } else {
        toastService.info('已切换到 AI 智能助手');
      }
    };

    // DataFlow 双向回写同步：当在数据流画布中修改算子时，实时更新 SQL 工作台对应标签页的 SQL 内容
    const handleTabSqlUpdated = (e: Event) => {
      const customEvent = e as CustomEvent<{ tabTitle?: string; sql: string; cteName?: string }>;
      if (customEvent.detail?.sql) {
        setTabs(prev => prev.map(t => {
          if (t.id === activeTabId || (customEvent.detail.tabTitle && t.title === customEvent.detail.tabTitle)) {
            return { ...t, sql: customEvent.detail.sql, isDirty: true };
          }
          return t;
        }));
      }
    };

    window.addEventListener('duckdb_execute_sql', handleExecuteSqlEvent);
    window.addEventListener('duckdb_execute_capability', handleExecuteCapabilityEvent);
    window.addEventListener('duckdb-schema-changed', handleSchemaChange);
    window.addEventListener('workbench_switch_ai_panel', handleSwitchAiPanel);
    window.addEventListener('workbench_tab_sql_updated', handleTabSqlUpdated);

    return () => {
      window.removeEventListener('duckdb_execute_sql', handleExecuteSqlEvent);
      window.removeEventListener('duckdb_execute_capability', handleExecuteCapabilityEvent);
      window.removeEventListener('duckdb-schema-changed', handleSchemaChange);
      window.removeEventListener('workbench_switch_ai_panel', handleSwitchAiPanel);
      window.removeEventListener('workbench_tab_sql_updated', handleTabSqlUpdated);
    };
  }, [handleAddTab, onRefreshTables, updateCatalogContext, setOpen, setRightPanelMode, setAiSubTab]);

  const handleCloseTab = (tabId: string) => {
    if (!tabs.some(tab => tab.id === tabId)) return;
    const remaining = tabs.filter(t => t.id !== tabId);
    if (remaining.length === 0) {
      const newId = `tab-${Date.now()}`;
      const defaultTab: SqlQueryTab = {
        id: newId,
        title: '查询 1',
        sql: '',
        savedSql: '',
        isDirty: false,
      };
      setTabs([defaultTab]);
      setActiveTabId(newId);
      toastService.info('已关闭并重置为初始查询');
      return;
    }
    setTabs(remaining);
    if (activeTabId === tabId) {
      const closingIdx = tabs.findIndex(t => t.id === tabId);
      const nextActive = remaining[Math.max(0, Math.min(closingIdx, remaining.length - 1))].id;
      setActiveTabId(nextActive);
    }
  };

  const handleCloseOtherTabs = (tabId: string) => {
    const target = tabs.find(t => t.id === tabId);
    if (!target) return;
    setTabs([target]);
    setActiveTabId(target.id);
    toastService.info('已关闭其他标签页');
  };

  const handleCloseTabsToRight = (tabId: string) => {
    const idx = tabs.findIndex(t => t.id === tabId);
    if (idx === -1) return;
    const remaining = tabs.slice(0, idx + 1);
    setTabs(remaining);
    if (!remaining.some(t => t.id === activeTabId)) {
      setActiveTabId(tabId);
    }
    toastService.info('已关闭右侧标签页');
  };

  const handleCloseAllTabs = () => {
    const newId = `tab-${Date.now()}`;
    const defaultTab: SqlQueryTab = {
      id: newId,
      title: '查询 1',
      sql: '',
      savedSql: '',
      isDirty: false,
    };
    setTabs([defaultTab]);
    setActiveTabId(newId);
    toastService.info('已关闭所有标签页并重置');
  };

  const handleDuplicateTab = (tabId: string) => {
    const target = tabs.find(t => t.id === tabId);
    if (!target) return;
    const newId = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const newTab: SqlQueryTab = {
      id: newId,
      title: `${target.title} (副本)`,
      sql: target.sql,
      savedSql: '',
      isDirty: Boolean(target.sql),
    };
    const targetIdx = tabs.findIndex(t => t.id === tabId);
    const nextTabs = [...tabs];
    nextTabs.splice(targetIdx + 1, 0, newTab);
    setTabs(nextTabs);
    setActiveTabId(newId);
    toastService.info('已复制为新标签页');
  };

  const handleRenameTab = (tabId: string, title: string) => {
    setTabs(prev =>
      prev.map(t => (t.id === tabId ? { ...t, title, updatedAt:Date.now() } : t))
    );
  };

  const objectPath = (ref: ObjectRef) =>
    [ref.databaseName, ref.schemaName, ref.objectName].map(quoteIdent).join('.');
  const handleSelectObjectRef = async (ref: ObjectRef) => {
    setSelectedObjectRef(ref);
    onSelectTable(ref.objectName);
    try {
      const def = await duckDBService.getTableOrViewDefinition(ref);
      let sampleData: any[] = [];
      try {
        sampleData = await duckDBService.query(
          `SELECT * FROM ${objectPath(ref)} LIMIT 100;`
        );
      } catch {}

      setActiveTableProfile({
        tableName: ref.objectName,
        rowCount: def.rowCount,
        schema: def.schema,
        ddl: def.ddl,
        sql: def.sql,
        sampleRows: sampleData,
        objectRef: ref,
      });
      if (def.schema && def.schema.length > 0) {
        setSelectedColumnName(def.schema[0].name);
      }
    } catch (err) {
      console.warn('Failed to load object definition', err);
    }
  };

  const handlePreviewObjectRef = async (ref: ObjectRef) => {
    setIsRunning(true);
    const start = performance.now();
    const nowTimeStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const querySql = `SELECT * FROM ${objectPath(ref)} LIMIT 100;`;
    try {
      const execRes = await duckDBService.queryWithMetadata(querySql);
      const duration = performance.now() - start;

      const result: QueryResult = {
        resultId: `preview_${ref.objectName}_${Date.now()}`,
        queryTitle: ref.objectName,
        sourceType: 'table_preview',
        executedSql: querySql,
        databaseName: ref.databaseName,
        schemaName: ref.schemaName,
        sourceName: ref.objectName,
        columns: execRes.columns,
        columnTypes: execRes.columnTypes,
        columnTypeMap: execRes.columnTypeMap,
        rows: execRes.rows,
        arrowTable: execRes.arrowTable,
        executionTime: duration,
        limitClause: 100,
        executedAt: nowTimeStr,
      };

      selectDebugStage('');
      setQueryResults(prev => ({ ...prev, [activeTabId]: result }));
      setPreviousResults(prev => ({ ...prev, [activeTabId]: result }));
      if (execRes.columns.length > 0) {
        setSelectedColumnName(execRes.columns[0]);
      }
    } catch (err: any) {
      toastService.error('预览失败，' + (err?.message || String(err)));
    } finally {
      setIsRunning(false);
    }
  };

  const handleQueryObjectRef = (ref: ObjectRef) => {
    const sql = `SELECT * FROM ${objectPath(ref)} LIMIT 100;`;
    handleAddTab(sql, ref.objectName, true);
  };

  const handleSelectTable = async (tableName: string) => {
    const ref: ObjectRef = {
      connectionId: 'conn-local',
      databaseName: catalogContext.catalog,
      schemaName: catalogContext.schema,
      objectName: tableName,
      objectType: tableName.startsWith('v_') ? 'VIEW' : 'TABLE',
    };
    await handleSelectObjectRef(ref);
    // Decoupled: Clicking table updates inspector only, keeping activeTab results intact!
  };

  const handleDoubleClickTable = useCallback((tableName: string) => {
    const querySql = `SELECT * FROM ${[catalogContext.catalog, catalogContext.schema, tableName].map(quoteIdent).join('.')} LIMIT 100;`;
    handleAddTab(querySql, tableName, true);
    toastService.info(`已在新标签页打开数据表 ${tableName}`);
  }, [catalogContext, handleAddTab]);

  const handlePreviewTable = async (tableName: string) => {
    const ref: ObjectRef = {
      connectionId: 'conn-local',
      databaseName: catalogContext.catalog,
      schemaName: catalogContext.schema,
      objectName: tableName,
      objectType: tableName.startsWith('v_') ? 'VIEW' : 'TABLE',
    };
    await handlePreviewObjectRef(ref);
  };

  const handleQueryTable = (sql: string) => {
    handleAddTab(sql, '数据源查询', true);
    if (panels.compact) setOpen('left', false);
  };

  const insertIntoEditor = React.useRef<((text: string) => boolean) | null>(null);
  const handleInsertTableName = (tableName: string) => {
    if (!insertIntoEditor.current?.(quoteIdent(tableName))) {
      toastService.error('请先打开可编辑的 SQL 查询');
      return;
    }
    if (panels.compact) setOpen('left', false);
  };

  const handleExportCsv = () => {
    if (!displayedQueryResult?.rows?.length) return;
    const blob = exportCsv(displayedQueryResult);
    downloadBlob(blob, `duckdb_export_${Date.now()}.csv`);
  };

  const handleExportJson = () => {
    if (!displayedQueryResult?.rows?.length) return;
    const blob = exportJson(displayedQueryResult);
    downloadBlob(blob, `duckdb_export_${Date.now()}.json`);
  };

  // Re-execution is only available for the exact statement that produced
  // the current result. Never substitute the editable document or a script.
  const exportResult = displayedQueryResult;
  const executedQuery = React.useMemo(() => resultSource(exportResult?.executedSql || ''), [exportResult?.executedSql]);
  const origin = React.useMemo(() => resultOrigin(executedQuery), [executedQuery]);
  const [saveTarget, setSaveTarget] = useState<QueryResult | null>(null);
  const [savedObject, setSavedObject] = useState<{ kind: 'table' | 'view' }>();
  const parquetSql = exportResult && executedQuery && !activeStage && !isViewingPrevious &&
    !exportResult.error && !exportResult.isExplain && !exportResult.isStale &&
    (exportResult.executedDocumentSql ?? exportResult.executedSql) === tabs.find(t => t.id === activeTabId)?.sql &&
    (!exportResult.databaseName || exportResult.databaseName === catalogContext.catalog) &&
    (!exportResult.schemaName || exportResult.schemaName === catalogContext.schema)
    ? executedQuery : '';

  const handleExportParquet = async () => {
    if (!parquetSql) {
      toastService.info('请先运行单条只读查询并选择当前查询结果，或导出已加载的 CSV、JSON');
      return;
    }
    const filename = `duckdb_export_${Date.now()}.parquet`;
    const blob = await duckDBService.exportParquet(parquetSql, filename);
    downloadBlob(blob, filename);
    toastService.success('已生成 Parquet 文件');
  };

  const handleCopyClipboard = () => {
    if (!displayedQueryResult?.rows?.length) return;
    const text = JSON.stringify(displayedQueryResult.rows, null, 2);
    navigator.clipboard.writeText(text);
    toastService.success('已复制结果数据到剪贴板');
  };

  const tableRef = activeTableProfile?.objectRef;
  const inspectorSource = displayedQueryResult ? executedQuery
    : tableRef ? `SELECT * FROM ${objectPath(tableRef)}` : '';
  const staleInspector = displayedQueryResult && (
    displayedQueryResult.isStale || isViewingPrevious ||
    (displayedQueryResult.executedDocumentSql !== undefined &&
      displayedQueryResult.executedDocumentSql !== tabs.find(t => t.id === activeTabId)?.sql) ||
    (displayedQueryResult.databaseName && displayedQueryResult.databaseName !== catalogContext.catalog) ||
    (displayedQueryResult.schemaName && displayedQueryResult.schemaName !== catalogContext.schema)
  );
  const actionUnavailable = isRunning ? '查询执行中，请稍候'
    : staleInspector ? '结果已过期，请重新运行后再操作'
    : !inspectorSource || displayedQueryResult?.error || displayedQueryResult?.isExplain
      ? '请先执行单条只读查询，或选择数据表' : '';

  const canSave = Boolean(!actionUnavailable && displayedQueryResult?.arrowTable && executedQuery
    && !activeStage?.rolledBack && !activeStage?.label);
  const saveResult = canSave ? () => setSaveTarget(displayedQueryResult) : undefined;
  useEffect(() => {
    if (saveTarget && (!canSave || saveTarget.arrowTable !== displayedQueryResult?.arrowTable)) {
      setSaveTarget(null);
    }
  }, [canSave, saveTarget, displayedQueryResult?.arrowTable]);

  const inspectColumn = (column: string, action: 'filter' | 'group' | 'sort' | 'select' | 'profile', value?: unknown) => {
    if (actionUnavailable) return;
    const name = quoteIdent(column);
    const from = `FROM (\n${inspectorSource}\n) AS inspected`;
    const type = displayedQueryResult?.columnTypeMap?.[column] ||
      displayedQueryResult?.columnTypes?.[displayedQueryResult.columns.indexOf(column)] ||
      activeTableProfile?.schema?.find(field => field.name === column)?.type || '';
    const literal = value != null && /^(DATE|TIME)/i.test(type) ? inspectorText(value, type) : value;
    const queries = {
      filter: [`SELECT *\n${from}\nWHERE ${resultPredicate(column, '=', literal, type)};`, '筛选'],
      group: [`SELECT ${name}, COUNT(*) AS ${column.toLowerCase() === 'count' ? 'row_count' : 'count'}\n${from}\nGROUP BY ${name};`, '分组'],
      sort: [`SELECT *\n${from}\nORDER BY ${name} DESC NULLS LAST;`, '降序'],
      select: [`SELECT ${name}\n${from};`, '单列'],
      profile: [`SUMMARIZE SELECT ${name}\n${from};`, '列汇总'],
    };
    const [sql, title] = queries[action];
    handleAddTab(sql, title + ' ' + column, true);
    if (panels.compact) setOpen('right', false);
  };

  const handleRestoreWorkspace = async () => {
    try {
      const snap = await dbService.getDomainSetting<{ tabs: SqlQueryTab[]; activeTabId: string }>('workbench-workspace', activeCatalog);
      if (snap?.tabs?.length) {
        setTabs(snap.tabs.map((tab) => ({ ...tab, result: null })));
        setActiveTabId(snap.activeTabId);
      }
    } catch (error) { console.warn('[Workbench] Workspace recovery failed', error); }
    setShowRecoveryDialog(false);
    sessionStorage.setItem('workbench_recovery_dismissed', 'true');
    toastService.success('工作区现场已完全恢复');
  };

  const handleDismissRecovery = () => {
    setShowRecoveryDialog(false);
    sessionStorage.setItem('workbench_recovery_dismissed', 'true');
  };

  const handleDeleteView = useCallback(async (viewName: string) => {
    try {
      await duckDBService.dropView(viewName);
      toastService.success(`视图 "${viewName}" 已删除`);
      onRefreshTables?.();
      window.dispatchEvent(new CustomEvent('duckdb-schema-changed'));
    } catch (e: any) {
      toastService.error(`删除视图失败: ${e.message}`);
    }
  }, [onRefreshTables]);

  const handleDeleteTable = useCallback(async (tableName: string) => {
    try {
      await duckDBService.dropTable(tableName);
      toastService.success(`数据表 "${tableName}" 已删除`);
      onRefreshTables?.();
      window.dispatchEvent(new CustomEvent('duckdb-schema-changed'));
    } catch (e: any) {
      toastService.error(`删除数据表失败: ${e.message}`);
    }
  }, [onRefreshTables]);

  if (failedCatalog === activeCatalog) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-monokai-bg px-4 text-sm text-monokai-fg">
        <p role="alert">无法恢复 SQL 工作区，已保存的草稿未被覆盖。</p>
        <button
          type="button"
          className="rounded-md border border-monokai-border-strong px-3 py-1.5 hover:bg-monokai-surface"
          onClick={() => {
            setFailedCatalog(null);
            setRestoreAttempt(attempt => attempt + 1);
          }}
        >
          重试恢复
        </button>
      </div>
    );
  }

  if (loadedCatalog !== activeCatalog || pendingNewQuery || pendingSql?.trim()) {
    return (
      <div role="status" className="flex h-full items-center justify-center bg-monokai-bg px-4 text-sm text-monokai-fg/70">
        正在恢复 SQL 工作区…
      </div>
    );
  }

  return (
    <div className="sql-workbench flex h-full w-full flex-col bg-monokai-bg overflow-hidden select-none font-sans relative text-monokai-fg text-xs">
      {/* 3-Column Main Workspace Area */}
      <div className="sql-workbench-grid flex flex-1 min-h-0 w-full relative overflow-hidden">
        {/* Left Column: Data Explorer */}
        <SqlSidePanel id={leftPanelId} label="数据源" side="left" open={open.left} compact={panels.compact}
          onClose={() => setOpen('left', false)}>
            <DataExplorerPanel
              onSaveResult={saveResult}
              savedObject={savedObject}
              tables={tables}
              databaseName={catalogContext.catalog}
              schemaName={catalogContext.schema}
              currentTable={currentTable || (tables.length > 0 ? tables[0] : '')}
              selectedObjectRef={selectedObjectRef}
              onSelectObjectRef={handleSelectObjectRef}
              onQueryObjectRef={handleQueryObjectRef}
              onPreviewObjectRef={handlePreviewObjectRef}
              onSelectTable={handleSelectTable}
              onQueryTable={handleQueryTable}
              onPreviewTable={handlePreviewTable}
              onDoubleClickTable={handleDoubleClickTable}
              onRefreshTables={onRefreshTables}
              onOpenFile={onOpenFile}
              onAttachDatabase={onAttachDatabase}
              onAddDataSource={onAddDataSource}
              onDeleteTable={handleDeleteTable}
              onDeleteView={handleDeleteView}
              onLocateInDataFlow={onNavigateToDataFlow}
              onInsertTableName={handleInsertTableName}
              onCreateTable={() => window.dispatchEvent(new CustomEvent('open-create-table-modal'))}
              onCreateView={() => window.dispatchEvent(new CustomEvent('open-create-view-modal'))}
              onUploadFile={() => window.dispatchEvent(new CustomEvent('open-import-modal'))}
              onClearWorkspace={() => window.dispatchEvent(new CustomEvent('open-clear-workspace-modal'))}
              onClosePanel={panels.compact ? undefined : () => setOpen('left', false)}
            />
        </SqlSidePanel>

        {/* Center Column: SQL Workspace + Result Explorer */}
        <div className="flex flex-1 min-w-0 h-full flex-col overflow-hidden relative">
          <SqlWorkspacePanel
            insertTextRef={insertIntoEditor}
            preparingQuery={loadedCatalog !== activeCatalog || pendingNewQuery || Boolean(pendingSql?.trim())}
            panelControls={{
              left: <WorkspacePanelToggle ref={panels.leftTrigger} id={leftPanelId} label="数据源" side="left" open={open.left} onClick={() => setOpen('left', !open.left)} />,
              right: <WorkspacePanelToggle ref={panels.rightTrigger} id={rightPanelId} label="检查器" side="right" open={open.right} onClick={() => setOpen('right', !open.right)} />,
            }}
            tabs={tabs}
            activeTabId={activeTabId}
            catalogContext={catalogContext}
            isDataFlowActive={isDataFlowActive}
            onSelectDataFlow={() => setIsDataFlowActive(true)}
            onToggleDataFlow={(active) => setIsDataFlowActive(active)}
            onNavigateToDataFlow={onNavigateToDataFlow}
            onSelectTab={(tabId) => {
              setActiveTabId(tabId);
            }}
            onAddTab={(sql, title, autoRun) => {
              setIsDataFlowActive(false);
              handleAddTab(sql, title, autoRun);
            }}
            onCloseTab={handleCloseTab}
            onCloseOtherTabs={handleCloseOtherTabs}
            onCloseTabsToRight={handleCloseTabsToRight}
            onCloseAllTabs={handleCloseAllTabs}
            onDuplicateTab={handleDuplicateTab}
            onUpdateTabSql={handleUpdateTabSql}
            onRenameTab={handleRenameTab}
            onTabSaved={(tabId, sql) => {
              setTabs(prev => prev.map(tab => tab.id === tabId
                ? { ...tab, savedSql: sql, isDirty: false } : tab));
            }}
            onExecuteQuery={(sql, explain, profile) => handleExecuteQuery(sql, explain, profile)}
            onExecuteSelection={handleExecuteSelection}
            onStopQuery={handleStopQuery}
            isRunning={isRunning}
            resultActions={executedQuery && !displayedQueryResult?.error && !displayedQueryResult?.isExplain && !isRunning ? (
              <div className="ml-auto flex min-w-0 items-center gap-2">
                <span className="max-w-48 truncate text-monokai-fg-muted" title={origin.label}>来源 · {origin.label}</span>
                {saveResult && <button type="button" onClick={saveResult} aria-haspopup="dialog"
                  className="flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-monokai-cyan hover:bg-monokai-elevated">
                  <Save size={13} />保存结果
                </button>}
              </div>
            ) : null}
            activeQueryResult={displayedQueryResult}
            debugStages={debugRun?.stages}
            activeStage={activeStage}
            stageStale={stageStale}
            stageSourceStale={stageSourceStale}
            stopping={stopping}
            onSelectDebugStage={selectDebugStage}
            onInspectSql={async (stage, document) => {
              if (!stage.sql) return;
              const dataRevision = duckDBService.getSqlDataRevision?.() ?? 0;
              const cached = !stageSourceStale && debugRun?.document === document && debugRun.stages.some(event =>
                event.statementId === stage.id && event.sql === stage.sql && event.status === 'success'
                && event.dataRevision === dataRevision && !event.rolledBack);
              if (cached) selectDebugStage(stage.id);
              else await handleExecuteQuery(stage.sql, false, false, activeTabId, stage.name, 0, stage, document);
            }}
            previousResult={activePreviousResult}
            selectedColumn={selectedColumnName}
            onSelectColumn={(colName, source) => {
              setSelectedColumnName(colName);
              setRightPanelMode('inspector');
              if (source !== 'sort' || !panels.compact) setOpen('right', true);
            }}
            onExportCsv={handleExportCsv}
            onExportParquet={parquetSql ? handleExportParquet : undefined}
            onExportJson={handleExportJson}
            onCopyClipboard={handleCopyClipboard}
            onViewPreviousResult={() => {
              if (!activePreviousResult || activePreviousResult.error) {
                toastService.info('暂无上次成功结果可查看');
                return;
              }
              setViewingPreviousByTab(prev => ({ ...prev, [activeTabId]: true }));
              toastService.info('已切换到上次成功查询结果');
            }}
            isViewingPrevious={isViewingPrevious}
            onReturnToLatestResult={() => {
              setViewingPreviousByTab(prev => ({ ...prev, [activeTabId]: false }));
            }}
            onApplyAggregateToSql={(sql, title, autoRun) => handleAddTab(sql, title, autoRun)}
            aiMode={rightPanelMode === 'ai' ? aiSubTab : null}
            onCursorChange={setEditorCursor}
            onTriggerAiExplain={() => {
              setOpen('right', true);
              setRightPanelMode('ai');
              setAiSubTab('explain');
            }}
            onTriggerAiAnalyze={() => {
              setOpen('right', true);
              setRightPanelMode('ai');
              setAiSubTab('analyze');
            }}
          />
        </div>

        {/* Right Column: AI Assistant or Column Inspector */}
        <SqlSidePanel id={rightPanelId} label="检查器" side="right" open={open.right} compact={panels.compact}
          onClose={() => setOpen('right', false)}>
            {rightPanelMode === 'ai' ? (
              <AiAssistantPanel
                activeTabTitle={tabs.find(t => t.id === activeTabId)?.title || 'query.sql'}
                activeSql={activeStage?.sql ?? tabs.find(t => t.id === activeTabId)?.sql ?? ''}
                queryResult={stageResult ?? displayedQueryResult}
                activeTab={aiSubTab}
                onChangeActiveTab={setAiSubTab}
                planFocus={aiPlanFocus}
                onDismissPlanFocus={() => setAiPlanFocus(null)}
                onSwitchToInspector={() => {
                  setRightPanelMode('inspector');
                }}
                opensSuggestionInNewTab={Boolean(activeStage)}
                onApplySqlSuggestion={(newSql) => {
                  if (activeStage) {
                    handleAddTab(newSql, 'AI 修正建议', false);
                    toastService.info('已在新标签页打开修正建议，请检查后手动运行');
                    return;
                  }
                  handleUpdateTabSql(activeTabId, newSql);
                  toastService.success('已应用 AI 建议 SQL');
                }}
                onLocateSqlLine={(line) => {
                  const target = activeStage && !stageSourceStale ? activeStage.sourceSpan.startLine : line;
                  dispatchFocusSqlEditor({ sqlRange: { startLine: target, endLine: target } });
                }}
                onRunDeepProfile={(sql) => handleExecuteQuery(sql, false, true)}
                onClose={() => setOpen('right', false)}
                selectedColumnName={selectedColumnName}
                columnTypeMap={displayedQueryResult?.columnTypeMap}
              />
            ) : (
              <InspectorPanel
                currentTable={currentTable || (tables.length > 0 ? tables[0] : '')}
                queryResult={displayedQueryResult}
                tableProfile={activeTableProfile}
                selectedColumn={selectedColumnName}
                columnAiProfile={columnAiProfiles.get(selectedColumnName || '') ?? null}
                isProfilingColumn={isProfilingColumn}
                columnProfileError={columnProfileError}
                onSelectColumn={setSelectedColumnName}
                onRerunColumnProfile={handleRerunColumnProfile}
                onSwitchToAi={(tab) => {
                  setRightPanelMode('ai');
                  setAiSubTab(tab);
                }}
                actionUnavailable={actionUnavailable}
                onApplyFilter={(column, _op, value) => inspectColumn(column, 'filter', value)}
                onGroupByColumn={column => inspectColumn(column, 'group')}
                onSortColumn={column => inspectColumn(column, 'sort')}
                onAddToSelect={column => inspectColumn(column, 'select')}
                onProfileColumn={column => inspectColumn(column, 'profile')}
                onClosePanel={panels.compact ? undefined : () => setOpen('right', false)}
              />
            )}
        </SqlSidePanel>
      </div>

      {/* Bottom Status Bar */}
      <WorkbenchStatusBar
        runtimeInfo={runtimeInfo}
        activeDatabase={catalogContext.catalog}
        activeSchema={catalogContext.schema}
        cursorLine={editorCursor.line}
        cursorCol={editorCursor.col}
        selectedChars={editorCursor.selectedChars}
        activeTabTitle={tabs.find(t => t.id === activeTabId)?.title}
        activeTabIsDirty={tabs.find(t => t.id === activeTabId)?.isDirty}
        tableCount={tables.length}
        isRunning={isRunning}
        executionTime={activeQueryResult?.executionTime}
        onOpenRuntimeCenter={() => setShowRuntimeCenterModal(true)}
        onOpenFeedback={() => setShowFeedbackModal(true)}
        onFocusEditor={() => {
          window.dispatchEvent(new CustomEvent('focus_sql_editor', {}));
        }}
      />

      {/* Linear Feedback & Issue Tracking Modal */}
      <WorkbenchFeedbackModal
        isOpen={showFeedbackModal}
        onClose={() => setShowFeedbackModal(false)}
        runtimeInfo={runtimeInfo}
        currentTable={currentTable}
        activeSql={tabs.find(t => t.id === activeTabId)?.sql}
        lastError={activeQueryResult?.error}
      />

      {/* Workspace Recovery (Floating Card) - 已抽取为独立组件 */}
      <WorkspaceRecoveryModal
        open={showRecoveryDialog}
        onRestore={handleRestoreWorkspace}
        onDismiss={handleDismissRecovery}
        tabCount={tabs.length}
        activeDatabase={catalogContext?.catalog || 'memory'}
        activeSchema={catalogContext?.schema || 'main'}
        currentTable={currentTable || tables[0] || '无'}
      />

      {saveTarget && canSave && saveTarget.arrowTable === displayedQueryResult?.arrowTable && (
        <SaveResultDialog result={saveTarget} sql={executedQuery} scope={catalogContext} origin={origin}
          onClose={() => setSaveTarget(null)}
          onSaved={kind => {
            setSaveTarget(null);
            setSavedObject({ kind });
            setOpen('left', true);
          }} />
      )}

      {/* Runtime Center Modal - 已抽取为独立组件 */}
      <RuntimeCenterModal
        open={showRuntimeCenterModal}
        onClose={() => setShowRuntimeCenterModal(false)}
        runtimeInfo={runtimeInfo}
        activeDatabase={catalogContext?.catalog || 'memory'}
        activeSchema={catalogContext?.schema || 'main'}
      />

      {/* Command Palette Modal (Ctrl+K) - 已抽取为独立组件 */}
      <CommandPaletteModal
        open={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        onRunQuery={() => handleExecuteQuery(tabs.find(t => t.id === activeTabId)?.sql || '')}
        onExplainQuery={() => handleExecuteQuery(tabs.find(t => t.id === activeTabId)?.sql || '', true, false)}
        onNewTab={() => handleAddTab()}
        onExportParquet={() => void handleExportParquet().catch(error => toastService.error('导出失败，' + error.message))}
        hasActiveSql={Boolean(tabs.find(t => t.id === activeTabId)?.sql?.trim())}
      />
    </div>
  );
};
