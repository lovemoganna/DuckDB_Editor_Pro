// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { duckDBService } from '../services/duckdbService';
import { useDuckDbVocabulary } from './useDuckDbVocabulary';

vi.mock('../services/duckdbService', () => ({ duckDBService: { readQuery: vi.fn() } }));

it('uses the offline catalog on failure and refreshes after a successful extension load', async () => {
  const read = vi.mocked(duckDBService.readQuery).mockRejectedValue(new Error('catalog unavailable'));
  const { result } = renderHook(useDuckDbVocabulary);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(result.current.functions.has('list_transform')).toBe(true);
  expect(result.current.types.has('UHUGEINT')).toBe(true);

  read.mockImplementation(async sql => sql.includes('duckdb_functions')
    ? [{ function_name: 'extension_demo', function_type: 'scalar', parameter_types: ['VARCHAR'], return_type: 'JSON' }]
    : [{ type_name: 'JSON' }]);
  act(() => window.dispatchEvent(new CustomEvent('duckdb-extension-loaded')));
  await waitFor(() => expect(result.current.functions.has('extension_demo')).toBe(true));
  expect(result.current.types.has('JSON')).toBe(true);

  read.mockRejectedValue(new Error('kernel initializing'));
  act(() => window.dispatchEvent(new CustomEvent('duckdb-kernel-restarted')));
  expect(result.current.functions.has('extension_demo')).toBe(false);
  expect(result.current.functions.has('list_transform')).toBe(true);
});
