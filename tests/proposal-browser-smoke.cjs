'use strict';
// Run with NODE_PATH pointing at a Playwright installation. This serves the real
// frontend, uses the normal customer flow, and reopens a real persisted project
// fixture to cover independent options with duplicate capacities. No app hooks.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'artifacts', 'browser');
const report = { status: 'running', scope: 'Local frontend; no cloud writes, email, or admin access.', checks: [], warnings: [], blockedWrites: [] };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg' };
let browser;
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    if (pathname === '/runtime-config.js') {
      return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('window.STEC_GOOGLE_MAPS_API_KEY="";window.STEC_SUPABASE_URL="";window.STEC_SUPABASE_ANON_KEY="";');
    }
    const data = await fs.readFile(file);
    if (pathname === '/supabase-client.js') {
      // app.html includes public deployment defaults after runtime-config.js.
      // Clear them at the real client initialization boundary for this isolated
      // local server, so no backend connection or auto-archive is attempted.
      return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(
        'window.STEC_SUPABASE_URL="";window.STEC_SUPABASE_ANON_KEY="";\n' + data.toString('utf8'));
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(data);
  } catch { res.writeHead(404).end(); }
});
const clone = value => JSON.parse(JSON.stringify(value));

async function savedFixture() {
  const html = await fs.readFile(path.join(root, 'app.html'), 'utf8');
  const code = html.match(/<script type="text\/x-dc" data-dc-script>([\s\S]*?)<\/script>/)[1];
  class DCLogic { setState(update, done) { this.state = { ...this.state, ...(typeof update === 'function' ? update(this.state) : update) }; if (done) done(); } }
  const scope = { DCLogic, console, document: {}, setTimeout, clearTimeout, window: { DataService: { isConfigured: () => false }, ApprovedBoqRuntime: require('../approved-boq-runtime.js') } };
  vm.runInNewContext(code + '\nglobalThis.App = Component;', scope);
  const app = new scope.App({});
  Object.assign(app.state, { activeStep: 'recommendation', bills: [6000, 6200, 6400], rate: 12,
    customer: { ...app.state.customer, name: 'Demo Solar Client', project: 'Three saved solar options', location: 'Cebu City, Philippines', phone: '09000000000', email: 'proposal-browser-test@example.invalid' } });
  const options = [6, 6, 10].map((kw, i) => {
    const option = clone(app.freezeAlternative(app.buildAlternative(i === 2 ? 'ongrid' : 'hybrid', kw, app.state), app.state));
    option.id = option.optionId = option.key = 'browser-saved-' + (i + 1);
    option.boq.panelTitle = 'Saved solar panel ' + (i + 1);
    option.boq.inverter.model = 'Saved inverter ' + (i + 1);
    option.pricing.finalProposalPrice = 300000 + i * 150000;
    option.pricing.monthlySavings = 4100 + i * 1300;
    option.pricing.paybackMonths = 36 + i * 12;
    return option;
  });
  app.state.configuredOptions = clone(options);
  app.state.savedAlternatives = clone(options);
  app.state.savedSignature = app.currentSelectionSignature(app.state);
  const result = app.validateSavedSelection(app.state);
  assert(result.ok, 'Browser fixture must pass the production saved-selection gate: ' + result.message);
  let persisted;
  scope.localStorage = { setItem: (_key, value) => { persisted = JSON.parse(value); } };
  app.projectId = 'proposal-browser-fixture';
  app.persistSession();
  assert(persisted, 'Use the production session serializer');
  return persisted;
}

async function screenshot(page, name, locator) {
  const file = path.join(out, name + '.png');
  if (locator) await locator.screenshot({ path: file, animations: 'disabled' });
  else await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
  const bytes = await fs.readFile(file);
  assert(bytes.length > 10000, name + ' must contain substantial visible content');
  return path.basename(file);
}

async function contextFor(viewport, fixture) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce', acceptDownloads: true });
  await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    // This deliberately guards all service writes, even if a developer's browser
    // configuration changes. PDF generation itself remains completely real.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && url.hostname !== '127.0.0.1') {
      report.blockedWrites.push({ method: req.method(), path: url.pathname });
      return route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"External writes disabled during local proposal verification"}' });
    }
    return route.continue();
  });
  if (fixture) await context.addInitScript(data => {
    const id = 'proposal-browser-fixture';
    localStorage.setItem('stec_project_id', id);
    localStorage.setItem('stec_session_' + id, JSON.stringify(data));
  }, fixture);
  return context;
}

async function dismissIntroduction(page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss Sol introduction', exact: true });
  if (await dismiss.isVisible()) await dismiss.click();
}

async function normalFlow(page) {
  await page.locator('#sec-client input[name="name"]').waitFor({ state: 'visible' });
  await dismissIntroduction(page);
  await page.locator('input[name="name"]').fill('Demo Solar Client');
  await page.locator('input[name="project"]').fill('Normal recommendation proposal');
  await page.locator('#client-field-phone').fill('09000000000');
  await page.locator('#client-field-email').fill('proposal-browser-test@example.invalid');
  await page.locator('#client-field-email').press('Tab');
  await page.getByRole('button', { name: 'Continue to Energy Profile →', exact: true }).click();
  const bills = page.locator('#sec-energy input[type="number"][data-index]');
  await bills.first().waitFor({ state: 'visible' });
  for (let i = 0; i < await bills.count(); i++) await bills.nth(i).fill('6000');
  await bills.last().press('Tab');
  await page.getByRole('button', { name: 'Continue to Technical Inspection →', exact: true }).click();
  await page.getByRole('button', { name: 'Skip Technical Inspection', exact: true }).click();
  await page.getByRole('button', { name: '+ Add Recommended Option', exact: true }).click();
  const critical = page.getByRole('radiogroup', { name: 'Critical loads', exact: true });
  if (await critical.isVisible()) await critical.getByRole('radio', { name: /^No\b/ }).click();
  await page.getByRole('button', { name: 'Next: Choose Capacity →', exact: true }).click();
  const recommended = page.getByRole('button', { name: 'Use Recommended System', exact: true });
  if (await recommended.isVisible()) await recommended.click();
  await page.getByRole('button', { name: 'Next: Configure Components →', exact: true }).click();
  const acknowledge = page.getByRole('button', { name: 'I understand — continue', exact: true });
  if (await acknowledge.isVisible()) await acknowledge.click();
  await dismissIntroduction(page);
  await page.getByRole('button', { name: 'Next: Review Option →', exact: true }).click();
  await page.getByRole('button', { name: 'Save & Continue to Proposal', exact: true }).click();
  await page.getByRole('button', { name: 'Continue →', exact: true }).click();
  await page.locator('#sec-finance').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Continue to Recommendation & Final Review →', exact: true }).click();
  await page.locator('#sec-recommendation').waitFor({ state: 'visible' });
}

async function verifyFormats(page, name, optionCount) {
  await page.locator('#sec-recommendation').getByRole('button', { name: 'Generate Proposal →', exact: true }).first().click();
  await page.locator('#sec-generate').waitFor({ state: 'visible' });
  const heading = page.getByRole('heading', { name: 'Choose Your Proposal Format', exact: true });
  await heading.waitFor({ state: 'visible' });
  const headingPosition = await heading.evaluate(el => {
    const r = el.getBoundingClientRect(), topbar = document.querySelector('.app-topbar')?.getBoundingClientRect();
    const y = Math.max(r.top + 1, Math.min(r.bottom - 1, r.top + r.height / 2));
    const hit = document.elementFromPoint(r.left + r.width / 2, y);
    return { top: r.top, bottom: r.bottom, topbarBottom: topbar?.bottom, inViewport: r.top >= 0 && r.bottom <= innerHeight, hit: hit === el || el.contains(hit) };
  });
  assert(headingPosition.inViewport && headingPosition.hit && headingPosition.top >= headingPosition.topbarBottom, name + ': format heading is clipped/covered: ' + JSON.stringify(headingPosition));
  assert.equal(await page.locator('#sec-generate .portrait-mini-sheet').count(), optionCount);
  assert.equal(await page.locator('#sec-generate .fmt-feat').count(), 9);
  await screenshot(page, name + '-formats');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(overflow <= 2, name + ': format screen has horizontal overflow: ' + overflow);
  for (const format of ['visual', 'comparison']) {
    if (format === 'comparison') {
      await page.getByRole('button', { name: '← Formats', exact: true }).click();
      await page.locator('#sec-generate').waitFor({ state: 'visible' });
    }
    await page.locator('#select-' + format + '-proposal-btn').click();
    const generate = page.getByRole('button', { name: 'Generate the selected proposal', exact: true });
    assert.equal(await generate.isEnabled(), true);
    // Playwright's click checks visibility and any assistant overlay at the actual CTA.
    await generate.click();
    const doc = page.locator(format === 'visual' ? '#proposal-page' : '#comparison-page');
    await doc.waitFor({ state: 'visible', timeout: 30000 });
    assert.match(await doc.innerText(), /Demo Solar Client/);
    const cards = doc.locator(format === 'visual' ? '.a4-visual-page' : '.comparison-card');
    assert.equal(await cards.count(), optionCount, 'All saved alternatives reach the generated document');
    for (let i = 0; i < optionCount; i++) {
      const text = await cards.nth(i).innerText();
      for (const expected of [/savings/i, /payback/i, /inverter/i, /investment/i]) assert.match(text, expected);
      if (optionCount === 3) {
        assert.match(text, new RegExp('Saved inverter ' + (i + 1)));
        assert.match(text, new RegExp((300000 + i * 150000).toLocaleString('en-US')));
        assert.match(text, new RegExp((4100 + i * 1300).toLocaleString('en-US')));
      }
    }
    await screenshot(page, name + '-' + format + '-document', format === 'visual' ? cards.first() : doc);
    const downloadEvent = page.waitForEvent('download', { timeout: 120000 });
    await page.getByRole('button', { name: 'Download PDF', exact: true }).click();
    const download = await downloadEvent;
    const file = path.join(out, name + '-' + format + '.pdf');
    await download.saveAs(file);
    assert.equal(await download.failure(), null);
    const bytes = await fs.readFile(file);
    assert(bytes.length > 20000, 'PDF contains substantial rendered content');
    // jsPDF writes page dictionaries and MediaBoxes as uncompressed metadata.
    // Keep this smoke test runnable in the existing Playwright-only CI install.
    const source = bytes.toString('latin1');
    assert(source.startsWith('%PDF-'), 'Download has a PDF header');
    const pageCount = (source.match(/\/Type\s*\/Page\b/g) || []).length;
    assert.equal(pageCount, format === 'visual' ? optionCount : 1);
    const dimensions = [...source.matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(match => {
      const size = { width: Number(match[3]) - Number(match[1]), height: Number(match[4]) - Number(match[2]) };
      assert(format === 'visual' ? size.height > size.width : size.width > size.height, 'Correct A4 orientation');
      return size;
    });
    assert.equal(dimensions.length, pageCount, 'Each page has an explicit paper size');
    assert((source.match(/\/Subtype\s*\/Image\b/g) || []).length >= pageCount, 'Each PDF page includes captured proposal content');
    assert.equal(await page.locator('.pv-body [role="alert"]:visible').count(), 0);
    report.checks.push({ name, format, status: 'passed', options: optionCount, features: 9, headingPosition, pdf: path.basename(file), bytes: bytes.length, pages: pageCount, dimensions });
    console.log(JSON.stringify(report.checks.at(-1)));
    await fs.writeFile(path.join(out, 'proposal-results.json'), JSON.stringify(report, null, 2));
  }
}

async function runViewport(origin, name, viewport, fixture) {
  const context = await contextFor(viewport, fixture), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(30000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', req => { if (!/maps|tile|fonts/.test(req.url())) report.warnings.push({ url: new URL(req.url()).origin + new URL(req.url()).pathname, error: req.failure()?.errorText }); });
  try {
    await page.goto(origin + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    if (fixture) { await page.locator('#sec-recommendation').waitFor({ state: 'visible', timeout: 60000 }); await dismissIntroduction(page); }
    else await normalFlow(page);
    await verifyFormats(page, name, fixture ? 3 : 1);
    assert.deepEqual(errors, [], 'No uncaught JavaScript exceptions');
  } catch (error) {
    await screenshot(page, name + '-failure').catch(() => {});
    report.checks.push({ name, status: 'failed', error: error.message, browserErrors: errors,
      visibleText: (await page.locator('body').innerText().catch(() => '')).slice(0, 10000) });
    throw error;
  } finally { await context.close(); }
}

(async () => {
  await fs.mkdir(out, { recursive: true });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  if (process.env.PROPOSAL_SERVER_ONLY === '1') {
    console.log('Proposal verification server: ' + origin);
    return;
  }
  try {
    browser = process.env.PROPOSAL_BROWSER_CDP
      ? await chromium.connectOverCDP(process.env.PROPOSAL_BROWSER_CDP)
      : await chromium.launch({ headless: true });
    const fixture = await savedFixture();
    await runViewport(origin, 'proposal-desktop', { width: 1440, height: 1000 }, null);
    await runViewport(origin, 'proposal-mobile', { width: 390, height: 844 }, fixture);
    assert.deepEqual(report.blockedWrites, [], 'Local proposal generation never attempts remote writes or email');
    report.status = 'passed';
  } catch (error) {
    report.status = 'failed';
    report.error = error.message;
    throw error;
  } finally {
    await fs.writeFile(path.join(out, 'proposal-results.json'), JSON.stringify(report, null, 2));
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
