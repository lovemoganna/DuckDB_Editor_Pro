import {
  AmbientLight, BoxGeometry, BufferAttribute, BufferGeometry, Color, DirectionalLight,
  EdgesGeometry, InstancedMesh, LineBasicMaterial, LineSegments, MeshStandardMaterial,
  Object3D, OrthographicCamera, Scene, WebGLRenderer,
} from 'three';

export type ColumnarMode = 'layout' | 'projection';

export interface ColumnarRenderer {
  setMode: (mode: ColumnarMode) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const columns = 6;
const blocks = 4;
const columnSpacing = 1.02;
const blockSpacing = 0.255;
const projectionDuration = 280;

export function mountColumnarRenderer(
  canvas: HTMLCanvasElement,
  context: WebGL2RenderingContext,
  initialMode: ColumnarMode,
  onReady: (ready: boolean) => void,
): ColumnarRenderer {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.setClearColor(0, 0);

  const scene = new Scene();
  const camera = new OrthographicCamera(-5, 5, 2.5, -2.5, 0.1, 36);
  camera.position.set(4.2, 4.2, 8.5);
  camera.lookAt(0, 0.57, 0.1);

  scene.add(new AmbientLight(0xffffff, 1.35));
  const key = new DirectionalLight(0xffffff, 2);
  key.position.set(-3, 8, 5);
  scene.add(key);
  const fill = new DirectionalLight(0xffffff, 0.4);
  fill.position.set(5, 2, -4);
  scene.add(fill);

  const blockGeometry = new BoxGeometry(0.86, 0.205, 2.25);
  const material = new MeshStandardMaterial({ roughness: 0.83, metalness: 0.035 });
  const mesh = new InstancedMesh(blockGeometry, material, columns * blocks);
  mesh.frustumCulled = false;
  scene.add(mesh);

  const edgeGeometry = new EdgesGeometry(blockGeometry);
  const edgeTemplate = edgeGeometry.getAttribute('position');
  const edgePositions = new Float32Array(columns * blocks * edgeTemplate.count * 3);
  const edges = new BufferGeometry();
  const edgeAttribute = new BufferAttribute(edgePositions, 3);
  edges.setAttribute('position', edgeAttribute);
  const edgeMaterial = new LineBasicMaterial({ transparent: true, opacity: 0.54 });
  const edgeLines = new LineSegments(edges, edgeMaterial);
  edgeLines.frustumCulled = false;
  scene.add(edgeLines);

  const gridVertices: number[] = [];
  for (let x = -4.6; x <= 4.61; x += 0.4) gridVertices.push(x, -0.02, -2.4, x, -0.02, 2.4);
  for (let z = -2.4; z <= 2.41; z += 0.4) gridVertices.push(-4.6, -0.02, z, 4.6, -0.02, z);
  const gridGeometry = new BufferGeometry();
  gridGeometry.setAttribute('position', new BufferAttribute(new Float32Array(gridVertices), 3));
  const gridMaterial = new LineBasicMaterial({ transparent: true, opacity: 0.58 });
  scene.add(new LineSegments(gridGeometry, gridMaterial));

  const transform = new Object3D();
  const instanceColor = new Color();
  let accent = new Color();
  let secondary = new Color();
  let neutral = new Color();
  let muted = new Color();
  let light = false;
  let frame = 0;
  let available = true;
  let visible = true;
  let disposed = false;
  let ready = false;
  let from = initialMode === 'projection' ? 1 : 0;
  let toward = from;
  let progress = from;
  let since = 0;

  const updatePalette = () => {
    const styles = getComputedStyle(canvas);
    const color = (property: string, fallback: string) => styles.getPropertyValue(property).trim() || fallback;
    const accentHex = color('--columnar-accent', '#cbea64');
    light = document.documentElement.dataset.theme === 'light';
    accent = new Color(accentHex);
    secondary = new Color(color('--columnar-secondary', '#728046'));
    neutral = new Color(color('--columnar-neutral', '#383e34'));
    muted = new Color(color('--columnar-muted', '#191d19'));
    edgeMaterial.color.set(color('--columnar-edge', '#727d64'));
    gridMaterial.color.set(color('--columnar-grid', '#383e35'));
  };

  const updateBlocks = () => {
    let offset = 0;
    for (let column = 0; column < columns; column += 1) {
      const projected = column === 2 || column === 3;
      for (let block = 0; block < blocks; block += 1) {
        const index = column * blocks + block;
        const x = (column - (columns - 1) / 2) * columnSpacing;
        const y = 0.12 + block * blockSpacing + (projected ? progress * 0.28 : 0);
        const z = projected ? progress * (0.33 + 0.09 * block) : -progress * 0.13;
        transform.position.set(x, y, z);
        transform.updateMatrix();
        mesh.setMatrixAt(index, transform.matrix);

        if (projected) instanceColor.copy(block === blocks - 1 ? accent : secondary).lerp(accent, progress * 0.46);
        else instanceColor.copy(neutral).lerp(muted, progress * (light ? 0.32 : 0.7));
        mesh.setColorAt(index, instanceColor);

        for (let vertex = 0; vertex < edgeTemplate.count; vertex += 1) {
          edgePositions[offset++] = edgeTemplate.getX(vertex) + x;
          edgePositions[offset++] = edgeTemplate.getY(vertex) + y;
          edgePositions[offset++] = edgeTemplate.getZ(vertex) + z;
        }
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    edgeAttribute.needsUpdate = true;
  };

  const draw = () => {
    if (disposed || !available || !visible || document.hidden) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;

    const density = Math.min(window.devicePixelRatio || 1, 1.5);
    if (canvas.width !== Math.floor(width * density) || canvas.height !== Math.floor(height * density)) {
      renderer.setPixelRatio(density);
      renderer.setSize(width, height, false);
    }
    const ratio = width / height;
    const span = Math.max(3.9, 8.15 / ratio);
    camera.left = -span * ratio / 2;
    camera.right = span * ratio / 2;
    camera.top = span / 2;
    camera.bottom = -span / 2;
    camera.updateProjectionMatrix();

    updateBlocks();
    renderer.render(scene, camera);
    if (!ready) {
      ready = true;
      onReady(true);
    }
  };

  const animate = (timestamp: number) => {
    frame = 0;
    if (disposed || !available || !visible || document.hidden) return;
    const time = Math.min((timestamp - since) / projectionDuration, 1);
    const eased = 1 - (1 - time) ** 3;
    progress = from + (toward - from) * eased;
    draw();
    if (time < 1) frame = requestAnimationFrame(animate);
  };

  const renderPaletteChange = () => {
    updatePalette();
    draw();
  };

  const resetAfterVisibilityChange = () => {
    if (!document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
      progress = toward;
      draw();
    }
  };

  const contextLost = (event: Event) => {
    event.preventDefault();
    available = false;
    ready = false;
    cancelAnimationFrame(frame);
    frame = 0;
    onReady(false);
  };

  const contextRestored = () => {
    available = true;
    progress = toward;
    draw();
  };

  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw);
  resize?.observe(canvas);
  window.addEventListener('resize', draw);
  const theme = new MutationObserver(renderPaletteChange);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  canvas.addEventListener('webglcontextlost', contextLost);
  canvas.addEventListener('webglcontextrestored', contextRestored);
  document.addEventListener('visibilitychange', resetAfterVisibilityChange);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    resize?.disconnect();
    theme.disconnect();
    canvas.removeEventListener('webglcontextlost', contextLost);
    canvas.removeEventListener('webglcontextrestored', contextRestored);
    document.removeEventListener('visibilitychange', resetAfterVisibilityChange);
    window.removeEventListener('resize', draw);
    mesh.dispose();
    blockGeometry.dispose();
    material.dispose();
    edgeGeometry.dispose();
    edges.dispose();
    edgeMaterial.dispose();
    gridGeometry.dispose();
    gridMaterial.dispose();
    renderer.dispose();
  };

  try {
    renderPaletteChange();
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    setMode(mode) {
      const next = mode === 'projection' ? 1 : 0;
      if (next === toward) return;
      from = progress;
      toward = next;
      since = performance.now();
      if (available && visible && !document.hidden && !frame) frame = requestAnimationFrame(animate);
    },
    setVisible(nextVisible) {
      if (visible === nextVisible) return;
      visible = nextVisible;
      resetAfterVisibilityChange();
    },
    dispose,
  };
}
