import React, { useLayoutEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import { useWorkspacePreference } from '../../hooks/useWorkspacePanels';
import { WorkspaceSidePanel } from '../ui/WorkspaceSidePanel';

const limits = {
  left: { min: 280, max: 480, initial: 320, fraction: 0.28 },
  right: { min: 240, max: 650, initial: 500, fraction: 0.32 },
};

type Props = Pick<React.ComponentProps<typeof WorkspaceSidePanel>,
  'id' | 'label' | 'side' | 'open' | 'compact' | 'onClose' | 'children'>;

export function SqlSidePanel({ children, ...props }: Props) {
  const { id, label, side, open, compact } = props;
  const { min, max, initial, fraction } = limits[side];
  const [preferred, save] = useWorkspacePreference<number>(`duckdb-sql-${side}-width`, initial,
    value => typeof value === 'number' && value >= min && value <= max);
  const grip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [preview, setPreview] = useState<number>();
  const [ceiling, setCeiling] = useState(max);
  const direction = side === 'left' ? 1 : -1;
  const width = Math.min(preview ?? preferred, ceiling);
  const clamp = (px: number) => Math.min(ceiling, Math.max(min, Math.round(px)));

  useLayoutEffect(() => {
    const grid = grip.current?.closest('.sql-workbench-grid');
    if (!grid || !open || compact || typeof ResizeObserver === 'undefined') return;
    const measure = () => setCeiling(Math.max(min, Math.min(max, Math.round(grid.clientWidth * fraction))));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => {
      observer.disconnect();
      drag.current = null;
      setPreview(undefined);
    };
  }, [open, compact, fraction, min, max]);

  return (
    <WorkspaceSidePanel {...props} drawerContentClassName="sql-workbench"
      className="h-full shrink-0 flex relative" style={{ width }}>
      {children}
      {!compact && open && (
        <div ref={grip} role="separator" tabIndex={0} aria-orientation="vertical"
          aria-label={`调整${label}宽度`} aria-controls={id}
          aria-valuemin={min} aria-valuemax={ceiling} aria-valuenow={width} aria-valuetext={`${width} 像素`}
          title={`拖动或按左右键调整${label}宽度，双击或按 Enter 恢复默认`}
          className={`group absolute inset-y-0 z-20 flex w-2 touch-none cursor-col-resize items-center justify-center
            hover:bg-monokai-cyan/20 focus-visible:bg-monokai-cyan/20 active:bg-monokai-cyan/25
            ${side === 'left' ? '-right-1' : '-left-1'}`}
          onDoubleClick={() => save(initial)}
          onKeyDown={event => {
            if (event.altKey || event.ctrlKey || event.metaKey || drag.current) return;
            const step = event.shiftKey ? 1 : 16;
            switch (event.key) {
              case 'ArrowLeft': save(clamp(width - direction * step)); break;
              case 'ArrowRight': save(clamp(width + direction * step)); break;
              case 'Home': save(min); break;
              case 'End': save(ceiling); break;
              case 'Enter': save(initial); break;
              default: return;
            }
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, x: event.clientX, width };
          }}
          onPointerMove={event => {
            const start = drag.current;
            if (start?.id === event.pointerId) setPreview(clamp(start.width + direction * (event.clientX - start.x)));
          }}
          onPointerUp={event => {
            const start = drag.current;
            if (start?.id !== event.pointerId) return;
            const next = clamp(start.width + direction * (event.clientX - start.x));
            if (next !== start.width) save(next);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            setPreview(undefined);
          }}>
          <GripVertical aria-hidden size={16} className="pointer-events-none shrink-0 rounded bg-monokai-surface text-monokai-cyan opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100" />
        </div>
      )}
    </WorkspaceSidePanel>
  );
}

