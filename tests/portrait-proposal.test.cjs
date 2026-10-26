const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8');
const code = html.match(/<script type="text\/x-dc" data-dc-script>([\s\S]*?)<\/script>/)[1];
const clone = value => JSON.parse(JSON.stringify(value));

function createApp({ document = {}, browser = {} } = {}) {
  class DCLogic {
    setState(update, done) {
      this.state = { ...this.state, ...(typeof update === 'function' ? update(this.state) : update) };
      if (done) done();
    }
  }
  const context = {
    DCLogic, document, console, setTimeout, clearTimeout,
    window: {
      DataService: { isConfigured: () => false },
      ApprovedBoqRuntime: require('../approved-boq-runtime.js'),
      ...browser,
    },
  };
  vm.runInNewContext(code + '\nglobalThis.App = Component;', context);
  return new context.App({});
}

// Two options deliberately share 6 kW. A page must follow the saved record,
// not deduplicate by capacity or reuse the first option's equipment and price.
function savedOptions(app, count) {
  app.state.bills = [6000, 6200, 6400];
  app.state.rate = 12;
  app.state.customer = { ...app.state.customer, name: 'Saved Client', project: 'Saved Project', location: 'Saved Location' };
  return [6, 6, 10].slice(0, count).map((capacity, i) => {
    const systemType = i === 2 ? 'ongrid' : 'hybrid';
    const option = clone(app.freezeAlternative(app.buildAlternative(systemType, capacity, app.state), app.state));
    option.id = option.optionId = option.key = 'saved-option-' + (i + 1);
    option.boq.panelTitle = 'Frozen panel ' + (i + 1);
    option.boq.panelCount = 10 + i;
    option.boq.inverter.model = 'Frozen inverter ' + (i + 1);
    if (option.boq.battery) option.boq.battery.model = 'Frozen battery ' + (i + 1);
    option.pricing.finalProposalPrice = 300000 + i * 150000;
    option.pricing.monthlySavings = 4100 + i * 1300;
    option.pricing.paybackMonths = 36 + i * 12;
    return option;
  });
}

const pageFields = [
  'optionNumberLabel', 'capacityDisplay', 'systemTypeLabel', 'investmentDisplay',
  'monthlySavingsDisplay', 'annualSavingsDisplay', 'paybackDisplay',
  'panelLine', 'inverterLines', 'batteryLines',
];
const projectPage = page => Object.fromEntries(pageFields.map(key => [key, clone(page[key])]));

for (const count of [1, 2, 3]) {
  test(`portrait card shows exactly ${count} saved option page(s)`, () => {
    const app = createApp();
    app.state.savedAlternatives = savedOptions(app, count);
    const values = app.renderVals();
    assert.equal(values.portraitPages.length, count);
    for (let i = 0; i < count; i++) {
      const page = values.portraitPages[i];
      assert.deepEqual(projectPage(page), projectPage(values.savedAlternativeCards[i]));
      assert.equal(page.optionNumberLabel, 'OPTION ' + (i + 1));
      assert.equal(page.pageNumberLabel, 'Page ' + (i + 1) + ' of ' + count);
      assert.equal(page.systemSizeDisplay, i === 2 ? '10' : '6');
      assert.equal(page.investmentDisplay, [300000, 450000, 600000][i].toLocaleString('en-US'));
      assert.equal(page.monthlySavingsDisplay, [4100, 5400, 6700][i].toLocaleString('en-US'));
      assert.equal(page.annualSavingsDisplay, ([4100, 5400, 6700][i] * 12).toLocaleString('en-US'));
      assert.equal(page.paybackDisplay, (3 + i).toFixed(2));
      assert.match(page.panelLine, new RegExp('Frozen panel ' + (i + 1)));
      assert.match(page.inverterLines.join(' '), new RegExp('Frozen inverter ' + (i + 1)));
      assert.match(page.batteryLines.join(' '), i === 2 ? /No battery/ : new RegExp('Frozen battery ' + (i + 1)));
    }
    if (count > 1) {
      assert.equal(values.portraitPages[0].capacityDisplay, values.portraitPages[1].capacityDisplay);
      assert.notEqual(values.portraitPages[0].investmentDisplay, values.portraitPages[1].investmentDisplay);
    }
  });
}

for (const preview of [false, true]) {
  test(`${preview ? 'preview' : 'generated'} portrait pages keep frozen values after live edits`, () => {
    const app = createApp();
    app.state.savedAlternatives = savedOptions(app, 3);
    const frozenState = clone(app.state);
    if (preview) {
      app.state.previewSnapshot = frozenState;
      app.state.previewFormat = 'visual';
    } else {
      app.state.snapshot = frozenState;
      app.state.view = 'visual';
    }
    const before = clone(app.renderVals().portraitPages);
    app.state.rate = 99;
    app.state.capacityFactor = 10;
    app.state.customer.name = 'Unsaved Client';
    app.state.bills = [1, 2, 3];
    app.state.savedAlternatives[0].pricing.finalProposalPrice = 1;
    app.state.savedAlternatives[0].boq.inverter.model = 'Unsaved replacement';
    app.state.savedAlternatives.reverse();
    app.state.approvedBoqLines = [];
    assert.deepEqual(clone(app.renderVals().portraitPages), before);
  });
}

function exportFixture(count, { failAt = -1 } = {}) {
  const portrait = Array.from({ length: count }, (_, i) => {
    const content = {
      style: { transform: '', width: '' },
      getBoundingClientRect: () => ({ top: 40, height: 700 }),
    };
    const footer = { getBoundingClientRect: () => ({ top: 1000 }) };
    return {
      id: 'portrait-' + (i + 1), scrollWidth: 794, scrollHeight: 1123,
      content,
      querySelector: selector => selector === '.a4-page-content' ? content : selector === '.a4-footer' ? footer : null,
      querySelectorAll: () => [],
    };
  });
  const comparison = { id: 'comparison-page', scrollWidth: 1123, scrollHeight: 794, querySelectorAll: () => [] };
  const wrapper = {
    id: 'proposal-page',
    querySelectorAll: selector => selector === '.a4-visual-page' ? portrait : [],
  };
  const captured = [];
  const document = {
    getElementById: id => id === 'proposal-page' ? wrapper : id === 'comparison-page' ? comparison : null,
    fonts: { ready: Promise.resolve() },
  };
  class JsPdf {
    constructor(options) {
      this.options = options;
      this.addedPages = [];
      this.images = [];
      const landscape = options.orientation === 'landscape';
      this.internal = {
        pageSize: { getWidth: () => landscape ? 842 : 595, getHeight: () => landscape ? 595 : 842 },
        getNumberOfPages: () => 1 + this.addedPages.length,
      };
    }
    addPage(...args) { this.addedPages.push(args); }
    addImage(data, type, x, y, width, height) { this.images.push({ data, type, x, y, width, height }); }
  }
  const app = createApp({
    document,
    browser: {
      jspdf: { jsPDF: JsPdf },
      html2canvas: async (element, options) => {
        if (captured.length === failAt) throw new Error('Second option could not be rendered');
        captured.push({ element, options, transform: element.content?.style.transform });
        return {
          width: element.scrollWidth * 2, height: element.scrollHeight * 2,
          toDataURL: () => 'image-for-' + element.id,
        };
      },
    },
  });
  return { app, captured, portrait, comparison, document };
}

for (const count of [1, 2, 3]) {
  test(`portrait PDF captures each of ${count} option page(s) independently`, async () => {
    const { app, captured, portrait } = exportFixture(count);
    app.state.view = 'visual';
    const pdf = await app.buildProposalPdf();
    assert.equal(pdf.options.orientation, 'portrait');
    assert.equal(pdf.options.format, 'a4');
    assert.deepEqual(captured.map(item => item.element), portrait, 'never rasterize the entire long wrapper');
    assert.deepEqual(pdf.addedPages, Array.from({ length: count - 1 }, () => ['a4', 'portrait']));
    assert.deepEqual(pdf.images.map(item => item.data), portrait.map(page => 'image-for-' + page.id));
    for (const image of pdf.images) {
      assert.deepEqual([image.x, image.y, image.width, image.height], [0, 0, 595, 842]);
    }
  });
}

test('comparison preview captures one landscape page even when portrait pages exist', async () => {
  const { app, captured, comparison } = exportFixture(3);
  app.state.view = 'visual';
  app.state.previewFormat = 'comparison';
  const pdf = await app.buildProposalPdf();
  assert.equal(pdf.options.orientation, 'landscape');
  assert.deepEqual(pdf.addedPages, []);
  assert.deepEqual(captured.map(item => item.element), [comparison]);
});

test('a phone comparison export reflows the clone without cropping to phone dimensions', async () => {
  const { app, captured, comparison } = exportFixture(3);
  app.state.view = 'comparison';
  comparison.scrollWidth = 390;
  comparison.scrollHeight = 2400;
  await app.buildProposalPdf();
  const options = captured[0].options;
  assert(options.windowWidth > 1123, 'the capture viewport must accommodate the full landscape document');
  assert.equal(options.width, undefined, 'capture width follows the reflowed document');
  assert.equal(options.height, undefined, 'capture height follows all reflowed options');
  const styles = {};
  const clone = { style: { setProperty: (name, value) => { styles[name] = value; } } };
  options.onclone({ getElementById: id => id === 'comparison-page' ? clone : null });
  assert.equal(styles.width, '1123px');
  assert.equal(styles['max-width'], 'none');
  assert.equal(comparison.scrollWidth, 390, 'export never changes the live phone view');
});

test('export with no rendered proposal rejects rather than returning an empty PDF', async () => {
  const { app, document } = exportFixture(0);
  document.getElementById = () => null;
  await assert.rejects(() => app.buildProposalPdf(), /PDF|proposal|document|page|available/i);
});

test('an empty portrait wrapper cannot become a blank PDF page', async () => {
  const { app, captured } = exportFixture(0);
  await assert.rejects(() => app.buildProposalPdf(), /No saved proposal options/);
  assert.equal(captured.length, 0);
});

test('failure to capture a later option rejects the whole PDF instead of omitting that option', async () => {
  const { app, captured } = exportFixture(3, { failAt: 1 });
  await assert.rejects(() => app.buildProposalPdf(), /Second option could not be rendered/);
  assert.equal(captured.length, 1);
});

test('oversized page content is scaled for capture and its styles are restored', async () => {
  const { app, captured, portrait } = exportFixture(1);
  const content = portrait[0].content;
  content.style.transform = 'original';
  content.style.width = 'original-width';
  content.getBoundingClientRect = () => ({ top: 40, height: 1100 });
  await app.buildProposalPdf();
  assert.match(captured[0].transform, /^scale\(/);
  assert.equal(content.style.transform, 'original');
  assert.equal(content.style.width, 'original-width');
});
