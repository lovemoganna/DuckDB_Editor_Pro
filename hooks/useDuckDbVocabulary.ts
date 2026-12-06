import { useEffect, useSyncExternalStore } from 'react';
import { duckDBService } from '../services/duckdbService';
import { buildDuckDbVocabulary, defaultDuckDbVocabulary, type DuckDbFunctionRow } from '../services/sql/duckdbDialect';

let vocabulary = defaultDuckDbVocabulary;
let requested = 0;
let pending = false;
let loaded = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const snapshot = () => vocabulary;

function publish(next: typeof vocabulary) {
  vocabulary = next;
  listeners.forEach(listener => listener());
}

async function refresh() {
  if (pending || loaded) return;
  pending = true;
  const request = requested;
  try {
    const [functions, types] = await Promise.all([
      duckDBService.readQuery(`SELECT function_name, function_type, description, parameter_types, return_type
        FROM duckdb_functions() WHERE internal AND function_type IN ('scalar', 'aggregate', 'table', 'macro', 'table_macro', 'pragma')`),
      duckDBService.readQuery('SELECT DISTINCT type_name FROM duckdb_types() WHERE internal'),
    ]) as [DuckDbFunctionRow[], { type_name: string }[]];
    if (request === requested && functions.length && types.length) {
      publish(buildDuckDbVocabulary(functions, types));
      loaded = true;
    }
  } catch { /* Use the bundled vocabulary when metadata is unavailable. */ }
  finally {
    pending = false;
    if (request !== requested && listeners.size) void refresh();
  }
}

function invalidate(reset: boolean) {
  requested++;
  loaded = false;
  if (reset) publish(defaultDuckDbVocabulary);
  if (listeners.size) void refresh();
}

if (typeof window !== 'undefined') {
  window.addEventListener('duckdb-kernel-restarted', () => invalidate(true));
  window.addEventListener('duckdb-extension-loaded', () => invalidate(false));
}

export function useDuckDbVocabulary() {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => { void refresh(); }, []);
  return current;
}
