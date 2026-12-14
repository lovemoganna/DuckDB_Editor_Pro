import { spawn } from 'child_process';
import os from 'os';
import path from 'path';
import fs from 'fs';

const EDGE_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9529;
const userData = path.join(os.tmpdir(), 'edge-showcase-' + Date.now());
const ARTIFACT_DIR = 'C:\\Users\\luoyu\\.gemini\\antigravity\\brain\\862db523-e197-4710-8359-94f209f5e679';

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  console.log('Starting Edge headless browser for showcase capture...');
  const edgeProc = spawn(EDGE_PATH, [
    `--remote-debugging-port=${PORT}`,
    '--remote-allow-origins=*',
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--window-size=1600,1020',
    `--user-data-dir=${userData}`,
    'http://localhost:5173/DuckDB_Editor_Pro/',
  ]);

  try {
    let pageWsUrl = null;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
        const pages = await res.json();
        const appPage = pages.find(p => p.url && p.url.includes('5173'));
        if (appPage && appPage.webSocketDebuggerUrl) {
          pageWsUrl = appPage.webSocketDebuggerUrl;
          break;
        }
      } catch (e) {}
      await delay(500);
    }

    if (!pageWsUrl) throw new Error('WebSocket URL not found on Edge debug port');

    const ws = new WebSocket(pageWsUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    let msgId = 1;
    const pendingHandlers = new Map();

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.id && pendingHandlers.has(data.id)) {
        const { resolve, reject } = pendingHandlers.get(data.id);
        pendingHandlers.delete(data.id);
        if (data.error) reject(data.error);
        else resolve(data.result);
      }
    };

    const call = (method, params = {}) => new Promise((resolve, reject) => {
      const id = msgId++;
      pendingHandlers.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await call('Page.enable');
    await call('Runtime.enable');

    const takeScreenshot = async (filename) => {
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      const targetPath = path.join(ARTIFACT_DIR, filename);
      fs.writeFileSync(targetPath, Buffer.from(data, 'base64'));
      console.log(`Saved screenshot: ${filename} (${Math.round(data.length / 1024)} KB)`);
    };

    console.log('Waiting for DuckDB and app to initialize...');
    for (let i = 0; i < 50; i++) {
      const evalRes = await call('Runtime.evaluate', {
        expression: `!document.body.innerText.includes('正在初始化') && !document.body.innerText.includes('DuckDB 正在初始化') && !!document.querySelector('header')`,
        returnByValue: true,
      });
      if (evalRes?.result?.value) break;
      await delay(800);
    }
    await delay(1500);

    // Seed demo data into DuckDB for realistic metrics and rich tables
    console.log('Seeding demo data...');
    await call('Runtime.evaluate', {
      expression: `(async () => {
        try {
          const { seedDemoWorkbenchData } = await import('/DuckDB_Editor_Pro/components/Workbench/seedWorkbenchData.ts');
          await seedDemoWorkbenchData();
          window.dispatchEvent(new CustomEvent('duckdb-schema-changed'));
          return true;
        } catch(e) {
          console.error(e);
          return false;
        }
      })()`,
      awaitPromise: true,
    });
    await delay(1500);

    // 1. Dashboard Dark
    console.log('1. Capturing Dashboard Dark...');
    await call('Runtime.evaluate', {
      expression: `(async () => {
        const { useUiTheme } = await import('/DuckDB_Editor_Pro/services/uiTheme.ts');
        useUiTheme.getState().setTheme('dark');
        const coreBtn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('工程核心'));
        if (coreBtn) coreBtn.click();
        const dashBtn = Array.from(document.querySelectorAll('[role="tab"], button')).find(b => (b.innerText || '').includes('仪表盘'));
        if (dashBtn) dashBtn.click();
      })()`,
      awaitPromise: true,
    });
    await delay(2000);
    await takeScreenshot('showcase-dashboard-dark.png');

    // 2. SQL Tab with Double-Click Table Query Execution
    console.log('2. Executing SQL and Capturing SQL Editor...');
    await call('Runtime.evaluate', {
      expression: `(async () => {
        const sqlTab = Array.from(document.querySelectorAll('[role="tab"], button')).find(b => (b.innerText || '').trim().startsWith('SQL'));
        if (sqlTab) sqlTab.click();
      })()`,
      awaitPromise: true,
    });
    await delay(1200);

    // Double-click on orders table in the left sidebar to execute
    await call('Runtime.evaluate', {
      expression: `(() => {
        const tableItem = Array.from(document.querySelectorAll('.group')).find(el => (el.innerText || '').includes('orde') || (el.innerText || '').includes('orders'));
        if (tableItem) {
          tableItem.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
        }
      })()`,
    });
    await delay(2500);
    await takeScreenshot('showcase-sql-dark.png');

    // 3. Export Modal
    console.log('3. Opening and Capturing Export Modal...');
    await call('Runtime.evaluate', {
      expression: `
        window.dispatchEvent(new CustomEvent('open-export-database-modal'));
      `,
    });
    await delay(1200);

    // Click on the Native DuckDB export format option
    await call('Runtime.evaluate', {
      expression: `
        const duckdbFormatCard = Array.from(document.querySelectorAll('div, button')).find(el => (el.innerText || '').includes('原生 DuckDB 二进制文件'));
        if (duckdbFormatCard) duckdbFormatCard.click();
      `,
    });
    await delay(800);
    await takeScreenshot('showcase-export-modal.png');

    // Close export modal specifically targeting dialog close button
    console.log('Closing Export Modal...');
    await call('Runtime.evaluate', {
      expression: `(() => {
        const dialog = document.querySelector('[role="dialog"]');
        if (dialog) {
          const xBtn = dialog.querySelector('header button');
          if (xBtn) xBtn.click();
          else {
            const cancelBtn = Array.from(dialog.querySelectorAll('button')).find(b => (b.innerText || '').trim() === '取消');
            if (cancelBtn) cancelBtn.click();
          }
        }
      })()`,
    });
    await delay(1000);

    // 4. Analysis Hub (透视分析)
    console.log('4. Navigating to Analysis Hub...');
    await call('Runtime.evaluate', {
      expression: `
        const analyticsDomainBtn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('分析洞察'));
        if (analyticsDomainBtn) analyticsDomainBtn.click();
      `,
    });
    await delay(600);
    await call('Runtime.evaluate', {
      expression: `
        const analysisTab = Array.from(document.querySelectorAll('[role="tab"], button')).find(b => (b.innerText || '').trim() === '分析');
        if (analysisTab) analysisTab.click();
      `,
    });
    await delay(1200);

    // Select the '透视表' subview in Analysis Hub
    await call('Runtime.evaluate', {
      expression: `
        const pivotBtn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('透视表'));
        if (pivotBtn) pivotBtn.click();
      `,
    });
    await delay(2000);
    await takeScreenshot('showcase-analysis-dark.png');

    // 4.5 Schema View (ER 关系图)
    console.log('4.5 Navigating to Schema View...');
    await call('Runtime.evaluate', {
      expression: `
        const coreDomainBtn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('工程核心'));
        if (coreDomainBtn) coreDomainBtn.click();
        const schemaTab = Array.from(document.querySelectorAll('[role="tab"], button')).find(b => (b.innerText || '').trim().startsWith('Schema'));
        if (schemaTab) schemaTab.click();
      `,
    });
    await delay(2000);
    await takeScreenshot('showcase-schema-dark.png');

    // 5. Light Theme - Dashboard
    console.log('5. Toggling Light Theme & Capturing Dashboard...');
    await call('Runtime.evaluate', {
      expression: `(async () => {
        const { useUiTheme } = await import('/DuckDB_Editor_Pro/services/uiTheme.ts');
        useUiTheme.getState().setTheme('light');
        
        const coreBtn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('工程核心'));
        if (coreBtn) coreBtn.click();
      })()`,
      awaitPromise: true,
    });
    await delay(600);
    await call('Runtime.evaluate', {
      expression: `
        const dashBtn = Array.from(document.querySelectorAll('[role="tab"], button')).find(b => (b.innerText || '').includes('仪表盘'));
        if (dashBtn) dashBtn.click();
      `,
    });
    // Wait for dashboard cards to stabilize
    await delay(2500);
    await takeScreenshot('showcase-dashboard-light.png');

    // 6. Light Theme - SQL
    console.log('6. Capturing SQL Editor in Light Theme...');
    await call('Runtime.evaluate', {
      expression: `
        const sqlTab = Array.from(document.querySelectorAll('[role="tab"], button')).find(b => (b.innerText || '').trim().startsWith('SQL'));
        if (sqlTab) sqlTab.click();
      `,
    });
    await delay(800);
    await call('Runtime.evaluate', {
      expression: `
        const runBtn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('运行') || (b.title || '').includes('运行'));
        if (runBtn) runBtn.click();
      `,
    });
    await delay(2000);
    await takeScreenshot('showcase-sql-light.png');

    console.log('All showcase screenshots captured successfully!');
    ws.close();
  } finally {
    edgeProc.kill();
  }
}

main().catch(err => {
  console.error('Error during showcase capture:', err);
  process.exit(1);
});
