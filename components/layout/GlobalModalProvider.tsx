import React, { useState, useEffect, useRef } from 'react';
import { Notification, Tab } from '../../types';
import { CreateTableModal } from '../CreateTableModal';
import { CreateViewModal } from '../CreateViewModal';
import { ClearWorkspaceModal } from '../ClearWorkspaceModal';
import { DuplicateTableModal } from '../DuplicateTableModal';
import { RowDetailPanel } from '../RowDetailPanel';
import {ModalShell} from '../ui/Workbench';
import {toastService} from '../../services/toastService';
import {openImportedTable,type ImportedTableRef} from '../../services/importNavigation';
import { DeferredTool } from '../ui/DeferredTool';
const SettingsModal = React.lazy(() => import('../SettingsModal').then(module => ({ default: module.SettingsModal })));
const ImportWizard = React.lazy(() => import('../ImportWizard').then(module => ({ default: module.ImportWizard })));
const ExportModal = React.lazy(() => import('../ExportModal').then(module => ({ default: module.ExportModal })));
const WorkspaceBackupModal = React.lazy(() => import('../WorkspaceBackupModal').then(module => ({ default: module.WorkspaceBackupModal })));
const ProjectManagerModal = React.lazy(() => import('../ProjectManagerModal').then(module => ({ default: module.ProjectManagerModal })));
import { duckDBService } from '../../services/duckdbService';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { useAppStore } from '../../hooks/store/useAppStore';

interface GlobalModalProviderProps {
  showCreateModal: boolean;
  setShowCreateModal: (v: boolean) => void;
  showDuplicateModal: boolean;
  setShowDuplicateModal: (v: boolean) => void;
  showSettingsModal: boolean;
  setShowSettingsModal: (v: boolean) => void;
  showImportModal: boolean;
  setShowImportModal: (v: boolean) => void;
  showExportModal: boolean;
  setShowExportModal: (v: boolean) => void;
  currentTable: string | null;
  tableData: any[];
  expandedRowIdx: number | null;
  setExpandedRowIdx: (idx: number | null) => void;
  notifications: Notification[];
  aiProvider: string;
  aiApiKey: string;
  aiBaseUrl: string;
  aiModel: string;
  availableModels: { id: string; name: string }[];
  loadingModels: boolean;
  handleTableSelect: (name: string) => void;
  refreshTables: () => Promise<void>;
  addNotification: (message: string, type?: 'info' | 'success' | 'error') => void;
  setAiProvider: (v: string) => void;
  setAiApiKey: (v: string) => void;
  setAiBaseUrl: (v: string) => void;
  setAiModel: (v: string) => void;
  setAvailableModels: (models: { id: string; name: string }[]) => void;
  setLoadingModels: (v: boolean) => void;
  handleExportWorkspace: () => void;
  handleImportWorkspace: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const GlobalModalProvider: React.FC<GlobalModalProviderProps> = ({
  showCreateModal,
  setShowCreateModal,
  showDuplicateModal,
  setShowDuplicateModal,
  showSettingsModal,
  setShowSettingsModal,
  showImportModal,
  setShowImportModal,
  showExportModal,
  setShowExportModal,
  currentTable,
  tableData,
  expandedRowIdx,
  setExpandedRowIdx,
  notifications,
  aiProvider,
  aiApiKey,
  aiBaseUrl,
  aiModel,
  availableModels,
  loadingModels,
  handleTableSelect,
  refreshTables,
  addNotification,
  setAiProvider,
  setAiApiKey,
  setAiBaseUrl,
  setAiModel,
  setAvailableModels,
  setLoadingModels,
  handleExportWorkspace,
  handleImportWorkspace,
}) => {
  const { confirm } = useConfirmDialog();
  const [importChoice,setImportChoice]=useState<{tables:ImportedTableRef[];mode:'data'|'analysis'}|null>(null);
  const [opening,setOpening]=useState<ImportedTableRef|null>(null);
  const openingLock=useRef(false);
  const openImportTarget=async (target:ImportedTableRef,mode:'data'|'analysis')=>{
    if(openingLock.current)return;
    openingLock.current=true;setOpening(target);
    try {await openImportedTable(target,mode);setImportChoice(null);}
    catch(error) {toastService.show('无法打开导入数据','error',error instanceof Error?error.message:String(error),12000,[{label:'重试打开',onClick:()=>void openImportTarget(target,mode)}]);}
    finally {openingLock.current=false;setOpening(null);}
  };
  const chooseImportTarget=(tables:ImportedTableRef[],mode:'data'|'analysis')=>{
    if(openingLock.current)return;
    if(tables.length===1)void openImportTarget(tables[0],mode);
    else if(tables.length>1)setImportChoice({tables,mode});
  };
  const [showWorkspaceBackupModal, setShowWorkspaceBackupModal] = useState(false);
  const [showCreateViewModal, setShowCreateViewModal] = useState(false);
  const [showClearWorkspaceModal, setShowClearWorkspaceModal] = useState(false);
  const showProjectManagerModal = useAppStore((state) => state.showProjectManagerModal);
  const setShowProjectManagerModal = useAppStore((state) => state.setShowProjectManagerModal);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [currentProject, setCurrentProject] = useState<string | null>(null);

  useEffect(() => {
    const handleOpenWorkspaceBackup = () => setShowWorkspaceBackupModal(true);
    const handleOpenExportDatabase = () => setShowExportModal(true);
    const handleOpenSettings = () => setShowSettingsModal(true);
    const handleOpenCreateView = () => setShowCreateViewModal(true);
    const handleOpenCreateTable = () => setShowCreateModal(true);
    const handleOpenImport = (event: Event) => {
      const file = (event as CustomEvent<{file?:File}>).detail?.file;
      setImportFile(file instanceof File ? file : null);
      setShowImportModal(true);
    };
    const handleOpenClearWorkspace = () => setShowClearWorkspaceModal(true);
    const handleOpenProjectManager = () => setShowProjectManagerModal(true);

    const handleClearAllViews = async () => {
      const ok = await confirm({
        title: '清空所有视图',
        message: '⚠️ 确定要清空所有分析视图吗？此操作将彻底删除所有自定义视图！',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        const count = await duckDBService.clearViews();
        addNotification(`已清空 ${count} 个视图`, 'success');
        await refreshTables();
        window.dispatchEvent(new CustomEvent('duckdb-schema-changed'));
      } catch (e: any) {
        addNotification(`清空视图失败: ${e.message}`, 'error');
      }
    };

    const handleClearAllMacros = async () => {
      const ok = await confirm({
        title: '清空宏与自定义函数',
        message: '⚠️ 确定要清空所有宏与自定义函数吗？此操作将彻底删除所有已定义宏！',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        const count = await duckDBService.clearMacros();
        addNotification(`已清空 ${count} 个宏与自定义函数`, 'success');
        window.dispatchEvent(new CustomEvent('duckdb-schema-changed'));
      } catch (e: any) {
        addNotification(`清空宏失败: ${e.message}`, 'error');
      }
    };

    window.addEventListener('open-workspace-backup-modal', handleOpenWorkspaceBackup);
    window.addEventListener('open-export-database-modal', handleOpenExportDatabase);
    window.addEventListener('open-settings-modal', handleOpenSettings);
    window.addEventListener('open-create-view-modal', handleOpenCreateView);
    window.addEventListener('open-create-table-modal', handleOpenCreateTable);
    window.addEventListener('open-import-modal', handleOpenImport);
    window.addEventListener('duckdb-open-import', handleOpenImport);
    window.addEventListener('open-clear-workspace-modal', handleOpenClearWorkspace);
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
        e.preventDefault();
        setShowProjectManagerModal(!useAppStore.getState().showProjectManagerModal);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    window.addEventListener('open-project-manager-modal', handleOpenProjectManager);
    window.addEventListener('clear-all-views', handleClearAllViews);
    window.addEventListener('clear-all-macros', handleClearAllMacros);

    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
      window.removeEventListener('open-workspace-backup-modal', handleOpenWorkspaceBackup);
      window.removeEventListener('open-export-database-modal', handleOpenExportDatabase);
      window.removeEventListener('open-settings-modal', handleOpenSettings);
      window.removeEventListener('open-create-view-modal', handleOpenCreateView);
      window.removeEventListener('open-create-table-modal', handleOpenCreateTable);
      window.removeEventListener('open-import-modal', handleOpenImport);
      window.removeEventListener('duckdb-open-import', handleOpenImport);
      window.removeEventListener('open-clear-workspace-modal', handleOpenClearWorkspace);
      window.removeEventListener('open-project-manager-modal', handleOpenProjectManager);
      window.removeEventListener('clear-all-views', handleClearAllViews);
      window.removeEventListener('clear-all-macros', handleClearAllMacros);
    };
  }, [setShowCreateModal, setShowExportModal, setShowImportModal, setShowSettingsModal, addNotification, refreshTables]);

  const handleProjectSelected = async (name: string) => {
    const catalog = name || 'memory';
    setCurrentProject(catalog);
    useAppStore.getState().setCurrentDatabase(catalog);
    useAppStore.getState().setCurrentTable(null);
    useAppStore.getState().setTables([]);
    await refreshTables();
    window.dispatchEvent(
      new CustomEvent('duckdb-database-changed', {
        detail: { catalog, schema: 'main' },
      }),
    );
    addNotification(
      catalog === 'memory'
        ? '已切换至 memory 临时分析空间'
        : `已切换至数据库「${catalog}」——表、视图与仪表盘已隔离`,
      'success',
    );
  };

  return (
    <>
      <CreateTableModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onTableCreated={handleTableSelect}
        onRefreshTables={refreshTables}
        onNotify={addNotification}
        onOpenSqlInTab={(sql) => {
          useAppStore.getState().setPendingSql(sql);
          useAppStore.getState().setActiveTab(Tab.SQL);
        }}
      />
      <CreateViewModal
        isOpen={showCreateViewModal}
        onClose={() => setShowCreateViewModal(false)}
        onViewCreated={handleTableSelect}
        onRefreshTables={refreshTables}
        onNotify={addNotification}
      />
      <ClearWorkspaceModal
        isOpen={showClearWorkspaceModal}
        onClose={() => setShowClearWorkspaceModal(false)}
        onRefreshTables={refreshTables}
        onNotify={addNotification}
      />
      <DuplicateTableModal
        isOpen={showDuplicateModal}
        onClose={() => setShowDuplicateModal(false)}
        sourceTable={currentTable}
        onTableCreated={handleTableSelect}
        onRefreshTables={refreshTables}
        onNotify={addNotification}
      />
      <RowDetailPanel
        isOpen={expandedRowIdx !== null}
        expandedRowIdx={expandedRowIdx}
        tableData={tableData}
        onClose={() => setExpandedRowIdx(null)}
        onNavigatePrev={() => setExpandedRowIdx(Math.max(0, (expandedRowIdx ?? 0) - 1))}
        onNavigateNext={() => setExpandedRowIdx(Math.min(tableData.length - 1, (expandedRowIdx ?? 0) + 1))}
      />
      <DeferredTool open={showSettingsModal} onClose={() => setShowSettingsModal(false)}><SettingsModal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        aiProvider={aiProvider}
        aiApiKey={aiApiKey}
        aiBaseUrl={aiBaseUrl}
        aiModel={aiModel}
        availableModels={availableModels}
        loadingModels={loadingModels}
        onSetAiProvider={setAiProvider}
        onSetAiApiKey={setAiApiKey}
        onSetAiBaseUrl={setAiBaseUrl}
        onSetAiModel={setAiModel}
        onSetAvailableModels={setAvailableModels}
        onSetLoadingModels={setLoadingModels}
        onNotify={addNotification}
        onExportWorkspace={handleExportWorkspace}
        onImportWorkspace={handleImportWorkspace}
      />
      </DeferredTool>
      <DeferredTool open={showWorkspaceBackupModal} onClose={() => setShowWorkspaceBackupModal(false)}><WorkspaceBackupModal
        isOpen={showWorkspaceBackupModal}
        onClose={() => setShowWorkspaceBackupModal(false)}
        onExportWorkspace={handleExportWorkspace}
        onImportWorkspaceSuccess={refreshTables}
      />
      </DeferredTool>
      {opening&&!importChoice&&<div role="status" className="fixed bottom-6 right-6 z-[9999] max-w-[calc(100vw-32px)] rounded border border-monokai-border bg-monokai-sidebar px-4 py-3 text-sm shadow-xl">正在打开 {opening.catalog}.{opening.schema}.{opening.table}…</div>}
      <ModalShell open={!!importChoice} title="选择本次导入的数据表" onClose={()=>setImportChoice(null)}>
        <p className="text-sm text-monokai-fg-muted mb-3">选择要{importChoice?.mode==='analysis'?'分析':'查看'}的数据表。</p>
        {opening&&<p role="status" className="text-sm text-monokai-accent mb-3">正在恢复数据范围并打开 {opening.table}…</p>}
        <div className="flex flex-col gap-2 max-h-80 overflow-y-auto" aria-busy={!!opening}>{importChoice?.tables.map(target=><button type="button" key={JSON.stringify(target)} disabled={!!opening} className="disabled:opacity-50 text-left p-3 rounded border border-monokai-border hover:bg-monokai-hover focus-visible:outline focus-visible:outline-2" onClick={()=>void openImportTarget(target,importChoice.mode)}>{target.catalog}.{target.schema}.{target.table}</button>)}</div>
      </ModalShell>
      <DeferredTool open={showImportModal} onClose={() => {setShowImportModal(false);setImportFile(null);}}><ImportWizard
        isOpen={showImportModal}
        initialFile={importFile}
        importActions={tables=>[
          {label:'查看数据',onClick:()=>chooseImportTarget(tables,'data')},
          {label:'开始分析',onClick:()=>chooseImportTarget(tables,'analysis')},
        ]}
        onClose={() => {setShowImportModal(false);setImportFile(null);}}
        onImportComplete={async (createdTables?: string[]) => {
          await refreshTables();
          if (createdTables && createdTables.length === 1) {
            handleTableSelect(createdTables[0]);
            useAppStore.getState().setActiveTab(Tab.DATA);
          }
        }}
        onRefreshTables={refreshTables}
        onNotify={addNotification}
      />
      </DeferredTool>
      <DeferredTool open={showExportModal} onClose={() => setShowExportModal(false)}><ExportModal
        isOpen={showExportModal}
        onClose={() => setShowExportModal(false)}
      />
      </DeferredTool>
      <DeferredTool open={showProjectManagerModal} onClose={() => setShowProjectManagerModal(false)}><ProjectManagerModal
        isOpen={showProjectManagerModal}
        onClose={() => setShowProjectManagerModal(false)}
        onProjectSelected={handleProjectSelected}
        currentProject={currentProject}
      />
      </DeferredTool>
    </>
  );
};

