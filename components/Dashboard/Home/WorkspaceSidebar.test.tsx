// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WorkspaceSidebar } from './WorkspaceSidebar';

afterEach(cleanup);

function sidebarProps(): React.ComponentProps<typeof WorkspaceSidebar> {
  const table = { name: 'empty', rowCount: 0, formattedRowCount: '0', sizeBytes: 0, formattedSize: '', updatedAt: '' };
  return {
    catalog: 'demo', schema: 'stage', busy: false, scopeControl: null,
    tables: [table, { ...table, name: 'Weekly Orders', type: 'view' }],
    contexts: [{ id: 'archive', kind: 'database', isCurrent: false, label: '持久库 · archive' }],
    onDatabase: vi.fn(), onSchema: vi.fn(), onRetry: vi.fn(), onTable: vi.fn(),
    onStructure: vi.fn(), onQuery: vi.fn(), onAnalysis: vi.fn(),
  };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('opens a zero-row table and dispatches each action for a filtered view by its actual identifier', () => {
  const props = sidebarProps();
  render(<WorkspaceSidebar {...props}/>);
  click('浏览 empty');
  expect(props.onTable).toHaveBeenCalledWith('empty');
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'weekly'}});
  expect(screen.queryByText('empty')).toBeNull();
  expect(screen.getByText('视图')).toBeTruthy();
  click('更多操作 Weekly Orders');
  click('查看结构 Weekly Orders');
  click('查前 100 行 Weekly Orders');
  click('分析 Weekly Orders');
  for (const callback of [props.onStructure, props.onQuery, props.onAnalysis]) {
    expect(callback).toHaveBeenCalledWith('Weekly Orders');
  }
});

it('allows returning to main and clears filters and expanded actions across databases', () => {
  const props = sidebarProps();
  const view = render(<WorkspaceSidebar {...props}/>);
  click('main');
  expect(props.onSchema).toHaveBeenCalledWith('main');
  fireEvent.change(screen.getByRole('searchbox'), {target: {value: 'archive'}});
  click('持久库 · archive');
  expect(props.onDatabase).toHaveBeenCalledWith('archive');
  view.rerender(<WorkspaceSidebar {...props} catalog="archive"/>);
  click('更多操作 empty');
  view.rerender(<WorkspaceSidebar {...props} catalog="demo"/>);
  expect(screen.queryByRole('button', {name:'分析 empty'})).toBeNull();
});

it('blocks stale resource access during refresh or metadata failure and offers retry', () => {
  const props = sidebarProps();
  const view = render(<WorkspaceSidebar {...props} busy/>);
  click('浏览 empty');
  expect(props.onTable).not.toHaveBeenCalled();
  view.rerender(<WorkspaceSidebar {...props} error="unavailable"/>);
  expect(screen.queryByText('empty')).toBeNull();
  click('重试');
  expect(props.onRetry).toHaveBeenCalledOnce();
});
