// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startDuckDBKernel } from './duckdbKernelStartup';

const instantiate = vi.hoisted(() => vi.fn<() => Promise<void>>());

vi.mock('@duckdb/duckdb-wasm', () => ({
  AsyncDuckDB: class {
    constructor(_logger: unknown, private readonly worker: Worker) {}
    instantiate() { return instantiate(); }
    async terminate() { this.worker.terminate(); }
  },
}));

const driver = () => Object.assign(new EventTarget(), { terminate: vi.fn() }) as unknown as Worker;
const wasmSignature = Uint8Array.of(0, 97, 115, 109);
const logger = { log: vi.fn() };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  instantiate.mockReset();
});

describe('DuckDB kernel startup', () => {
  it('keeps downloading while bytes arrive even after the previous 60-second deadline', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(stream) {
        setTimeout(() => stream.enqueue(wasmSignature), 20_000);
        setTimeout(() => stream.enqueue(Uint8Array.of(1)), 40_000);
        setTimeout(() => stream.enqueue(Uint8Array.of(0)), 60_000);
        setTimeout(() => stream.close(), 80_000);
      },
    })));
    vi.stubGlobal('fetch', fetch);
    instantiate.mockResolvedValue(undefined);
    const result = startDuckDBKernel('/engine.wasm', [driver], logger, vi.fn());
    const completed = expect(result).resolves.toBeDefined();

    await vi.advanceTimersByTimeAsync(80_000);
    await completed;
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('aborts a stalled download and bypasses the cache on the automatic retry', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn()
      .mockImplementationOnce((_url, { signal }: RequestInit) => new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      }))
      .mockResolvedValueOnce(new Response(wasmSignature));
    vi.stubGlobal('fetch', fetch);
    instantiate.mockResolvedValue(undefined);
    const result = startDuckDBKernel('/engine.wasm', [driver], logger, vi.fn());
    const completed = expect(result).resolves.toBeDefined();

    await vi.advanceTimersByTimeAsync(25_000);
    await completed;
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetch).toHaveBeenNthCalledWith(2, '/engine.wasm', expect.objectContaining({ cache: 'reload' }));
  });

  it('terminates a failed worker and recompiles the same download with the fallback worker', async () => {
    const first = driver();
    const fallback = driver();
    const fetch = vi.fn().mockResolvedValue(new Response(wasmSignature));
    vi.stubGlobal('fetch', fetch);
    instantiate.mockImplementationOnce(() => {
      queueMicrotask(() => first.dispatchEvent(new Event('error')));
      return new Promise(() => {});
    }).mockResolvedValueOnce(undefined);

    await startDuckDBKernel('/engine.wasm', [() => first, () => fallback], logger, vi.fn());

    expect(first.terminate).toHaveBeenCalledOnce();
    expect(fallback.terminate).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(instantiate).toHaveBeenCalledTimes(2);
  });
});
