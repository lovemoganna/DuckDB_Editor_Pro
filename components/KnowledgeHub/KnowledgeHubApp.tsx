import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { 
  KnowledgeAsset, 
  AssetType, 
  CodeAsset, 
  MetricAsset, 
  NoteAsset 
} from './types';
import { 
  addLocalArticle,
  getAllKnowledgeAssets, 
  saveKnowledgeAsset, 
  deleteKnowledgeAsset, 
  toggleAssetFavorite, 
  exportKnowledgeAssetsToJson, 
  importKnowledgeAssetsFromJson, 
  importKnowledgeAssetsFromMarkdownFiles,
  importDocsTutorials,
  resetKnowledgeAssetsToSeeds,
  isDeletedKnowledgeAsset
} from './services/knowledgeAssetStorage';
import { 
  getStoredDirectoryHandle, 
  pickLocalSnippetsDirectory 
} from './services/snippetFsService';
import { ArticleImporter } from './components/ArticleImporter';
import { readNote } from './services/noteImport';
import { LeftCategoryNav } from './components/LeftCategoryNav';
import { RightDetailWorkbench } from './components/RightDetailWorkbench';
import { AssetEditorModal } from './components/AssetEditorModal';
import { AiAssistantModal } from './components/AiAssistantModal';
import { toastService } from '../../services/toastService';
import { useConfirmDialog } from '../ui/ConfirmDialog';

export interface KnowledgeHubAppProps {
  isOpen?: boolean;
  onClose?: () => void;
  onTryCode?: (sql: string) => void;
  onOpenTable?: (tableName: string) => void;
  onNavigateToMetrics?: (metricName: string) => void;
  onNavigateToOntology?: (conceptId: string) => void;
}

export const KnowledgeHubApp: React.FC<KnowledgeHubAppProps> = ({
  onTryCode,
  onOpenTable,
  onNavigateToMetrics,
  onNavigateToOntology,
}) => {
  const { confirm } = useConfirmDialog();
  const [assets, setAssets] = useState<KnowledgeAsset[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<AssetType | 'all' | 'favorites'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [boundDirectoryName, setBoundDirectoryName] = useState<string | null>(null);

  // 侧边栏折叠隐藏状态 (记忆持久化)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('duckdb_knowledge_hub_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const [isNarrow, setIsNarrow] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => { setIsNarrow(query.matches); setIsMobileNavOpen(false); };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const sidebarCollapsed = isNarrow ? !isMobileNavOpen : isSidebarCollapsed;

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('duckdb_knowledge_hub_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  }, []);

  const toggleSidebar = useCallback(() => {
    if (isNarrow) setIsMobileNavOpen(open => !open);
    else handleToggleSidebar();
  }, [isNarrow, handleToggleSidebar]);

  const [articlePath,setArticlePath] = useState<string|null>(()=>new URLSearchParams(window.location.search).get('tutorial'));
  function closeArticle() {
    setArticlePath(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has('tutorial')) {
      url.searchParams.delete('tutorial');
      window.history.replaceState(window.history.state,'',url);
    }
  }

  // Modal 状态
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [assetToEdit, setAssetToEdit] = useState<KnowledgeAsset | null>(null);
  const [editorDefaultType, setEditorDefaultType] = useState<AssetType>('code');

  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [aiTargetAsset, setAiTargetAsset] = useState<KnowledgeAsset | null>(null);

  // 加载全量资产
  const loadAssets = useCallback(async () => {
    try {
      const data = await getAllKnowledgeAssets();
      setAssets(data);
      if (data.length > 0) {
        setSelectedAssetId((prev) => {
          if (!prev || !data.some((d) => d.id === prev)) {
            return data[0].id;
          }
          return prev;
        });
      } else {
        setSelectedAssetId(null);
      }
    } catch (err: any) {
      console.error('[KnowledgeHub] Failed to load assets:', err);
      toastService.error(`加载资产数据失败: ${err?.message || '未知错误'}`);
    }
  }, []);

  useEffect(() => {
    loadAssets();
    getStoredDirectoryHandle().then((handle) => {
      if (handle) {
        setBoundDirectoryName(handle.name);
      }
    });

    const handleJumpEvent = (e: any) => {
      if (e?.detail?.assetId) {
        setSelectedAssetId(e.detail.assetId);
      }
    };
    window.addEventListener('duckdb_jump_to_knowledge_asset', handleJumpEvent);
    return () => window.removeEventListener('duckdb_jump_to_knowledge_asset', handleJumpEvent);
  }, [loadAssets]);

  // 支持快捷键 Ctrl+B / Cmd+B 切换侧边栏折叠
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        const target = e.target as HTMLElement | null;
        // 若焦点在可输入组件内部则不抢占
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
          return;
        }
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar]);

  const handlePickDirectory = async () => {
    try {
      const handle = await pickLocalSnippetsDirectory();
      if (handle) {
        setBoundDirectoryName(handle.name);
        await loadAssets();
        toastService.success(`已成功绑定本地代码片段文件夹: ${handle.name}`);
      }
    } catch (err: any) {
      toastService.error(`绑定本地文件夹失败: ${err?.message || '操作取消'}`);
    }
  };

  // 过滤资产列表
  const filteredAssets = useMemo(() => {
    return assets.filter((asset) => {
      // 0. 排除已废弃/已删除的资产
      if (isDeletedKnowledgeAsset(asset)) return false;

      // 1. 分类过滤
      if (selectedCategory === 'favorites') {
        if (!asset.isFavorite) return false;
      } else if (selectedCategory !== 'all') {
        if (asset.type !== selectedCategory) return false;
      }

      // 2. 标签过滤
      if (selectedTag) {
        if (!asset.tags || !asset.tags.includes(selectedTag)) return false;
      }

      // 3. 搜索匹配
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const inTags = asset.tags?.some((t) => t.toLowerCase().includes(q));

        if (asset.type === 'code') {
          const inTitle = asset.title.toLowerCase().includes(q);
          const inDesc = asset.description?.toLowerCase().includes(q);
          const inSql = asset.sql.toLowerCase().includes(q);
          return inTitle || inDesc || inSql || inTags;
        } else if (asset.type === 'metric') {
          const inName = asset.name.toLowerCase().includes(q);
          const inMeaning = asset.businessMeaning?.toLowerCase().includes(q);
          const inFormula = asset.calculationFormula?.toLowerCase().includes(q);
          const inSql = asset.sqlExpression?.toLowerCase().includes(q);
          return inName || inMeaning || inFormula || inSql || inTags;
        } else if (asset.type === 'note') {
          const inTitle = asset.title.toLowerCase().includes(q);
          const inSummary = asset.summary?.toLowerCase().includes(q);
          const inContent = asset.content?.toLowerCase().includes(q);
          return inTitle || inSummary || inContent || inTags;
        }
      }

      return true;
    });
  }, [assets, selectedCategory, selectedTag, searchQuery]);

  // 当过滤列表改变且当前选中项不在列表中时，自动选中第一项
  useEffect(() => {
    if (filteredAssets.length > 0) {
      const isSelectedInFiltered = filteredAssets.some((a) => a.id === selectedAssetId);
      if (!isSelectedInFiltered) {
        setSelectedAssetId(filteredAssets[0].id);
      }
    } else if (assets.length > 0) {
      setSelectedAssetId(null);
    }
  }, [filteredAssets, selectedAssetId, assets.length]);

  // 获取当前选中的资产对象 (带优先首选项 fallback)
  const activeAsset = useMemo(() => {
    if (selectedAssetId) {
      const found = assets.find((a) => a.id === selectedAssetId);
      if (found) return found;
    }
    return filteredAssets.length > 0 ? filteredAssets[0] : assets.length > 0 ? assets[0] : null;
  }, [assets, filteredAssets, selectedAssetId]);

  // 切换收藏
  const handleToggleFavorite = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      const isFav = await toggleAssetFavorite(id);
      setAssets((prev) =>
        prev.map((a) => (a.id === id ? { ...a, isFavorite: isFav } : a))
      );
      toastService.info(isFav ? '已加入收藏' : '已取消收藏');
    } catch (err: any) {
      toastService.error(`收藏失败: ${err?.message}`);
    }
  };

  // 新建资产
  const handleOpenNewModal = (type: AssetType) => {
    setAssetToEdit(null);
    setEditorDefaultType(type);
    setIsEditorOpen(true);
  };

  // 编辑资产
  const handleOpenEditModal = (asset: KnowledgeAsset) => {
    setAssetToEdit(asset);
    setIsEditorOpen(true);
  };

  // 保存资产 (新增或修改)
  const handleSaveAsset = async (asset: KnowledgeAsset) => {
    try {
      await saveKnowledgeAsset(asset);
      await loadAssets();
      if (!assetToEdit && asset.type === 'note') {
        setSelectedCategory('note');
        setSelectedTag(null);
        setSearchQuery('');
      }
      setSelectedAssetId(asset.id);
      toastService.success(`知识资产「${asset.type === 'metric' ? asset.name : asset.title}」已保存`);
      return true;
    } catch (err: any) {
      toastService.error(`保存资产失败: ${err?.message}`);
      return false;
    }
  };

  // 删除资产
  const handleDeleteAsset = async (id: string) => {
    const asset = assets.find((a) => a.id === id);
    const title = asset ? (asset.type === 'metric' ? asset.name : asset.title) : '此资产';
    const ok = await confirm({
      title: '确认删除',
      message: `确定要彻底删除「${title}」吗？`,
      confirmText: '删除',
      variant: 'danger',
    });
    if (!ok) {
      return;
    }

    try {
      await deleteKnowledgeAsset(id);
      const remaining = assets.filter((a) => a.id !== id);
      setAssets(remaining);
      if (selectedAssetId === id) {
        setSelectedAssetId(remaining.length > 0 ? remaining[0].id : null);
      }
      toastService.success(`已成功删除资产「${title}」`);
    } catch (err: any) {
      toastService.error(`删除失败: ${err?.message}`);
    }
  };

  // 更新笔记正文
  const handleUpdateNoteContent = async (id: string, newContent: string) => {
    const asset = assets.find((a) => a.id === id);
    if (!asset || asset.type !== 'note') return;
    try {
      const updated: NoteAsset = {
        ...asset,
        content: newContent,
      };
      await saveKnowledgeAsset(updated);
      setAssets((prev) => prev.map((a) => (a.id === id ? updated : a)));
      toastService.success('笔记内容已自动保存');
    } catch (err: any) {
      toastService.error(`保存笔记失败: ${err?.message}`);
    }
  };

  // 导出全部资产
  const handleExport = async () => {
    try {
      const json = await exportKnowledgeAssetsToJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `duckdb-knowledge-assets-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toastService.success(`已导出 ${assets.length} 项知识资产备份`);
    } catch (err: any) {
      toastService.error(`导出失败: ${err?.message}`);
    }
  };

  // 导入资产 (支持 .json, .md, .markdown, .org 批量多选导入)
  const handleImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.md,.markdown,.org,text/markdown,text/org,application/json';
    input.multiple = true;
    input.onchange = async (e: any) => {
      const files: File[] = Array.from(e.target?.files || []);
      if (files.length === 0) return;

      let added = 0;
      let updated = 0;
      let importedNote: string | undefined;
      const failed: string[] = [];
      const markdown: {filename:string; content:string}[] = [];
      const signal = new AbortController().signal;
      for (const file of files) {
        try {
          if (/\.org$/i.test(file.name)) {
            const note = await readNote(file, [], signal);
            const now = new Date().toISOString();
            const id = 'note-' + crypto.randomUUID();
            await saveKnowledgeAsset({...note, id, type:'note', createdAt:now, updatedAt:now, isFavorite:false});
            importedNote = id;
            added++;
            continue;
          }
          if (!/\.(md|markdown|json)$/i.test(file.name)) throw new Error('文件类型不支持');
          const content = await file.text();
          if (!/\.json$/i.test(file.name)) {
            if (!content.trim()) throw new Error('文件为空');
            markdown.push({filename:file.name,content});
            continue;
          }
          const result = await importKnowledgeAssetsFromJson(content);
          if (!result.added && !result.updated) throw new Error('没有可导入的资产');
          added += result.added;
          updated += result.updated;
        } catch (error) {
          failed.push(file.name + ' · ' + (error as Error).message);
        }
      }
      if (markdown.length) {
        try {
          const result = await importKnowledgeAssetsFromMarkdownFiles(markdown);
          added += result.added;
          updated += result.updated;
        } catch (error) {
          failed.push(...markdown.map(file => file.filename + ' · ' + (error as Error).message));
        }
      }
      if (added || updated) {
        await loadAssets();
        setSelectedCategory('all');
        setSelectedTag(null);
        setSearchQuery('');
        if (importedNote) setSelectedAssetId(importedNote);
      }
      const summary = '新增 ' + added + ' 项，更新 ' + updated + ' 项';
      if (failed.length) toastService.error(summary + '，失败 ' + failed.length + ' 个文件。' + failed[0]);
      else toastService.success('导入成功，' + summary);
    };
    input.click();
  };

  // 一键导入 docs 目录下的教程文档
  const handleImportDocsDirectory = async () => {
    try {
      toastService.info('正在从 docs 目录载入教程文档...');
      const res = await importDocsTutorials();
      await loadAssets();
      if (res.assets.length > 0) {
        setSelectedAssetId(res.assets[0].id);
      }
      toastService.success(
        `已成功载入 docs 目录下的 ${res.total} 篇教程文档（新增 ${res.added} 篇，更新 ${res.updated} 篇）！`
      );
    } catch (err: any) {
      console.error('[KnowledgeHub] Failed to import docs directory:', err);
      toastService.error(`载入 docs 文档失败: ${err?.message || '请检查服务端连接'}`);
    }
  };

  // 重置回预置种子
  const handleResetSeeds = async () => {
    const ok = await confirm({
      title: '重置知识资产',
      message: '重置将清除所有自建资产并恢复初始内置资产，是否继续？',
      confirmText: '重置',
      variant: 'warning',
    });
    if (!ok) {
      return;
    }
    try {
      await resetKnowledgeAssetsToSeeds();
      await loadAssets();
      toastService.success('已重置为初始内置知识资产');
    } catch (err: any) {
      toastService.error(`重置失败: ${err?.message}`);
    }
  };

  return (
    <div className="relative w-full h-full flex overflow-hidden bg-monokai-bg select-text">
      {/* 左栏：Org-Museum 风格专题导航与文档树 */}
      <div className="absolute inset-y-0 left-0 z-30 max-w-full md:static md:z-auto">
      <LeftCategoryNav
        assets={assets}
        selectedAssetId={selectedAssetId}
        onSelectAsset={(id) => { setSelectedAssetId(id); setIsMobileNavOpen(false); }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        isCollapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebar}
        selectedCategory={selectedCategory}
        onSelectCategory={(cat) => {
          setSelectedCategory(cat);
          setSelectedTag(null);
        }}
        selectedTag={selectedTag}
        onSelectTag={(tag) => setSelectedTag(tag)}
        onExport={handleExport}
        onArticles={()=>setArticlePath('')}
        onImport={handleImport}
        onImportDocs={handleImportDocsDirectory}
        onResetSeeds={handleResetSeeds}
        onPickDirectory={handlePickDirectory}
        boundDirectoryName={boundDirectoryName}
        onNewAsset={handleOpenNewModal}
        onOpenAiAssistant={() => {
          setAiTargetAsset(null);
          setIsAiModalOpen(true);
        }}
      />

      </div>

      {/* 右栏：沉浸式工作台主面板 (全宽阅读与交互) */}
      <RightDetailWorkbench
        asset={activeAsset}
        isSidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={toggleSidebar}
        onTryCode={onTryCode}
        onNavigateToMetrics={onNavigateToMetrics}
        onNavigateToOntology={onNavigateToOntology}
        onToggleFavorite={handleToggleFavorite}
        onEditAsset={handleOpenEditModal}
        onDeleteAsset={handleDeleteAsset}
        onUpdateNoteContent={handleUpdateNoteContent}
        onOpenAiAssistant={(asset) => {
          setAiTargetAsset(asset || null);
          setIsAiModalOpen(true);
        }}
      />

      {articlePath !== null && <ArticleImporter initial={articlePath} onClose={closeArticle}
        onLoad={async (note,signal)=>{
          const key = note.references?.[0] || note.content;
          const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
          const id = 'note-web-' + Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
          const now = new Date().toISOString();
          signal.throwIfAborted();
          await addLocalArticle({...note,id,type:'note',createdAt:now,updatedAt:now,isFavorite:false});
          signal.throwIfAborted();
          const data = await getAllKnowledgeAssets();
          signal.throwIfAborted();
          const saved = data.find(asset=>asset.id===id);
          if (!saved || saved.type !== 'note') throw new Error('无法打开本地知识资产。');
          setAssets(data);
          setSelectedCategory('note');
          setSelectedTag(null);
          setSearchQuery('');
          setSelectedAssetId(id);
          setIsMobileNavOpen(false);
          closeArticle();
          toastService.success(saved.createdAt === now ? '已载入「'+saved.title+'」' : '已打开本地版本，保留原有修改');
        }}/>}
      {/* 新增/编辑 Modal */}
      <AssetEditorModal
        isOpen={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        assetToEdit={assetToEdit}
        defaultType={editorDefaultType}
        onSave={handleSaveAsset}
      />

      {/* AI 智能提炼 Modal */}
      <AiAssistantModal
        isOpen={isAiModalOpen}
        onClose={() => setIsAiModalOpen(false)}
        targetAsset={aiTargetAsset}
        onSaveExtractedAsset={handleSaveAsset}
      />
    </div>
  );
};

export default KnowledgeHubApp;
