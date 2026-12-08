import { Prec } from '@codemirror/state';
import { inspectionReadSet, planSqlInspections, statementAtCursor, statementsForEditor, type SqlInspection } from '../../services/workbench/sqlDebugger';
import type { StatementExecutionEvent } from '../../services/dataflow/sqlScriptExecution';
import { showSqlStage, sqlDebuggerExtension } from './sqlDebuggerExtension';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play,
  Square,
  Sparkles,
  AlignLeft,
  Activity,
  Save,
  Plus,
  Minus,
  X,
  FileCode,
  ChevronDown,
  History,
  Cpu,
  Copy,
  Workflow,
  ArrowDownToLine,
  ArrowUpToLine,
  Columns2,
  Maximize2,
  Check,
  Zap,
  RefreshCw,
  MoreVertical,
  Download,
  Edit2,
  XCircle,
  ArrowRight,
  Trash2,
} from 'lucide-react';
import { ModalShell, ActionButton, FormInput } from '../ui/Workbench';
import { downloadBlob } from '../../utils/sqlExporter';
import CodeMirror, { type ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { monokai } from '@uiw/codemirror-theme-monokai';
import { lightEditorTheme } from '../../themes/sqlEditorThemes';
import { useUiTheme } from '../../services/uiTheme';
import { EditorView, Decoration, keymap, type DecorationSet } from '@codemirror/view';
import { StateField, StateEffect } from '@codemirror/state';
import { duckDbLanguage } from '../../services/sql/duckdbDialect';
import { useDuckDbVocabulary } from '../../hooks/useDuckDbVocabulary';
import { autocompletion, moveCompletionSelection } from '@codemirror/autocomplete';
import { sqlAutocompleteTheme } from '../../themes/sqlAutocompleteTheme';
import {
  createSqlCompletionSource,
  sqlSchemaCache,
  type SchemaTree,
} from '../../services/sql/sqlCompletionEngine';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { format } from 'sql-formatter';
import { ResultSection } from './ResultSection';
import type { QueryResult } from '../../types';
import { querySnapshotManager } from '../../services/workbench/querySnapshotManager';
import { toastService } from '../../services/toastService';
import { DataFlowCanvas } from '../DataFlow/DataFlowCanvas';
import { useWorkflowStore } from '../../services/dataflow/workflowStore';
import { dbService } from '../../services/dbService';
import { duckDBService } from '../../services/duckdbService';

// ── CodeMirror State Effect & Field for DataFlow → Editor line highlight ──
const setHighlightLines = StateEffect.define<{ from: number; to: number } | null>();

const highlightLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setHighlightLines)) {
        if (!e.value) return Decoration.none;
        const docLen = tr.newDoc.length;
        const from = Math.max(0, Math.min(e.value.from, docLen));
        const to = Math.max(0, Math.min(e.value.to, docLen));
        if (from >= to) return Decoration.none;
        const mark = Decoration.mark({ class: 'cm-dataflow-highlight' });
        return Decoration.set([mark.range(from, to)]);
      }
    }
    return deco.map(tr.changes);
  },
  provide: f => EditorView.decorations.from(f),
});


export interface SqlQueryTab {
  schemaName?: string;
  updatedAt?: number;
  id: string;
  title: string;
  sql: string;
  savedSql?: string;
  isDirty?: boolean;
  result?: QueryResult | null;
}

interface SqlWorkspacePanelProps {
  panelControls?: { left: React.ReactNode; right: React.ReactNode };
  tabs: SqlQueryTab[];
  activeTabId: string;
  catalogContext?: { catalog: string; schema: string };
  onSelectTab: (tabId: string) => void;
  onAddTab: (initialSql?: string, customTitle?: string, autoRun?: boolean) => void;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs?: (tabId: string) => void;
  onCloseTabsToRight?: (tabId: string) => void;
  onCloseAllTabs?: () => void;
  onDuplicateTab?: (tabId: string) => void;
  onUpdateTabSql: (tabId: string, sql: string) => void;
  onRenameTab: (tabId: string, title: string) => void;
  onTabSaved?: (tabId: string, sql: string, catalog: string) => void;
  onExecuteQuery: (sql: string, explain?: boolean, isProfile?: boolean) => Promise<void>;
  onExecuteSelection: (selectedSql?: string, baseOffset?: number, document?: string, readOnly?: boolean) => Promise<void>;
  onInspectSql?: (stage: SqlInspection, document: string) => Promise<void>;
  debugStages?: StatementExecutionEvent[];
  activeStage?: StatementExecutionEvent;
  stageStale?: boolean;
  stageSourceStale?: boolean;
  stopping?: boolean;
  onSelectDebugStage?: (id: string) => void;
  onStopQuery: () => void;
  isRunning: boolean;
  activeQueryResult: QueryResult | null;
  previousResult?: QueryResult | null;
  selectedColumn?: string | null;
  onSelectColumn?: (colName: string) => void;
  onExportCsv?: () => void;
  onExportParquet?: () => void;
  onExportJson?: () => void;
  onCopyClipboard?: () => void;
  onViewPreviousResult?: () => void;
  isViewingPrevious?: boolean;
  onReturnToLatestResult?: () => void;
  onUseQualifiedName?: (qualifiedName: string) => void;
  onApplyFilterToSql?: (filterSqlClause: string) => void;
  onApplyAggregateToSql?: (aggregateSql: string, tabTitle?: string, autoRun?: boolean) => void;
  aiMode?: 'explain' | 'analyze' | null;
  onTriggerAiExplain?: () => void;
  onTriggerAiAnalyze?: () => void;
  onCursorChange?: (cursor: { line: number; col: number; selectedChars?: number }) => void;
  isDataFlowActive?: boolean;
  onSelectDataFlow?: () => void;
  onToggleDataFlow?: (active: boolean) => void;
  onNavigateToDataFlow?: () => void;
}

export const SqlWorkspacePanel: React.FC<SqlWorkspacePanelProps> = ({
  tabs,
  activeTabId,
  isDataFlowActive = false,
  onSelectDataFlow,
  onToggleDataFlow,
  onNavigateToDataFlow,
  catalogContext = { catalog: 'memory', schema: 'main' },
  onSelectTab,
  onAddTab,
  onCloseTab,
  onCloseOtherTabs,
  onCloseTabsToRight,
  onCloseAllTabs,
  onDuplicateTab,
  onUpdateTabSql,
  onRenameTab,
  onTabSaved,
  onExecuteQuery,
  onExecuteSelection,
  onInspectSql,
  debugStages,
  activeStage,
  stageStale,
  stageSourceStale,
  stopping,
  onSelectDebugStage,
  onStopQuery,
  isRunning,
  activeQueryResult,
  previousResult,
  selectedColumn,
  onSelectColumn,
  onExportCsv,
  onExportParquet,
  onExportJson,
  onCopyClipboard,
  onViewPreviousResult,
  isViewingPrevious = false,
  onReturnToLatestResult,
  onUseQualifiedName,
  onApplyFilterToSql,
  onApplyAggregateToSql,
  aiMode = 'explain',
  onTriggerAiExplain,
  onTriggerAiAnalyze,
  panelControls,
  onCursorChange,
}) => {
  const { confirm } = useConfirmDialog();
  const editorRef = useRef<ReactCodeMirrorRef>(null);
  const activeTab = tabs.find(t => t.id === activeTabId) || tabs[0];
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState<string>('');
  /** MECE: only one floating menu open at a time */
  type ToolbarMenu = 'run' | 'history' | 'flowchart' | null;
  const [openMenu, setOpenMenu] = useState<ToolbarMenu>(null);

  // DataFlow ↔ Editor layout mode: 'canvas' = full canvas, 'split' = side-by-side, 'editor' = switch back
  const [layoutMode, setLayoutMode] = useState<'editor' | 'split' | 'canvas'>(() => {
    const saved = localStorage.getItem('workbench_dataflow_layout_mode');
    return (saved === 'canvas' || saved === 'split') ? saved : 'split';
  });

  const handleToggleDataFlow = (active: boolean) => {
    if (onToggleDataFlow) {
      onToggleDataFlow(active);
    } else if (active && onSelectDataFlow) {
      onSelectDataFlow();
    }
  };

  const handleChangeLayoutMode = (mode: 'editor' | 'split' | 'canvas') => {
    if (mode === 'editor') {
      handleToggleDataFlow(false);
    } else {
      setLayoutMode(mode);
      localStorage.setItem('workbench_dataflow_layout_mode', mode);
      if (!isDataFlowActive) {
        handleToggleDataFlow(true);
      }
    }
  };

  // Persist editor / result height split ratio
  const [editorHeightPct, setEditorHeightPct] = useState<number>(() => {
    const saved = localStorage.getItem('workbench_split_pct');
    const parsed = Number(saved);
    return saved && Number.isFinite(parsed) ? Math.max(15, Math.min(85, parsed)) : 40;
  });

  // DataFlow ↔ Editor width split ratio in split mode (default 48%)
  const [dataFlowSplitPct, setDataFlowSplitPct] = useState<number>(() => {
    const saved = Number(localStorage.getItem('workbench_dataflow_split_pct'));
    return Number.isFinite(saved) && saved > 0 ? Math.max(20, Math.min(80, saved)) : 48;
  });
  const [isDraggingDataFlowDivider, setIsDraggingDataFlowDivider] = useState<boolean>(false);

  // Keep the user's density preference; new workspaces start at a readable size.
  const [editorFontSize, setEditorFontSize] = useState<number>(() => {
    const saved = localStorage.getItem('workbench_editor_font_size');
    const parsed = Number(saved);
    return saved && Number.isFinite(parsed) ? Math.max(10, Math.min(20, parsed)) : 10;
  });

  const [isDraggingDivider, setIsDraggingDivider] = useState<boolean>(false);
  const [copiedSql, setCopiedSql] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const cmRef = useRef<ReactCodeMirrorRef>(null);
  const runMenuRef = useRef<HTMLDivElement>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);
  const flowchartMenuRef = useRef<HTMLDivElement>(null);

  const toggleMenu = (menu: Exclude<ToolbarMenu, null>) => {
    setOpenMenu(prev => (prev === menu ? null : menu));
  };
  const closeMenus = () => setOpenMenu(null);

  // ── Bidirectional DataFlow → Editor highlight ──
  // When the user clicks a node in the canvas, activeSqlRange changes.
  // We dispatch a CodeMirror decoration to highlight the corresponding lines.
  const activeSqlRange = useWorkflowStore(s => s.executionSqlRange || s.activeSqlRange);
  const syncFromSql = useWorkflowStore(s => s.syncFromSql);
  useEffect(() => {
    void syncFromSql(activeTab?.sql || '', activeTab?.title, false, activeTabId);
  }, [activeTabId, activeTab?.sql, syncFromSql]);

  // Flowchart is always SQL-driven while open: ensure mode is sql when active.
  useEffect(() => {
    if (!isDataFlowActive) return;
    useWorkflowStore.setState({ dataFlowMode: 'sql', liveSyncWithSql: true });
  }, [isDataFlowActive]);

  useEffect(() => {
    const view = cmRef.current?.view;
    if (!view) return;

    if (!activeSqlRange) {
      view.dispatch({ effects: setHighlightLines.of(null) });
      return;
    }

    const doc = view.state.doc;
    const lineCount = doc.lines;
    const startLine = Math.max(1, Math.min(activeSqlRange.startLine, lineCount));
    const endLine = Math.max(startLine, Math.min(activeSqlRange.endLine, lineCount));

    const from = 'start' in activeSqlRange && typeof activeSqlRange.start === 'number' ? Math.min(activeSqlRange.start, doc.length) : doc.line(startLine).from;
    const to = 'end' in activeSqlRange && typeof activeSqlRange.end === 'number' ? Math.min(activeSqlRange.end, doc.length) : doc.line(endLine).to;

    if (from >= to) {
      view.dispatch({
        effects: setHighlightLines.of(null),
        selection: { anchor: from },
        scrollIntoView: true,
      });
      return;
    }

    view.dispatch({
      effects: setHighlightLines.of({ from, to }),
      scrollIntoView: true,
    });
  }, [activeSqlRange]);

  // Extract selected SQL from CodeMirror


  // Align CodeMirror with design-token SQL editor font stack
  const uiTheme = useUiTheme(state => state.theme);
  const editorThemeExtension = useMemo(() => {
    const sqlFont = "var(--font-sql-editor) !important";
    const currentSize = `${editorFontSize}px !important`;
    return EditorView.theme({
      "&": {
        fontFamily: sqlFont,
        fontSize: currentSize,
      },
      ".cm-scroller": {
        fontFamily: sqlFont,
        fontSize: currentSize,
        lineHeight: "1.6 !important",
      },
      ".cm-content": {
        fontFamily: sqlFont,
        fontSize: currentSize,
        lineHeight: "1.6 !important",
        padding: "6px 0 !important",
      },
      ".cm-line": {
        fontFamily: sqlFont,
        fontSize: currentSize,
        lineHeight: "1.6 !important",
      },
      ".cm-gutters": {
        fontFamily: sqlFont,
        fontSize: currentSize,
      },
      ".cm-lineNumbers, .cm-gutterElement": {
        fontFamily: sqlFont,
        fontSize: currentSize,
        lineHeight: "1.6 !important",
      },
      ".cm-activeLine": {
        backgroundColor: "rgba(255, 255, 255, 0.035) !important",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "var(--monokai-elevated) !important",
        color: "var(--monokai-yellow) !important",
      },
      ".cm-tooltip, .cm-tooltip-autocomplete": {
        fontFamily: sqlFont,
        fontSize: currentSize,
      },
      ".cm-tooltip-autocomplete li, .cm-tooltip-autocomplete .cm-completionLabel, .cm-tooltip-autocomplete .cm-completionDetail, .cm-tooltip-autocomplete .cm-completionIcon": {
        fontFamily: sqlFont,
        fontSize: currentSize,
      },
    });
  }, [editorFontSize]);

  // DataFlow node → editor line highlight theme
  const dataFlowHighlightTheme = useMemo(() =>
    EditorView.theme({
      '.cm-dataflow-highlight': {
        backgroundColor: 'rgba(102, 217, 239, 0.15) !important',
        outline: '1px solid rgba(102, 217, 239, 0.4)',
        borderRadius: '2px',
      },
    }),
  []);

  // ── Dynamic DuckDB Schema Perception & Live Sync ──
  const [schemaTree, setSchemaTree] = useState<SchemaTree>(() => sqlSchemaCache.getSchema());

  useEffect(() => {
    const unsubscribe = sqlSchemaCache.subscribe((newSchema) => {
      setSchemaTree(newSchema);
    });
    if (Object.keys(sqlSchemaCache.getSchema()).length === 0) {
      void sqlSchemaCache.refreshSchema();
    }
    return unsubscribe;
  }, []);

  const vocabulary = useDuckDbVocabulary();
  const sqlCompletionSource = useMemo(() => {
    return createSqlCompletionSource(() => schemaTree, vocabulary);
  }, [schemaTree, vocabulary]);

  const executionCommands = useRef({ run: () => {}, all: () => {} });
  const debugActions = useRef({ onExecuteSelection, onInspectSql, isRunning });
  debugActions.current = { onExecuteSelection, onInspectSql, isRunning };
  const debugExtension = useMemo(() => sqlDebuggerExtension(
    (sql, offset, document) => {
      if (!debugActions.current.isRunning) void debugActions.current.onExecuteSelection(sql, offset, document);
    },
    (stage, document) => {
      if (!debugActions.current.isRunning) void debugActions.current.onInspectSql?.(stage, document);
    },
  ), []);
  useEffect(() => {
    const view = cmRef.current?.view;
    if (!view) return;
    const error = activeStage?.status === 'failed';
    view.dispatch({
      effects: [
        showSqlStage.of(activeStage && !stageSourceStale ? { span: activeStage.sourceSpan, error } : null),
        ...(error && !stageSourceStale && activeStage.sourceSpan.start <= view.state.doc.length
          ? [EditorView.scrollIntoView(activeStage.sourceSpan.start)] : []),
      ],
    });
  }, [activeStage, stageSourceStale, activeTabId]);

  // Combined CodeMirror 6 Extensions for SQL Editor with custom Autocomplete
  const editorExtensions = useMemo(() => {
    return [
      duckDbLanguage(vocabulary),
      EditorView.contentAttributes.of({ 'aria-label': 'SQL 查询编辑器' }),
      autocompletion({
        override: [sqlCompletionSource],
        defaultKeymap: true,
        activateOnTyping: true,
      }),
      // M-n / M-p (Alt-n / Alt-p): move autocomplete selection like Emacs
      Prec.highest(keymap.of([
        { key: 'Mod-Enter', run: () => { executionCommands.current.run(); return true; } },
        { key: 'Mod-Shift-Enter', run: () => { executionCommands.current.all(); return true; } },
      ])),
      keymap.of([
        { key: 'Alt-n', run: moveCompletionSelection(true) },
        { key: 'Alt-p', run: moveCompletionSelection(false) },
      ]),
      sqlAutocompleteTheme,
      editorThemeExtension,
      dataFlowHighlightTheme,
      highlightLineField,
      debugExtension,
    ];
  }, [vocabulary, sqlCompletionSource, editorThemeExtension, dataFlowHighlightTheme, debugExtension]);

  const editorDocument = () => cmRef.current?.view?.state.doc.toString() ?? activeTab?.sql ?? '';

  const focusedSql = (document: string) => {
    const selection = cmRef.current?.view?.state.selection.main;
    if (selection && !selection.empty) {
      return { sql: document.slice(selection.from, selection.to), offset: selection.from };
    }
    const statement = statementAtCursor(document, selection?.head ?? 0);
    return statement && { sql: statement.sql, offset: statement.sourceSpan.start };
  };

  const handleRunSelection = () => {
    if (isRunning) return;
    const document = editorDocument();
    const target = focusedSql(document);
    if (target) void onExecuteSelection(target.sql, target.offset, document);
    else if (document.trim()) toastService.info('没有可执行的完整 SQL 语句，请检查编辑器内容');
  };

  const inspectPlan = (profile: boolean) => {
    const target = focusedSql(editorDocument());
    if (target?.sql.trim()) void onExecuteQuery(target.sql, true, profile);
  };

  const runAllSql = () => {
    const document = editorDocument();
    if (!isRunning && document.trim()) void onExecuteSelection(document, 0, document);
  };

  executionCommands.current = { run: handleRunSelection, all: runAllSql };

  const nextDebugStep = () => {
    if (isRunning) return;
    const document = editorDocument();
    const completed = new Map(stageSourceStale ? [] : debugStages?.filter(stage => stage.status === 'success' && !stage.rolledBack).map(stage => [stage.statementId, stage.sql]));
    const inspections = planSqlInspections(document);
    for (const statement of statementsForEditor(document)) {
      const nextInspection = inspections.find(stage =>
        stage.span.start >= statement.sourceSpan.start && stage.span.end <= statement.sourceSpan.end
        && stage.sql && !completed.has(stage.id));
      if (nextInspection) {
        void onInspectSql?.(nextInspection, document);
        return;
      }
      if (completed.get(statement.id) === statement.sql) continue;
      try { inspectionReadSet(statement.sql); }
      catch {
        toastService.info('此语句需要通过「运行」显式执行');
        return;
      }
      void onExecuteSelection(statement.sql, statement.sourceSpan.start, document, true);
      return;
    }
    toastService.info('当前脚本的可执行阶段已完成');
  };

  const [tabContextMenu, setTabContextMenu] = useState<{
    tab: SqlQueryTab;
    x: number;
    y: number;
  } | null>(null);
  const tabContextMenuRef = useRef<HTMLDivElement>(null);

  const [saveAsModalTab, setSaveAsModalTab] = useState<SqlQueryTab | null>(null);
  const [saveAsQueryName, setSaveAsQueryName] = useState<string>('');
  const [saveAsCatalog, setSaveAsCatalog] = useState('');
  const [isSavingAs, setIsSavingAs] = useState(false);
  const savingAsRef = useRef(false);

  useEffect(() => {
    if (!tabContextMenu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (tabContextMenuRef.current && !tabContextMenuRef.current.contains(e.target as Node)) {
        setTabContextMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabContextMenu(null);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [tabContextMenu]);

  const openTabContextMenuAt = (x: number, y: number, tab: SqlQueryTab) => {
    const menuWidth = 230;
    const menuHeight = 390;
    const clampedX = Math.max(10, Math.min(x, window.innerWidth - menuWidth - 10));
    const clampedY = Math.max(10, Math.min(y, window.innerHeight - menuHeight - 10));
    setTabContextMenu({ tab, x: clampedX, y: clampedY });
  };

  const handleTabContextMenu = (e: React.MouseEvent, tab: SqlQueryTab) => {
    e.preventDefault();
    e.stopPropagation();
    openTabContextMenuAt(e.clientX, e.clientY, tab);
  };

  const handleOpenTabMenuBtn = (e: React.MouseEvent, tab: SqlQueryTab) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    openTabContextMenuAt(rect.left, rect.bottom + 4, tab);
  };

  const handleOpenSaveAsModal = (tab: SqlQueryTab) => {
    setSaveAsModalTab(tab);
    setSaveAsCatalog(catalogContext.catalog);
    setSaveAsQueryName(tab.title || '新保存查询');
  };

  const handleConfirmSaveAs = async () => {
    if (!saveAsModalTab || !saveAsQueryName.trim() || savingAsRef.current) return;
    const target = tabs.find(tab => tab.id === saveAsModalTab.id);
    if (!target || catalogContext.catalog !== saveAsCatalog) {
      toastService.error('查询或数据库已切换，请重新打开另存为');
      return;
    }
    savingAsRef.current = true;
    setIsSavingAs(true);
    try {
      const databaseName = saveAsCatalog;
      const id = crypto.randomUUID();
      await dbService.saveQuery({
        id,
        name: saveAsQueryName.trim(),
        sql: target.sql,
        createdAt: Date.now(),
        databaseName,
      });
      onTabSaved?.(target.id, target.sql, databaseName);
      onRenameTab?.(target.id, saveAsQueryName.trim());
      toastService.success(`已另存为查询 "${saveAsQueryName.trim()}"`);
      setSaveAsModalTab(null);
      setSaveAsQueryName('');
    } catch (error) {
      toastService.error(`另存为失败：${String(error)}`);
    } finally {
      savingAsRef.current = false;
      setIsSavingAs(false);
    }
  };

  const handleSaveAsSqlFile = (tab: SqlQueryTab) => {
    const content = tab.sql || '';
    const safeTitle = (tab.title || 'query').replace(/[/\\?%*:|"<>]/g, '_').trim() || 'query';
    const filename = safeTitle.endsWith('.sql') ? safeTitle : `${safeTitle}.sql`;
    const blob = new Blob([content], { type: 'text/sql;charset=utf-8' });
    downloadBlob(blob, filename);
    onTabSaved?.(tab.id, content, catalogContext.catalog);
    toastService.success(`已另存为本地文件：${filename}`);
  };

  const handleSaveAsDuckdbFile = async () => {
    try {
      const blob = await duckDBService.exportDatabase();
      const catalog = (catalogContext.catalog || 'database').replace(/[^\w.-]+/g, '_');
      downloadBlob(blob, `${catalog || 'database'}.duckdb`);
      toastService.success(`已导出数据库文件：${catalog || 'database'}.duckdb`);
    } catch (error) {
      toastService.error(`导出数据库失败：${String(error)}`);
    }
  };

  const handleDuplicateTab = (tabId: string) => {
    if (onDuplicateTab) {
      onDuplicateTab(tabId);
    } else {
      const target = tabs.find(t => t.id === tabId);
      if (target) {
        onAddTab(target.sql, `${target.title} (副本)`);
      }
    }
  };

  const handleAttemptCloseTab = async (tab: SqlQueryTab, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (tab.isDirty) {
      const ok = await confirm({
        title: '关闭未保存标签',
        message: `查询标签页 "${tab.title}" 存在未保存修改，确认关闭吗？`,
        variant: 'warning',
      });
      if (ok) {
        onCloseTab(tab.id);
      }
    } else {
      onCloseTab(tab.id);
    }
  };

  const handleCloseOthers = async (tab: SqlQueryTab) => {
    const dirtyOthers = tabs.filter(t => t.id !== tab.id && t.isDirty);
    if (dirtyOthers.length > 0) {
      const ok = await confirm({
        title: '关闭其他标签页',
        message: `有 ${dirtyOthers.length} 个标签页存在未保存修改，确认关闭其他所有标签页吗？`,
        variant: 'warning',
      });
      if (!ok) return;
    }
    if (onCloseOtherTabs) {
      onCloseOtherTabs(tab.id);
    } else {
      for (const t of tabs) {
        if (t.id !== tab.id) onCloseTab(t.id);
      }
    }
  };

  const handleCloseRight = async (tab: SqlQueryTab) => {
    const idx = tabs.findIndex(t => t.id === tab.id);
    if (idx === -1) return;
    const rightTabs = tabs.slice(idx + 1);
    const dirtyRight = rightTabs.filter(t => t.isDirty);
    if (dirtyRight.length > 0) {
      const ok = await confirm({
        title: '关闭右侧标签页',
        message: `右侧有 ${dirtyRight.length} 个标签页存在未保存修改，确认关闭吗？`,
        variant: 'warning',
      });
      if (!ok) return;
    }
    if (onCloseTabsToRight) {
      onCloseTabsToRight(tab.id);
    } else {
      for (const t of rightTabs) {
        onCloseTab(t.id);
      }
    }
  };

  const handleCloseAll = async () => {
    const dirtyTabs = tabs.filter(t => t.isDirty);
    if (dirtyTabs.length > 0) {
      const ok = await confirm({
        title: '关闭全部标签页',
        message: `有 ${dirtyTabs.length} 个标签页存在未保存修改，确认关闭全部标签页吗？`,
        variant: 'warning',
      });
      if (!ok) return;
    }
    if (onCloseAllTabs) {
      onCloseAllTabs();
    } else {
      for (const t of tabs) {
        onCloseTab(t.id);
      }
    }
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideRun = runMenuRef.current?.contains(target);
      const insideHistory = historyPopoverRef.current?.contains(target);
      const insideFlowchart = flowchartMenuRef.current?.contains(target);
      if (!insideRun && !insideHistory && !insideFlowchart) {
        closeMenus();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenus();
      // Ctrl/Cmd+S save
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveQuery();
      }
      // Ctrl+Shift+F format
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleFormatSql();
      }
      // Ctrl+E → Explain plan (export is Ctrl+Shift+E in ResultSection)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        inspectPlan(false);
      }
      // Ctrl+Shift+A → EXPLAIN ANALYZE (深度剖析)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        inspectPlan(true);
      }
      // Alt+D or Ctrl+Alt+D: toggle flowchart
      if (e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleToggleDataFlow(!isDataFlowActive);
        toastService.info(!isDataFlowActive ? '已展开流程图 (Alt+D)' : '已收起流程图 (Alt+D)');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeTab, catalogContext?.catalog, isDataFlowActive, onExecuteQuery, onUpdateTabSql]);

  const handleFormatSql = () => {
    if (!activeTab?.sql) return;
    try {
      const formatted = format(activeTab.sql, {
        language: 'duckdb' as any,
        keywordCase: 'upper',
        tabWidth: 4,
        linesBetweenQueries: 2,
      });
      onUpdateTabSql(activeTab.id, formatted);
      toastService.success('SQL 已格式化');
    } catch {
      try {
        const formatted = format(activeTab.sql, {
          language: 'sql',
          keywordCase: 'upper',
          tabWidth: 4,
        });
        onUpdateTabSql(activeTab.id, formatted);
        toastService.success('SQL 已格式化');
      } catch (e: any) {
        toastService.error(`格式化失败: ${e.message}`);
      }
    }
  };

  const handleCopySql = async () => {
    const sql = activeTab?.sql || '';
    if (!sql.trim()) {
      toastService.info('编辑器为空，无可复制内容');
      return;
    }
    try {
      await navigator.clipboard.writeText(sql);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 1800);
      toastService.success('已复制当前 SQL');
    } catch {
      toastService.error('复制失败：浏览器剪贴板权限不足');
    }
  };

  const handleAdjustFontSize = (delta: number) => {
    setEditorFontSize(prev => {
      const next = Math.max(10, Math.min(20, prev + delta));
      localStorage.setItem('workbench_editor_font_size', String(next));
      return next;
    });
  };

  async function handleSaveQuery() {
    if (!activeTab) return;
    try {
      const databaseName = catalogContext?.catalog;
      if (!databaseName) throw new Error('当前数据库尚未就绪');
      const id = `workbench-${activeTab.id}`;
      const existing = (await dbService.getQueries(databaseName)).find((query) => query.id === id);
      await dbService.saveQuery({
        id,
        name: activeTab.title,
        sql: activeTab.sql,
        createdAt: existing?.createdAt || Date.now(),
        databaseName,
      });
      onTabSaved?.(activeTab.id, activeTab.sql, databaseName);
      toastService.success(`已保存查询 "${activeTab.title}"`);
    } catch (error) {
      toastService.error(`查询保存失败：${String(error)}`);
    }
  }

  const handleStartRename = (tab: SqlQueryTab, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingTabId(tab.id);
    setEditingTitle(tab.title);
  };

  const handleFinishRename = () => {
    if (editingTabId && editingTitle.trim()) {
      onRenameTab(editingTabId, editingTitle.trim());
    }
    setEditingTabId(null);
  };

  const handleDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingDivider(true);
  };

  const handleDataFlowDividerMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDraggingDataFlowDivider(true);
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingDivider || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const relativeY = e.clientY - rect.top;
      const pct = Math.max(15, Math.min(80, (relativeY / rect.height) * 100));
      setEditorHeightPct(pct);
      localStorage.setItem('workbench_split_pct', String(pct));
    };

    const handleMouseUp = () => {
      setIsDraggingDivider(false);
    };

    if (isDraggingDivider) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDraggingDivider]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingDataFlowDivider || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const relativeX = e.clientX - rect.left;
      const pct = Math.max(20, Math.min(80, (relativeX / rect.width) * 100));
      setDataFlowSplitPct(pct);
      localStorage.setItem('workbench_dataflow_split_pct', String(pct));
    };

    const handleMouseUp = () => {
      setIsDraggingDataFlowDivider(false);
    };

    if (isDraggingDataFlowDivider) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDraggingDataFlowDivider]);

  // Listen for 'focus_sql_editor' dispatched from DataFlowCanvas / DataFlowInspector
  useEffect(() => {
    const handleFocusSqlEditor = (e: Event) => {
      const customEvent = e as CustomEvent<{
        sqlRange?: { startLine: number; endLine: number };
        replaceSql?: string;
      }>;
      const { sqlRange, replaceSql } = customEvent.detail || {};

      if (replaceSql && activeTab?.id) {
        onUpdateTabSql(activeTab.id, replaceSql);
      }

      const view = cmRef.current?.view;
      if (view && sqlRange?.startLine) {
        const lineNo = Math.min(Math.max(1, sqlRange.startLine), view.state.doc.lines);
        const line = view.state.doc.line(lineNo);
        view.dispatch({
          selection: { anchor: line.from, head: line.to },
          scrollIntoView: true,
        });
        view.focus();
      } else if (view) {
        view.focus();
      }
    };

    window.addEventListener('focus_sql_editor', handleFocusSqlEditor);
    return () => {
      window.removeEventListener('focus_sql_editor', handleFocusSqlEditor);
    };
  }, [activeTab?.id, onUpdateTabSql]);

  const recentSnapshots = [...querySnapshotManager.getAllSnapshots()].sort((a, b) =>
    String(b.executedAt || '').localeCompare(String(a.executedAt || ''))
  );
  const lineCount = (activeTab?.sql || '').split('\n').length;
  const charCount = (activeTab?.sql || '').length;
  const renderEditorAndResults = () => (
    <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden relative">
      {/* SQL Editor Area */}
      <div
        className="relative overflow-hidden bg-monokai-bg flex flex-col"
        style={{ height: `${editorHeightPct}%` }}
      >
        <div className="flex-1 h-full overflow-hidden font-mono" style={{ fontFamily: 'var(--font-sql-editor)' }}>
          <CodeMirror
            ref={cmRef}
            value={activeTab?.sql || ''}
            height="100%"
            theme={uiTheme === 'light' ? lightEditorTheme : monokai}
            extensions={editorExtensions}
            onChange={(val) => onUpdateTabSql(activeTab.id, val)}
            onUpdate={(viewUpdate) => {
              if (viewUpdate.selectionSet) {
                const head = viewUpdate.state.selection.main.head;
                const lineObj = viewUpdate.state.doc.lineAt(head);
                const line = lineObj.number;
                const col = head - lineObj.from + 1;
                const sel = viewUpdate.state.selection.main;
                const selectedChars = sel.empty ? 0 : Math.abs(sel.to - sel.from);
                onCursorChange?.({ line, col, selectedChars });
                if (isDataFlowActive) {
                  useWorkflowStore.getState().syncCursorLine(line);
                }
              }
            }}
            className="h-full font-mono custom-codemirror"
            style={{ fontSize: `${editorFontSize}px`, fontFamily: 'var(--font-sql-editor)' }}
            basicSetup={{
              lineNumbers: true,
              highlightActiveLineGutter: true,
              highlightSpecialChars: true,
              foldGutter: true,
              autocompletion: false,
              bracketMatching: true,
              closeBrackets: true,
            }}
          />
        </div>
      </div>

      {/* Resizable Divider Bar */}
      <div
        onMouseDown={handleDividerMouseDown}
        onDoubleClick={() => {
          setEditorHeightPct(50);
          localStorage.setItem('workbench_split_pct', '50');
          toastService.info('已重置分屏为 50% / 50%');
        }}
        className={`group relative min-h-7 py-1 gap-1 flex-wrap whitespace-nowrap shrink-0 cursor-row-resize z-20 transition-all duration-300 flex items-center justify-between px-3.5 select-none font-sans border-y ${
          isDraggingDivider
            ? 'bg-gradient-to-r from-monokai-cyan/12 via-monokai-cyan/22 to-monokai-cyan/12 border-monokai-cyan/50 shadow-[inset_0_1px_0_rgba(102,217,239,0.25),inset_0_-1px_0_rgba(102,217,239,0.25),0_0_24px_-6px_rgba(102,217,239,0.35)]'
            : 'bg-gradient-to-b from-monokai-sidebar/85 via-monokai-bg/65 to-monokai-sidebar/85 border-monokai-border/80 hover:from-monokai-cyan/6 hover:via-monokai-elevated/55 hover:to-monokai-cyan/6 hover:border-monokai-cyan/30'
        }`}
        title="拖动调整比例，双击恢复 50/50 分屏"
        role="separator"
        tabIndex={0}
        aria-label="调整 SQL 编辑器与结果区域高度"
        aria-orientation="horizontal"
        aria-valuemin={15}
        aria-valuemax={85}
        aria-valuenow={Math.round(editorHeightPct)}
        aria-valuetext={`编辑器 ${Math.round(editorHeightPct)}%，结果 ${Math.round(100 - editorHeightPct)}%`}
        onKeyDown={event => {
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 15 : event.key === 'End' ? 85 : event.key === 'Enter' ? 50 : Math.max(15, Math.min(85, editorHeightPct + (event.key === 'ArrowDown' ? 5 : -5)));
          setEditorHeightPct(next);
          localStorage.setItem('workbench_split_pct', String(next));
        }}
      >
        <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-monokai-fg/15 to-transparent" />
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-monokai-bg/80 to-transparent" />

        <div className="flex items-center gap-2.5 text-[10px]">
          <div className="flex items-center gap-1.5">
            <span className={`relative w-1.5 h-1.5 rounded-full transition-all duration-300 ${
              isDraggingDivider
                ? 'bg-monokai-cyan shadow-[0_0_10px_rgba(102,217,239,0.95)] animate-pulse scale-125'
                : 'bg-monokai-comment/45 group-hover:bg-monokai-cyan/85 group-hover:shadow-[0_0_8px_rgba(102,217,239,0.65)]'
            }`} aria-hidden="true" />
            <span className="text-[9px] uppercase tracking-[0.14em] text-monokai-comment/90 font-bold transition-colors group-hover:text-monokai-fg-muted">
              分隔条
            </span>
          </div>

          <div className="hidden lg:flex items-center gap-1.5 pl-2.5 ml-0.5 border-l border-monokai-border/60">
            <div className="flex items-center gap-1 group/stat transition-all">
              <span className="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded bg-monokai-surface/70 text-[9px] text-monokai-comment/90 font-mono border border-monokai-border/45 font-bold group-hover/stat:text-monokai-cyan group-hover/stat:border-monokai-cyan/40 transition-colors">L</span>
              <span className="tabular-nums font-bold text-monokai-fg-muted text-[10px] tracking-tight group-hover/stat:text-monokai-cyan transition-colors">{lineCount}</span>
            </div>
            <span className="text-monokai-comment/30 text-[9px]">·</span>
            <div className="flex items-center gap-1 group/stat transition-all">
              <span className="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded bg-monokai-surface/70 text-[9px] text-monokai-comment/90 font-mono border border-monokai-border/45 font-bold group-hover/stat:text-monokai-cyan group-hover/stat:border-monokai-cyan/40 transition-colors">C</span>
              <span className="tabular-nums font-bold text-monokai-fg-muted text-[10px] tracking-tight group-hover/stat:text-monokai-cyan transition-colors">{charCount}</span>
            </div>
          </div>

          {isDraggingDivider && (
            <span className="px-2 py-0.5 rounded-md bg-monokai-cyan/25 text-monokai-cyan font-bold text-[10px] tabular-nums animate-in fade-in zoom-in-95 duration-150 border border-monokai-cyan/50 shadow-[0_0_14px_-2px_rgba(102,217,239,0.55)] tracking-tight">
              {Math.round(editorHeightPct)} <span className="opacity-55">/</span> {Math.round(100 - editorHeightPct)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEditorHeightPct(15);
              localStorage.setItem('workbench_split_pct', '15');
            }}
            className="group/btn flex items-center gap-1.5 px-2.5 py-1 rounded-md text-monokai-comment/85 hover:text-monokai-cyan hover:bg-monokai-cyan/12 hover:border-monokai-cyan/45 hover:shadow-[0_0_0_1px_rgba(102,217,239,0.12)] transition-all duration-200 text-[10px] cursor-pointer border border-transparent font-sans font-semibold tracking-tight"
            title="最大化结果集 (折叠代码区)"
          >
            <ArrowDownToLine className="w-3 h-3 transition-all duration-200 group-hover/btn:text-monokai-cyan group-hover/btn:scale-110" />
            <span className="hidden sm:inline">最大化结果</span>
            <span className="sm:hidden">结果</span>
          </button>

          <div
            className="flex items-center justify-center w-14 h-5 rounded-md transition-all duration-200 cursor-grab active:cursor-grabbing
              bg-gradient-to-b from-monokai-bg/90 to-monokai-bg/60 border border-monokai-border/65
              group-hover:border-monokai-cyan/55 group-hover:bg-gradient-to-b group-hover:from-monokai-cyan/15 group-hover:to-monokai-cyan/5
              shadow-[inset_0_1px_0_rgba(255,255,255,0.05),inset_0_-1px_0_rgba(0,0,0,0.2)]"
            aria-hidden="true"
          >
            <div className="flex flex-col gap-[3px] items-center">
              <div className="flex gap-[2.5px]">
                {[0,1,2].map(i => (
                  <span
                    key={`top-${i}`}
                    className="w-[2.5px] h-[2.5px] rounded-full transition-all duration-200
                      bg-monokai-comment/55 group-hover:bg-monokai-cyan/95 group-hover:shadow-[0_0_4px_rgba(102,217,239,0.7)]"
                  />
                ))}
              </div>
              <div className="flex gap-[2.5px]">
                {[0,1,2].map(i => (
                  <span
                    key={`bottom-${i}`}
                    className="w-[2.5px] h-[2.5px] rounded-full transition-all duration-200
                      bg-monokai-comment/55 group-hover:bg-monokai-cyan/95 group-hover:shadow-[0_0_4px_rgba(102,217,239,0.7)]"
                  />
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEditorHeightPct(85);
              localStorage.setItem('workbench_split_pct', '85');
            }}
            className="group/btn flex items-center gap-1.5 px-2.5 py-1 rounded-md text-monokai-comment/85 hover:text-monokai-green hover:bg-monokai-green/12 hover:border-monokai-green/45 hover:shadow-[0_0_0_1px_rgba(166,226,46,0.12)] transition-all duration-200 text-[10px] cursor-pointer border border-transparent font-sans font-semibold tracking-tight"
            title="最大化编辑器 (折叠结果集)"
          >
            <ArrowUpToLine className="w-3 h-3 transition-all duration-200 group-hover/btn:text-monokai-green group-hover/btn:scale-110" />
            <span className="hidden sm:inline">最大化代码</span>
            <span className="sm:hidden">代码</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-monokai-comment/75 font-sans">
          <div className="hidden sm:flex items-center gap-1.5">
            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-monokai-bg/85 border border-monokai-border/75 text-[9px] font-mono text-monokai-fg-muted font-bold shadow-[inset_0_-1px_0_rgba(0,0,0,0.25)] tracking-tight">
              双击
            </span>
            <span className="text-[10px] tracking-tight font-medium">重置</span>
          </div>
          <span className="hidden md:inline-flex items-center px-2 py-0.5 rounded-md bg-gradient-to-b from-monokai-surface/65 to-monokai-surface/40 border border-monokai-border/65 text-[10px] font-mono text-monokai-fg-muted font-bold tabular-nums tracking-tight shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            {Math.round(editorHeightPct)}<span className="text-monokai-comment/60 ml-0.5">%</span>
          </span>
        </div>
      </div>

      {/* Results Section */}
      <div className="flex-1 min-h-0 overflow-hidden relative">
        {(stopping || Boolean(debugStages?.length)) && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-monokai-border px-2 py-1 text-xs">
            {stopping && <span role="status">正在停止，等待当前语句结束</span>}
            {!!debugStages?.length && (
              <label className="flex items-center gap-2">
                执行阶段
                <select
                  className="max-w-56 rounded border border-monokai-border bg-monokai-bg px-1"
                  aria-label="执行阶段"
                  value={activeStage?.statementId || ''}
                  onChange={event => onSelectDebugStage?.(event.target.value)}
                >
                  <option value="">当前查询结果</option>
                  {debugStages.map(stage => (
                    <option key={stage.statementId} value={stage.statementId}>
                      第 {stage.sourceSpan.startLine} 行 · {stage.label ? 'CTE ' + stage.label : 'SQL'} · {({
                        queued: '排队', running: '执行中', success: '成功', failed: '失败', skipped: '跳过', cancelled: '已取消',
                      })[stage.status]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {activeStage && (
              <details className="max-w-full">
                <summary className="cursor-pointer">实际执行的 SQL</summary>
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap select-text">{activeStage.sql}</pre>
              </details>
            )}
            {activeStage && (stageStale || (activeStage.rolledBack && activeStage.status === 'success')) && <span role="status" className="text-monokai-yellow">结果可能已失效</span>}
          </div>
        )}
        <ResultSection
          result={activeQueryResult}
          errorSourceLine={activeStage?.status === 'failed' && !stageSourceStale ? activeStage.sourceSpan.startLine : undefined}
          previousResult={previousResult}
          loading={isRunning}
          isStale={Boolean(activeQueryResult?.isStale || (activeQueryResult?.executedDocumentSql !== undefined && activeQueryResult.executedDocumentSql !== activeTab?.sql))}
          selectedColumn={selectedColumn}
          activeTabSql={activeTab?.sql}
          activeTabTitle={activeTab?.title}
          onSelectColumn={onSelectColumn}
          onExportCsv={onExportCsv}
          onExportParquet={onExportParquet}
          onExportJson={onExportJson}
          onCopyClipboard={onCopyClipboard}
          onViewPreviousResult={onViewPreviousResult}
          isViewingPrevious={isViewingPrevious}
          onReturnToLatestResult={onReturnToLatestResult}
          onUseQualifiedName={onUseQualifiedName}
          onApplyFilterToSql={onApplyFilterToSql}
          onApplyAggregateToSql={onApplyAggregateToSql}
          onToggleDataFlow={handleToggleDataFlow}
        />
      </div>
    </div>
  );

  return (
    <div ref={containerRef} className="flex h-full w-full flex-col bg-monokai-bg select-none text-monokai-fg font-sans">
      {/* 1. Tab Bar (Dedicated File & Query Tabs Layer) - Refined visual hierarchy */}
      <div
        className="flex min-h-9 shrink-0 items-center justify-between gap-2 border-b border-monokai-border bg-gradient-to-b from-monokai-sidebar via-monokai-sidebar/95 to-monokai-bg/60 px-2 select-none z-30 relative"
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) onAddTab();
        }}
        title="双击空白处新建查询"
      >
        {/* Subtle top hairline highlight */}
        <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-monokai-fg/8 to-transparent" />
        {panelControls?.left}

        {/* Left: Query Tabs with smooth horizontal scroll & active indicator */}
        <div
          role="tablist"
          aria-label="SQL 查询标签页"
          className="flex items-center gap-1 overflow-x-auto scrollbar-hide min-w-0 flex-1 py-0.5"
          onDoubleClick={(e) => {
            if (e.target === e.currentTarget) onAddTab();
          }}
          title="双击空白处新建查询"
        >
          {tabs.map((tab, tabIndex) => {
            const isActive = tab.id === activeTabId;
            const isEditing = editingTabId === tab.id;

            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.id)}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleAttemptCloseTab(tab, e);
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleAttemptCloseTab(tab, e);
                  }
                }}
                onDoubleClick={(e) => {
                  if (!isEditing) handleStartRename(tab, e);
                }}
                onContextMenu={(e) => handleTabContextMenu(e, tab)}
                className={`group relative flex items-center gap-1.5 h-7 px-2.5 cursor-pointer transition-all duration-200 text-xs font-mono select-none shrink-0 border-x border-t ${
                  isActive
                    ? 'bg-gradient-to-b from-monokai-bg via-monokai-bg to-monokai-elevated/60 text-monokai-fg font-semibold border-t-2 border-t-monokai-yellow border-x-monokai-border shadow-[0_-1px_4px_-1px_rgba(230,219,116,0.35),inset_0_1px_0_rgba(255,255,255,0.025)]'
                    : 'bg-gradient-to-b from-monokai-surface/20 to-monokai-surface/5 text-monokai-comment hover:bg-monokai-surface/50 hover:text-monokai-fg hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.02)] border-transparent border-b border-b-monokai-border/80 hover:border-monokai-border'
                }`}
              >
                {isActive ? (
                  <span className="relative flex items-center justify-center w-1.5 h-1.5 shrink-0">
                    <span className="absolute inset-0 bg-monokai-yellow/45 blur-[2px] rounded-full animate-pulse" />
                    <span className="relative w-1.5 h-1.5 rounded-full bg-monokai-yellow" />
                  </span>
                ) : (
                  <FileCode className="w-3.5 h-3.5 text-monokai-comment/55 shrink-0 group-hover:text-monokai-comment transition-colors" />
                )}
                {isEditing ? (
                  <input
                    type="text"
                    aria-label="重命名查询标签"
                    placeholder="查询名称"
                    autoFocus
                    value={editingTitle}
                    onChange={e => setEditingTitle(e.target.value)}
                    onBlur={handleFinishRename}
                    onKeyDown={e => {
                      if (e.key === 'Enter') handleFinishRename();
                      if (e.key === 'Escape') setEditingTabId(null);
                    }}
                    className="w-24 bg-monokai-surface border border-monokai-border rounded px-1.5 py-0.5 text-xs text-monokai-fg focus:outline-none"
                  />
                ) : (
                  <>
                    <span
                      onDoubleClick={(e) => handleStartRename(tab, e)}
                      className="truncate max-w-[150px]"
                      title={`${tab.title}\n• 左键切换\n• 双击重命名\n• 右键更多选项 (另存为/关闭等)\n• 中键快速关闭`}
                    >
                      {tab.title}
                    </span>
                    {tab.isDirty && (
                      <span className="w-1.5 h-1.5 rounded-full bg-monokai-yellow shrink-0" title="未保存更改" />
                    )}
                  </>
                )}

                {/* Tab Action Buttons: More Options + Close */}
                <div
                  className="flex items-center gap-0.5 ml-1 shrink-0"
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  {/* More options button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenTabMenuBtn(e, tab);
                    }}
                    className={`p-0.5 rounded transition-all cursor-pointer ${
                      isActive
                        ? 'opacity-100 hover:bg-monokai-surface text-monokai-comment hover:text-monokai-fg'
                        : 'opacity-70 hover:opacity-100 hover:bg-monokai-surface text-monokai-comment hover:text-monokai-fg'
                    }`}
                    title="标签选项 (另存为 / 关闭等)"
                    aria-label="标签选项"
                  >
                    <MoreVertical className="w-3 h-3" />
                  </button>

                  {/* Close button - Always accessible */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleAttemptCloseTab(tab, e);
                    }}
                    className={`p-0.5 rounded transition-all cursor-pointer ${
                      isActive
                        ? 'opacity-100 hover:bg-monokai-pink/20 hover:text-monokai-pink text-monokai-comment'
                        : 'opacity-70 hover:opacity-100 hover:bg-monokai-pink/20 hover:text-monokai-pink text-monokai-comment'
                    }`}
                    title={tabs.length === 1 ? '关闭并重置查询 (中键快速关闭)' : '关闭标签页 (中键快速关闭)'}
                    aria-label="关闭标签页"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}

          {/* Plus tab button */}
          <button
            onClick={() => onAddTab()}
            title="新建查询标签页"
            className="flex items-center justify-center w-6.5 h-6.5 rounded hover:bg-monokai-surface text-monokai-comment hover:text-monokai-yellow border border-transparent hover:border-monokai-border transition-colors ml-0.5 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right Tab Bar Utilities: Tab count */}
        <div className="flex items-center gap-2 text-monokai-comment text-[11px] font-mono shrink-0 pl-2">
          <span className="max-sm:hidden">{tabs.length} 个查询</span>
          {panelControls?.right}
        </div>
      </div>

      {/* 2. Action Toolbar — Primary CTA left, utilities grouped, context right */}
      <div
            className="flex min-h-9 flex-wrap py-1 shrink-0 items-center border-b border-monokai-border bg-monokai-surface/45 px-2 select-none z-20 font-sans overflow-hidden relative"
            role="toolbar"
            aria-label="SQL 工作区工具栏"
          >
            <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-monokai-fg/6 to-transparent" />

            {/* LEFT: 执行 | 编辑 | 视图 */}
            <div className="flex items-center min-w-0 flex-auto flex-wrap gap-y-1 gap-0">
              {/* Zone A: 执行 */}
              <div role="group" aria-label="执行" className="flex items-center gap-1 shrink-0 pr-2">
                <div ref={runMenuRef} className="relative flex items-center">
                  <div
                    className={`inline-flex items-stretch rounded-md overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] ${
                      isRunning ? 'opacity-75' : openMenu === 'run' ? 'ring-1 ring-monokai-green/50' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={handleRunSelection}
                      disabled={isRunning}
                      className="flex items-center gap-1.5 h-7 pl-2.5 pr-2 bg-monokai-green hover:brightness-110 text-monokai-bg font-semibold text-xs tracking-tight transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed select-none"
                      title="运行选区或当前语句 (Ctrl+Enter)"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>运行</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleMenu('run')}
                      className="flex items-center justify-center h-7 w-6 bg-monokai-green/90 hover:brightness-110 text-monokai-bg border-l border-monokai-bg/25 cursor-pointer select-none"
                      title="更多执行选项"
                      aria-label="更多执行选项"
                      aria-expanded={openMenu === 'run'}
                      aria-haspopup="menu"
                    >
                      <ChevronDown className={`w-3 h-3 transition-transform duration-150 ${openMenu === 'run' ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

                  {openMenu === 'run' && (
                    <div
                      role="menu"
                      aria-label="执行控制"
                      className="absolute left-0 top-full mt-1.5 z-[120] w-[20rem] rounded-xl bg-monokai-elevated border border-monokai-border shadow-2xl p-1.5 animate-in fade-in zoom-in-95 duration-100 font-sans"
                    >
                      <div className="flex items-center justify-between px-2.5 py-1.5 mb-1 border-b border-monokai-border-subtle text-[11px]">
                        <span className="font-semibold text-monokai-fg flex items-center gap-1.5 font-mono">
                          <Play className="w-3 h-3 text-monokai-green fill-current" />
                          执行
                        </span>
                        <span className="text-[10px] text-monokai-comment font-mono bg-monokai-surface border border-monokai-border px-1.5 py-0.5 rounded">
                          DuckDB
                        </span>
                      </div>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          runAllSql();
                          closeMenus();
                        }}
                        className="group flex w-full items-center gap-3 p-2 rounded-lg hover:bg-monokai-surface text-left cursor-pointer transition-colors"
                      >
                        <div className="w-7 h-7 rounded-md bg-monokai-surface text-monokai-fg-muted flex items-center justify-center shrink-0 border border-monokai-border-subtle group-hover:text-monokai-green transition-colors">
                          <Play className="w-3.5 h-3.5 fill-current" />
                        </div>
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="text-xs font-medium text-monokai-fg flex items-center justify-between gap-2">
                            运行全文
                            <kbd className="wb-kbd">Ctrl+Shift+Enter</kbd>
                          </span>
                          <span className="text-[11px] text-monokai-comment">执行编辑器内全部 SQL</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          nextDebugStep();
                          closeMenus();
                        }}
                        className="group flex w-full items-center gap-3 p-2 rounded-lg hover:bg-monokai-surface text-left cursor-pointer transition-colors"
                      >
                        <div className="w-7 h-7 rounded-md bg-monokai-surface text-monokai-fg-muted flex items-center justify-center shrink-0 border border-monokai-border-subtle group-hover:text-monokai-cyan transition-colors">
                          <FileCode className="w-3.5 h-3.5" />
                        </div>
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="text-xs font-medium text-monokai-fg flex items-center justify-between gap-2">
                            下一步
                          </span>
                          <span className="text-[11px] text-monokai-comment">按脚本及 CTE 逻辑依赖检查阶段</span>
                        </div>
                      </button>

                      <div className="h-px bg-monokai-border-subtle my-1" />

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          inspectPlan(false);
                          closeMenus();
                        }}
                        className="group flex w-full items-center gap-3 p-2 rounded-lg hover:bg-monokai-surface text-left cursor-pointer transition-colors"
                      >
                        <div className="w-7 h-7 rounded-md bg-monokai-surface text-monokai-fg-muted flex items-center justify-center shrink-0 border border-monokai-border-subtle group-hover:text-monokai-yellow transition-colors">
                          <Activity className="w-3.5 h-3.5" />
                        </div>
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="text-xs font-medium text-monokai-fg flex items-center justify-between gap-2">
                            执行计划
                            <kbd className="wb-kbd">Ctrl+E</kbd>
                          </span>
                          <span className="text-[11px] text-monokai-comment">物理算子与预期开销</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          inspectPlan(true);
                          closeMenus();
                        }}
                        className="group flex w-full items-center gap-3 p-2 rounded-lg hover:bg-monokai-surface text-left cursor-pointer transition-colors"
                      >
                        <div className="w-7 h-7 rounded-md bg-monokai-surface text-monokai-fg-muted flex items-center justify-center shrink-0 border border-monokai-border-subtle group-hover:text-monokai-orange transition-colors">
                          <Cpu className="w-3.5 h-3.5" />
                        </div>
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="text-xs font-medium text-monokai-fg flex items-center justify-between gap-2">
                            深度剖析
                            <kbd className="wb-kbd">Ctrl+Shift+A</kbd>
                          </span>
                          <span className="text-[11px] text-monokai-comment">真实节点耗时</span>
                        </div>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onStopQuery}
                  disabled={!isRunning || stopping}
                  className={`relative flex items-center justify-center gap-1 h-7 w-7 rounded-md text-xs transition-all duration-150 select-none shrink-0 ${
                    isRunning
                      ? 'bg-monokai-pink text-monokai-bg hover:brightness-110 cursor-pointer active:scale-95 shadow-[0_0_10px_-2px_rgba(249,38,114,0.5)]'
                      : 'text-monokai-comment/35 cursor-not-allowed'
                  }`}
                  title={isRunning ? '请求停止当前查询' : '无正在执行的查询'}
                  aria-label="停止"
                >
                  <Square className={`w-3 h-3 ${isRunning ? 'fill-current' : ''}`} />
                </button>
              </div>

              <div className="w-px h-4 bg-monokai-border/70 shrink-0" aria-hidden />

              {/* Zone B: 编辑 — single segmented control */}
              <div
                role="group"
                aria-label="编辑"
                className="flex items-center h-7 mx-2 shrink-0 rounded-md border border-monokai-border/70 bg-monokai-bg/35 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={handleFormatSql}
                  className="group flex items-center gap-1 h-full px-2 text-monokai-comment hover:text-monokai-cyan hover:bg-monokai-cyan/10 text-xs font-medium transition-colors cursor-pointer select-none"
                  title="智能格式化 SQL (Ctrl+Shift+F)"
                >
                  <AlignLeft className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden lg:inline">格式化</span>
                </button>

                <div className="w-px h-3.5 bg-monokai-border/60" aria-hidden />

                <button
                  type="button"
                  onClick={handleCopySql}
                  className={`flex items-center justify-center h-full w-7 transition-colors cursor-pointer select-none ${
                    copiedSql
                      ? 'text-monokai-green bg-monokai-green/10'
                      : 'text-monokai-comment hover:text-monokai-fg hover:bg-monokai-surface/80'
                  }`}
                  title="复制当前 SQL 代码到剪贴板"
                >
                  {copiedSql ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>

                <div className="w-px h-3.5 bg-monokai-border/60" aria-hidden />

                <div className="inline-flex items-center h-full" title={`编辑器字号 ${editorFontSize}px`}>
                  <button
                    type="button"
                    onClick={() => handleAdjustFontSize(-1)}
                    disabled={editorFontSize <= 10}
                    className="flex items-center justify-center w-6 h-full text-monokai-comment hover:text-monokai-fg hover:bg-monokai-surface/80 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    title="减小字号"
                    aria-label="减小字号"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="min-w-[1.75rem] text-center text-[10px] font-mono tabular-nums text-monokai-fg-muted select-none">
                    {editorFontSize}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleAdjustFontSize(1)}
                    disabled={editorFontSize >= 20}
                    className="flex items-center justify-center w-6 h-full text-monokai-comment hover:text-monokai-fg hover:bg-monokai-surface/80 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    title="增大字号"
                    aria-label="增大字号"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="w-px h-4 bg-monokai-border/70 shrink-0" aria-hidden />

              {/* Zone C: 视图与流程图 */}
              <div ref={flowchartMenuRef} role="group" aria-label="视图模式与流程图" className="relative flex items-center shrink-0 mx-2">
                <div
                  className={`inline-flex items-stretch h-7 rounded-md overflow-hidden border transition-colors duration-150 ${
                    isDataFlowActive
                      ? 'border-monokai-accent/55 bg-monokai-accent/12'
                      : 'border-monokai-border/70 bg-monokai-bg/35 hover:border-monokai-accent/35'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleDataFlow(!isDataFlowActive)}
                    className={`flex items-center gap-1.5 h-full px-2 text-xs font-medium transition-colors cursor-pointer select-none ${
                      isDataFlowActive
                        ? 'bg-monokai-accent text-monokai-bg hover:brightness-105'
                        : 'text-monokai-comment hover:text-monokai-accent hover:bg-monokai-accent/10'
                    }`}
                    title={isDataFlowActive ? '点击收起流程图，返回纯代码编辑器 (Alt+D)' : '展开 SQL 流程图与执行血缘 (Alt+D)'}
                  >
                    <Workflow className="w-3.5 h-3.5 shrink-0" />
                    <span>流程图</span>
                    {isDataFlowActive && (
                      <span className="text-[9px] font-mono font-bold px-1 rounded bg-monokai-bg/20">
                        {layoutMode === 'canvas' ? '画布' : '分屏'}
                      </span>
                    )}
                  </button>

                  {isDataFlowActive ? (
                    <div className="flex items-center gap-0.5 pl-0.5 pr-0.5 border-l border-monokai-accent/30 animate-in fade-in duration-150">
                      <button
                        type="button"
                        onClick={() => onNavigateToDataFlow?.()}
                        className="flex items-center gap-1 h-6 px-1.5 rounded text-[11px] font-medium text-monokai-comment hover:text-monokai-cyan hover:bg-monokai-cyan/15 transition-colors cursor-pointer"
                        title="在独立数据流大屏中查看完整血缘拓扑 (Ctrl+5)"
                      >
                        <Maximize2 className="w-3 h-3 text-monokai-cyan" />
                        <span className="hidden xl:inline">大屏拓扑</span>
                      </button>

                      <div
                        className="flex items-center justify-center w-6 h-6 rounded text-monokai-yellow"
                        title="流程图始终由当前编辑器 SQL 实时驱动"
                        aria-label="SQL 实时驱动"
                      >
                        <Zap className="w-3 h-3 fill-current" />
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          void syncFromSql(activeTab?.sql || '', activeTab?.title || 'Query', true);
                          toastService.success('流程图已从当前 SQL 重建');
                        }}
                        className="flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-fg hover:bg-monokai-surface/60 transition-colors cursor-pointer"
                        title="立即从当前 SQL 重建流程图"
                        aria-label="刷新流程图"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleToggleDataFlow(false)}
                        className="flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-colors cursor-pointer"
                        title="收起流程图 (Alt+D)"
                        aria-label="收起流程图"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleMenu('flowchart')}
                      className={`flex items-center justify-center w-6 h-full border-l border-monokai-border/60 text-monokai-comment hover:text-monokai-accent hover:bg-monokai-accent/10 transition-colors cursor-pointer ${
                        openMenu === 'flowchart' ? 'text-monokai-accent bg-monokai-accent/10' : ''
                      }`}
                      title="选择展开模式"
                      aria-label="流程图模式选项"
                      aria-expanded={openMenu === 'flowchart'}
                      aria-haspopup="menu"
                    >
                      <ChevronDown className={`w-3 h-3 transition-transform duration-150 ${openMenu === 'flowchart' ? 'rotate-180' : ''}`} />
                    </button>
                  )}
                </div>

                {openMenu === 'flowchart' && !isDataFlowActive && (
                  <div
                    role="menu"
                    aria-label="流程图展开选项"
                    className="absolute left-0 top-full mt-1.5 z-[120] w-64 rounded-xl bg-monokai-elevated border border-monokai-border shadow-2xl p-1.5 animate-in fade-in zoom-in-95 duration-100 font-sans text-xs"
                  >
                    <div className="flex items-center justify-between px-2.5 py-1.5 mb-1 border-b border-monokai-border-subtle text-[11px]">
                      <span className="font-semibold text-monokai-fg flex items-center gap-1.5 font-mono">
                        <Workflow className="w-3.5 h-3.5 text-monokai-accent" />
                        流程图模式
                      </span>
                      <span className="text-[10px] text-monokai-comment font-mono bg-monokai-surface border border-monokai-border px-1.5 py-0.5 rounded">
                        DAG
                      </span>
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleChangeLayoutMode('split');
                        closeMenus();
                      }}
                      className="group flex w-full items-center gap-3 p-2 rounded-lg hover:bg-monokai-surface text-left cursor-pointer transition-colors"
                    >
                      <div className="w-7 h-7 rounded-md bg-monokai-surface text-monokai-fg-muted flex items-center justify-center shrink-0 border border-monokai-border-subtle group-hover:text-monokai-accent transition-colors">
                        <Columns2 className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex flex-col min-w-0 flex-1">
                        <span className="text-xs font-medium text-monokai-fg flex items-center justify-between gap-2">
                          对照分屏
                          <kbd className="wb-kbd">Alt+D</kbd>
                        </span>
                        <span className="text-[11px] text-monokai-comment">左侧流程图，右侧代码与结果</span>
                      </div>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeMenus();
                        onNavigateToDataFlow?.();
                      }}
                      className="group flex w-full items-center gap-3 p-2 rounded-lg hover:bg-monokai-surface text-left cursor-pointer transition-colors"
                    >
                      <div className="w-7 h-7 rounded-md bg-monokai-surface text-monokai-fg-muted flex items-center justify-center shrink-0 border border-monokai-border-subtle group-hover:text-monokai-cyan transition-colors">
                        <Maximize2 className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex flex-col min-w-0 flex-1">
                        <span className="text-xs font-medium text-monokai-fg flex items-center justify-between gap-2">
                          进入数据流大屏
                          <kbd className="wb-kbd">Ctrl+5</kbd>
                        </span>
                        <span className="text-[11px] text-monokai-comment">全库表血缘拓扑与宏观流水线看板</span>
                      </div>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT: 智能 | 历史 | 上下文 */}
            <div className="flex items-center gap-1.5 shrink-0 pl-2 ml-1 border-l border-monokai-border/60">
              {/* Zone E: 智能 */}
              <div
                role="group"
                aria-label="智能助手"
                className="inline-flex items-stretch h-7 rounded-md overflow-hidden border border-monokai-border/70 bg-monokai-bg/35"
              >
                <button
                  type="button"
                  onClick={onTriggerAiExplain}
                  className={`flex items-center gap-1 h-full px-2 text-xs font-medium transition-colors cursor-pointer select-none ${
                    aiMode === 'explain'
                      ? 'bg-monokai-amethyst/15 text-monokai-amethyst'
                      : 'text-monokai-comment hover:text-monokai-amethyst hover:bg-monokai-amethyst/10'
                  }`}
                  title="AI 解释：一句话说明查询意图"
                  aria-label="AI 解释"
                >
                  <Sparkles className={`w-3.5 h-3.5 shrink-0 ${aiMode === 'explain' ? 'animate-pulse' : ''}`} />
                  <span className="hidden xl:inline">解释</span>
                </button>
                <div className="w-px self-stretch bg-monokai-border/60" aria-hidden />
                <button
                  type="button"
                  onClick={onTriggerAiAnalyze}
                  className={`flex items-center gap-1 h-full px-2 text-xs font-medium transition-colors cursor-pointer select-none ${
                    aiMode === 'analyze'
                      ? 'bg-monokai-green/15 text-monokai-green'
                      : 'text-monokai-comment hover:text-monokai-green hover:bg-monokai-green/10'
                  }`}
                  title="AI 分析：性能与逻辑风险诊断"
                  aria-label="AI 分析"
                >
                  <Activity className={`w-3.5 h-3.5 shrink-0 ${aiMode === 'analyze' ? 'animate-pulse' : ''}`} />
                  <span className="hidden xl:inline">分析</span>
                </button>
              </div>

              {/* Zone F: 历史 */}
              <div ref={historyPopoverRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => toggleMenu('history')}
                  className={`flex items-center gap-1 h-7 px-2 rounded-md text-xs transition-colors cursor-pointer border select-none shrink-0 ${
                    openMenu === 'history'
                      ? 'bg-monokai-surface text-monokai-fg border-monokai-border'
                      : 'bg-monokai-bg/35 text-monokai-comment hover:text-monokai-fg hover:bg-monokai-surface/80 border-monokai-border/70'
                  }`}
                  title="查询执行历史"
                  aria-expanded={openMenu === 'history'}
                  aria-haspopup="dialog"
                >
                  <History className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden xl:inline">历史</span>
                  <span className="text-[10px] font-mono min-w-[1.1rem] text-center tabular-nums text-monokai-comment">
                    {recentSnapshots.length}
                  </span>
                </button>

                {openMenu === 'history' && (
                  <div
                    role="dialog"
                    aria-label="查询历史"
                    className="absolute right-0 top-full mt-1.5 z-[120] w-[22rem] max-h-[420px] rounded-xl bg-monokai-elevated border border-monokai-border shadow-2xl p-2.5 flex flex-col gap-1.5 overflow-hidden text-xs animate-in fade-in zoom-in-95 duration-100 font-sans"
                  >
                    <div className="flex items-center justify-between pb-1.5 border-b border-monokai-border-subtle text-[11px] text-monokai-comment">
                      <span className="font-semibold text-monokai-fg flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-monokai-fg-muted" />
                        查询历史
                      </span>
                      <button
                        type="button"
                        onClick={closeMenus}
                        className="p-1 rounded-md hover:bg-monokai-surface hover:text-monokai-fg cursor-pointer text-monokai-comment transition-colors"
                        aria-label="关闭历史"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="overflow-y-auto custom-scrollbar max-h-72 space-y-1 py-1">
                      {recentSnapshots.length > 0 ? (
                        recentSnapshots.map(s => (
                          <div
                            key={s.snapshotId}
                            className="p-2 rounded-lg bg-monokai-surface border border-monokai-border-subtle hover:border-monokai-border transition-colors group"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateTabSql(activeTab.id, s.sql);
                                closeMenus();
                                toastService.info(`已回填「${s.title || '历史查询'}」`);
                              }}
                              className="w-full text-left cursor-pointer min-w-0"
                              title="回填到编辑器"
                            >
                              <div className="text-monokai-fg truncate font-medium text-xs font-mono">
                                {s.title || '历史查询'}
                                {s.isExplain && (
                                  <span className="ml-1.5 text-[9px] text-monokai-yellow font-sans not-italic">执行计划</span>
                                )}
                              </div>
                              <div className="text-[10px] text-monokai-comment flex items-center gap-1.5 mt-0.5 font-mono">
                                <span>{s.totalRowCount.toLocaleString()} 行</span>
                                <span aria-hidden>•</span>
                                <span>{Math.round(s.executionTime)}ms</span>
                                <span aria-hidden>•</span>
                                <span className="truncate">{s.executedAt || '刚刚'}</span>
                              </div>
                            </button>
                            <div className="flex items-center gap-1 mt-1.5 pt-1.5 border-t border-monokai-border-subtle/80 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  onUpdateTabSql(activeTab.id, s.sql);
                                  closeMenus();
                                  void onExecuteQuery(s.sql);
                                }}
                                className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-monokai-green hover:bg-monokai-green/10 cursor-pointer"
                                title="回填并立即运行"
                              >
                                <Play className="w-2.5 h-2.5 fill-current" />
                                运行
                              </button>
                              <button
                                type="button"
                                onClick={async e => {
                                  e.stopPropagation();
                                  try {
                                    await navigator.clipboard.writeText(s.sql);
                                    toastService.success('已复制历史 SQL');
                                  } catch {
                                    toastService.error('复制失败');
                                  }
                                }}
                                className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-monokai-comment hover:text-monokai-fg hover:bg-monokai-elevated cursor-pointer"
                                title="复制 SQL"
                              >
                                <Copy className="w-2.5 h-2.5" />
                                复制
                              </button>
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  onUpdateTabSql(activeTab.id, s.sql);
                                  closeMenus();
                                  toastService.info('已回填到编辑器');
                                }}
                                className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-monokai-comment hover:text-monokai-cyan hover:bg-monokai-cyan/10 cursor-pointer ml-auto"
                                title="仅回填"
                              >
                                <FileCode className="w-2.5 h-2.5" />
                                回填
                              </button>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="py-8 px-4 text-center text-xs text-monokai-comment space-y-1">
                          <div>暂无查询历史</div>
                          <div className="text-[10px] text-monokai-comment/70">
                            运行 SQL 后，执行记录与耗时会自动出现在此
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Context chip — catalog.schema (read-only orientation) */}
              <div
                className="hidden lg:flex items-center gap-1 h-7 px-2 rounded-md border border-monokai-border/60 bg-monokai-bg/40 text-[10px] font-mono text-monokai-comment shrink-0"
                title={`当前目录上下文：${catalogContext.catalog}.${catalogContext.schema}`}
              >
                <span className="text-monokai-fg-muted truncate max-w-[7rem]">{catalogContext.catalog}</span>
                <span className="opacity-40">.</span>
                <span className="text-monokai-cyan/90 truncate max-w-[5rem]">{catalogContext.schema}</span>
              </div>
            </div>
          </div>

      {/* 3. Main Workspace Area: Pure Code / Split View */}
      {isDataFlowActive ? (
        // ── Split mode: canvas left (adjustable %), editor+results right (adjustable %) ──
        <div
          className={`flex-1 min-h-0 w-full flex overflow-hidden bg-monokai-bg relative ${
            isDraggingDataFlowDivider ? 'select-none cursor-col-resize' : ''
          }`}
        >
          {/* Transparent overlay during drag to prevent canvas/monaco/codemirror from intercepting mouse events */}
          {isDraggingDataFlowDivider && (
            <div className="absolute inset-0 z-50 cursor-col-resize select-none pointer-events-auto" />
          )}

          {/* Left: DataFlow canvas (adjustable width) */}
          <div
            className="h-full overflow-hidden shrink-0 relative"
            style={{ width: layoutMode === 'canvas' ? '100%' : `${dataFlowSplitPct}%` }}
          >
            <DataFlowCanvas
              hideSubNav={true}
              onSwitchToSqlEditor={() => handleToggleDataFlow(false)}
              onOpenInSqlEditor={(sql, title) => onAddTab(sql, title, true)}
              activeSql={activeTab?.sql || ''}
              activeTabTitle={activeTab?.title || 'Query'}
              activeQueryResult={activeQueryResult}
              tabs={tabs}
              activeTabId={activeTabId}
              onSelectTab={(tabId) => onSelectTab(tabId)}
              layoutMode={layoutMode === 'canvas' ? 'canvas' : 'split'}
              onChangeLayoutMode={handleChangeLayoutMode}
            />
          </div>

          {layoutMode !== 'canvas' && <>
          {/* Vertical Draggable Resizer Divider */}
          <div
            data-testid="dataflow-split-divider"
            onMouseDown={handleDataFlowDividerMouseDown}
            onDoubleClick={() => {
              setDataFlowSplitPct(50);
              localStorage.setItem('workbench_dataflow_split_pct', '50');
              toastService.info('已重置分屏为 50% / 50%');
            }}
            role="separator"
            aria-orientation="vertical"
            aria-label="拖拽调整流图与编辑器宽度"
            aria-valuenow={Math.round(dataFlowSplitPct)}
            aria-valuemin={20}
            aria-valuemax={80}
            tabIndex={0}
            onKeyDown={e => {
              if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(e.key)) return;
              e.preventDefault();
              const percent = e.key === 'Home' ? 50 : Math.max(20, Math.min(80, dataFlowSplitPct + (e.key === 'ArrowRight' ? 5 : -5)));
              setDataFlowSplitPct(percent);
              localStorage.setItem('workbench_dataflow_split_pct', String(percent));
            }}
            title="按住左右拖拽调整分屏比例，双击重置为 50/50"
            className={`group relative w-2 h-full shrink-0 cursor-col-resize z-30 transition-all duration-200 flex items-center justify-center select-none border-x ${
              isDraggingDataFlowDivider
                ? 'bg-gradient-to-b from-monokai-accent/15 via-monokai-accent/25 to-monokai-accent/15 border-monokai-accent/50 shadow-[0_0_16px_rgba(166,226,46,0.35)]'
                : 'bg-gradient-to-r from-monokai-sidebar/90 via-monokai-bg/70 to-monokai-sidebar/90 border-monokai-border/80 hover:from-monokai-accent/10 hover:via-monokai-elevated/60 hover:to-monokai-accent/10 hover:border-monokai-accent/35'
            }`}
          >
            {/* Center decorative grip pills */}
            <div className="flex flex-col gap-1 items-center justify-center py-2 pointer-events-none">
              <span
                className={`w-0.5 h-6 rounded-full transition-all duration-200 ${
                  isDraggingDataFlowDivider
                    ? 'bg-monokai-accent shadow-[0_0_8px_rgba(166,226,46,0.9)] scale-y-110'
                    : 'bg-monokai-comment/40 group-hover:bg-monokai-accent/80 group-hover:shadow-[0_0_6px_rgba(166,226,46,0.6)]'
                }`}
              />
            </div>

            {/* Percentage tooltip shown during drag */}
            {isDraggingDataFlowDivider && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-monokai-sidebar/95 border border-monokai-accent/60 text-[10px] font-mono font-bold text-monokai-accent shadow-lg pointer-events-none whitespace-nowrap z-50">
                {Math.round(dataFlowSplitPct)}% : {100 - Math.round(dataFlowSplitPct)}%
              </div>
            )}
          </div>

          {/* Right: SQL Editor + Results (remaining width) */}
          <div
            className="h-full flex flex-col overflow-hidden min-w-0"
            style={{ width: `${100 - dataFlowSplitPct}%` }}
          >
            {renderEditorAndResults()}
          </div>
          </>}
        </div>
      ) : (
        renderEditorAndResults()
      )}

      {/* Context Menu for Tab */}
      {tabContextMenu && (
        <div
          ref={tabContextMenuRef}
          role="menu"
          aria-label="标签页操作"
          style={{
            position: 'fixed',
            left: tabContextMenu.x,
            top: tabContextMenu.y,
            zIndex: 9999,
            maxHeight: 'calc(100vh - 20px)',
          }}
          className="min-w-[215px] overflow-y-auto bg-monokai-sidebar border border-monokai-border/90 rounded-lg shadow-2xl py-1 text-xs text-monokai-fg select-none animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-3 py-1.5 border-b border-monokai-border/40 text-[11px] font-mono text-monokai-comment flex items-center gap-1.5">
            <FileCode size={12} className="text-monokai-yellow shrink-0" />
            <span className="truncate font-semibold text-monokai-fg">{tabContextMenu.tab.title}</span>
          </div>

          {/* Section: Save As Options */}
          <div className="py-1">
            <button
              type="button"
              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-monokai-surface hover:text-monokai-yellow transition-colors cursor-pointer group"
              onClick={() => {
                const tab = tabContextMenu.tab;
                setTabContextMenu(null);
                handleOpenSaveAsModal(tab);
              }}
            >
              <div className="flex items-center gap-2">
                <Save size={13} className="text-monokai-accent group-hover:scale-110 transition-transform" />
                <span>另存为已保存查询...</span>
              </div>
              <span className="text-[10px] text-monokai-comment/80 font-mono">书签</span>
            </button>

            <button
              type="button"
              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-monokai-surface hover:text-monokai-green transition-colors cursor-pointer group"
              onClick={() => {
                setTabContextMenu(null);
                void handleSaveAsDuckdbFile();
              }}
            >
              <div className="flex items-center gap-2">
                <Download size={13} className="text-monokai-green group-hover:scale-110 transition-transform" />
                <span>另存为本地 .duckdb 文件</span>
              </div>
              <span className="text-[10px] text-monokai-comment/80 font-mono">数据库</span>
            </button>

            <button
              type="button"
              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-monokai-surface hover:text-monokai-green transition-colors cursor-pointer group"
              onClick={() => {
                const tab = tabContextMenu.tab;
                setTabContextMenu(null);
                handleSaveAsSqlFile(tab);
              }}
            >
              <div className="flex items-center gap-2">
                <Download size={13} className="text-monokai-green group-hover:scale-110 transition-transform" />
                <span>另存为本地 .sql 文件</span>
              </div>
              <span className="text-[10px] text-monokai-comment/80 font-mono">导出</span>
            </button>

            <button
              type="button"
              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-monokai-surface hover:text-monokai-fg transition-colors cursor-pointer group"
              onClick={() => {
                const tab = tabContextMenu.tab;
                setTabContextMenu(null);
                handleDuplicateTab(tab.id);
              }}
            >
              <div className="flex items-center gap-2">
                <Copy size={13} className="text-monokai-comment group-hover:text-monokai-fg transition-colors" />
                <span>复制为新标签页 (副本)</span>
              </div>
            </button>
          </div>

          {/* Divider */}
          <div className="my-1 border-t border-monokai-border/40" />

          {/* Section: Rename */}
          <div className="py-0.5">
            <button
              type="button"
              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-monokai-surface hover:text-monokai-fg transition-colors cursor-pointer"
              onClick={(e) => {
                const tab = tabContextMenu.tab;
                setTabContextMenu(null);
                handleStartRename(tab, e);
              }}
            >
              <div className="flex items-center gap-2">
                <Edit2 size={13} className="text-monokai-comment" />
                <span>重命名标签页</span>
              </div>
              <span className="text-[10px] text-monokai-comment/60 font-mono">双击</span>
            </button>
          </div>

          {/* Divider */}
          <div className="my-1 border-t border-monokai-border/40" />

          {/* Section: Close Actions */}
          <div className="py-1">
            <button
              type="button"
              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-monokai-pink/20 hover:text-monokai-pink transition-colors cursor-pointer group"
              onClick={(e) => {
                const tab = tabContextMenu.tab;
                setTabContextMenu(null);
                void handleAttemptCloseTab(tab, e);
              }}
            >
              <div className="flex items-center gap-2">
                <X size={13} className="text-monokai-pink" />
                <span>关闭当前标签页</span>
              </div>
              <span className="text-[10px] text-monokai-comment/60 font-mono">中键/✕</span>
            </button>

            <button
              type="button"
              disabled={tabs.length <= 1}
              className={`w-full px-3 py-1.5 flex items-center justify-between text-left transition-colors ${
                tabs.length <= 1
                  ? 'opacity-35 cursor-not-allowed'
                  : 'hover:bg-monokai-surface hover:text-monokai-fg cursor-pointer'
              }`}
              onClick={() => {
                if (tabs.length <= 1) return;
                const tab = tabContextMenu.tab;
                setTabContextMenu(null);
                void handleCloseOthers(tab);
              }}
            >
              <div className="flex items-center gap-2">
                <XCircle size={13} className="text-monokai-comment" />
                <span>关闭其他标签页</span>
              </div>
            </button>

            <button
              type="button"
              disabled={tabs.findIndex((t) => t.id === tabContextMenu.tab.id) === tabs.length - 1}
              className={`w-full px-3 py-1.5 flex items-center justify-between text-left transition-colors ${
                tabs.findIndex((t) => t.id === tabContextMenu.tab.id) === tabs.length - 1
                  ? 'opacity-35 cursor-not-allowed'
                  : 'hover:bg-monokai-surface hover:text-monokai-fg cursor-pointer'
              }`}
              onClick={() => {
                if (tabs.findIndex((t) => t.id === tabContextMenu.tab.id) === tabs.length - 1) return;
                const tab = tabContextMenu.tab;
                setTabContextMenu(null);
                void handleCloseRight(tab);
              }}
            >
              <div className="flex items-center gap-2">
                <ArrowRight size={13} className="text-monokai-comment" />
                <span>关闭右侧标签页</span>
              </div>
            </button>

            <button
              type="button"
              className="w-full px-3 py-1.5 flex items-center justify-between text-left hover:bg-monokai-pink/20 hover:text-monokai-pink transition-colors cursor-pointer group"
              onClick={() => {
                setTabContextMenu(null);
                void handleCloseAll();
              }}
            >
              <div className="flex items-center gap-2">
                <Trash2 size={13} className="text-monokai-comment group-hover:text-monokai-pink transition-colors" />
                <span>关闭全部标签页</span>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Save As Modal */}
      {saveAsModalTab && (
        <ModalShell
          open={Boolean(saveAsModalTab)}
          onClose={() => {
            if (isSavingAs) return;
            setSaveAsModalTab(null);
            setSaveAsQueryName('');
          }}
          title="另存为已保存查询"
          description="为该 SQL 查询指定新名称并持久化保存至当前数据库"
          icon={Save}
          iconColor="text-monokai-accent"
          size="sm"
          footer={
            <>
              <ActionButton
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSaveAsModalTab(null);
                  setSaveAsQueryName('');
                }}
                disabled={isSavingAs}
              >
                取消
              </ActionButton>
              <ActionButton
                variant="primary"
                size="sm"
                icon={Save}
                onClick={handleConfirmSaveAs}
                disabled={!saveAsQueryName.trim() || isSavingAs}
              >
                {isSavingAs ? '保存中...' : '另存为'}
              </ActionButton>
            </>
          }
        >
          <div className="space-y-4">
            <div>
              <label className="mb-2 block text-xs font-medium text-monokai-comment">查询名称</label>
              <FormInput
                autoFocus
                fontVariant="mono"
                value={saveAsQueryName}
                onChange={(e) => setSaveAsQueryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleConfirmSaveAs();
                }}
                placeholder="输入查询名称..."
              />
            </div>
            <div className="text-[11px] font-mono text-monokai-comment bg-monokai-bg/70 p-2.5 rounded border border-monokai-border/60">
              <span className="text-monokai-yellow font-semibold">目标库：</span> {saveAsCatalog}
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
};
