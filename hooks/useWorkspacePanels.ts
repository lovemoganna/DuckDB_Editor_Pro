import { useCallback, useEffect, useRef, useState } from 'react';

type Side = 'left' | 'right';
type OpenPanels = Record<Side, boolean>;

export function useWorkspacePreference<T extends string | number | boolean>(key: string, initial: T, accepts: (value: unknown) => boolean) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      return accepts(stored) ? stored as T : initial;
    } catch { return initial; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Session state remains usable. */ }
  }, [key, value]);
  return [value, setValue] as const;
}

export function useWorkspacePanels(workspace: 'home' | 'sql', compactWidth: number) {
  const [desktopLeft, setDesktopLeft] = useWorkspacePreference<boolean>(`duckdb-${workspace}-left-open`, true, value => typeof value === 'boolean');
  const [desktopRight, setDesktopRight] = useWorkspacePreference<boolean>(`duckdb-${workspace}-right-open`, false, value => typeof value === 'boolean');
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.innerWidth < compactWidth);
  const [drawer, setDrawer] = useState<Side | null>(null);
  const leftTrigger = useRef<HTMLButtonElement>(null);
  const rightTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const resize = () => {
      const next = window.innerWidth < compactWidth;
      setCompact(next);
      if (!next) setDrawer(null);
    };
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [compactWidth]);

  const setOpen = useCallback((side: Side, open: boolean, restoreFocus = true) => {
    if (compact) setDrawer(current => open ? side : current === side ? null : current);
    else (side === 'left' ? setDesktopLeft : setDesktopRight)(open);
    if (!open && restoreFocus) {
      const trigger = side === 'left' ? leftTrigger : rightTrigger;
      if (compact) requestAnimationFrame(() => trigger.current?.focus());
      else trigger.current?.focus();
    }
  }, [compact, setDesktopLeft, setDesktopRight]);

  const open: OpenPanels = compact ? { left: drawer === 'left', right: drawer === 'right' } : { left: desktopLeft, right: desktopRight };
  return { compact, open, setOpen, leftTrigger, rightTrigger };
}
