import { Prec } from '@codemirror/state';
import { inspectionReadSet, planSqlInspections, statementAtCursor, statementsForEditor, type SqlInspection } from '../../services/workbench/sqlDebugger';
import type { StatementExecutionEvent } from '../../services/dataflow/sqlScriptExecution';
import { showSqlStage, sqlDebuggerExtension } from './sqlDebuggerExtension';
import { moveMenuFocus } from './menuFocus';
import { createPortal } from 'react-dom';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play,
  Square,
  Sparkles,
  Search,
  ListTree,
  GripHorizontal,
  RotateCcw,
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
import type { ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { SqlTabEditor, type SqlEditorSessions } from './SqlTabEditor';
import { isolateHistory } from '@codemirror/commands';
import { closeSearchPanel, openSearchPanel, searchPanelOpen } from '@codemirror/search';
import { darkEditorTheme, lightEditorTheme } from '../../themes/sqlEditorThemes';
import { useUiTheme } from '../../services/uiTheme';
import { EditorView, Decoration, keymap, type DecorationSet } from '@codemirror/view';
import { StateField, StateEffect } from '@codemirror/state';
import { duckDbLanguage } from '../../services/sql/duckdbDialect';
import { useDuckDbVocabulary } from '../../hooks/useDuckDbVocabulary';
import { acceptCompletion, autocompletion, closeCompletion, completionStatus, moveCompletionSelection } from '@codemirror/autocomplete';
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



// Toolbar popovers should not reconcile up to 1,000 unchanged result rows.
const MemoizedResultSection = React.memo(ResultSection);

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
  insertTextRef?: React.Ref<(text: string) => boolean>;
  preparingQuery?: boolean;
  resultActions?: React.ReactNode;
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
  onSelectColumn?: (colName: string, source?: 'sort' | 'cell') => void;
  onExportCsv?: () => void;
  onExportParquet?: () => void | Promise<void>;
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
  resultActions,
  panelControls,
  insertTextRef,
  preparingQuery,
  onCursorChange,
}) => {
  const { confirm } = useConfirmDialog();
  const sessions = useMemo<SqlEditorSessions>(() => new Map(), [catalogContext?.catalog]);
  useEffect(() => {
    const openIds = new Set(tabs.map(tab => tab.id));
    for (const id of sessions.keys()) if (!openIds.has(id)) sessions.delete(id);
  }, [tabs, sessions]);
  const [selectionSize, setSelectionSize] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [editorNotice, setEditorNotice] = useState('');
  useEffect(() => {
    if (!editorNotice) return;
    const timer = window.setTimeout(() => setEditorNotice(''), 2400);
    return () => window.clearTimeout(timer);
  }, [editorNotice]);
  useEffect(() => setEditorNotice(''), [activeTabId]);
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

  const handleToggleDataFlow = React.useCallback((active: boolean) => {
    if (onToggleDataFlow) {
      onToggleDataFlow(active);
    } else if (active && onSelectDataFlow) {
      onSelectDataFlow();
    }
  }, [onToggleDataFlow, onSelectDataFlow]);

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

  useEffect(() => {
    const shortScreen = window.matchMedia?.('(max-width: 639px) and (max-height: 800px)');
    if (!shortScreen) return;
    const syncDefault = () => {
      if (!localStorage.getItem('workbench_split_pct')) setEditorHeightPct(shortScreen.matches ? 30 : 40);
    };
    syncDefault();
    shortScreen.addEventListener?.('change', syncDefault);
    return () => shortScreen.removeEventListener?.('change', syncDefault);
  }, []);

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
  React.useImperativeHandle(insertTextRef, () => (text: string) => {
    const view = cmRef.current?.view;
    if (!view || view.state.readOnly || !view.dom.isConnected) return false;
    closeCompletion(view);
    view.dispatch({
      ...view.state.replaceSelection(text),
      scrollIntoView: true,
      userEvent: 'input.insert',
    });
    view.focus();
    return true;
  }, []);
  const runMenuRef = useRef<HTMLDivElement>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);
  const flowchartMenuRef = useRef<HTMLDivElement>(null);

  const toggleMenu = (menu: Exclude<ToolbarMenu, null>) => {
    setOpenMenu(prev => (prev === menu ? null : menu));
  };
  const closeMenus = () => setOpenMenu(null);
  const tabPrefix = React.useId();
  const selectedTabRef = useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const tab = selectedTabRef.current;
    const strip = tab?.parentElement;
    if (!tab || !strip) return;
    const reveal = () => {
      const bounds = strip.getBoundingClientRect();
      const rect = tab.getBoundingClientRect();
      if (rect.left < bounds.left || rect.width > bounds.width) strip.scrollLeft += rect.left - bounds.left;
      else if (rect.right > bounds.right) strip.scrollLeft += rect.right - bounds.right;
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [activeTabId]);

  const popupRef = useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    const popup = popupRef.current;
    const anchor = popup?.parentElement;
    const toolbar = anchor?.closest<HTMLElement>('[role="toolbar"]');
    if (!openMenu || !popup || !anchor || !toolbar) return;
    const trigger = anchor.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
    // The available column changes with the side panels even without a window resize.
    const position = () => {
      const bounds = toolbar.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const bottom = containerRef.current?.getBoundingClientRect().bottom ?? window.innerHeight;
      popup.style.maxWidth = Math.max(0, bounds.width - 16) + 'px';
      const width = popup.offsetWidth;
      const left = openMenu === 'history' ? rect.right - width : rect.left;
      popup.style.left = Math.max(bounds.left + 8, Math.min(left, bounds.right - width - 8)) - rect.left + 'px';
      popup.style.maxHeight = Math.max(0, Math.min(420, bottom - rect.bottom - 14)) + 'px';
    };
    position();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
    observer?.observe(toolbar);
    observer?.observe(anchor);
    if (containerRef.current) observer?.observe(containerRef.current);
    popup.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        trigger?.focus();
        closeMenus();
        return;
      }
      if (openMenu === 'history' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      moveMenuFocus(popup, event);
    };
    popup.addEventListener('keydown', handleKeys);
    return () => {
      observer?.disconnect();
      popup.removeEventListener('keydown', handleKeys);
    };
  }, [openMenu]);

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
        backgroundColor: 'rgba(102, 217, 239, 0.035) !important',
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
  const failedSpan = activeStage?.status === 'failed' && !stageSourceStale ? activeStage.sourceSpan : undefined;
  const relativeLine = Number(activeStage?.error?.match(/^LINE\s+(\d+):/im)?.[1]);
  const errorLine = failedSpan && (relativeLine >= 1 && !activeStage?.statementId.startsWith('cte:') &&
    failedSpan.startLine + relativeLine - 1 <= failedSpan.endLine
    ? failedSpan.startLine + relativeLine - 1 : failedSpan.startLine);
  const locateError = React.useCallback(() => {
    const view = cmRef.current?.view;
    if (!view || !errorLine || errorLine > view.state.doc.lines || stageSourceStale) return;
    const line = view.state.doc.line(errorLine);
    const anchor = Math.max(failedSpan?.start ?? 0, line.from + line.text.length - line.text.trimStart().length);
    view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
    view.focus();
  }, [errorLine, failedSpan, stageSourceStale]);

  const showStage = React.useCallback((view: EditorView) => {
    const error = activeStage?.status === 'failed';
    view.dispatch({
      effects: [
        showSqlStage.of(activeStage && !stageSourceStale ? { span: activeStage.sourceSpan, error } : null),
        ...(errorLine && errorLine <= view.state.doc.lines
          ? [EditorView.scrollIntoView(view.state.doc.line(errorLine).from)] : []),
      ],
    });
  }, [activeStage, stageSourceStale, errorLine]);
  useEffect(() => {
    if (cmRef.current?.view) showStage(cmRef.current.view);
  }, [showStage]);

  // Combined CodeMirror 6 Extensions for SQL Editor with custom Autocomplete
  const editorExtensions = useMemo(() => {
    return [
      duckDbLanguage(vocabulary),
      EditorView.contentAttributes.of({ 'aria-label': 'SQL 查询编辑器' }),
      autocompletion({
        override: [sqlCompletionSource],
        optionClass: option => option.detail === 'TABLE' || option.detail === 'KEYWORD' ||
          option.detail === 'FUNC' || option.detail === 'TYPE' ? 'sql-kind-only' : '',
        defaultKeymap: true,
        activateOnTyping: true,
      }),
      // M-n / M-p (Alt-n / Alt-p): move autocomplete selection like Emacs
      Prec.highest(keymap.of([
        // Escape dismisses the foremost popup before CodeMirror simplifies selections.
        { key: 'Escape', run: view => !completionStatus(view.state) && closeSearchPanel(view) },
        { key: 'Tab', run: acceptCompletion },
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
    const ranges = cmRef.current?.view?.state.selection;
    if (ranges && ranges.ranges.length > 1) return;
    const selection = ranges?.main;
    if (selection && !selection.empty) {
      return { sql: document.slice(selection.from, selection.to), offset: selection.from };
    }
    const statement = statementAtCursor(document, selection?.head ?? 0);
    return statement && { sql: statement.sql, offset: statement.sourceSpan.start };
  };

  const handleRunSelection = () => {
    if (isRunning) return;
    if (cmRef.current?.view) closeCompletion(cmRef.current.view);
    const document = editorDocument();
    const target = focusedSql(document);
    if ((cmRef.current?.view?.state.selection.ranges.length ?? 0) > 1) {
      toastService.info('请保留一个光标或选区再运行');
      return;
    }
    if (target && !target.sql.trim()) {
      toastService.info('选区只有空白，请选择 SQL 或取消选区');
      return;
    }
    if (target) void onExecuteSelection(target.sql, target.offset, document);
    else if (document.trim()) toastService.info('没有可执行的完整 SQL 语句，请检查编辑器内容');
  };

  const inspectPlan = (profile: boolean) => {
    const target = focusedSql(editorDocument());
    if (target?.sql.trim()) void onExecuteQuery(target.sql, true, profile);
  };

  const runAllSql = () => {
    if (cmRef.current?.view) closeCompletion(cmRef.current.view);
    const document = editorDocument();
    if (!isRunning && document.trim()) void onExecuteSelection(document, 0, document);
  };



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

  const tabMenuTrigger = useRef<HTMLElement | null>(null);
  const tabMenuId = React.useId();

  React.useLayoutEffect(() => {
    const menu = tabContextMenuRef.current;
    if (!tabContextMenu || !menu) return;
    const position = () => {
      menu.style.left = Math.max(10, Math.min(tabContextMenu.x, window.innerWidth - menu.offsetWidth - 10)) + 'px';
      menu.style.top = Math.max(10, Math.min(tabContextMenu.y, window.innerHeight - menu.offsetHeight - 10)) + 'px';
    };
    position();
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    const dismissOutside = (event: Event) => {
      if (!menu.contains(event.target as Node) && !tabMenuTrigger.current?.contains(event.target as Node)) {
        setTabContextMenu(null);
      }
    };
    const handleKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        tabMenuTrigger.current?.focus();
        setTabContextMenu(null);
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        moveMenuFocus(menu, event);
      }
    };
    window.addEventListener('resize', position);
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    menu.addEventListener('keydown', handleKeys);
    return () => {
      window.removeEventListener('resize', position);
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      menu.removeEventListener('keydown', handleKeys);
    };
  }, [tabContextMenu]);

  const handleTabContextMenu = (e: React.MouseEvent, tab: SqlQueryTab) => {
    e.preventDefault();
    e.stopPropagation();
    const trigger = document.getElementById(tabPrefix + tab.id);
    tabMenuTrigger.current = trigger;
    const rect = trigger?.getBoundingClientRect();
    const fromKeyboard = !e.clientX && !e.clientY && rect;
    setTabContextMenu({ tab, x: fromKeyboard ? rect.left : e.clientX, y: fromKeyboard ? rect.bottom : e.clientY });
  };

  const handleOpenTabMenuBtn = (e: React.MouseEvent, tab: SqlQueryTab) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    tabMenuTrigger.current = e.currentTarget as HTMLElement;
    setTabContextMenu(current => current?.tab.id === tab.id ? null : { tab, x: rect.left, y: rect.bottom + 4 });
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
      if (e.defaultPrevented || (e.target instanceof Element && e.target.closest('[role="dialog"]'))) return;
      const inResults = e.target instanceof Element && e.target.closest('[data-sql-results]');
      // Ctrl/Cmd+S save
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveQuery();
      }
      // Ctrl+Shift+F format
      if (!inResults && !(e.target instanceof Element && e.target.closest('.wb-search-host')) &&
          (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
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
    const view = cmRef.current?.view;
    if (!view) return;
    const { doc, selection } = view.state;
    if (selection.ranges.length !== 1) {
      toastService.info('请保留一个光标或选区再格式化');
      return;
    }
    const { from, to, anchor, head, empty } = selection.main;
    const source = empty ? doc.toString() : doc.sliceString(from, to);
    if (!source.trim()) {
      toastService.info(empty ? '编辑器为空，无可格式化内容' : '选区只有空白，未修改 SQL');
      return;
    }
    try {
      const formatted = format(source, {
        language: 'duckdb',
        keywordCase: 'upper',
        tabWidth: 4,
        linesBetweenQueries: 2,
      });
      const insert = empty ? formatted :
        source.slice(0, source.length - source.trimStart().length) + formatted + source.slice(source.trimEnd().length);
      if (insert === source) {
        toastService.info('SQL 格式无需调整');
        return;
      }
      let next = { anchor: from, head: from + insert.length };
      if (empty) {
        // Keep Ctrl+Enter on the same statement even when formatting adds lines.
        const current = statementAtCursor(source, head);
        const target = current && statementsForEditor(insert).find(s => s.id === current.id);
        const tokenIndex = current?.tokens.findIndex(token => token.end >= head) ?? -1;
        const token = target?.tokens[tokenIndex];
        const position = token && current
          ? Math.min(token.end, token.start + Math.max(0, head - current.tokens[tokenIndex].start))
          : target?.sourceSpan.end ?? Math.min(head, insert.length);
        next = { anchor: position, head: position };
      } else if (anchor > head) {
        next = { anchor: next.head, head: next.anchor };
      }
      closeCompletion(view);
      view.dispatch({
        changes: { from: empty ? 0 : from, to: empty ? doc.length : to, insert },
        selection: next, scrollIntoView: true,
        annotations: isolateHistory.of('full'),
      });
      view.focus();
      setEditorNotice(empty ? 'SQL 已格式化' : '已格式化选区');
    } catch (error) {
      toastService.error('格式化失败，已保留原文。' + String(error instanceof Error ? error.message : error));
    }
  };

  executionCommands.current = { run: handleRunSelection, all: runAllSql };

  const restoreHistory = (sql: string, run = false) => {
    const view = cmRef.current?.view;
    if (!view || (run && isRunning)) return;
    closeMenus();
    closeCompletion(view);
    const text = sql.replace(/\r\n?/g, '\n');
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: 0 },
      scrollIntoView: true,
      annotations: isolateHistory.of('full'),
    });
    view.focus();
    if (run) void onExecuteSelection(text, 0, text);
    else setEditorNotice('已回填 · Ctrl+Z 撤销');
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

  const resetSplit = () => {
    setEditorHeightPct(50);
    localStorage.setItem('workbench_split_pct', '50');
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
  const reportCursor = (state: EditorView['state']) => {
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    const selectedChars = state.selection.ranges.reduce((sum, range) => sum + range.to - range.from, 0);
    setSelectionSize(selectedChars);
    onCursorChange?.({ line: line.number, col: head - line.from + 1, selectedChars });
    if (isDataFlowActive) useWorkflowStore.getState().syncCursorLine(line.number);
  };

  const renderEditorAndResults = () => (
    <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden relative">
      {/* SQL Editor Area */}
      <div
        className="relative overflow-hidden bg-monokai-bg flex flex-col"
        style={{ height: `${editorHeightPct}%` }}
      >
        <div className="flex-1 h-full overflow-hidden font-mono" style={{ fontFamily: 'var(--font-sql-editor)' }}
          onKeyDownCapture={event => {
            // Handle the documented shortcut before CodeMirror's Ctrl+F search binding.
            if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey &&
                event.key.toLowerCase() === 'f' && !event.nativeEvent.isComposing &&
                event.target instanceof Element && event.target.closest('.cm-content')) {
              event.preventDefault();
              event.stopPropagation();
              handleFormatSql();
            }
          }}>
          {preparingQuery || !activeTab ? <div role="status" className="p-3 text-monokai-comment">正在准备查询…</div> : <SqlTabEditor
            key={JSON.stringify([catalogContext?.catalog, activeTab.id])}
            tabId={activeTab.id}
            sessions={sessions}
            ref={cmRef}
            onCreateEditor={(view, state) => {
              setSearchOpen(searchPanelOpen(state));
              reportCursor(state);
              if (activeStage) showStage(view);
            }}
            value={activeTab?.sql || ''}
            height="100%"
            theme={uiTheme === 'light' ? lightEditorTheme : darkEditorTheme}
            extensions={editorExtensions}
            onChange={(val) => onUpdateTabSql(activeTab.id, val)}
            onUpdate={(viewUpdate) => {
              if (searchPanelOpen(viewUpdate.startState) !== searchPanelOpen(viewUpdate.state)) {
                setSearchOpen(searchPanelOpen(viewUpdate.state));
              }
              if (viewUpdate.docChanged) setEditorNotice('');
              if (viewUpdate.selectionSet || viewUpdate.docChanged) reportCursor(viewUpdate.state);
            }}
            className="h-full font-mono custom-codemirror"
            style={{ fontSize: `${editorFontSize}px`, fontFamily: 'var(--font-sql-editor)' }}
            basicSetup={{
              lineNumbers: true,
              highlightActiveLineGutter: true,
              highlightSpecialChars: true,
              foldGutter: true,
              autocompletion: false,
              searchKeymap: false,
              bracketMatching: true,
              closeBrackets: true,
            }}
          />}
        </div>
      </div>

      {/* Resizable Divider Bar */}
      <div
        onMouseDown={event => { if (!(event.target as Element).closest('button')) handleDividerMouseDown(event); }}
        onDoubleClick={event => { if (!(event.target as Element).closest('button')) resetSplit(); }}
        className={`flex items-center justify-between shrink-0 min-h-8 px-3 border-y border-monokai-border cursor-row-resize text-monokai-comment
          ${isDraggingDivider ? 'bg-monokai-elevated' : 'bg-monokai-sidebar'}`}
        title="拖动调整比例，双击恢复 50/50 分屏"
      >
        <span className="hidden sm:block flex-1 text-[10px] tabular-nums truncate">
          {lineCount} 行 · {charCount} 字符
          <span role="status" className="ml-2 text-monokai-cyan">{editorNotice}</span>
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEditorHeightPct(15);
              localStorage.setItem('workbench_split_pct', '15');
            }}
            className="flex items-center gap-1 px-2 min-h-6 rounded text-[10px] hover:text-monokai-fg hover:bg-monokai-elevated cursor-pointer"
            title="最大化结果集 (折叠代码区)"
          >
            <ArrowUpToLine size={14} />
            <span className="hidden sm:inline">最大化结果</span>
            <span className="sm:hidden">结果</span>
          </button>

          <div
            className="flex items-center justify-center w-14 h-6 rounded hover:bg-monokai-elevated hover:text-monokai-fg cursor-row-resize"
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
            <GripHorizontal size={18} aria-hidden="true" />
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEditorHeightPct(85);
              localStorage.setItem('workbench_split_pct', '85');
            }}
            className="flex items-center gap-1 px-2 min-h-6 rounded text-[10px] hover:text-monokai-fg hover:bg-monokai-elevated cursor-pointer"
            title="最大化编辑器 (折叠结果集)"
          >
            <ArrowDownToLine size={14} />
            <span className="hidden sm:inline">最大化代码</span>
            <span className="sm:hidden">代码</span>
          </button>
        </div>

        <div className="flex flex-1 justify-end items-center gap-2">
          <span className="text-[10px] tabular-nums">{Math.round(editorHeightPct)}%</span>
          <button type="button" onClick={resetSplit} title="恢复 50/50 分屏"
            className="flex items-center justify-center min-w-6 min-h-6 gap-1 rounded hover:text-monokai-fg hover:bg-monokai-elevated text-[10px]">
            <RotateCcw size={13} aria-hidden="true" /><span className="hidden sm:inline">重置</span>
          </button>
        </div>
      </div>

      {/* Results Section */}
      <div className="flex flex-col flex-1 min-h-0 overflow-auto relative">
        {(stopping || Boolean(debugStages?.length) || resultActions) && (
          <div className="flex shrink-0 max-h-[50%] overflow-auto flex-wrap items-center gap-2 border-b border-monokai-border px-2 py-1 text-xs">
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
                <pre className="max-h-32 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] select-text">{activeStage.sql}</pre>
              </details>
            )}
            {activeStage && (stageStale || (activeStage.rolledBack && activeStage.status === 'success')) && <span role="status" className="text-monokai-yellow">结果可能已失效</span>}
            {resultActions}
          </div>
        )}
        <MemoizedResultSection
          result={activeQueryResult}
          errorSourceLine={errorLine}
          onLocateError={errorLine ? locateError : undefined}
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
        className="flex min-h-9 shrink-0 items-center justify-between gap-2 max-sm:gap-0.5 border-b border-monokai-border bg-gradient-to-b from-monokai-sidebar via-monokai-sidebar/95 to-monokai-bg/60 px-2 select-none z-30 relative"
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
          data-query-strip
          className="relative flex items-center gap-1 overflow-x-auto scrollbar-hide min-w-0 flex-1 py-0.5"
          onDoubleClick={(e) => {
            if (e.target === e.currentTarget) onAddTab();
          }}
          title="双击空白处新建查询"
        >
          {/* Only tab titles belong to the tablist. The adjacent commands remain separate buttons. */}
          <div role="tablist" aria-label="SQL 查询标签页" className="absolute inset-0"
            aria-owns={tabs.filter(tab => tab.id !== editingTabId).map(tab => tabPrefix + tab.id).join(' ')}
            onDoubleClick={() => onAddTab()}
          />
          {tabs.map((tab, tabIndex) => {
            const isActive = tab.id === activeTabId;
            const isEditing = editingTabId === tab.id;

            return (
              <div
                key={tab.id}
                ref={isActive ? selectedTabRef : undefined}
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
                className={`group relative flex items-center gap-1.5 h-7 px-2.5 max-sm:px-1 max-sm:gap-1 cursor-pointer transition-all duration-200 text-xs font-mono select-none shrink-0 border-x border-t ${
                  isActive
                    ? 'bg-monokai-bg text-monokai-fg font-semibold border-t-2 border-t-monokai-accent border-x-monokai-border'
                    : 'bg-gradient-to-b from-monokai-surface/20 to-monokai-surface/5 text-monokai-comment hover:bg-monokai-surface/50 hover:text-monokai-fg hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.02)] border-transparent border-b border-b-monokai-border/80 hover:border-monokai-border'
                }`}
              >
                <FileCode aria-hidden="true" className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-monokai-accent' : 'text-monokai-comment'}`} />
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
                    <button
                      type="button"
                      role="tab"
                      id={tabPrefix + tab.id}
                      aria-selected={isActive}
                      aria-description={tab.isDirty ? '未保存更改' : undefined}
                      tabIndex={isActive ? 0 : -1}
                      onKeyDown={event => {
                        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                        event.preventDefault();
                        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                          : (tabIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                        const strip = event.currentTarget.closest('[data-query-strip]');
                        strip?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                        onSelectTab(tabs[next].id);
                      }}
                      className="truncate max-w-[150px] max-sm:max-w-[62px] min-h-6 min-w-6 cursor-pointer"
                      title={`${tab.title}\n• 左键切换\n• 双击重命名\n• 右键更多选项 (另存为/关闭等)\n• 中键快速关闭`}
                    >
                      {tab.title}
                    </button>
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
                    className={`flex items-center justify-center w-6 h-6 rounded transition-all cursor-pointer ${
                      isActive
                        ? 'opacity-100 hover:bg-monokai-surface text-monokai-comment hover:text-monokai-fg'
                        : 'opacity-70 hover:opacity-100 hover:bg-monokai-surface text-monokai-comment hover:text-monokai-fg'
                    }`}
                    title="标签选项 (另存为 / 关闭等)"
                    aria-label="标签选项"
                    aria-haspopup="menu"
                    aria-controls={tabContextMenu?.tab.id === tab.id ? tabMenuId : undefined}
                    aria-expanded={tabContextMenu?.tab.id === tab.id}
                    aria-description={tab.title}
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
                    className={`flex items-center justify-center w-6 h-6 rounded transition-all cursor-pointer ${
                      isActive
                        ? 'opacity-100 hover:bg-monokai-pink/20 hover:text-monokai-pink text-monokai-comment'
                        : 'opacity-70 hover:opacity-100 hover:bg-monokai-pink/20 hover:text-monokai-pink text-monokai-comment'
                    }`}
                    title={tabs.length === 1 ? '关闭并重置查询 (中键快速关闭)' : '关闭标签页 (中键快速关闭)'}
                    aria-label="关闭标签页"
                    aria-description={tab.title}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}

        </div>
          {/* Plus tab button */}
          <button
            onClick={() => onAddTab()}
            title="新建查询标签页"
            className="flex items-center justify-center w-6 h-6 rounded hover:bg-monokai-surface text-monokai-comment hover:text-monokai-yellow border border-transparent hover:border-monokai-border transition-colors ml-0.5 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

        {/* Right Tab Bar Utilities: Tab count */}
        <div className="flex items-center gap-2 text-monokai-comment text-[11px] font-mono shrink-0 pl-2 max-sm:pl-0">
          <span className="max-sm:hidden">{tabs.length} 个查询</span>
          {panelControls?.right}
        </div>
      </div>

      {/* 2. Action Toolbar — Primary CTA left, utilities grouped, context right */}
      <div
            className="flex min-h-9 flex-wrap gap-y-1 py-1 shrink-0 items-center border-b border-monokai-border bg-monokai-surface/45 px-2 select-none z-30 font-sans relative"
            role="toolbar"
            aria-label="SQL 工作区工具栏"
          >
            <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-monokai-fg/6 to-transparent" />

            {/* LEFT: 执行 | 编辑 | 视图 */}
            <div className="flex items-center min-w-0 flex-auto flex-wrap gap-y-1 gap-0 max-sm:contents">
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
                      <span>{selectionSize ? '运行选区' : '运行语句'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleMenu('run')}
                      className="flex items-center justify-center h-7 w-6 bg-monokai-green hover:brightness-110 text-monokai-bg border-l border-monokai-bg/25 cursor-pointer select-none"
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
                      ref={popupRef} role="menu"
                      aria-label="执行控制"
                      className="absolute overflow-y-auto top-full mt-1.5 z-[120] w-[20rem] rounded-xl bg-monokai-elevated border border-monokai-border shadow-2xl p-1.5 animate-in fade-in zoom-in-95 duration-100 font-sans"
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
                <button type="button" aria-label="查找与替换" title="查找与替换 (Ctrl+F)"
                  aria-expanded={searchOpen} aria-keyshortcuts="Control+f Meta+f"
                  disabled={preparingQuery || (isDataFlowActive && layoutMode === 'canvas')}
                  className="grid h-full w-7 place-items-center text-monokai-comment hover:text-monokai-cyan hover:bg-monokai-cyan/10 aria-expanded:bg-monokai-cyan/10 aria-expanded:text-monokai-cyan"
                  onClick={() => {
                    const view = cmRef.current?.view;
                    if (!view) return;
                    if (searchPanelOpen(view.state)) {
                      closeSearchPanel(view);
                      view.focus();
                    } else openSearchPanel(view);
                  }}>
                  <Search size={15} aria-hidden />
                </button>
                <div className="w-px h-3.5 bg-monokai-border/60" aria-hidden />
                <button
                  type="button"
                  onClick={handleFormatSql}
                  className="group flex items-center gap-1 h-full px-2 text-monokai-comment hover:text-monokai-cyan hover:bg-monokai-cyan/10 text-xs font-medium transition-colors cursor-pointer select-none"
                  aria-label={selectionSize ? '格式化选区' : '格式化 SQL'}
                  title={selectionSize ? '仅格式化选区 (Ctrl+Shift+F)' : '智能格式化 SQL (Ctrl+Shift+F)'}
                >
                  <ListTree className="w-3.5 h-3.5 shrink-0" />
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
                  aria-label={copiedSql ? '已复制当前 SQL' : '复制当前 SQL'}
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
                  <output aria-label="编辑器字号" className="min-w-[1.75rem] text-center text-xs font-mono tabular-nums text-monokai-fg-muted select-none">
                    {editorFontSize}
                  </output>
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
                    ref={popupRef} role="menu"
                    aria-label="流程图展开选项"
                    className="absolute overflow-y-auto top-full mt-1.5 z-[120] w-64 rounded-xl bg-monokai-elevated border border-monokai-border shadow-2xl p-1.5 animate-in fade-in zoom-in-95 duration-100 font-sans text-xs"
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
                  aria-label={`查询执行历史 ${recentSnapshots.length} 条`} title="查询执行历史"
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
                    ref={popupRef} role="dialog"
                    aria-label="查询历史"
                    className="absolute top-full mt-1.5 z-[120] w-[22rem] max-h-[420px] rounded-xl bg-monokai-elevated border border-monokai-border shadow-2xl p-2.5 flex flex-col gap-1.5 overflow-hidden text-xs animate-in fade-in zoom-in-95 duration-100 font-sans"
                  >
                    <div className="flex items-center justify-between pb-1.5 border-b border-monokai-border-subtle text-[11px] text-monokai-comment">
                      <span className="font-semibold text-monokai-fg flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-monokai-fg-muted" />
                        查询历史
                      </span>
                      <button
                        type="button"
                        onClick={() => { historyPopoverRef.current?.querySelector("button")?.focus(); closeMenus(); }}
                        className="p-1.5 rounded-md hover:bg-monokai-surface hover:text-monokai-fg cursor-pointer text-monokai-comment transition-colors"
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
                              onClick={() => restoreHistory(s.sql)}
                              className="w-full text-left cursor-pointer min-w-0"
                              title="回填到编辑器"
                            >
                              <div className="text-monokai-fg truncate font-medium text-xs font-mono">
                                {s.title || '历史查询'}
                                {s.isExplain && (
                                  <span className="ml-1.5 text-[9px] text-monokai-yellow font-sans not-italic">执行计划</span>
                                )}
                              </div>
                              <div className="truncate font-mono text-xs text-monokai-fg-muted">
                                {s.sql.trim().slice(0, 180)}
                              </div>
                              <div className="text-[10px] text-monokai-comment flex items-center gap-1.5 mt-0.5 font-mono">
                                <span>{s.totalRowCount.toLocaleString()} 行</span>
                                <span aria-hidden>•</span>
                                <span>{Math.round(s.executionTime)}ms</span>
                                <span aria-hidden>•</span>
                                <span className="truncate">{s.executedAt || '刚刚'}</span>
                              </div>
                            </button>
                            <div className="flex items-center gap-1 mt-1.5 pt-1.5 border-t border-monokai-border-subtle/80 [&>button]:min-h-6">
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  restoreHistory(s.sql, true);
                                }}
                                disabled={isRunning}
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
                                  restoreHistory(s.sql);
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
      {tabContextMenu && createPortal(
        <div
          ref={tabContextMenuRef}
          id={tabMenuId}
          role="menu"
          aria-label="标签页操作"
          style={{
            position: 'fixed',
            left: tabContextMenu.x,
            top: tabContextMenu.y,
            zIndex: 9999,
            maxHeight: 'calc(100dvh - 20px)',
          }}
          className="wb-sql-popup font-sans w-[230px] max-w-[calc(100vw-20px)] overflow-y-auto bg-monokai-sidebar border border-monokai-border/90 rounded-lg shadow-2xl py-1 text-xs text-monokai-fg select-none animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-3 py-1.5 border-b border-monokai-border/40 text-[11px] font-mono text-monokai-comment flex items-center gap-1.5">
            <FileCode size={12} className="text-monokai-yellow shrink-0" />
            <span title={tabContextMenu.tab.title} className="truncate font-semibold text-monokai-fg">{tabContextMenu.tab.title}</span>
          </div>

          {/* Section: Save As Options */}
          <div className="py-1">
            <button role="menuitem" tabIndex={-1}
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

            <button role="menuitem" tabIndex={-1}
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

            <button role="menuitem" tabIndex={-1}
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

            <button role="menuitem" tabIndex={-1}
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
            <button role="menuitem" tabIndex={-1}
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
            <button role="menuitem" tabIndex={-1}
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

            <button role="menuitem" tabIndex={-1}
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

            <button role="menuitem" tabIndex={-1}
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

            <button role="menuitem" tabIndex={-1}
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
        </div>, document.body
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
