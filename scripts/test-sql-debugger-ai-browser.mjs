import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const apiKey = process.env.GEMINI_API_KEY?.trim();
if (!apiKey) throw new Error('Set GEMINI_API_KEY for the live provider test.');
const model = process.env.SQL_DEBUGGER_GEMINI_MODEL || 'gemini-3.5-flash-lite';
const base = process.env.SQL_DEBUGGER_BASE_URL || 'http://127.0.0.1:5197/DuckDB_Editor_Pro/';
const output = process.env.SQL_DEBUGGER_OUTPUT || 'output/playwright/sql-debugger';
await mkdir(output, { recursive: true });

const browser = await chromium.launch({ args: ['--no-proxy-server'] });
let page;
try {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const original = 'SELECT 604 AS other_statement;\nSELECT SUM(qtyy) AS paid_total FROM ai_debug_fixture WHERE paid;\nSELECT 911 AS never_run';
  const editor = page.getByRole('textbox', { name: 'SQL 查询编辑器', exact: true });
  const stageMenu = page.getByRole('combobox', { name: '执行阶段', exact: true });
  const rowValue = page.getByRole('cell', { name: '18', exact: true });
  const diagnosisRequests = [];
  const providerStatuses = [];
  const providerCors = { 'access-control-allow-origin': new URL(base).origin };
  let allowDiagnosis = true;
  await page.addInitScript(modelName => {
    localStorage.setItem('duckdb_ai_provider', 'google');
    localStorage.setItem('duckdb_ai_model', modelName);
  }, model);
  await page.route('https://generativelanguage.googleapis.com/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const requestBody = request.postData() || '';
    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          ...providerCors,
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': request.headers()['access-control-request-headers'] || 'content-type, x-goog-api-key',
        },
      });
      return;
    }
    // Limit live use to the intended synthetic failure and its provider retries.
    if (!allowDiagnosis || request.method() !== 'POST' || !url.pathname.endsWith(':generateContent')
      || !requestBody.includes('【DuckDB 原始错误】') || !requestBody.includes('ai_debug_fixture')) {
      await route.abort();
      return;
    }
    diagnosisRequests.push(requestBody);
    url.searchParams.delete('key');
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: requestBody,
        redirect: 'error',
        signal: AbortSignal.timeout(25000),
      });
      providerStatuses.push(response.status);
      const body = await response.json();
      await route.fulfill({
        status: response.status,
        headers: providerCors,
        json: response.ok ? body : { error: { code: response.status, message: body.error?.status || 'Provider request failed' } },
      });
    } catch {
      providerStatuses.push('network-error');
      await route.fulfill({ status: 502, headers: providerCors, json: { error: { code: 502, message: 'Provider network error' } } });
    }
  });

  await page.goto(base, { waitUntil: 'commit' });
  await page.getByRole('button', { name: '新建查询', exact: true }).first().click({ timeout: 60000 });
  const originalTab = page.getByRole('tab', { name: /^查询 2/ });
  await page.getByRole('tab', { name: /^查询 2/, selected: true }).waitFor();
  await page.getByRole('button', { name: 'AI 模型设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'AI Provider 设置' });
  // The real credential stays in Node. The app uses its normal settings UI.
  await settings.locator('input[type="password"]').fill('live-test-placeholder');
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => localStorage.getItem('duckdb_ai_api_key')), null);
  const write = async sql => {
    await editor.click();
    await editor.press('Control+a');
    await page.keyboard.insertText(sql);
    await page.waitForFunction(text => document.querySelector('[aria-label="SQL 查询编辑器"]')?.textContent === text, sql.replaceAll('\n', ''));
  };
  await write('CREATE TABLE ai_debug_fixture(qty INTEGER, paid BOOLEAN);\nINSERT INTO ai_debug_fixture VALUES (7, TRUE), (5, FALSE), (11, TRUE);\nSELECT CAST(COUNT(*) AS INTEGER) AS fixture_rows FROM ai_debug_fixture');
  await editor.press('Control+Shift+Enter');
  await page.getByRole('cell', { name: '3', exact: true }).waitFor();
  await write(original);
  await page.locator('.cm-line').filter({ hasText: 'paid_total' }).click();
  await page.keyboard.press('End');
  await editor.press('Control+Enter');
  await page.getByText(/Binder Error: Referenced column "qtyy"/).waitFor();
  const failedOption = stageMenu.locator('option:checked');
  assert.match(await failedOption.textContent(), /第 2 行.*失败/);
  await page.getByRole('button', { name: 'AI 智能修复建议', exact: true }).click();

  const review = page.getByRole('button', { name: '在新标签页审阅', exact: true }).first();
  await review.waitFor({ timeout: 75000 }).catch(() => {
    throw new Error('The AI panel did not produce a reviewable SQL suggestion. Provider statuses: ' + providerStatuses.join(', '));
  });
  assert.ok(providerStatuses.includes(200));
  assert.match(diagnosisRequests[0], /Binder Error/);
  assert.doesNotMatch(diagnosisRequests[0], /other_statement|never_run/);
  allowDiagnosis = false;
  await review.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${output}/10-live-ai-diagnosis.png`, animations: 'disabled' });
  await review.click();
  await page.getByRole('tab', { name: /^AI 修正建议/, selected: true }).waitFor();
  const suggestedSql = await editor.locator('.cm-line').allTextContents();
  assert.match(suggestedSql.join('\n'),
    /^\s*SELECT\s+SUM\s*\(\s*"?qty"?\s*\)\s+AS\s+"?paid_total"?\s+FROM\s+"?ai_debug_fixture"?\s+WHERE\s+"?paid"?(?:\s*=\s*TRUE|\s+IS\s+TRUE)?\s*;?\s*$/i);
  assert.equal(await rowValue.count(), 0);
  assert.equal(await stageMenu.count(), 0);
  await page.getByRole('button', { name: '关闭面板', exact: true }).click();
  await editor.press('Control+Enter');
  await rowValue.waitFor();
  assert.match(await stageMenu.locator('option:checked').textContent(), /成功/);
  await page.screenshot({ path: `${output}/11-live-ai-rerun.png`, animations: 'disabled' });
  await originalTab.click();
  assert.equal(await editor.textContent(), original.replaceAll('\n', ''));
  assert.match(await failedOption.textContent(), /第 2 行.*失败/);
  console.log(`PASS live Gemini ${model}, failed-stage error context, review without execution, explicit rerun returned 18, original SQL preserved`);
} catch (error) {
  if (page) {
    console.log((await page.locator('body').ariaSnapshot()).slice(-5500));
    await page.screenshot({ path: `${output}/live-ai-failure.png`, animations: 'disabled' });
  }
  throw error;
} finally {
  await browser.close();
}
