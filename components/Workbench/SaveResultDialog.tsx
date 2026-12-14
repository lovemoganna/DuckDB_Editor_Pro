import React, { useRef, useState } from 'react';
import { Database, Layers, Table2 } from 'lucide-react';
import { duckDBService } from '../../services/duckdbService';
import { toastService } from '../../services/toastService';
import { ModalShell, ActionButton, FormInput } from '../ui/Workbench';
import type { QueryResult } from '../../types';

export function SaveResultDialog({ result, sql, scope, origin, onClose, onSaved }: {
  result: QueryResult;
  sql: string;
  scope: { catalog: string; schema: string };
  origin: { label: string; suggestedName: string };
  onClose: () => void;
  onSaved: (kind: 'table' | 'view') => void;
}) {
  const [kind, setKind] = useState<'table' | 'view'>('table');
  const [name, setName] = useState(origin.suggestedName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const table = kind === 'table';
  const label = table ? '数据表' : '视图';
  const submit = async () => {
    if (pending.current || !name.trim()) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await duckDBService.saveQueryResult({ ...scope, name: name.trim() }, table
        ? { kind: 'table', table: result.arrowTable } : { kind: 'view', sql });
      toastService.success('已创建' + label + '「' + name.trim() + '」');
      onSaved(kind);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(/already exists/i.test(message) ? '名称已存在，请换一个名称。已有对象未被覆盖。' : message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <ModalShell open title="保存查询结果" icon={Database} size="sm"
      description={scope.catalog + '.' + scope.schema + ' · ' + origin.label}
      onClose={() => { if (!busy) onClose(); }}
      footer={<>
        <ActionButton size="sm" variant="ghost" disabled={busy} onClick={onClose}>取消</ActionButton>
        <ActionButton size="sm" variant="primary" loading={busy} disabled={busy || !name.trim()} onClick={submit}>
          {busy ? '正在创建…' : table ? '创建数据表' : '确认创建视图'}
        </ActionButton>
      </>}>
      <div className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="保存方式">
          {(['table', 'view'] as const).map(value => {
            const Icon = value === 'table' ? Table2 : Layers;
            return <button key={value} type="button" disabled={busy} aria-pressed={kind === value}
              onClick={() => { setKind(value); setError(''); }}
              className="flex h-8 items-center justify-center gap-2 rounded-md border border-monokai-border text-monokai-fg-muted hover:bg-monokai-surface aria-pressed:border-monokai-cyan aria-pressed:text-monokai-cyan">
              <Icon size={14} />{value === 'table' ? '保存为数据表' : '创建视图'}
            </button>;
          })}
        </div>
        <p className="leading-relaxed text-monokai-fg-muted">{table
          ? '保存本次查询返回的全部 ' + result.rows.length.toLocaleString() + ' 行。保留 SQL 的 LIMIT，忽略结果区搜索和分页，不重新读取来源。'
          : '保存实际执行的 SQL，包括 LIMIT。查询视图时重新读取来源。请确保远程文件可访问，且 SQL 中没有私密凭证。'}</p>
        {!table && <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded bg-monokai-bg p-2 select-text">{sql}</pre>}
        <label className="block space-y-1.5">
          <span>{label}名称</span>
          <FormInput autoFocus fontVariant="mono" disabled={busy} value={name}
            onFocus={event => event.target.select()}
            onChange={event => { setName(event.target.value); setError(''); }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void submit();
              }
            }} />
        </label>
        {scope.catalog === 'memory' && <p className="text-monokai-yellow">当前为内存库，刷新或关闭网页后可能丢失。</p>}
        {error && <p role="alert" className="break-words text-monokai-pink">{error}</p>}
      </div>
    </ModalShell>
  );
}
