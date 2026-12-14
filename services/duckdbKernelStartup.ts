import { AsyncDuckDB, type Logger } from '@duckdb/duckdb-wasm';

const DOWNLOAD_IDLE_MS = 25_000;
const WORKER_START_MS = 30_000;

export interface DuckDBStartupProgress {
  phase: 'downloading' | 'starting';
  attempt: number;
  bytesLoaded: number;
  bytesTotal: number;
}

export async function startDuckDBKernel(
  wasmUrl: string,
  createWorkers: readonly (() => Worker | Promise<Worker>)[],
  logger: Logger,
  report: (progress: DuckDBStartupProgress) => void,
): Promise<AsyncDuckDB> {
  let module: Blob;
  try {
    module = await downloadModule(wasmUrl, 1, report);
  } catch {
    module = await downloadModule(wasmUrl, 2, report);
  }

  const moduleUrl = URL.createObjectURL(module);
  try {
    let failure: unknown;
    for (const [index, createWorker] of createWorkers.entries()) {
      report({ phase: 'starting', attempt: index + 1, bytesLoaded: module.size, bytesTotal: module.size });
      try {
        return await startWorker(await createWorker(), logger, moduleUrl);
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
}

async function downloadModule(
  url: string,
  attempt: number,
  report: (progress: DuckDBStartupProgress) => void,
): Promise<Blob> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const resetIdleTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error('DuckDB WASM 下载超时，连接长时间没有收到数据。')), DOWNLOAD_IDLE_MS);
  };
  resetIdleTimer();
  try {
    report({ phase: 'downloading', attempt, bytesLoaded: 0, bytesTotal: 0 });
    const response = await fetch(url, {
      signal: controller.signal,
      cache: attempt === 1 ? 'default' : 'reload',
    });
    if (!response.ok) throw new Error(`DuckDB WASM 下载失败（HTTP ${response.status}）。`);
    if (!response.body) throw new Error('服务器未返回 DuckDB WASM 文件。');
    // Fetch yields decoded bytes. An encoded Content-Length would show progress over 100%.
    const encoding = response.headers.get('content-encoding');
    const bytesTotal = !encoding || encoding === 'identity'
      ? Number(response.headers.get('content-length')) || 0 : 0;
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let bytesLoaded = 0;
    let lastReport = performance.now();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value.byteLength) continue;
        resetIdleTimer();
        chunks.push(value as Uint8Array<ArrayBuffer>);
        bytesLoaded += value.byteLength;
        const now = performance.now();
        if (now - lastReport >= 100) {
          lastReport = now;
          report({ phase: 'downloading', attempt, bytesLoaded, bytesTotal });
        }
      }
    } finally {
      reader.releaseLock();
    }

    const module = new Blob(chunks, { type: 'application/wasm' });
    const signature = new Uint8Array(await module.slice(0, 4).arrayBuffer());
    if (signature.length !== 4 || signature[0] !== 0 || signature[1] !== 97 || signature[2] !== 115 || signature[3] !== 109) {
      throw new Error('服务器返回的 DuckDB WASM 文件无效。');
    }
    return module;
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    if (error instanceof TypeError) throw new Error('DuckDB WASM 下载失败，请检查网络连接。', { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function startWorker(worker: Worker, logger: Logger, moduleUrl: string): Promise<AsyncDuckDB> {
  let db: AsyncDuckDB | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onError: ((event: ErrorEvent) => void) | undefined;
  try {
    const workerFailure = new Promise<never>((_, reject) => {
      onError = event => reject(new Error(event.message || 'DuckDB Worker 无法加载。'));
      worker.addEventListener('error', onError);
      timer = setTimeout(() => reject(new Error('DuckDB WASM 内核编译或启动超时。')), WORKER_START_MS);
    });
    db = new AsyncDuckDB(logger, worker);
    await Promise.race([workerFailure, db.instantiate(moduleUrl)]);
    return db;
  } catch (error) {
    if (db) await db.terminate();
    else worker.terminate();
    throw error;
  } finally {
    clearTimeout(timer);
    if (onError) worker.removeEventListener('error', onError);
  }
}
