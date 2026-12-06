import React from 'react';
import { PanelLeft, PanelRight } from 'lucide-react';
import { DrawerShell } from './Workbench';

type Side = 'left' | 'right';

export const WorkspacePanelToggle = React.forwardRef<HTMLButtonElement, {
  id: string; label: string; side: Side; open: boolean; onClick: () => void;
}>(({ id, label, side, open, onClick }, ref) => {
  const Icon = side === 'left' ? PanelLeft : PanelRight;
  return <button ref={ref} type="button" className="inline-flex min-h-9 shrink-0 items-center gap-2 rounded border border-monokai-border px-2.5 text-[13px] text-monokai-fg hover:bg-monokai-hover max-sm:min-h-11" aria-expanded={open} aria-controls={id}
    title={`${open ? '收起' : '展开'}${label}`} onClick={onClick}><Icon size={16} aria-hidden="true" />{label}</button>;
});
WorkspacePanelToggle.displayName = 'WorkspacePanelToggle';

export function WorkspaceSidePanel({ id, label, side, open, compact, onClose, className, style, drawerActions, children }: {
  id: string; label: string; side: Side; open: boolean; compact: boolean; onClose: () => void;
  className?: string; style?: React.CSSProperties; drawerActions?: React.ReactNode; children: React.ReactNode;
}) {
  if (compact && !open) return <div id={id} hidden />;
  if (compact) return <DrawerShell open={open} title={label} side={side} onClose={onClose}
    closeLabel={`收起${label}`} size="sm" className="!w-[min(88vw,24rem)]" headerActions={drawerActions} contentClassName="!p-0 flex flex-col">
    <div id={id} className="flex min-h-0 flex-1">{children}</div>
  </DrawerShell>;
  return <div id={id} hidden={!open} className={open ? className : undefined} style={open ? style : undefined}>{children}</div>;
}
