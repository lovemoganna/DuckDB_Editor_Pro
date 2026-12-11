
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const url = process.env.STUDIO_QA_URL || 'http://127.0.0.1:4173/DuckDB_Editor_Pro/';
const dest = resolve(process.env.STUDIO_QA_OUT || 'output/playwright/home-scene');
await mkdir(dest, { recursive: true });
const browser = await chromium.launch({args:['--no-proxy-server','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
const failures=[];
const watch = page => page.on('pageerror', e => failures.push(e.message));
const scene = page => page.locator('.columnar-scene');
const ready = page => page.getByRole('button',{name:'新建查询',exact:true}).waitFor({timeout:120000});
const checkWidth = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
try {
 const page = await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
 watch(page);
 await page.addInitScript(() => {
   window.columnarDraws = 0;
   const draw = WebGL2RenderingContext.prototype.drawElementsInstanced;
   WebGL2RenderingContext.prototype.drawElementsInstanced = function (...args) {
     if (this.canvas.classList?.contains('columnar-scene-canvas')) window.columnarDraws++;
     return draw.apply(this,args);
   };
 });
 await page.goto(url,{waitUntil:'commit'});
 await ready(page);
 await page.locator('.columnar-scene[data-renderer="webgl"]').waitFor({timeout:90000});
 assert.ok(await page.evaluate(()=>window.columnarDraws)>0);
 assert.ok(await scene(page).locator('canvas').evaluate(canvas =>
   canvas.width <= canvas.clientWidth * 1.5 && canvas.height <= canvas.clientHeight * 1.5));
 await page.screenshot({path:resolve(dest,'after-desktop.png'),fullPage:true,animations:'disabled',scale:'css'});
 const projection=page.getByRole('button',{name:'列投影',exact:true});
 await projection.focus();
 await projection.press('Enter');
 assert.equal(await projection.getAttribute('aria-pressed'),'true');
 await page.waitForTimeout(400);
 const settled=await page.evaluate(()=>window.columnarDraws);
 await page.waitForTimeout(500);
 assert.equal(await page.evaluate(()=>window.columnarDraws),settled);
 await page.screenshot({path:resolve(dest,'after-projection.png'),fullPage:true,animations:'disabled',scale:'css'});
 const theme = page.getByRole('button',{name:/切换为浅色模式|切换浅色/}).first();
 await theme.click();
 await page.waitForFunction(() => document.documentElement.dataset.theme === 'light' &&
   getComputedStyle(document.querySelector('.studio-action--primary')).backgroundColor === 'rgb(52, 73, 28)');
 await page.screenshot({path:resolve(dest,'after-light.png'),fullPage:true,animations:'disabled',scale:'css'});
 for(const width of [1024,768,390]) { await page.setViewportSize({width,height:844}); await checkWidth(page); }
 await page.screenshot({path:resolve(dest,'after-mobile.png'),fullPage:true,animations:'disabled',scale:'css'});
 const loss = await scene(page).locator('canvas').evaluate(canvas=>{const ext=canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');ext?.loseContext();return !!ext;});
 assert.equal(loss,true);
 await page.locator('.columnar-scene[data-renderer="poster"]').waitFor();
 await page.getByRole('button',{name:'新建查询',exact:true}).click();
 await page.getByRole('textbox',{name:'SQL 查询编辑器'}).waitFor();
 console.log('PASS real WebGL2 drawing, capped 1.5 DPR, keyboard projection, zero idle draws, light theme, narrow widths, context-loss fallback, SQL navigation');
 const fallback = await browser.newPage({viewport:{width:390,height:844}});
 watch(fallback);
 await fallback.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(kind,...args){return kind.startsWith('webgl')?null:original.call(this,kind,...args);};});
 await fallback.goto(url,{waitUntil:'commit'});
 await ready(fallback);
 assert.equal(await scene(fallback).getAttribute('data-renderer'),'poster');
 await fallback.getByRole('button',{name:'列投影',exact:true}).click();
 assert.equal(await scene(fallback).getAttribute('data-mode'),'projection');
 await fallback.screenshot({path:resolve(dest,'after-no-webgl.png'),fullPage:true,animations:'disabled',scale:'css'});
 await fallback.getByRole('button',{name:'导入数据',exact:true}).click();
 await fallback.getByRole('dialog').first().waitFor();
 const reduced=await browser.newPage({reducedMotion:'reduce'});
 watch(reduced);
 const graphicsRequests=[];
 reduced.on('request',req=>{if(/columnarRenderer[-.]/.test(req.url()))graphicsRequests.push(req.url());});
 await reduced.goto(url,{waitUntil:'commit'});
 await ready(reduced);
 assert.equal(await scene(reduced).getAttribute('data-renderer'),'poster');
 assert.deepEqual(graphicsRequests,[]);
 assert.deepEqual(failures,[]);
 console.log('PASS no-WebGL poster interaction and import, reduced-motion skips renderer, no page errors');
} finally { await browser.close(); }
