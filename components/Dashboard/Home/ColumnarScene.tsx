import { useEffect, useRef, useState } from 'react';
import type { ColumnarMode, ColumnarRenderer } from './columnarRenderer';
import './ColumnarScene.css';

const modes = [
  { id: 'layout', label: '矢量布局', description: '同类型的数据按列组成矢量。' },
  { id: 'projection', label: '列投影', description: '投影选取查询需要的列。' },
] as const;

export function ColumnarScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<ColumnarRenderer | null>(null);
  const modeRef = useRef<ColumnarMode>('layout');
  const [mode, setMode] = useState<ColumnarMode>('layout');
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window.WebGL2RenderingContext === 'undefined') return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    let mounted = true;
    let loading = false;
    let generation = 0;

    const start = () => {
      if (!visible || motion.matches || loading || rendererRef.current) return;
      const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
      if (!context) return;
      loading = true;
      const request = ++generation;
      void import('./columnarRenderer').then(({ mountColumnarRenderer }) => {
        if (!mounted || generation !== request || motion.matches || !visible) return;
        rendererRef.current = mountColumnarRenderer(canvas, context, modeRef.current, setRendered);
      }).catch(() => {
        if (mounted && generation === request) setRendered(false);
      }).finally(() => {
        if (generation === request) loading = false;
      });
    };

    const updateMotion = () => {
      if (motion.matches) {
        ++generation;
        loading = false;
        rendererRef.current?.dispose();
        rendererRef.current = null;
        setRendered(false);
      } else {
        start();
      }
    };

    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      if (rendererRef.current) rendererRef.current.setVisible(visible);
      else if (visible) start();
    });
    if (observer) observer.observe(canvas);
    else {
      visible = true;
      start();
    }
    motion.addEventListener('change', updateMotion);

    return () => {
      mounted = false;
      observer?.disconnect();
      motion.removeEventListener('change', updateMotion);
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, []);

  const selectMode = (value: ColumnarMode) => {
    modeRef.current = value;
    setMode(value);
    rendererRef.current?.setMode(value);
  };

  return (
    <figure className="columnar-scene" aria-label="DuckDB 列式存储示意" data-mode={mode} data-renderer={rendered ? 'webgl' : 'poster'}>
      <div className="columnar-scene-plot" aria-hidden="true">
        <div className="columnar-scene-poster">
          <div className="columnar-scene-grid" />
          <div className="columnar-scene-stacks">
            {[0, 1, 2, 3, 4, 5].map(column => (
              <div className="columnar-scene-stack" data-projected={column === 2 || column === 3} key={column}>
                {[0, 1, 2, 3].map(segment => <span key={segment} />)}
              </div>
            ))}
          </div>
        </div>
        <canvas ref={canvasRef} className="columnar-scene-canvas" />
      </div>
      <figcaption className="columnar-scene-caption">
        <span className="columnar-scene-description" aria-live="polite">
          {modes.find(option => option.id === mode)?.description}
        </span>
        <div className="columnar-scene-modes" role="group" aria-label="列式存储视图">
          {modes.map(option => (
            <button
              type="button"
              key={option.id}
              aria-pressed={option.id === mode}
              onClick={() => selectMode(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </figcaption>
    </figure>
  );
}
