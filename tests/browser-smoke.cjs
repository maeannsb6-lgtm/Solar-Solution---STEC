'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..', 'dist');
const output = path.resolve(__dirname, '..', 'artifacts', 'browser');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const results = [];
let browser;

const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    const bytes = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});

async function state(page) {
  return page.evaluate(() => window.STECHousePreview.getState());
}

async function checkViewport(name, viewport, origin) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [], graphicsMessages=[];
  page.on('console',message=>{if(['error','warning'].includes(message.type()) && /WebGL|GL_|shader|framebuffer|THREE/.test(message.text()))graphicsMessages.push(message.text().slice(0,1200));});
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(origin + '/?qa=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.STECHousePreview && document.querySelector('#solar-packages.house-ready'), null, { timeout: 60000 });
    await page.locator('#solar-packages').evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await page.waitForFunction(() => window.STECHousePreview.getState().active);

    const canvas = page.locator('#world');
    assert(await canvas.isVisible(), name + ': rendered canvas is visible');
    const size = await canvas.boundingBox();
    assert(size.width > 0 && size.height > 0, name + ': canvas has a visible area');

    for (const [kw, panels] of [[3, 5], [6, 10], [10, 16]]) {
      await page.locator('[data-house-package="' + kw + '"]').click();
      await page.waitForFunction(expected => {
        const current = window.STECHousePreview.getState();
        return current.kw === expected.kw && current.panelCount === expected.panels;
      }, { kw, panels });
      assert.equal(await page.locator('[data-house-package="' + kw + '"]').getAttribute('aria-pressed'), 'true');
      assert.match(await page.locator('#package-explanation').innerText(), new RegExp(panels + ' rooftop panels'));
    }

    await page.locator('#package-transparency').click();
    await page.waitForFunction(() => window.STECHousePreview.getState().utilityOpen);
    assert.equal(await page.locator('#package-transparency').getAttribute('aria-expanded'), 'true');
    await page.locator('[data-house-focus="wiring"]').click();
    await page.waitForFunction(() => window.STECHousePreview.getState().focus === 'wiring');
    assert.equal((await state(page)).utilityOpen, true);
    await page.locator('#package-transparency').click();
    await page.waitForFunction(() => !window.STECHousePreview.getState().utilityOpen);

    await page.locator('#package-auto-rotate').click();
    await page.waitForFunction(() => window.STECHousePreview.getState().rotating);
    await page.locator('#package-reset').click();
    await page.waitForFunction(() => {
      const current = window.STECHousePreview.getState();
      return !current.rotating && !current.utilityOpen && current.focus === 'house';
    });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(overflow <= 2, name + ': no horizontal document overflow (' + overflow + 'px)');
    assert.deepEqual(errors, [], name + ': no uncaught browser exceptions');
    await page.screenshot({ path: path.join(output, name + '.png') });
    const houseId = await canvas.getAttribute('data-house-id');
    await page.evaluate(() => window.__qa.renderer.forceContextLoss());
    await page.waitForFunction(() => document.getElementById('world').dataset.graphicsState === 'lost');
    assert.equal(await page.locator('#package-transparency').isDisabled(), true);
    await page.evaluate(() => window.__qa.renderer.forceContextRestore());
    await page.waitForFunction(() => document.getElementById('world').dataset.graphicsState === 'ready', null, { timeout: 45000 });
    await page.waitForFunction(() => document.querySelector('#solar-packages.house-ready'));
    assert.equal(await canvas.getAttribute('data-house-id'), houseId, 'restoration reuses the same house');
    assert.equal((await state(page)).kw, 10, 'restoration preserves package selection');
    assert.equal(await page.locator('#package-transparency').isDisabled(), false);
    await page.locator('#package-transparency').click();
    await page.waitForFunction(() => window.STECHousePreview.getState().utilityOpen);
    assert.equal(await page.evaluate(() => window.__qa.renderer.getContext().isContextLost()), false);
    await page.evaluate(() => window.__qa.tick(1/60));

    const restoredPixel = await page.evaluate(() => {
      const gl = window.__qa.renderer.getContext(), rgba = new Uint8Array(4), beforeErrors=[];
      for(let i=0;i<16;i++){const e=gl.getError();if(!e)break;beforeErrors.push(e);}
      gl.readPixels(Math.floor(gl.drawingBufferWidth/2),Math.floor(gl.drawingBufferHeight/2),1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      return {rgba:[...rgba],beforeErrors,error:gl.getError(),framebufferBound:!!gl.getParameter(gl.FRAMEBUFFER_BINDING)};
    });
    console.log('STEC_GRAPHICS '+JSON.stringify({viewport:name,...restoredPixel,graphicsMessages}));
    assert.deepEqual(restoredPixel.beforeErrors,[],'restoration does not delete handles from a different context');
    assert.equal(restoredPixel.error,0,'restored framebuffer can be read');
    assert(restoredPixel.rgba[3]>0 && restoredPixel.rgba.slice(0,3).some(channel=>channel>0),'restored scene renders a nonblank pixel');

    results.push({ viewport: name, status: 'passed', packages: [3, 6, 10], controls: ['utility room', 'wiring', 'rotation', 'reset', 'graphics recovery'], overflow });
  } catch (error) {
    results.push({ viewport: name, status: 'failed', message: error.message, browserErrors: errors });
    await page.screenshot({ path: path.join(output, name + '-failure.png') }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    await checkViewport('desktop', { width: 1440, height: 900 }, origin);
    await checkViewport('mobile', { width: 390, height: 844 }, origin);

    const page = await browser.newPage();
    for (const [route, heading] of [['/privacy.html', 'Privacy Policy'], ['/terms.html', 'Portal Terms']]) {
      const response = await page.goto(origin + route);
      assert.equal(response.status(), 200, route);
      assert.match(await page.locator('h1').innerText(), new RegExp(heading, 'i'));
    }
    await page.close();
    console.log(JSON.stringify({ status: 'passed', checks: results, legalPages: 'passed' }, null, 2));
  } finally {
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
