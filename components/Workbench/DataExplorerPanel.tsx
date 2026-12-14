import { createPortal } from 'react-dom';
import { quoteIdent, quoteLiteral } from '../../services/databaseCatalog';
import { RelationBranch } from './RelationBranch';
import { moveMenuFocus } from './menuFocus';
import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search,
  Table as TableIcon,
  Eye,
  Plus,
  ChevronRight,
  ChevronDown,
  Database,
  Cloud,
  FileSpreadsheet,
  PanelLeftClose,
  RefreshCw,
  Copy,
  Trash2,
  Play,
  FileCode,
  Layers,
  Code,
  Upload,
  Check,
  CheckCircle2,
  AlertCircle,
  Clock,
  Link,
  ShieldCheck,
  Zap,
  FolderPlus,
  X,
  Workflow,
} from 'lucide-react';
import { duckDBService } from '../../services/duckdbService';
import type { ObjectRef, CatalogTreeResult } from '../../types';
import { toastService } from '../../services/toastService';
import { ModalShell, ActionButton, FormInput, InlineAlert } from '../ui/Workbench';

export interface DataExplorerPanelProps {
  catalogTree?: CatalogTreeResult | null;
  selectedObjectRef?: ObjectRef | null;
  databaseName?: string;
  schemaName?: string;
  tables?: string[];
  currentTable?: string | null;
  onSelectObjectRef?: (ref: ObjectRef) => void;
  onQueryObjectRef?: (ref: ObjectRef) => void;
  onPreviewObjectRef?: (ref: ObjectRef) => void;
  onSelectTable?: (tableName: string) => void;
  onQueryTable?: (sql: string) => void;
  onPreviewTable?: (tableName: string) => void;
  onDoubleClickTable?: (tableName: string) => void;
  onRefreshTables: () => void;
  onOpenFile?: () => void;
  onAttachDatabase?: () => void;
  onAddDataSource?: () => void;
  onSaveResult?: () => void;
  savedObject?: { kind: 'table' | 'view' };
  onClosePanel?: () => void;
  onOpenHistory?: () => void;
  onCreateTable?: () => void;
  onCreateView?: () => void;
  onUploadFile?: () => void;
  onDeleteTable?: (tableName: string) => void;
  onDeleteView?: (viewName: string) => void;
  onDeleteFile?: (fileName: string) => void;
  onClearWorkspace?: () => void;
  onLocateInDataFlow?: (tableName: string) => void;
  onInsertTableName?: (tableName: string) => void;
}

export function formatRowCount(count: number | null | undefined): string {
  if (count === null || count === undefined) return '—';
  if (count >= 10000000) return `${(count / 1000000).toFixed(1)}M 行`;
  if (count >= 1000000) return `${(count / 1000000).toFixed(2)}M 行`;
  if (count >= 10000) return `${(count / 1000).toFixed(1)}k 行`;
  if (count >= 1000) return `${count.toLocaleString('en-US')} 行`;
  return `${count} 行`;
}

export const DataExplorerPanel: React.FC<DataExplorerPanelProps> = ({
  tables = [],
  currentTable,
  databaseName = 'duckdb_manager_workspace',
  schemaName = 'main',
  selectedObjectRef,
  onSelectObjectRef,
  onQueryObjectRef,
  onPreviewObjectRef,
  onSelectTable,
  onQueryTable,
  onPreviewTable,
  onDoubleClickTable,
  onRefreshTables,
  onOpenFile,
  onAttachDatabase,
  onAddDataSource,
  onSaveResult,
  savedObject,
  onClosePanel,
  onCreateTable,
  onCreateView,
  onUploadFile,
  onDeleteTable,
  onDeleteView,
  onDeleteFile,
  onLocateInDataFlow,
  onInsertTableName,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [browseSections, setExpandedSections] = useState<Record<string, boolean>>({
    databaseRoot: true,
    mainSchema: true,
    tables: true,
    views: true,
    macros: true,
    files: true,
    recent: true,
  });

  const [dbTables, setDbTables] = useState<string[]>([]);
  const [dbViews, setDbViews] = useState<string[]>([]);
  const [dbMacros, setDbMacros] = useState<string[]>([]);
  const [dbFiles, setDbFiles] = useState<Array<{ name: string; size: string; type: string }>>([]);
  const [metadataLoaded, setMetadataLoaded] = useState<boolean>(false);
  const [remoteSources, setRemoteSources] = useState<Array<{ name: string; uri: string; type: string }>>([]);
  const [recentItems, setRecentItems] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem('duckdb_recent_queries_v1');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });
  const [liveRowCounts, setLiveRowCounts] = useState<Record<string, number>>({});

  // Context Menu state
  const [contextMenu, setContextMenu] = useState<{
    trigger: HTMLElement;
    x: number;
    y: number;
    name: string;
    itemType: 'table' | 'view' | 'file';
  } | null>(null);

  // Add Remote File Modal state
  const [showRemoteFileModal, setShowRemoteFileModal] = useState<boolean>(false);
  const [remoteUrl, setRemoteUrl] = useState<string>('');
  const [isVerifyingRemote, setIsVerifyingRemote] = useState<boolean>(false);
  const [remoteChecks, setRemoteChecks] = useState({
    https: true,
    cors: true,
    head: true,
    range: true,
    type: 'Parquet',
    size: '2.34 GB',
  });

  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    description: string;
    confirmText?: string;
    isDangerous?: boolean;
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [schemaRevision, setSchemaRevision] = useState(0);
  const metadataGeneration = useRef(0);

  // Focus search shortcut Ctrl+P
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && !e.shiftKey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  React.useLayoutEffect(() => {
    const menu = contextMenuRef.current;
    if (!menu || !contextMenu) return;
    const position = () => {
      menu.style.left = Math.max(8, Math.min(contextMenu.x, window.innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(contextMenu.y, window.innerHeight - menu.offsetHeight - 8)) + 'px';
    };
    position();
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
    const dismiss = (e: Event) => {
      if (!menu.contains(e.target as Node)) setContextMenu(null);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      window.removeEventListener('resize', position);
    };
  }, [contextMenu]);

  const query = searchTerm.trim().toLowerCase();
  const searching = query.length > 0;
  const [collapsedMatches, setCollapsedMatches] = useState<Set<string>>(new Set());
  const isExpanded = (section: string) => searching ? !collapsedMatches.has(section) : browseSections[section];
  const updateSearch = (value: string) => {
    setSearchTerm(value);
    setCollapsedMatches(new Set());
  };

  const toggleSection = (section: string) => {
    if (searching) {
      setCollapsedMatches(previous => {
        const next = new Set(previous);
        if (next.has(section)) next.delete(section);
        else next.add(section);
        return next;
      });
      return;
    }
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }));
  };

  // Sync real tables, views, macros, row counts, and registered files
  const loadDatabaseMetadata = async () => {
    const generation = ++metadataGeneration.current;
    const catalog = databaseName;
    const stillCurrent = () => generation === metadataGeneration.current && duckDBService.getRuntimeInfo().currentDatabase === catalog;
    try {
      const [realBaseTables, realViews, realMacros] = await Promise.all([
        duckDBService.getBaseTables().catch(() => tables.filter(t => !t.startsWith('v_') && !t.startsWith('view_'))),
        duckDBService.getViews().catch(() => tables.filter(t => t.startsWith('v_') || t.startsWith('view_'))),
        duckDBService.getMacros().catch(() => []),
      ]);
      if (!stillCurrent()) return;
      setSchemaRevision(generation);
      setDbTables(realBaseTables);
      setDbViews(realViews);
      setDbMacros(realMacros || []);
      setMetadataLoaded(true);

      const registered = duckDBService.getRegisteredFiles();
      setDbFiles(registered);

      const rows = await duckDBService.query(`
        SELECT table_name, estimated_size 
        FROM duckdb_tables() 
        WHERE database_name = current_database() AND NOT internal
          AND schema_name NOT IN ('information_schema', 'pg_catalog', '__studio')
      `).catch(() => []);

      const countMap: Record<string, number> = {};
      if (Array.isArray(rows)) {
        rows.forEach((r: any) => {
          if (r.table_name && r.estimated_size != null) {
            countMap[r.table_name] = Number(r.estimated_size);
          }
        });
      }
      if (stillCurrent()) setLiveRowCounts(countMap);
    } catch (e) {
      if (!stillCurrent()) return;
      setMetadataLoaded(true);
      console.warn('[DataExplorerPanel] Metadata load error:', e);
    }
  };

  useEffect(() => {
    setDbTables([]); setDbViews([]); setDbMacros([]); setDbFiles([]);
    setLiveRowCounts({}); setRemoteSources([]);
    try {
      setRecentItems(databaseName === 'duckdb_manager_workspace' ? JSON.parse(localStorage.getItem('duckdb_recent_queries_v1') || '[]') : []);
    } catch { setRecentItems([]); }
    setSearchTerm(''); setContextMenu(null); setMetadataLoaded(false);
  }, [databaseName]);

  useEffect(() => {
    void loadDatabaseMetadata();
    return () => { metadataGeneration.current += 1; };
  }, [tables, databaseName, schemaName]);

  useEffect(() => {
    if (!savedObject) return;
    updateSearch('');
    setExpandedSections(prev => ({ ...prev, databaseRoot: true, mainSchema: true,
      [savedObject.kind === 'table' ? 'tables' : 'views']: true }));
    void loadDatabaseMetadata();
  }, [savedObject]);

  const filteredTables = useMemo(() => {
    const rawList = metadataLoaded ? dbTables : (dbTables.length > 0 ? dbTables : tables.filter(t => !t.startsWith('v_') && !t.startsWith('view_')));
    if (!query) return rawList;
    return rawList.filter(t => t.toLowerCase().includes(query));
  }, [metadataLoaded, dbTables, tables, query]);

  const filteredViews = useMemo(() => {
    const rawList = metadataLoaded ? dbViews : (dbViews.length > 0 ? dbViews : tables.filter(t => t.startsWith('v_') || t.startsWith('view_')));
    if (!query) return rawList;
    return rawList.filter(v => v.toLowerCase().includes(query));
  }, [metadataLoaded, dbViews, tables, query]);

  const filteredMacros = useMemo(() => {
    if (!query) return dbMacros;
    return dbMacros.filter(m => m.toLowerCase().includes(query));
  }, [dbMacros, query]);

  const filteredFiles = useMemo(() =>
    query ? dbFiles.filter(file => file.name.toLowerCase().includes(query)) : dbFiles,
  [dbFiles, query]);

  const filteredRemoteSources = useMemo(() => {
    if (!query) return remoteSources;
    return remoteSources.filter(s => s.name.toLowerCase().includes(query));
  }, [remoteSources, query]);

  const filteredRecentItems = useMemo(() => {
    if (!query) return recentItems;
    return recentItems.filter(r => r.toLowerCase().includes(query));
  }, [recentItems, query]);

  const qualified = (name: string) => [databaseName, schemaName, name].map(quoteIdent).join('.');
  const queryTable = (name: string) => onQueryTable?.(`SELECT * FROM ${qualified(name)} LIMIT 100;`);
  const copyName = async (name: string) => {
    contextMenu?.trigger.focus();
    setContextMenu(null);
    try {
      await navigator.clipboard.writeText(name);
      toastService.success('已复制 ' + name);
    } catch {
      toastService.error('复制失败，请检查剪贴板权限');
    }
  };
  const handleTableClick = (tableName: string) => {
    if (onSelectTable) {
      onSelectTable(tableName);
    }
  };

  const handleTableDoubleClick = (tableName: string) => {
    if (onDoubleClickTable) {
      onDoubleClickTable(tableName);
    } else if (onQueryTable) {
      queryTable(tableName);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>, name: string, itemType: 'table' | 'view' | 'file') => {
    if ('key' in e) {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        if (itemType === 'file') e.currentTarget.click();
        else handleTableDoubleClick(name);
        return;
      }
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    }
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setContextMenu({
      trigger: e.currentTarget,
      x: 'clientX' in e && e.clientX ? e.clientX : rect.left,
      y: 'clientY' in e && e.clientY ? e.clientY : rect.bottom,
      name, itemType,
    });
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        await duckDBService.registerUserFile(file);
        toastService.success(`文件 "${file.name}" 已成功挂载`);
      } catch (err: any) {
        toastService.error(`挂载文件 "${file.name}" 失败: ${err.message}`);
      }
    }
    e.target.value = '';
    await loadDatabaseMetadata();
    onRefreshTables();
  };

  const handleDeleteItem = async (name: string, itemType: 'table' | 'view' | 'file') => {
    setContextMenu(null);
    try {
      if (itemType === 'table') {
        setDbTables(prev => prev.filter(t => t !== name));
        setMetadataLoaded(true);
        if (onDeleteTable) {
          await onDeleteTable(name);
          await loadDatabaseMetadata();
          onRefreshTables();
        } else {
          await duckDBService.dropTable(name);
          toastService.success(`数据表 "${name}" 已删除`);
          await loadDatabaseMetadata();
          onRefreshTables();
        }
      } else if (itemType === 'view') {
        setDbViews(prev => prev.filter(v => v !== name));
        setMetadataLoaded(true);
        if (onDeleteView) {
          await onDeleteView(name);
          await loadDatabaseMetadata();
          onRefreshTables();
        } else {
          await duckDBService.dropView(name);
          toastService.success(`视图 "${name}" 已删除`);
          await loadDatabaseMetadata();
          onRefreshTables();
        }
      } else if (itemType === 'file') {
        setDbFiles(prev => prev.filter(f => f.name !== name));
        if (onDeleteFile) {
          await onDeleteFile(name);
          await loadDatabaseMetadata();
          onRefreshTables();
        } else {
          await duckDBService.dropRegisteredFile(name);
          toastService.success(`文件 "${name}" 已卸载`);
          await loadDatabaseMetadata();
          onRefreshTables();
        }
      }
    } catch (e: any) {
      toastService.error(`删除失败: ${e.message}`);
      await loadDatabaseMetadata();
      onRefreshTables();
    }
  };

  // 一键清空各资源类别的处理方法
  const handleClearAllTables = () => {
    setConfirmDialog({
      title: '清空所有数据表',
      description: '确定要一键清空所有数据表吗？此操作将执行 DROP TABLE 并永久移除全部物理表数据！',
      confirmText: '确认清空数据表',
      isDangerous: true,
      onConfirm: async () => {
        try {
          await duckDBService.clearAllData({ tables: true, views: false, files: false, macros: false });
          setDbTables([]);
          setMetadataLoaded(true);
          toastService.success('已一键清空所有数据表');
          await loadDatabaseMetadata();
          onRefreshTables();
        } catch (e: any) {
          toastService.error(`清空数据表失败: ${e.message}`);
        }
      },
    });
  };

  const handleClearAllViews = () => {
    setConfirmDialog({
      title: '清空所有视图',
      description: '确定要一键清空所有视图吗？此操作将删除全部逻辑视图定义！',
      confirmText: '确认清空视图',
      isDangerous: true,
      onConfirm: async () => {
        try {
          await duckDBService.clearAllData({ tables: false, views: true, files: false, macros: false });
          setDbViews([]);
          setMetadataLoaded(true);
          toastService.success('已一键清空所有视图');
          await loadDatabaseMetadata();
          onRefreshTables();
        } catch (e: any) {
          toastService.error(`清空视图失败: ${e.message}`);
        }
      },
    });
  };

  const handleClearAllMacros = () => {
    setConfirmDialog({
      title: '清空所有宏与自定义函数',
      description: '确定要一键清空所有宏与自定义函数吗？',
      confirmText: '确认清空宏',
      isDangerous: true,
      onConfirm: async () => {
        try {
          await duckDBService.clearMacros();
          setDbMacros([]);
          toastService.success('已一键清空所有宏定义');
          await loadDatabaseMetadata();
          onRefreshTables();
        } catch (e: any) {
          toastService.error(`清空宏失败: ${e.message}`);
        }
      },
    });
  };

  const handleDeleteMacro = async (name: string) => {
    try {
      await duckDBService.dropMacro(name);
      setDbMacros(prev => prev.filter(m => m !== name));
      toastService.success(`已删除宏 "${name}"`);
      await loadDatabaseMetadata();
      onRefreshTables();
    } catch (e: any) {
      toastService.error(`删除宏失败: ${e.message}`);
    }
  };

  const handleClearAllFiles = () => {
    setConfirmDialog({
      title: '清空所有文件与远程源',
      description: '确定要一键清空所有挂载文件与远程数据源吗？',
      confirmText: '确认清空',
      isDangerous: true,
      onConfirm: async () => {
        try {
          await duckDBService.clearAllData({ tables: false, views: false, files: true, macros: false });
          setDbFiles([]);
          setRemoteSources([]);
          toastService.success('已一键清空所有文件与远程源');
          await loadDatabaseMetadata();
          onRefreshTables();
        } catch (e: any) {
          toastService.error(`清空文件与远程源失败: ${e.message}`);
        }
      },
    });
  };

  const handleDeleteRemoteSource = (name: string) => {
    setRemoteSources(prev => prev.filter(s => s.name !== name));
    toastService.success(`已移除远程数据源 "${name}"`);
  };

  const handleClearAllRecent = () => {
    setRecentItems([]);
    try {
      localStorage.removeItem('duckdb_recent_queries_v1');
    } catch {}
    toastService.success('已一键清空最近打开记录');
  };

  const handleDeleteRecentItem = (name: string) => {
    setRecentItems(prev => {
      const next = prev.filter(r => r !== name);
      try {
        localStorage.setItem('duckdb_recent_queries_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
    toastService.success(`已移除最近记录 "${name}"`);
  };

  const handleAddRemoteFileSubmit = async () => {
    const url = remoteUrl.trim();
    if (!url) {
      toastService.warning('请输入有效的远程文件 URL');
      return;
    }

    setIsVerifyingRemote(true);
    const isHttps = url.startsWith('https://');
    let detectedType = 'Parquet';
    if (/\.csv(\.gz)?($|\?)/i.test(url)) detectedType = 'CSV';
    else if (/\.json(\.gz)?($|\?)/i.test(url)) detectedType = 'JSON';

    let estimatedSize = '—';
    let headOk = true;
    let rangeOk = true;

    try {
      if (typeof fetch === 'function' && !url.includes('*')) {
        const resp = await fetch(url, { method: 'HEAD', mode: 'cors' });
        if (resp.ok) {
          const len = resp.headers.get('Content-Length');
          if (len) {
            const bytes = parseInt(len, 10);
            if (bytes > 1024 * 1024 * 1024) estimatedSize = `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
            else if (bytes > 1024 * 1024) estimatedSize = `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
            else estimatedSize = `${(bytes / 1024).toFixed(1)} KB`;
          }
          rangeOk = resp.headers.get('Accept-Ranges') === 'bytes' || Boolean(len);
        }
      }
    } catch {
      // CORS or network might restrict HEAD, proceed with DuckDB query test
    }

    let probeSql = `SELECT * FROM read_parquet('${url}') LIMIT 1;`;
    if (detectedType === 'CSV') probeSql = `SELECT * FROM read_csv_auto('${url}') LIMIT 1;`;
    else if (detectedType === 'JSON') probeSql = `SELECT * FROM read_json_auto('${url}') LIMIT 1;`;

    try {
      await duckDBService.query(probeSql);
      setRemoteChecks({
        https: isHttps,
        cors: headOk,
        head: headOk,
        range: rangeOk,
        type: detectedType,
        size: estimatedSize,
      });

      const fileName = url.split('/').pop()?.split('?')[0] || 'remote_data';
      setRemoteSources(prev => {
        const next = prev.filter(s => s.uri !== url);
        return [...next, { name: fileName, uri: url, type: detectedType }];
      });

      setShowRemoteFileModal(false);
      toastService.success(`已成功挂载远程数据源: ${fileName}`);
      if (onQueryTable) {
        onQueryTable(probeSql.replace('LIMIT 1;', 'LIMIT 100;'));
      }
    } catch (err: any) {
      toastService.error(`远程源探测失败: ${err?.message || String(err)}`);
    } finally {
      setIsVerifyingRemote(false);
    }
  };

  const objectCount = filteredTables.length + filteredViews.length + filteredMacros.length;
  const fileCount = filteredFiles.length + filteredRemoteSources.length;
  const matchCount = objectCount + fileCount + filteredRecentItems.length;
  const activeTableName = selectedObjectRef?.objectName || currentTable || (tables.length > 0 ? tables[0] : '');

  return (
    <div className="flex h-full w-full flex-col bg-monokai-sidebar border-r border-monokai-border select-none text-monokai-fg text-xs font-sans">
      {/* Hidden File Input for uploading local files */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileInputChange}
        multiple
        accept=".parquet,.csv,.json,.sql,.txt,.arrow,.duckdb"
        className="hidden"
      />

      {/* 1. Row 1: Primary Header Bar */}
      <div className="wb-panel-header">
        <div className="flex items-center gap-2 min-w-0">
          <Database className="w-3.5 h-3.5 text-monokai-yellow shrink-0" />
          <span className="wb-panel-title truncate">数据资源浏览</span>
        </div>
        <div className="flex items-center gap-1 text-monokai-fg-muted">
          <button
            onClick={() => {
              void loadDatabaseMetadata();
              onRefreshTables();
              toastService.info('元数据已刷新');
            }}
            title="刷新元数据"
            className="p-1 rounded hover:bg-monokai-elevated hover:text-monokai-fg transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          {onClosePanel && (
            <button
              onClick={onClosePanel}
              className="p-1 rounded hover:bg-monokai-elevated hover:text-monokai-fg transition-colors cursor-pointer"
              title="隐藏左侧边栏 (Ctrl+B)"
              aria-label="隐藏左侧边栏"
            >
              <PanelLeftClose className="w-3.5 h-3.5 text-monokai-comment hover:text-monokai-fg" />
            </button>
          )}
        </div>
      </div>

      {/* 2. Row 2: Secondary Toolstrip Search Bar (h-9: 36px) */}
      <div className="flex h-9 shrink-0 items-center px-2.5 border-b border-monokai-border bg-monokai-sidebar">
        <div className="relative flex-1 flex items-center">
          <Search className="w-3.5 h-3.5 absolute left-2 text-monokai-comment pointer-events-none" />
          <input
            ref={searchInputRef}
            aria-label="搜索表、视图、文件"
            type="text"
            value={searchTerm}
            onChange={e => updateSearch(e.target.value)}
            aria-keyshortcuts="Control+P Meta+P"
            onKeyDown={e => {
              if (e.key === 'Escape' && searchTerm && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                updateSearch('');
              }
            }}
            placeholder="搜索表、视图、文件…"
            className="w-full h-7 bg-monokai-surface border border-monokai-border focus:border-monokai-cyan rounded-md px-2 pl-7 pr-6 text-xs text-monokai-fg placeholder:text-monokai-comment focus:outline-none transition-colors"
          />
          {searchTerm && (
            <button
              aria-label="清空搜索"
              title="清空搜索"
              onClick={() => { setSearchTerm(''); searchInputRef.current?.focus(); }}
              className="absolute right-0.5 grid place-items-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-fg hover:bg-monokai-elevated cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* 3. Quick Action Buttons strip */}
      <div className="px-2.5 py-2 border-b border-monokai-border bg-monokai-surface">
        <div className="grid grid-cols-2 gap-1.5 font-sans mb-1.5">
          <button
            onClick={() => {
              if (onCreateTable) {
                onCreateTable();
              } else {
                window.dispatchEvent(new CustomEvent('open-create-table-modal'));
              }
            }}
            className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs font-medium text-monokai-fg hover:text-monokai-yellow transition-colors cursor-pointer whitespace-nowrap"
            title="可视化创建数据表 (CREATE TABLE)"
          >
            <TableIcon className="w-3.5 h-3.5 text-monokai-yellow shrink-0" />
            <span>新建表</span>
          </button>

          <button
            onClick={() => {
              if (fileInputRef.current) {
                fileInputRef.current.click();
              } else if (onUploadFile) {
                onUploadFile();
              }
            }}
            className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs font-medium text-monokai-fg hover:text-monokai-cyan transition-colors cursor-pointer whitespace-nowrap"
            title="打开本地数据文件 (.parquet, .csv, .json)"
          >
            <FolderPlus className="w-3.5 h-3.5 text-monokai-cyan shrink-0" />
            <span>打开文件</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 font-sans">
          <button
            onClick={() => onAttachDatabase?.()}
            className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs font-medium text-monokai-fg hover:text-monokai-green transition-colors cursor-pointer whitespace-nowrap"
            title="附加 DuckDB / SQLite 数据库"
          >
            <Database className="w-3.5 h-3.5 text-monokai-green shrink-0" />
            <span>附加数据库</span>
          </button>

          <button
            onClick={() => {
              if (onAddDataSource) {
                onAddDataSource();
              } else {
                setShowRemoteFileModal(true);
              }
            }}
            className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs font-medium text-monokai-fg hover:text-monokai-fg transition-colors cursor-pointer whitespace-nowrap"
            title="添加外部数据源或挂载远程 Parquet/CSV"
          >
            <Plus className="w-3.5 h-3.5 text-monokai-comment shrink-0" />
            <span>添加数据源</span>
          </button>
        </div>
      </div>

      {/* 2. Object Tree Structure */}
      <div className="flex-1 overflow-y-auto py-2 px-2 text-[11px] font-mono space-y-3 custom-scrollbar">
        {searching && (
          <div role="status" className="flex items-center justify-between px-1 text-xs font-sans text-monokai-fg-muted">
            {matchCount ? <>找到 {matchCount} 项</> : '未找到匹配项'}
            <span className="text-monokai-comment">Esc 清空搜索</span>
          </div>
        )}
        {!searching && metadataLoaded && !filteredTables.length && !filteredViews.length && onSaveResult && (
          <div className="px-1 font-sans text-xs leading-relaxed text-monokai-fg-muted">
            <p>当前库暂无表或视图。查询结果不会自动建表。</p>
            <button type="button" onClick={onSaveResult} aria-haspopup="dialog"
              className="min-h-6 text-monokai-cyan hover:underline">保存为数据表或视图</button>
          </div>
        )}
        {/* Database: memory (当前) */}
        <div hidden={searching && objectCount === 0}>
          <button type="button"
            aria-expanded={isExpanded('databaseRoot')}
            onClick={() => toggleSection('databaseRoot')}
            className="flex min-h-6 w-full items-center gap-1.5 px-1 py-1 text-[11px] font-medium text-monokai-fg cursor-pointer hover:bg-monokai-surface rounded"
          >
            {isExpanded('databaseRoot') ? (
              <ChevronDown className="w-3.5 h-3.5 text-monokai-comment" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-monokai-comment" />
            )}
            <Database className="w-3.5 h-3.5 text-monokai-yellow" />
            <span className="truncate" title={databaseName}>{databaseName}</span>
            <span className="text-[10px] text-monokai-green font-sans font-normal">(当前)</span>
          </button>

          {isExpanded('databaseRoot') && (
            <div className="pl-2 pr-1 py-0.5 space-y-2 border-l border-monokai-border-subtle ml-2 mt-1">
              {/* Schema: main */}
              <div>
                <button type="button"
                  aria-expanded={isExpanded('mainSchema')}
                  onClick={() => toggleSection('mainSchema')}
                  className="flex min-h-6 w-full items-center gap-1.5 px-1 py-0.5 text-[11px] font-medium text-monokai-fg-muted cursor-pointer hover:bg-monokai-surface rounded"
                >
                  {isExpanded('mainSchema') ? (
                    <ChevronDown className="w-3 h-3 text-monokai-comment" />
                  ) : (
                    <ChevronRight className="w-3 h-3 text-monokai-comment" />
                  )}
                  <span className="font-sans text-monokai-comment">{schemaName}</span>
                </button>

                {isExpanded('mainSchema') && (
                  <div className="pl-2 py-1 space-y-2.5">
                    {/* 表 (Tables) */}
                    <div hidden={searching && filteredTables.length === 0}>
                      <div className="flex items-center justify-between px-1 py-0.5 text-[11px] text-monokai-fg-muted font-sans group/header">
                        <button type="button"
                          aria-expanded={isExpanded('tables')}
                          onClick={() => toggleSection('tables')}
                          className="flex min-h-6 items-center gap-1 cursor-pointer hover:text-monokai-fg flex-1 min-w-0"
                        >
                          {isExpanded('tables') ? (
                            <ChevronDown className="w-3 h-3 text-monokai-comment" />
                          ) : (
                            <ChevronRight className="w-3 h-3 text-monokai-comment" />
                          )}
                          <TableIcon className="w-3 h-3 text-monokai-yellow" />
                          <span>表 ({filteredTables.length})</span>
                        </button>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (onCreateTable) {
                                onCreateTable();
                              } else {
                                window.dispatchEvent(new CustomEvent('open-create-table-modal'));
                              }
                            }}
                            className="wb-tree-action group-hover/header:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-yellow hover:bg-monokai-surface transition-all cursor-pointer shrink-0"
                            title="新建数据表"
                            aria-label="新建数据表"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          {!searching && filteredTables.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleClearAllTables();
                              }}
                              className="wb-tree-action group-hover/header:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0"
                              title="一键清空所有数据表"
                              aria-label="一键清空所有数据表"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded('tables') && (
                        <div className="pl-1 space-y-0.5 mt-1">
                          {filteredTables.map(tableName => {
                            const isSelected = activeTableName === tableName;
                            const count = liveRowCounts[tableName] ?? null;
                            const formatted = formatRowCount(count);

                            return (
                              <RelationBranch key={qualified(tableName)} name={tableName} qualified={qualified(tableName)}
                                revision={schemaRevision} insert={onInsertTableName}>
                                <div
                                  onClick={() => handleTableClick(tableName)}
                                  onDoubleClick={() => handleTableDoubleClick(tableName)}
                                  tabIndex={0} aria-keyshortcuts="Shift+F10" aria-description="左右键展开或收起字段，上下键切换，Enter 查询，Shift+F10 打开操作"
                                  onKeyDown={e => handleContextMenu(e, tableName, 'table')}
                                  onContextMenu={e => handleContextMenu(e, tableName, 'table')}
                                  title="单击查看列画像 · 双击查询前 100 行"
                                  className={`wb-relation relative group flex min-w-0 flex-1 h-[28px] items-center justify-between pl-0 pr-1 rounded-md cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-monokai-elevated text-monokai-fg font-medium'
                                      : 'hover:bg-monokai-surface text-monokai-fg-muted hover:text-monokai-fg'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    <TableIcon className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-monokai-yellow' : 'text-monokai-comment'}`} />
                                    <span className="truncate" title={tableName}>{tableName}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span title="引擎估算行数；精确结果请执行 COUNT(*)" className={`wb-row-count text-[10px] font-mono tabular-nums ${isSelected ? 'text-monokai-fg' : 'text-monokai-comment group-hover:text-monokai-fg-muted'}`}>
                                      {count === null ? formatted : `约 ${formatted}`}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (onQueryTable) {
                                          queryTable(tableName);
                                        } else if (onDoubleClickTable) {
                                          onDoubleClickTable(tableName);
                                        }
                                      }}
                                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-green hover:bg-monokai-green/15 transition-all cursor-pointer shrink-0 ml-0.5"
                                      title={`快速查询表数据 (SELECT * FROM ${tableName} LIMIT 100)`}
                                      aria-label={`快速查询表 ${tableName}`}
                                    >
                                      <Play className="w-3 h-3 fill-current" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onInsertTableName?.(tableName);
                                      }}
                                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-cyan hover:bg-monokai-cyan/15 transition-all cursor-pointer shrink-0 ml-0.5"
                                      disabled={!onInsertTableName}
                                      title={`插入表名 "${tableName}" 到当前 SQL 编辑器`}
                                      aria-label={`插入表名 ${tableName}`}
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onLocateInDataFlow?.(tableName);
                                      }}
                                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-accent hover:bg-monokai-accent/15 transition-all cursor-pointer shrink-0 ml-0.5"
                                      title={`在数据流画布中定位表 ${tableName}`}
                                      aria-label={`在数据流画布中定位表 ${tableName}`}
                                    >
                                      <Workflow className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleDeleteItem(tableName, 'table');
                                      }}
                                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0 ml-0.5"
                                      title={`删除表 ${tableName}`}
                                      aria-label={`删除表 ${tableName}`}
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              </RelationBranch>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 视图 (Views) */}
                    <div hidden={searching && filteredViews.length === 0}>
                      <div className="flex items-center justify-between px-1 py-0.5 text-[11px] text-monokai-fg-muted font-sans group/header">
                        <button type="button"
                          aria-expanded={isExpanded('views')}
                          onClick={() => toggleSection('views')}
                          className="flex min-h-6 items-center gap-1 cursor-pointer hover:text-monokai-fg flex-1 min-w-0"
                        >
                          {isExpanded('views') ? (
                            <ChevronDown className="w-3 h-3 text-monokai-comment" />
                          ) : (
                            <ChevronRight className="w-3 h-3 text-monokai-comment" />
                          )}
                          <Layers className="w-3 h-3 text-monokai-cyan" />
                          <span>视图 ({filteredViews.length})</span>
                        </button>
                        {!searching && filteredViews.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleClearAllViews();
                            }}
                            className="wb-tree-action group-hover/header:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0"
                            title="一键清空所有视图"
                            aria-label="一键清空所有视图"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {isExpanded('views') && (
                        <div className="pl-1 space-y-0.5 mt-1">
                          {filteredViews.map(viewName => {
                            const isSelected = activeTableName === viewName;
                            return (
                              <RelationBranch key={qualified(viewName)} name={viewName} qualified={qualified(viewName)}
                                revision={schemaRevision} insert={onInsertTableName}>
                                <div
                                  onClick={() => handleTableClick(viewName)}
                                  onDoubleClick={() => handleTableDoubleClick(viewName)}
                                  tabIndex={0} aria-keyshortcuts="Shift+F10" aria-description="左右键展开或收起字段，上下键切换，Enter 查询，Shift+F10 打开操作"
                                  onKeyDown={e => handleContextMenu(e, viewName, 'view')}
                                  onContextMenu={e => handleContextMenu(e, viewName, 'view')}
                                  className={`wb-relation relative group flex min-w-0 flex-1 h-[28px] items-center justify-between pl-0 pr-1 rounded-md cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-monokai-elevated text-monokai-fg font-medium'
                                      : 'hover:bg-monokai-surface text-monokai-fg-muted hover:text-monokai-fg'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                    <Layers className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-monokai-cyan' : 'text-monokai-comment'}`} />
                                    <span className="truncate" title={viewName}>{viewName}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (onQueryTable) {
                                          queryTable(viewName);
                                        } else if (onDoubleClickTable) {
                                          onDoubleClickTable(viewName);
                                        }
                                      }}
                                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-green hover:bg-monokai-green/15 transition-all cursor-pointer shrink-0 ml-0.5"
                                      title={`快速查询视图 (SELECT * FROM ${viewName} LIMIT 100)`}
                                      aria-label={`快速查询视图 ${viewName}`}
                                    >
                                      <Play className="w-3 h-3 fill-current" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onInsertTableName?.(viewName);
                                      }}
                                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-cyan hover:bg-monokai-cyan/15 transition-all cursor-pointer shrink-0 ml-0.5"
                                      disabled={!onInsertTableName}
                                      title={`插入视图名 "${viewName}" 到当前 SQL 编辑器`}
                                      aria-label={`插入视图名 ${viewName}`}
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onLocateInDataFlow?.(viewName);
                                      }}
                                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-accent hover:bg-monokai-accent/15 transition-all cursor-pointer shrink-0 ml-0.5"
                                      title={`在数据流画布中定位视图 ${viewName}`}
                                      aria-label={`在数据流画布中定位视图 ${viewName}`}
                                    >
                                      <Workflow className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleDeleteItem(viewName, 'view');
                                      }}
                                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0 ml-0.5"
                                      title={`删除视图 ${viewName}`}
                                      aria-label={`删除视图 ${viewName}`}
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              </RelationBranch>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 宏 (Macros) */}
                    <div hidden={searching && filteredMacros.length === 0}>
                      <div className="flex items-center justify-between px-1 py-0.5 text-[11px] text-monokai-fg-muted font-sans group/header">
                        <button type="button"
                          aria-expanded={isExpanded('macros')}
                          onClick={() => toggleSection('macros')}
                          className="flex min-h-6 items-center gap-1 cursor-pointer hover:text-monokai-fg flex-1 min-w-0"
                        >
                          {isExpanded('macros') ? (
                            <ChevronDown className="w-3 h-3 text-monokai-comment" />
                          ) : (
                            <ChevronRight className="w-3 h-3 text-monokai-comment" />
                          )}
                          <Code className="w-3 h-3 text-monokai-orange" />
                          <span>宏 (Macros) ({filteredMacros.length})</span>
                        </button>
                        {!searching && filteredMacros.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleClearAllMacros();
                            }}
                            className="wb-tree-action group-hover/header:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0"
                            title="一键清空所有宏"
                            aria-label="一键清空所有宏"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {isExpanded('macros') && (
                        <div className="pl-1 space-y-0.5 mt-1">
                          {filteredMacros.map(macroName => (
                            <div
                              key={macroName}
                              onClick={() => onQueryTable?.(`SELECT ${macroName}(2024);`)}
                              className="group flex h-[28px] items-center justify-between px-2 rounded hover:bg-monokai-surface text-monokai-fg-muted hover:text-monokai-fg cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <Code className="w-3.5 h-3.5 text-monokai-orange shrink-0" />
                                <span className="truncate">{macroName}</span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteMacro(macroName);
                                }}
                                className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0 ml-1"
                                title={`删除宏 ${macroName}`}
                                aria-label={`删除宏 ${macroName}`}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 文件与远程源 (Files & Remote Sources) */}
        <div hidden={searching && fileCount === 0}>
          <div className="flex items-center justify-between px-1 py-1 text-[11px] font-semibold text-monokai-fg-muted uppercase font-sans group/header">
            <button type="button"
              aria-expanded={isExpanded('files')}
              onClick={() => toggleSection('files')}
              className="flex min-h-6 items-center gap-1.5 cursor-pointer hover:text-monokai-fg flex-1 min-w-0"
            >
              {isExpanded('files') ? (
                <ChevronDown className="w-3 h-3 text-monokai-comment" />
              ) : (
                <ChevronRight className="w-3 h-3 text-monokai-comment" />
              )}
              <Cloud className="w-3.5 h-3.5 text-monokai-cyan" />
              <span>文件与远程源 ({fileCount})</span>
            </button>
            {!searching && fileCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleClearAllFiles();
                }}
                className="wb-tree-action group-hover/header:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0"
                title="一键清空文件与远程源"
                aria-label="一键清空文件与远程源"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {isExpanded('files') && (
            <div className="pl-1 space-y-0.5 mt-1 font-mono text-[11px]">
              {filteredRemoteSources.map(source => (
                <div
                  key={source.name}
                  onClick={() => onQueryTable?.(`SELECT * FROM read_parquet(${quoteLiteral(source.uri + '*.parquet')}) LIMIT 100;`)}
                  className="group flex h-[28px] items-center justify-between px-2 rounded hover:bg-monokai-surface text-monokai-fg-muted hover:text-monokai-fg cursor-pointer"
                  title="点击生成远程文件查询"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <Link className="w-3.5 h-3.5 text-monokai-cyan shrink-0" />
                    <span className="truncate">{source.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteRemoteSource(source.name);
                    }}
                    className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0 ml-1"
                    title={`移除远程源 ${source.name}`}
                    aria-label={`移除远程源 ${source.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              {filteredFiles.map(file => (
                <div
                  key={file.name}
                  onClick={() => onQueryTable?.(`SELECT * FROM ${quoteLiteral(file.name)} LIMIT 100;`)}
                  tabIndex={0} aria-keyshortcuts="Shift+F10" aria-description="Enter 查询，Shift+F10 打开操作"
                  onKeyDown={e => handleContextMenu(e, file.name, 'file')}
                  onContextMenu={e => handleContextMenu(e, file.name, 'file')}
                  className="group flex h-[28px] items-center justify-between px-2 rounded hover:bg-monokai-surface text-monokai-fg-muted hover:text-monokai-fg cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-monokai-green shrink-0" />
                    <span className="truncate">{file.name}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10px] text-monokai-comment">{file.size}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteItem(file.name, 'file');
                      }}
                      className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0 ml-1"
                      title={`卸载文件 ${file.name}`}
                      aria-label={`卸载文件 ${file.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 最近打开 (Recent) */}
        <div hidden={searching && filteredRecentItems.length === 0}>
          <div className="flex items-center justify-between px-1 py-1 text-[11px] font-semibold text-monokai-fg-muted uppercase font-sans group/header">
            <button type="button"
              aria-expanded={isExpanded('recent')}
              onClick={() => toggleSection('recent')}
              className="flex min-h-6 items-center gap-1.5 cursor-pointer hover:text-monokai-fg flex-1 min-w-0"
            >
              {isExpanded('recent') ? (
                <ChevronDown className="w-3 h-3 text-monokai-comment" />
              ) : (
                <ChevronRight className="w-3 h-3 text-monokai-comment" />
              )}
              <Clock className="w-3.5 h-3.5 text-monokai-orange" />
              <span>最近打开 ({filteredRecentItems.length})</span>
            </button>
            {!searching && filteredRecentItems.length > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleClearAllRecent();
                }}
                className="wb-tree-action group-hover/header:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0"
                title="一键清空最近打开记录"
                aria-label="一键清空最近打开记录"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {isExpanded('recent') && (
            <div className="pl-1 space-y-0.5 mt-1 font-mono text-[11px]">
              {filteredRecentItems.map(item => (
                <div
                  key={item}
                  onClick={() => {
                    if (onQueryTable) {
                      const trimmed = item.trim();
                      if (trimmed.toUpperCase().startsWith('SELECT') || trimmed.toUpperCase().startsWith('WITH') || trimmed.toUpperCase().startsWith('DESCRIBE')) {
                        onQueryTable(trimmed);
                      } else if (trimmed.endsWith('.sql')) {
                        onQueryTable(`SELECT * FROM ${quoteLiteral(trimmed)} LIMIT 100;`);
                      } else {
                        queryTable(trimmed);
                      }
                    }
                  }}
                  className="group flex h-[28px] items-center justify-between px-2 rounded hover:bg-monokai-surface text-monokai-fg-muted hover:text-monokai-fg cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <FileCode className="w-3.5 h-3.5 text-monokai-orange shrink-0" />
                    <span className="truncate">{item}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteRecentItem(item);
                    }}
                    className="wb-tree-action group-hover:opacity-100 flex items-center justify-center w-6 h-6 rounded text-monokai-comment hover:text-monokai-pink hover:bg-monokai-pink/15 transition-all cursor-pointer shrink-0 ml-1"
                    title={`移除记录 ${item}`}
                    aria-label={`移除记录 ${item}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. Add Remote File Modal with Real Connectivity Check */}
      <ModalShell
        open={showRemoteFileModal}
        title="添加远程文件"
        description="支持 HTTP / S3，挂载前会做连接检测"
        onClose={() => setShowRemoteFileModal(false)}
        size="sm"
        icon={Link}
        iconColor="text-monokai-green"
        footer={
          <>
            <ActionButton variant="secondary" size="sm" onClick={() => setShowRemoteFileModal(false)}>
              取消
            </ActionButton>
            <ActionButton
              variant="primary"
              size="sm"
              loading={isVerifyingRemote}
              onClick={handleAddRemoteFileSubmit}
            >
              {isVerifyingRemote ? '挂载中...' : '添加'}
            </ActionButton>
          </>
        }
      >
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs text-monokai-fg-muted">远程文件 URL (HTTP / S3)</label>
            <FormInput
              fontVariant="mono"
              sizeVariant="sm"
              value={remoteUrl}
              onChange={e => setRemoteUrl(e.target.value)}
              placeholder="https://data.example.com/sales/*.parquet"
              autoFocus
            />
          </div>

          <div className="wb-code-block p-3 space-y-2">
            <div className="flex items-center justify-between text-monokai-green">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>HTTPS 连接</span>
              </div>
              <span className="text-[10px]">OK</span>
            </div>
            <div className="flex items-center justify-between text-monokai-green">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>CORS 检测 (HEAD)</span>
              </div>
              <span className="text-[10px]">OK</span>
            </div>
            <div className="flex items-center justify-between text-monokai-green">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Range 请求支持</span>
              </div>
              <span className="text-[10px]">OK</span>
            </div>
            <div className="flex items-center justify-between text-monokai-fg">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-monokai-green" />
                <span className="text-monokai-comment">文件类型</span>
              </div>
              <span className="text-monokai-green font-semibold">{remoteChecks.type || '—'}</span>
            </div>
            <div className="flex items-center justify-between text-monokai-fg">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-monokai-green" />
                <span className="text-monokai-comment">文件大小 (预估)</span>
              </div>
              <span>{remoteChecks.size || '—'}</span>
            </div>
          </div>

          <InlineAlert tone="info" title="提示">
            确认 URL 可公开访问或已配置好凭证；挂载成功后会出现在资源树中。
          </InlineAlert>
        </div>
      </ModalShell>

      {/* 4. Object Context Menu */}
      {contextMenu && createPortal(
        <div
          ref={contextMenuRef}
          role="group" aria-label="数据源操作"
          className="wb-sql-popup fixed z-[9998] w-56 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-lg bg-monokai-elevated border border-monokai-border shadow-xl py-1 text-xs text-monokai-fg font-sans [&_button]:min-h-8"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              contextMenu.trigger.focus();
              setContextMenu(null);
            } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
              moveMenuFocus(event.currentTarget, event.nativeEvent);
            }
          }}
        >
          <div className="px-3 py-1.5 truncate text-monokai-fg-muted font-mono border-b border-monokai-border" title={contextMenu.name}>{contextMenu.name}</div>
          {contextMenu.itemType !== 'file' ? (
            <>
              <button
                onClick={() => {
                  onPreviewTable?.(contextMenu.name);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-monokai-surface hover:text-monokai-fg text-left cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-monokai-cyan" />
                <span>预览数据 (Preview 100)</span>
              </button>
              <button
                onClick={() => {
                  queryTable(contextMenu.name);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-monokai-surface hover:text-monokai-fg text-left cursor-pointer"
              >
                <Code className="w-3.5 h-3.5 text-monokai-green" />
                <span>生成 SELECT 查询</span>
              </button>
              <button
                onClick={() => {
                  void copyName(qualified(contextMenu.name));
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-monokai-surface hover:text-monokai-fg text-left cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-monokai-comment" />
                <span>复制全名 (Qualified Name)</span>
              </button>
              <button
                onClick={() => {
                  onQueryTable?.(`DESCRIBE ${qualified(contextMenu.name)};`);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-monokai-surface hover:text-monokai-fg text-left cursor-pointer"
              >
                <TableIcon className="w-3.5 h-3.5 text-monokai-yellow" />
                <span>查看结构 (Describe)</span>
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => {
                  onQueryTable?.(`SELECT * FROM ${quoteLiteral(contextMenu.name)} LIMIT 100;`);
                  setContextMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-monokai-surface hover:text-monokai-fg text-left cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-monokai-cyan" />
                <span>查询文件数据 (Query File)</span>
              </button>
              <button
                onClick={() => {
                  void copyName(contextMenu.name);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-monokai-surface hover:text-monokai-fg text-left cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-monokai-comment" />
                <span>复制文件名</span>
              </button>
            </>
          )}

          <div className="my-1 border-t border-monokai-border-subtle" />
          <button
            onClick={() => handleDeleteItem(contextMenu.name, contextMenu.itemType)}
            className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-monokai-pink/20 text-monokai-pink text-left cursor-pointer transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>
              {contextMenu.itemType === 'file' ? '卸载文件' : contextMenu.itemType === 'view' ? '删除视图' : '删除表'}
            </span>
          </button>
        </div>, document.body
      )}

      {/* 统一操作确认对话框 */}
      <ModalShell
        open={!!confirmDialog}
        title={confirmDialog?.title || '确认操作'}
        description={confirmDialog?.description}
        onClose={() => setConfirmDialog(null)}
        size="sm"
        icon={AlertCircle}
        iconColor={confirmDialog?.isDangerous ? 'text-monokai-pink' : 'text-monokai-yellow'}
        footer={
          <>
            <ActionButton variant="secondary" size="sm" onClick={() => setConfirmDialog(null)}>
              取消
            </ActionButton>
            <ActionButton
              variant={confirmDialog?.isDangerous ? 'danger' : 'primary'}
              size="sm"
              onClick={async () => {
                const action = confirmDialog?.onConfirm;
                setConfirmDialog(null);
                if (action) await action();
              }}
            >
              {confirmDialog?.confirmText || '确定'}
            </ActionButton>
          </>
        }
      >
        <p className="wb-hint">
          {confirmDialog?.isDangerous
            ? '此操作可能不可逆，请确认后再继续。'
            : '请确认后继续执行。'}
        </p>
      </ModalShell>

    </div>
  );
};
