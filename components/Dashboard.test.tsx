// @vitest-environment jsdom

import React from 'react';
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogProvider } from './ui/ConfirmDialog';
import { Dashboard } from './Dashboard';
import { Tab } from '../types';
import { toastService } from '../services/toastService';
import { useAppStore } from '../hooks/store/useAppStore';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  getTables: vi.fn(),
  listDatabases: vi.fn().mockResolvedValue([{name:'memory',persistent:false,readonly:false}]),
  getTableSchema: vi.fn(),
  importFile: vi.fn(),
  dropTable: vi.fn(),
  seedDemoWorkbenchData: vi.fn(),
  getCurrentCatalogAndSchema: vi.fn().mockResolvedValue({ catalog: 'memory', schema: 'main' }),
  listAnalysisContexts: vi.fn().mockResolvedValue([
    { id: 'memory.main', label: 'memory / main', kind: 'database', isCurrent: true },
  ]),
  isBatchRunning: vi.fn().mockReturnValue(false),
  switchAnalysisContext: vi.fn().mockResolvedValue({ catalog: 'memory', schema: 'main' }),
}));

vi.mock('../services/duckdbService', () => ({
  duckDBService: {
    query: mocks.query,
    readQuery: mocks.query,
    getTables: mocks.getTables,
    getTableSchema: mocks.getTableSchema,
    importFile: mocks.importFile,
    dropTable: mocks.dropTable,
    getCurrentCatalogAndSchema: mocks.getCurrentCatalogAndSchema,
    listAnalysisContexts: mocks.listAnalysisContexts,
    listDatabases: mocks.listDatabases,
    isBatchRunning: mocks.isBatchRunning,
    switchAnalysisContext: mocks.switchAnalysisContext,
  },
}));

vi.mock('./Workbench/seedWorkbenchData', () => ({
  seedDemoWorkbenchData: mocks.seedDemoWorkbenchData,
}));

vi.mock('../services/toastService', () => ({
  toastService: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    show: vi.fn(),
  },
}));

const runtimeInfo = {
  ready: true,
  persistent: false,
  version: '1.33.1',
  persistenceError: null,
};

const renderDashboard = (
  tables: string[] = ['orders', 'customers'],
  onNavigate = vi.fn(),
  extraProps: Partial<React.ComponentProps<typeof Dashboard>> = {},
) =>
  render(
    <ConfirmDialogProvider>
      <Dashboard tables={tables} onNavigate={onNavigate} runtimeInfo={runtimeInfo} {...extraProps} />
    </ConfirmDialogProvider>,
  );

beforeEach(() => {
  mocks.query.mockImplementation(async (sql: string) => {
    if (sql.includes('COUNT(*)')) {
      return [{ cnt: 4892 }];
    }
    if (sql.includes('LIMIT 10')) {
      return [
        { id: 1, name: 'Alice', amount: 120 },
        { id: 2, name: 'Bob', amount: 340 },
      ];
    }
    return [];
  });
  mocks.getTables.mockResolvedValue(['orders', 'customers']);
  mocks.getTableSchema.mockResolvedValue([
    { name: 'id', type: 'INTEGER', pk: true },
    { name: 'name', type: 'VARCHAR', pk: false },
    { name: 'amount', type: 'DOUBLE', pk: false },
  ]);
  mocks.seedDemoWorkbenchData.mockResolvedValue(undefined);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Dashboard Component Integration Tests', () => {
  it('renders Mission Control with context selector and top strip controls', async () => {
    const onNavigate = vi.fn();
    renderDashboard(['orders', 'customers'], onNavigate);

    // Analysis Context selector
    const contextBtn = screen.getByTitle('切换待分析数据库 / Schema');
    expect(contextBtn).toBeInTheDocument();
    expect(contextBtn).toHaveTextContent('memory');
    expect(screen.getByRole('heading', { name: '工作台' })).toBeInTheDocument();

    // Refresh action
    const refreshBtn = screen.getByRole('button', { name: /刷新数据/ });
    expect(refreshBtn).toBeInTheDocument();
  });

  it('handles Ctrl+Enter keyboard shortcut to navigate to SQL tab', async () => {
    const onNavigate = vi.fn();
    renderDashboard(['orders', 'customers'], onNavigate);

    fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
    expect(onNavigate).toHaveBeenCalledWith(Tab.SQL);
  });

  it('handles Meta+Enter keyboard shortcut to navigate to SQL tab', async () => {
    const onNavigate = vi.fn();
    renderDashboard(['orders', 'customers'], onNavigate);

    fireEvent.keyDown(window, { key: 'Enter', metaKey: true });
    expect(onNavigate).toHaveBeenCalledWith(Tab.SQL);
  });

  it('triggers manual refresh when clicking refresh button', async () => {
    renderDashboard(['orders', 'customers']);

    const refreshBtn = screen.getByRole('button', { name: /刷新数据/ });
    expect(refreshBtn).toBeInTheDocument();
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      expect(mocks.getTables).toHaveBeenCalled();
    });
  });

  it('shows file drag feedback until the pointer leaves the workspace', async () => {
    const { container } = renderDashboard();
    await screen.findByRole('button',{name:'导入数据'});
    const root = container.firstElementChild as HTMLElement;
    const overlayText = '释放文件，进入导入流程';
    const dataTransfer = { types: ['Files'], files: [] };

    expect(screen.queryByText(overlayText)).not.toBeInTheDocument();
    expect(fireEvent.dragOver(root, { dataTransfer })).toBe(false);
    expect(screen.getByText(overlayText)).toBeInTheDocument();
    const inside = createEvent.dragLeave(root, { dataTransfer });
    Object.defineProperty(inside, 'relatedTarget', { value: root.querySelector('button') });
    fireEvent(root, inside);
    expect(screen.getByText(overlayText)).toBeInTheDocument();

    fireEvent.dragLeave(root, { dataTransfer });
    expect(screen.queryByText(overlayText)).not.toBeInTheDocument();
  });

  it('leaves non-file and incomplete drag events to the browser', () => {
    const { container } = renderDashboard();
    const root = container.firstElementChild as HTMLElement;
    const text = { types: ['text/plain'], files: [] };

    expect(fireEvent.dragOver(root, { dataTransfer: text })).toBe(true);
    expect(fireEvent.dragLeave(root, { dataTransfer: text })).toBe(true);
    expect(fireEvent.drop(root, { dataTransfer: text })).toBe(true);
    expect(fireEvent.dragOver(root, { dataTransfer: { files: [] } })).toBe(true);
    expect(fireEvent.drop(root)).toBe(true);
    expect(screen.queryByText('释放文件，进入导入流程')).not.toBeInTheDocument();
  });

  it('passes one data file to the import wizard for preview and declines multi-file drops', async () => {
    const { container } = renderDashboard();
    await screen.findByRole('button',{name:'导入数据'});
    const root = container.firstElementChild as HTMLElement;
    const file = new File(['id,name\n1,Alpha'], 'test_data.csv', { type: 'text/csv' });
    const other = new File(['id\n2'], 'other.csv', { type: 'text/csv' });
    const openImport = vi.fn();
    window.addEventListener('duckdb-open-import', openImport);
    try {
      expect(fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [file, other] } })).toBe(false);
      expect(toastService.info).toHaveBeenCalledWith('一次请拖入一个文件；Excel 可在导入向导中选择多个工作表');
      expect(openImport).not.toHaveBeenCalled();

      expect(fireEvent.drop(root, { dataTransfer: { types: ['Files'], files: [file] } })).toBe(false);
      expect(openImport).toHaveBeenCalledOnce();
      expect(openImport.mock.calls[0][0].detail.file).toBe(file);
      expect(mocks.importFile).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('duckdb-open-import', openImport);
    }
  });

  it('blocks both data and SQL drops before access is known and on a read-only database', async () => {
    mocks.listDatabases.mockResolvedValueOnce([{name:'memory',persistent:false,readonly:true}]);
    const {container}=renderDashboard();
    const root=container.firstElementChild as HTMLElement;
    const opened=vi.fn();
    window.addEventListener('duckdb-open-import',opened);
    const drop=(name:string)=>fireEvent.drop(root,{dataTransfer:{types:['Files'],files:[new File(['id'],name)]}});
    try {
      drop('loading.csv');
      expect(toastService.warning).toHaveBeenCalledWith(expect.stringContaining('权限确认'));
      await screen.findByText('只读');
      drop('data.csv');
      drop('create.sql');
      expect(toastService.warning).toHaveBeenCalledTimes(3);
      expect(opened).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('duckdb-open-import',opened);
    }
  });

  it('renders correctly when there are 0 tables without throwing errors', async () => {
    mocks.getTables.mockResolvedValue([]);
    renderDashboard([]);

    // Scope button still renders
    const contextBtn = screen.getByTitle('切换待分析数据库 / Schema');
    expect(contextBtn).toBeInTheDocument();
  });

  it('navigates to SQL tab when clicking primary CTA (新建查询)', async () => {
    const onNavigate = vi.fn();
    renderDashboard(['orders'], onNavigate);

    const newQueryBtn = await screen.findByRole('button', { name: /新建查询/ });
    expect(newQueryBtn).toBeInTheDocument();
    fireEvent.click(newQueryBtn);

    expect(onNavigate).toHaveBeenCalledWith(Tab.SQL);
  });

  it('opens and closes context dropdown on trigger click', async () => {
    renderDashboard(['orders']);

    const contextBtn = await screen.findByTitle('切换待分析数据库 / Schema');
    expect(contextBtn).toBeInTheDocument();
    expect(contextBtn).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(contextBtn);
    expect(contextBtn).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(contextBtn);
    expect(contextBtn).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens import modal when clicking import button in top strip', async () => {
    useAppStore.getState().setShowImportModal(false);
    renderDashboard(['orders']);

    const importBtn = await screen.findByRole('button', { name: /导入/ });
    expect(importBtn).toBeInTheDocument();
    fireEvent.click(importBtn);

    expect(useAppStore.getState().showImportModal).toBe(true);
  });
});
