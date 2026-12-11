import { spawnSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const folder = new URL('../data/crud-lab/', import.meta.url);
const file = new URL('dashboard-ci.duckdb', folder);
await mkdir(folder, { recursive: true });
const sql = await readFile(new URL('../test/fixtures/dashboard-ci.sql', import.meta.url), 'utf8');
const result = spawnSync('duckdb', [fileURLToPath(file), '-bail', '-c', sql], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exitCode = result.status ?? 1;
