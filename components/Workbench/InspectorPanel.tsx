import React, { useState, useMemo } from 'react';
import {
  X,
  PanelRightClose,
  ChevronDown,
  Filter,
  Layers,
  ArrowDownWideNarrow,
  Copy,
  Columns2,
  Eye,
  Activity,
  BarChart3,
  List,
  Sparkles,
  Check,
  Zap,
  Code,
  ArrowRight,
  FileText,
  Info,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react';
import type { QueryResult, ColumnInfo, ObjectRef } from '../../types';
import type { ColumnAiProfile } from '../../types/ai';
import { inspectorText, summarizeInspectorColumn } from '../../services/workbench/inspectorStats';
import { EmptyState, ActionButton } from '../ui/Workbench';
import { toastService } from '../../services/toastService';

export interface TableProfileData {
  tableName: string;
  rowCount?: number;
  schema?: ColumnInfo[];
  ddl?: string;
  sql?: string;
  sampleRows?: any[];
  objectRef?: ObjectRef | null;
}

export interface InspectorPanelProps {
  mode?: 'query_result' | 'table_profile';
  objectRef?: ObjectRef | null;
  currentTable?: string;
  queryResult?: QueryResult | null;
  tableProfile?: TableProfileData | null;
  selectedColumn?: string | null;
  // T-07: AI 列画像跨面板协同
  columnAiProfile?: ColumnAiProfile | null;
  isProfilingColumn?: boolean;
  columnProfileError?: string | null;
  onRerunColumnProfile?: () => void;
  onSelectColumn?: (colName: string) => void;
  onPreviewTable?: (name: string) => void;
  onQueryTable?: (name: string) => void;
  onApplyFilter?: (columnName: string, op: string, value: any) => void;
  onGroupByColumn?: (columnName: string) => void;
  onSortColumn?: (columnName: string, direction: 'ASC' | 'DESC') => void;
  onProfileColumn?: (columnName: string) => void;
  actionUnavailable?: string;
  onAddToSelect?: (columnName: string) => void;
  onSwitchToAi?: (tab: 'explain' | 'analyze') => void;
  onClosePanel?: () => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  queryResult,
  tableProfile,
  selectedColumn = '',
  columnAiProfile,
  isProfilingColumn,
  columnProfileError,
  onRerunColumnProfile,
  onSelectColumn,
  onApplyFilter,
  onGroupByColumn,
  onSortColumn,
  onAddToSelect,
  onProfileColumn,
  actionUnavailable,
  onSwitchToAi,
  onClosePanel,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'distribution' | 'stats' | 'samples'>('overview');
  const [showColumnDropdown, setShowColumnDropdown] = useState<boolean>(false);
  const columnTrigger = React.useRef<HTMLButtonElement>(null);
  const [page, setPage] = useState(0);
  React.useEffect(() => {
    setPage(0);
  }, [selectedColumn, queryResult?.resultId]);

  // Active dataset
  const rows = useMemo(() => {
    if (queryResult?.rows && Array.isArray(queryResult.rows)) {
      return queryResult.rows;
    }
    if (tableProfile?.sampleRows && Array.isArray(tableProfile.sampleRows)) {
      return tableProfile.sampleRows;
    }
    return [];
  }, [queryResult, tableProfile]);

  const columns = useMemo(() => {
    if (queryResult?.columns && queryResult.columns.length > 0) {
      return queryResult.columns;
    }
    if (tableProfile?.schema && tableProfile.schema.length > 0) {
      return tableProfile.schema.map(c => c.name);
    }
    if (rows.length > 0) {
      return Object.keys(rows[0]);
    }
    return [];
  }, [queryResult, tableProfile, rows]);

  // Current active column
  const currentColumn = selectedColumn && columns.includes(selectedColumn) ? selectedColumn : (columns[0] || '');

  const columnType = (column: string) => queryResult
    ? queryResult.columnTypeMap?.[column] || queryResult.columnTypes?.[columns.indexOf(column)]
    : tableProfile?.schema?.find(s => s.name === column)?.type;
  const declaredType = columnType(currentColumn);
  const stats = useMemo(() => summarizeInspectorColumn(rows, currentColumn, declaredType),
    [rows, currentColumn, declaredType]);

  const isExplainColumn = useMemo(() => {
    const sample = String(rows[0]?.[currentColumn] ?? '');
    return (queryResult?.isExplain === true && currentColumn === 'explain_value') ||
      (sample.includes('┌─') && sample.includes('│') && sample.includes('└─'));
  }, [currentColumn, rows, queryResult?.isExplain]);

  const isMultilineText = useMemo(() => {
    const sampleVal = String(rows[0]?.[currentColumn] ?? '');
    return sampleVal.includes('\n');
  }, [currentColumn, rows]);

  // Multiline & plan structural metrics
  const multilineMetrics = useMemo(() => {
    const rawText = String(rows[0]?.[currentColumn] ?? '');
    const lines = rawText.split('\n').filter(l => l.trim().length > 0);
    const lineLengths = lines.map(l => l.length);
    const maxLineLen = lineLengths.length > 0 ? Math.max(...lineLengths) : 0;
    const avgLineLen = lineLengths.length > 0 ? Math.round(lineLengths.reduce((a, b) => a + b, 0) / lineLengths.length) : 0;
    const detectedFormat = isExplainColumn ? 'DuckDB ASCII Tree' : (rawText.startsWith('{') ? 'JSON' : '多行纯文本 (Text)');

    return {
      lineCount: lines.length,
      charCount: rawText.length,
      maxLineLen,
      avgLineLen,
      detectedFormat,
      rawText,
    };
  }, [rows, currentColumn, isExplainColumn]);

  // Extract operator frequencies if this is an execution plan
  const operatorDistribution = useMemo(() => {
    if (!isExplainColumn) return [];
    const rawText = multilineMetrics.rawText;
    const operatorRegex = /\b(PROJECTION|FILTER|HASH_JOIN|SEQ_SCAN|INDEX_SCAN|AGGREGATE|ORDER_BY|LIMIT|CHUNK_SCAN|COLUMN_DATA_SCAN|CROSS_PRODUCT|WINDOW|UNION|TOP_N)\b/g;
    const matches = rawText.match(operatorRegex) || [];
    const opFreq: Record<string, number> = {};
    for (const op of matches) {
      opFreq[op] = (opFreq[op] || 0) + 1;
    }
    const total = matches.length || 1;
    return Object.entries(opFreq)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({
        name,
        count,
        pct: ((count / total) * 100).toFixed(1),
      }));
  }, [isExplainColumn, multilineMetrics.rawText]);

  const handleSwitchToExplainTab = () => {
    // Jump to result-area physical plan viz — not the AI "语义解释" panel
    window.dispatchEvent(new CustomEvent('duckdb_switch_subtab', { detail: { subTab: 'explain' } }));
    toastService.info('已切换到执行计划可视化');
  };

  const displayedTopValues = stats.topValues.slice(0, 5);
  const pageSize = 50;
  const pages = Math.ceil(stats.topValues.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pages - 1));

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toastService.success('已复制' + label);
    } catch {
      toastService.error('复制失败，请检查剪贴板权限');
    }
  };

  if (columns.length === 0) {
    return (
      <div className="flex h-full w-full flex-col bg-monokai-sidebar border-l border-monokai-border select-none text-monokai-fg font-sans">
        <div className="wb-panel-header">
          <span className="wb-panel-title">数据探查</span>
          {onClosePanel && (
            <button
              onClick={onClosePanel}
              className="p-1 rounded hover:bg-monokai-elevated hover:text-monokai-fg transition-colors cursor-pointer"
              title="隐藏右侧边栏"
              aria-label="隐藏右侧边栏"
            >
              <PanelRightClose className="w-3.5 h-3.5 text-monokai-comment hover:text-monokai-fg" />
            </button>
          )}
        </div>
        <div className="flex-1 p-4 overflow-y-auto custom-scrollbar">
          <EmptyState
            icon={Info}
            title="暂无活动列统计"
            description="执行 SQL 查询或在左侧资源树中选择数据表后，在此实时查看列数据分布画像与分位数。"
            className="min-h-48 border border-monokai-border/50"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col bg-monokai-sidebar border-l border-monokai-border select-none text-monokai-fg font-sans">
      {/* 1. Header: Column Identifier + Actions */}
      <div className="wb-panel-header">
        <div className="flex items-center gap-2 min-w-0">
          <span className="wb-panel-title truncate" title={currentColumn}>
            {currentColumn}
          </span>
          <span className="max-w-[50%] truncate text-[11px] font-mono text-monokai-comment" title={stats.type}>
            {stats.type}
          </span>
        </div>

        <div className="flex items-center gap-1 text-monokai-comment">
          <div className="relative" data-overlay-escape={showColumnDropdown ? "local" : undefined}
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) setShowColumnDropdown(false);
            }}
            onKeyDown={event => {
              if (showColumnDropdown && event.key === 'Escape') {
                event.stopPropagation();
                setShowColumnDropdown(false);
                columnTrigger.current?.focus();
              }
            }}>
            <button
              ref={columnTrigger}
              aria-expanded={showColumnDropdown}
              onClick={() => setShowColumnDropdown(prev => !prev)}
              className="p-1 rounded hover:bg-monokai-elevated hover:text-monokai-fg transition-colors cursor-pointer"
              title="切换列"
            >
              <ChevronDown className={showColumnDropdown ? 'w-3.5 h-3.5 rotate-180' : 'w-3.5 h-3.5'} />
            </button>

            {showColumnDropdown && (
              <div className="absolute right-0 top-7 z-50 w-60 rounded-md bg-monokai-elevated border border-monokai-border shadow-2xl py-1 text-xs font-mono max-h-56 overflow-y-auto custom-scrollbar">
                {columns.map(col => (
                  <button
                    key={col}
                    title={col}
                    aria-current={col === currentColumn ? 'true' : undefined}
                    onClick={() => {
                      setShowColumnDropdown(false);
                      columnTrigger.current?.focus();
                      onSelectColumn?.(col);
                    }}
                    className={`flex w-full items-center justify-between px-3 py-1.5 hover:bg-monokai-surface text-left cursor-pointer ${
                      col === currentColumn ? 'text-monokai-cyan bg-monokai-surface font-semibold' : 'text-monokai-fg-muted'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0 mr-2">
                      <Check size={14} aria-hidden="true" className={col === currentColumn ? 'shrink-0' : 'invisible shrink-0'} />
                      <span className="truncate">{col}</span>
                    </span>
                    <span className="max-w-[45%] truncate text-[10px] text-monokai-comment uppercase">
                      {columnType(col) || 'VARCHAR'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {onClosePanel && (
            <button
              onClick={onClosePanel}
              className="p-1 rounded hover:bg-monokai-elevated hover:text-monokai-fg transition-colors cursor-pointer"
              title="隐藏右侧边栏"
              aria-label="隐藏右侧边栏"
            >
              <PanelRightClose className="w-3.5 h-3.5 text-monokai-comment hover:text-monokai-fg" />
            </button>
          )}
        </div>
      </div>

      {/* 2. Subtabs: [概览] [分布] [统计] [样例] */}
      <div className="flex h-8 shrink-0 items-center border-b border-monokai-border bg-monokai-sidebar px-3 gap-1.5 text-xs font-sans">
        {[
          { id: 'overview', label: '概览' },
          { id: 'distribution', label: '分布' },
          { id: 'stats', label: '统计' },
          { id: 'samples', label: '样例' },
        ].map(tab => (
          <button
            key={tab.id}
            aria-pressed={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            className={`h-6 px-2.5 rounded-md transition-all text-xs font-medium cursor-pointer ${
              activeTab === tab.id
                ? 'bg-monokai-surface text-monokai-fg font-semibold border border-monokai-border shadow-xs'
                : 'text-monokai-comment hover:text-monokai-fg hover:bg-monokai-surface/50 border border-transparent'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 4. Main Scrollable Inspector Body */}
      <div key={activeTab} className="flex-1 overflow-y-auto p-3 space-y-4 font-sans text-xs custom-scrollbar">
        {activeTab === 'overview' && (
          <>
            {/* Metric Stats Grid */}
            {isExplainColumn || isMultilineText ? (
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="p-2 rounded bg-monokai-elevated border border-monokai-border-subtle flex flex-col justify-between" title={`总行数: ${multilineMetrics.lineCount}`}>
                  <span className="text-monokai-comment font-sans text-[10px]">总行数</span>
                  <span className="text-monokai-fg font-medium text-xs truncate mt-0.5">{multilineMetrics.lineCount} 行</span>
                </div>

                <div className="p-2 rounded bg-monokai-elevated border border-monokai-border-subtle flex flex-col justify-between" title={`字符总数: ${multilineMetrics.charCount}`}>
                  <span className="text-monokai-comment font-sans text-[10px]">字符总数</span>
                  <span className="text-monokai-fg font-medium text-xs truncate mt-0.5">{multilineMetrics.charCount.toLocaleString()} 字符</span>
                </div>

                <div className="p-2 rounded bg-monokai-elevated border border-monokai-border-subtle flex flex-col justify-between" title={`最大行宽: ${multilineMetrics.maxLineLen}`}>
                  <span className="text-monokai-comment font-sans text-[10px]">最大行宽</span>
                  <span className="text-monokai-fg font-medium text-xs truncate mt-0.5">{multilineMetrics.maxLineLen} 字符</span>
                </div>

                <div className="p-2 rounded bg-monokai-elevated border border-monokai-border-subtle flex flex-col justify-between" title={`平均行宽: ${multilineMetrics.avgLineLen}`}>
                  <span className="text-monokai-comment font-sans text-[10px]">平均行宽</span>
                  <span className="text-monokai-fg font-medium text-xs truncate mt-0.5">{multilineMetrics.avgLineLen} 字符</span>
                </div>

                <div className="p-2 rounded bg-monokai-elevated border border-monokai-border-subtle flex flex-col justify-between" title={`算子节点: ${operatorDistribution.length}`}>
                  <span className="text-monokai-comment font-sans text-[10px]">算子节点类型</span>
                  <span className="text-monokai-yellow font-medium text-xs truncate mt-0.5">
                    {operatorDistribution.length} 类算子
                  </span>
                </div>

                <div className="p-2 rounded bg-monokai-elevated border border-monokai-border-subtle flex flex-col justify-between" title={`推断格式: ${multilineMetrics.detectedFormat}`}>
                  <span className="text-monokai-comment font-sans text-[10px]">推断结构</span>
                  <span className="text-monokai-cyan font-medium text-xs truncate mt-0.5">
                    {multilineMetrics.detectedFormat}
                  </span>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                {[
                  ...(stats.isNumeric ? [
                    ['最小值', stats.min], ['最大值', stats.max], ['平均值', stats.avg], ['中位数', stats.median],
                  ] : [
                    ['最高频值', stats.topValues[0]?.value ?? '—'], ['非空行数', String(rows.length - stats.nullCount)],
                  ]),
                  [`空值数（${stats.nullRate}）`, String(stats.nullCount)],
                  ['非空唯一值', String(stats.distinctCount)],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0 p-2 rounded bg-monokai-elevated border border-monokai-border-subtle" title={label + ' ' + value}>
                    <div className="text-monokai-comment font-sans text-[11px]">{label}</div>
                    <div className="text-monokai-fg font-medium text-xs truncate mt-0.5 tabular-nums">{value}</div>
                  </div>
                ))}
              </div>
            )}

            {/* If EXPLAIN column, show dedicated Quick Link Card */}
            {isExplainColumn && (
              <div className="rounded-lg border border-monokai-border bg-monokai-surface p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-monokai-fg">
                    <Activity className="w-4 h-4 text-monokai-yellow" />
                    <span>检测到 DuckDB 物理执行计划</span>
                  </div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-monokai-elevated border border-monokai-border text-monokai-yellow font-bold">
                    CBO Plan
                  </span>
                </div>
                <p className="text-[11px] text-monokai-fg-muted leading-relaxed">
                  当前列存储了 DuckDB 优化器生成的 ASCII 树状图。在「执行计划」视图中可查看算子拓扑、下推剪裁比率及调优建议。
                </p>
                <ActionButton
                  variant="primary"
                  size="sm"
                  icon={ArrowRight}
                  iconPosition="right"
                  className="w-full"
                  onClick={handleSwitchToExplainTab}
                >
                  切换至执行计划可视化拓扑图
                </ActionButton>
              </div>
            )}

            {!isExplainColumn && stats.histogramBars.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-monokai-fg">{stats.isNumeric ? '连续型分布 (Distribution)' : '高频值分布'}</span>
                  <span className="text-monokai-comment font-mono">{rows.length - stats.nullCount} 个非空值</span>
                </div>
                <div className="rounded-lg border border-monokai-border bg-monokai-elevated p-3 space-y-2">
                  <div role="img" aria-label={stats.histogramLabels.join('，')} className="flex items-end justify-between gap-1 h-16">
                    {stats.histogramBars.map((height, idx) => (
                      <div key={idx} className="flex-1 max-w-10 bg-monokai-green rounded-t-sm"
                        style={{ height: height + '%' }} title={stats.histogramLabels[idx]} />
                    ))}
                  </div>
                  {stats.isNumeric && <div className="flex gap-2 justify-between text-[11px] font-mono text-monokai-comment">
                    {stats.ticks.map(tick => <span key={tick} title={tick} className="truncate">{tick}</span>)}
                  </div>}
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-monokai-comment">{queryResult ? '已加载结果' : '表样本'} · {rows.length.toLocaleString()} 行</span>
              <button onClick={() => onProfileColumn?.(currentColumn)} disabled={!onProfileColumn || !!actionUnavailable}
                title="在新查询中重新执行并汇总此列"
                className="inline-flex items-center gap-1.5 px-2 min-h-7 rounded border border-monokai-border hover:text-monokai-cyan disabled:opacity-50">
                <BarChart3 size={14} aria-hidden />运行列汇总
              </button>
            </div>
            {actionUnavailable && <p role="status" className="text-xs text-monokai-yellow">{actionUnavailable}</p>}

            {/* 常用操作 (Quick Action Buttons matching mockup) */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-monokai-fg">常用操作</div>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(max(104px,30%),1fr))] gap-1.5 font-sans [&_button:disabled]:opacity-50">
                <button
                  onClick={() => setActiveTab('distribution')} disabled={isExplainColumn || !onApplyFilter || !!actionUnavailable}
                  className="h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs text-monokai-fg hover:text-monokai-cyan flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  title="筛选此列"
                >
                  <Filter className="w-3.5 h-3.5 text-monokai-cyan" />
                  <span>筛选此列</span>
                </button>

                <button
                  onClick={() => onGroupByColumn?.(currentColumn)} disabled={!onGroupByColumn || !!actionUnavailable}
                  className="h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs text-monokai-fg hover:text-monokai-green flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  title="按此列分组"
                >
                  <Layers className="w-3.5 h-3.5 text-monokai-green" />
                  <span>按此列分组</span>
                </button>

                <button
                  onClick={() => onSortColumn?.(currentColumn, 'DESC')} disabled={!onSortColumn || !!actionUnavailable}
                  className="h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs text-monokai-fg hover:text-monokai-yellow flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  title="排序 (降序)"
                >
                  <ArrowDownWideNarrow className="w-3.5 h-3.5 text-monokai-yellow" />
                  <span>排序 (降序)</span>
                </button>

                <button
                  onClick={() => copyText(currentColumn, '列名')}
                  className="h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs text-monokai-fg flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  title="复制列名"
                >
                  <Copy className="w-3.5 h-3.5 text-monokai-comment" />
                  <span>复制列名</span>
                </button>

                <button
                  onClick={() => onAddToSelect?.(currentColumn)} disabled={!onAddToSelect || !!actionUnavailable}
                  className="h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs text-monokai-fg hover:text-monokai-cyan flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  title="在新查询中仅查询此列"
                >
                  <Columns2 className="w-3.5 h-3.5 text-monokai-cyan" />
                  <span>仅查此列</span>
                </button>

                <button
                  onClick={() => setActiveTab('distribution')}
                  className="h-7 px-2 rounded-md bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-xs text-monokai-fg hover:text-monokai-cyan flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  title="查看唯一值"
                >
                  <Eye className="w-3.5 h-3.5 text-monokai-cyan" />
                  <span>查看唯一值</span>
                </button>
              </div>
            </div>

            {/* T-07: AI 解读子卡 — 嵌入在列画像概览页，与统计指标并排 */}
            {/* ── 1) 加载中态 ─────────────────────────────────────── */}
            {isProfilingColumn && (
              <div className="rounded-lg border border-monokai-cyan/40 bg-monokai-cyan/5 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-monokai-cyan text-[11px] font-semibold">
                    <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                    <span>AI 解读生成中…</span>
                  </div>
                  <div className="w-4 h-4 border-2 border-monokai-cyan border-t-transparent rounded-full animate-spin" />
                </div>
                <p className="text-[11px] text-monokai-comment">
                  AI 正在分析列 "{selectedColumn}" 的业务语义与数据质量…
                </p>
              </div>
            )}

            {/* ── 2) 错误态 ─────────────────────────────────────── */}
            {columnProfileError && !isProfilingColumn && (
              <div className="rounded-lg border border-monokai-pink/40 bg-monokai-pink/5 p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 text-monokai-pink text-[11px] font-semibold">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>AI 解读生成失败</span>
                </div>
                <p className="text-[11px] text-monokai-fg-muted font-mono leading-relaxed">
                  {columnProfileError}
                </p>
                {onRerunColumnProfile && (
                  <button
                    onClick={onRerunColumnProfile}
                    className="h-6 px-2.5 rounded-md bg-monokai-elevated hover:bg-monokai-surface border border-monokai-border text-monokai-fg text-xs font-medium cursor-pointer transition-colors flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>重新生成</span>
                  </button>
                )}
              </div>
            )}

            {/* ── 3) AI 解读内容（成功态） ────────────────────────── */}
            {columnAiProfile && !isProfilingColumn && (
              <div className="rounded-lg border border-monokai-cyan/40 bg-monokai-cyan/5 p-3 space-y-3">
                {/* 子卡头部：标题 + 重跑按钮 */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-monokai-cyan text-[11px] font-semibold">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>AI 列解读</span>
                    {/* 语义类型徽章 */}
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                      columnAiProfile.semanticType === 'identifier' ? 'bg-monokai-yellow/15 border-monokai-yellow/40 text-monokai-yellow' :
                      columnAiProfile.semanticType === 'measure' ? 'bg-monokai-green/15 border-monokai-green/40 text-monokai-green' :
                      columnAiProfile.semanticType === 'time' ? 'bg-monokai-cyan/15 border-monokai-cyan/40 text-monokai-cyan' :
                      columnAiProfile.semanticType === 'dimension' ? 'bg-monokai-purple/15 border-monokai-purple/40 text-monokai-purple' :
                      columnAiProfile.semanticType === 'flag' ? 'bg-monokai-pink/15 border-monokai-pink/40 text-monokai-pink' :
                      'bg-monokai-surface border-monokai-border text-monokai-comment'
                    }`}>
                      {columnAiProfile.semanticType}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {onRerunColumnProfile && (
                      <button
                        onClick={onRerunColumnProfile}
                        className="p-1 rounded hover:bg-monokai-elevated text-monokai-comment hover:text-monokai-fg cursor-pointer transition-colors"
                        title="重新生成 AI 解读"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      onClick={() => {
                        void copyText(
                          `${columnAiProfile.columnName}: ${columnAiProfile.businessMeaning}\n语义类型: ${columnAiProfile.semanticType}\n${columnAiProfile.usageHints.map(h => `• ${h}`).join('\n')}`,
                          'AI 解读内容'
                        );
                      }}
                      className="p-1 rounded hover:bg-monokai-elevated text-monokai-comment hover:text-monokai-fg cursor-pointer transition-colors"
                      title="复制解读"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* 业务含义 */}
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold text-monokai-fg font-sans">业务含义</div>
                  <p className="text-[11px] text-monokai-fg-muted leading-relaxed font-sans">
                    {columnAiProfile.businessMeaning}
                  </p>
                </div>

                {/* 典型 SQL 用法 */}
                {columnAiProfile.usageHints && columnAiProfile.usageHints.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-semibold text-monokai-fg font-sans">典型 SQL 用法</div>
                    <div className="space-y-0.5 text-[11px] font-mono">
                      {columnAiProfile.usageHints.map((hint, idx) => (
                        <div key={idx} className="flex items-start gap-1.5">
                          <span className="text-monokai-cyan shrink-0">•</span>
                          <span className="text-monokai-fg-muted leading-tight">{hint}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 数据质量风险 */}
                {columnAiProfile.qualityRisks && columnAiProfile.qualityRisks.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1 text-[10px] font-semibold text-monokai-fg font-sans">
                      <AlertTriangle className="w-3 h-3 text-monokai-yellow" />
                      <span>数据质量风险 ({columnAiProfile.qualityRisks.length})</span>
                    </div>
                    {columnAiProfile.qualityRisks.map((risk, idx) => (
                      <div key={idx} className="p-2 rounded bg-monokai-elevated border border-monokai-border space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-monokai-fg text-[11px]">{risk.title}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                            risk.severity === 'HIGH' ? 'bg-monokai-pink/15 border-monokai-pink/40 text-monokai-pink' :
                            risk.severity === 'MEDIUM' ? 'bg-monokai-yellow/15 border-monokai-yellow/40 text-monokai-yellow' :
                            'bg-monokai-green/15 border-monokai-green/40 text-monokai-green'
                          }`}>
                            {risk.severity}
                          </span>
                        </div>
                        <p className="text-[10px] text-monokai-fg-muted font-sans leading-relaxed">{risk.detail}</p>
                      </div>
                    ))}
                  </div>
                )}

                {/* 建议下一步 */}
                {columnAiProfile.suggestedActions && columnAiProfile.suggestedActions.length > 0 && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1 text-[10px] font-semibold text-monokai-fg font-sans">
                      <CheckCircle2 className="w-3 h-3 text-monokai-green" />
                      <span>建议下一步</span>
                    </div>
                    <div className="space-y-0.5 text-[11px] font-sans">
                      {columnAiProfile.suggestedActions.map((action, idx) => (
                        <div key={idx} className="flex items-start gap-1.5">
                          <span className="text-monokai-green font-mono shrink-0">{idx + 1}.</span>
                          <span className="text-monokai-fg-muted leading-tight">{action}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Top Values list */}
            <div className="space-y-2 pt-1 border-t border-monokai-border-subtle">
              <div className="flex items-center justify-between text-xs font-semibold text-monokai-fg">
                <span>高频值</span>
                <span className="text-[10px] text-monokai-comment font-mono">{stats.distinctCount} 个唯一值</span>
              </div>

              <div className="rounded-lg border border-monokai-border bg-monokai-elevated overflow-hidden">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="bg-monokai-surface text-monokai-comment border-b border-monokai-border-subtle">
                    <tr>
                      <th className="px-2.5 py-1.5 font-sans font-normal text-left">值 (Value)</th>
                      <th className="px-2.5 py-1.5 font-sans font-normal text-right">频次 (Count)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-monokai-border-subtle">
                    {displayedTopValues.map((item, idx) => (
                      <tr key={idx} className="hover:bg-monokai-surface">
                        <td className="px-2.5 py-1 text-monokai-fg truncate max-w-[120px]" title={item.value}>
                          {item.value}
                        </td>
                        <td className="px-2.5 py-1 text-right text-monokai-fg-muted">
                          <span>{item.count.toLocaleString()}</span>
                          <span className="text-monokai-comment text-[10px] ml-1">({item.pct}%)</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {stats.topValues.length > 5 && (
                <button
                  onClick={() => setActiveTab('distribution')}
                  className="flex items-center gap-1 text-xs text-monokai-cyan hover:underline cursor-pointer pt-0.5"
                >
                  <ChevronDown className="w-3 h-3" />
                  <span>查看全部 {stats.topValues.length} 个值</span>
                </button>
              )}
            </div>
          </>
        )}

        {/* Tab: 分布 (Distribution) */}
        {activeTab === 'distribution' && (
          <div className="space-y-3 font-mono text-xs">
            {isExplainColumn ? (
              <div className="p-3 rounded-lg bg-monokai-elevated border border-monokai-border space-y-3">
                <div className="flex justify-between font-sans text-monokai-fg font-semibold">
                  <span>执行算子频次分布</span>
                  <span className="text-monokai-comment font-mono text-[11px]">{operatorDistribution.length} 种物理算子</span>
                </div>
                <div className="space-y-2.5 pt-1">
                  {operatorDistribution.map((item, i) => (
                    <div key={i} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-monokai-fg font-semibold">{item.name}</span>
                        <span className="text-monokai-yellow font-mono">{item.count} 次 ({item.pct}%)</span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-monokai-surface overflow-hidden">
                        <div
                          className="h-full bg-monokai-yellow rounded-full"
                          style={{ width: `${parseFloat(item.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  onClick={handleSwitchToExplainTab}
                  className="w-full mt-2 py-1.5 px-2 rounded bg-monokai-surface hover:bg-monokai-elevated border border-monokai-border text-monokai-yellow text-xs font-sans font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <span>在执行计划中查看完整拓扑</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <div className="p-2.5 rounded-lg bg-monokai-elevated border border-monokai-border space-y-2">
                <div className="flex justify-between font-sans text-monokai-fg font-semibold">
                  <span>高频值分布</span>
                  <span className="text-monokai-comment font-mono text-[11px]">{stats.distinctCount} 个唯一值</span>
                </div>
                <div className="space-y-2 pt-1">
                  {stats.nullCount > 0 && (
                    <div className="flex items-center justify-between text-monokai-fg-muted">
                      <span>NULL · {stats.nullCount} 行 ({stats.nullRate})</span>
                      {onApplyFilter && !actionUnavailable && (
                        <button className="min-h-6 text-monokai-cyan hover:underline"
                          onClick={() => onApplyFilter(currentColumn, '=', null)}>筛选空值</button>
                      )}
                    </div>
                  )}
                  {pages > 1 && (
                    <div className="flex items-center justify-between text-monokai-cyan [&_button]:min-h-6 [&_button:disabled]:opacity-50">
                      <button aria-label="高频值上一页" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页</button>
                      <span role="status" className="text-monokai-fg">{currentPage + 1} / {pages}</span>
                      <button aria-label="高频值下一页" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>下一页</button>
                    </div>
                  )}
                  {stats.topValues.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((item, i) => (
                    <div key={i} className="space-y-0.5">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-monokai-fg truncate max-w-[160px]" title={item.value}>
                          {item.value.split('\n')[0].slice(0, 36) + (item.value.length > 36 || item.value.includes('\n') ? '...' : '')}
                        </span>
                        <span className="ml-auto text-monokai-fg-muted shrink-0">{item.count.toLocaleString()} ({item.pct}%)</span>
                        {onApplyFilter && !actionUnavailable && <button
                          className="ml-1 shrink-0 inline-grid place-items-center size-6 rounded hover:bg-monokai-surface text-monokai-cyan"
                          aria-label={`筛选等于 ${item.value}`} title={`筛选等于 ${item.value}`}
                          onClick={() => onApplyFilter(currentColumn, '=', item.raw)}>
                          <Filter size={14} aria-hidden />
                        </button>}
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-monokai-surface overflow-hidden">
                        <div
                          className="h-full bg-monokai-cyan rounded-full"
                          style={{ width: `${parseFloat(item.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab: 统计 (Stats / Quantiles) */}
        {activeTab === 'stats' && (
          <div className="space-y-3 font-mono text-xs">
            {isExplainColumn || isMultilineText ? (
              <div className="p-3 rounded-lg bg-monokai-elevated border border-monokai-border space-y-3">
                <div className="font-sans text-monokai-fg font-semibold text-xs pb-1 border-b border-monokai-border-subtle flex items-center justify-between">
                  <span>文本与结构统计 (Structural Metrics)</span>
                  <span className="text-[10px] text-monokai-cyan font-mono">NON-NUMERIC</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">行数 (Lines):</span>
                    <div className="text-monokai-fg mt-0.5 font-bold">{multilineMetrics.lineCount}</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">字符数 (Chars):</span>
                    <div className="text-monokai-fg mt-0.5 font-bold">{multilineMetrics.charCount.toLocaleString()}</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">最大单行宽:</span>
                    <div className="text-monokai-fg mt-0.5">{multilineMetrics.maxLineLen} 字符</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">平均单行宽:</span>
                    <div className="text-monokai-fg mt-0.5">{multilineMetrics.avgLineLen} 字符</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">算子总节点数:</span>
                    <div className="text-monokai-yellow mt-0.5 font-bold">
                      {operatorDistribution.reduce((acc, curr) => acc + curr.count, 0)}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">算子类型种类:</span>
                    <div className="text-monokai-cyan mt-0.5 font-bold">{operatorDistribution.length}</div>
                  </div>
                </div>

                <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle text-[11px] space-y-1">
                  <div className="text-monokai-comment font-sans text-[10px]">字符编码与语法</div>
                  <div className="text-monokai-fg font-mono">UTF-8 / ASCII Box Tree (DuckDB CBO)</div>
                </div>
              </div>
            ) : !stats.isNumeric ? (
              <p className="font-sans text-monokai-fg-muted">当前列没有可计算分位数的数值。请在「分布」查看频次。</p>
            ) : (
              <div className="p-3 rounded-lg bg-monokai-elevated border border-monokai-border space-y-2 [overflow-wrap:anywhere]">
                <div className="font-sans text-monokai-fg font-semibold text-xs pb-1 border-b border-monokai-border-subtle">
                  分位数与离散度 (Quantiles & Variance)
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">Min (p0):</span>
                    <div className="text-monokai-fg mt-0.5">{stats.min}</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">p25 (1/4分位):</span>
                    <div className="text-monokai-fg mt-0.5">{stats.p25 ?? '-'}</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">Median (p50):</span>
                    <div className="text-monokai-fg mt-0.5">{stats.median}</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">p75 (3/4分位):</span>
                    <div className="text-monokai-fg mt-0.5">{stats.p75 ?? '-'}</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">p95:</span>
                    <div className="text-monokai-fg mt-0.5">{stats.p95 ?? '-'}</div>
                  </div>
                  <div className="p-2 rounded bg-monokai-surface border border-monokai-border-subtle">
                    <span className="text-monokai-comment font-sans">Max (p100):</span>
                    <div className="text-monokai-fg mt-0.5">{stats.max}</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab: 样例 (Samples) */}
        {activeTab === 'samples' && (
          <div className="space-y-2 font-mono text-xs">
            <div className="flex items-center justify-between font-sans text-monokai-fg font-semibold text-xs">
              <span>列数据样例 (First {Math.min(10, rows.length)} rows)</span>
              {isExplainColumn && (
                <span className="text-[10px] text-monokai-yellow font-mono">EXPLAIN ASCII</span>
              )}
            </div>

            {isExplainColumn || isMultilineText ? (
              <div className="space-y-2">
                <div className="rounded-lg bg-monokai-surface border border-monokai-border overflow-hidden">
                  <div className="flex items-center justify-between px-3 py-1.5 bg-monokai-elevated border-b border-monokai-border text-[11px] font-sans">
                    <span className="text-monokai-comment">首行完整代码块预览</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          void copyText(multilineMetrics.rawText, '全文');
                        }}
                        className="px-2 py-0.5 rounded hover:bg-monokai-surface text-monokai-cyan flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Copy className="w-3 h-3" />
                        <span>复制全文</span>
                      </button>
                    </div>
                  </div>
                  <pre className="p-3 text-[11px] font-mono leading-tight text-monokai-fg whitespace-pre overflow-x-auto max-h-72 custom-scrollbar bg-monokai-bg">
                    {multilineMetrics.rawText}
                  </pre>
                </div>

                {isExplainColumn && (
                  <ActionButton
                    variant="warning"
                    size="sm"
                    className="w-full !bg-monokai-yellow !text-monokai-bg hover:!brightness-110"
                    icon={ArrowRight}
                    iconPosition="right"
                    onClick={handleSwitchToExplainTab}
                  >
                    在执行计划中查看完整交互拓扑
                  </ActionButton>
                )}
              </div>
            ) : (
              <div className="rounded-lg bg-monokai-elevated border border-monokai-border divide-y divide-monokai-border-subtle">
                {rows.slice(0, 10).map((r: any, idx: number) => (
                  <div key={idx} className="flex items-center justify-between p-2 hover:bg-monokai-surface">
                    <span className="text-monokai-comment text-[10px]">#{idx + 1}</span>
                    <span className="text-monokai-fg truncate min-w-0" title={inspectorText(r[currentColumn], stats.type)}>{inspectorText(r[currentColumn], stats.type)}</span>
                    <button
                      aria-label={`复制第 ${idx + 1} 行样例值`}
                      onClick={() => copyText(r[currentColumn] === '' ? '' : inspectorText(r[currentColumn], stats.type), '样例值')}
                      className="size-6 grid place-items-center shrink-0 hover:text-monokai-fg text-monokai-comment cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

      </div>
    </div>
  );
};
