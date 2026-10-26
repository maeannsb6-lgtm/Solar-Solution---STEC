'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8');
const code = html.match(/<script type="text\/x-dc" data-dc-script>([\s\S]*?)<\/script>/)[1];
const clone = value => JSON.parse(JSON.stringify(value));

function createApp({ deferredState = false, document = {} } = {}) {
  const pending = [];
  class DCLogic {
    setState(update, done) {
      const apply = () => {
        this.state = { ...this.state, ...(typeof update === 'function' ? update(this.state) : update) };
        if (done) done();
      };
      if (deferredState) pending.push(apply);
      else apply();
    }
  }
  const context = {
    DCLogic, console, document, setTimeout, clearTimeout,
    window: {
      DataService: { isConfigured: () => false },
      ApprovedBoqRuntime: require('../approved-boq-runtime.js'),
    },
  };
  vm.runInNewContext(code + '\nglobalThis.App = Component;', context);
  const app = new context.App({});
  app.flushState = () => { while (pending.length) pending.shift()(); };
  return app;
}

function readyApp(count = 3, appOptions) {
  const app = createApp(appOptions);
  Object.assign(app.state, {
    activeStep: 'recommendation', bills: [6000, 6200, 6400], rate: 12,
    customer: { ...app.state.customer, name: 'Current Client', project: 'Current Project',
      location: 'Current Location', phone: '09171234567', email: 'client@example.test' },
  });
  // Duplicate capacities must keep their individual saved equipment and financials.
  const options = [6, 6, 10].slice(0, count).map((capacity, index) => {
    const option = clone(app.freezeAlternative(app.buildAlternative(index === 2 ? 'ongrid' : 'hybrid', capacity, app.state), app.state));
    option.id = option.optionId = option.key = 'saved-' + (index + 1);
    option.boq.panelTitle = 'Saved panel ' + (index + 1);
    option.boq.inverter.model = 'Saved inverter ' + (index + 1);
    option.pricing.finalProposalPrice = 300000 + index * 150000;
    option.pricing.monthlySavings = 4100 + index * 1300;
    option.pricing.paybackMonths = 36 + index * 12;
    return option;
  });
  app.state.configuredOptions = clone(options);
  app.state.savedAlternatives = clone(options);
  app.state.savedSignature = app.currentSelectionSignature(app.state);
  return app;
}

test('DC runtime updates reveal the format heading without requiring previous state', () => {
  const scrolls = [];
  const app = readyApp(3, { document: { scrollingElement: { scrollTo: value => scrolls.push(value) } } });
  for (const method of ['persistSession', 'debouncedCloudAutosave', 'maybeAutoSendProposal',
    'maybeArchiveGeneratedProposal', 'syncProposalPreviewModal', 'scrollToPendingTarget']) app[method] = () => {};
  app.goToGenerate();
  assert.doesNotThrow(() => app.componentDidUpdate({}));
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0].top, 0);
  app.selectVisualProposal(); app.componentDidUpdate({});
  assert.equal(scrolls.length, 1, 'selecting a format must preserve the reading position');
  app.openSelectedProposal(); app.componentDidUpdate({});
  assert.equal(scrolls.length, 2, 'the final document opens at the top');
  app.componentDidUpdate({});
  assert.equal(scrolls.length, 2, 'unrelated updates must not keep resetting scroll');
});

for (const manualDailyKwh of ['', '18.5']) {
  test(`generation builds a snapshot with ${manualDailyKwh ? 'manual' : 'automatic'} daily consumption`, () => {
    const app = readyApp();
    app.state.manualDailyKwh = manualDailyKwh;
    assert.equal(app.renderVals().dailyKwhInputValue, manualDailyKwh || '17.2');
    assert.doesNotThrow(() => app.generateProposal(), 'generation must not refer to renderVals local variables');
    assert.ok(app.state.proposalId);
    assert.equal(app.state.snapshot.id, app.state.proposalId);
    assert.equal(app.state.snapshot.manualDailyKwh, manualDailyKwh);
    assert.equal(app.state.snapshot.customer.name, 'Current Client');
    assert.deepEqual(clone(app.state.snapshot.savedAlternatives), clone(app.state.savedAlternatives));
  });
}

for (const format of ['visual', 'comparison']) {
  for (const count of [1, 2, 3]) {
    test(`fresh ${format} Generate action opens all ${count} saved option(s)`, () => {
      const app = readyApp(count);
      assert.equal(app.state.proposalId, '');
      assert.equal(app.state.snapshot, null);
      // This is the actual recommendation -> format card -> final Generate route.
      app.goToGenerate();
      assert.equal(app.state.activeStep, 'generate');
      if (format === 'comparison') app.selectComparisonProposal();
      else app.selectVisualProposal();
      assert.equal(app.state.selectedProposalFormat, format);
      assert.doesNotThrow(() => app.openSelectedProposal());
      assert.equal(app.state.view, format === 'comparison' ? 'comparison' : 'proposal');
      assert.ok(app.state.proposalId, 'the final action must prepare a proposal identity on a fresh visit');
      assert.equal(app.state.snapshot.documentFormat, format);
      assert.equal(app.state.snapshot.savedAlternatives.length, count);
      const values = app.renderVals();
      assert.equal(values.isProposalDocumentVisible, true);
      assert.equal(format === 'comparison' ? values.isComparisonView : values.isProposalView, true);
      const cards = format === 'comparison' ? values.comparisonPackages : values.portraitPages;
      assert.equal(cards.length, count);
      for (let index = 0; index < count; index++) {
        const card = cards[index];
        assert.equal(format === 'comparison' ? card.priceDisplay : card.investmentDisplay,
          (300000 + index * 150000).toLocaleString('en-US',
            { minimumFractionDigits: format === 'comparison' ? 2 : 0, maximumFractionDigits: format === 'comparison' ? 2 : 0 }));
        assert.equal(card.monthlySavingsDisplay, (4100 + index * 1300).toLocaleString('en-US'));
        assert.match(card.panelLine, new RegExp('Saved panel ' + (index + 1)));
        assert.match(format === 'comparison' ? card.inverterLine : card.inverterLines.join(' '),
          new RegExp('Saved inverter ' + (index + 1)));
      }
      const frozen = clone(app.state.snapshot);
      app.state.customer.name = 'Unsaved name';
      app.state.savedAlternatives.reverse();
      assert.deepEqual(clone(app.state.snapshot), frozen, 'later edits must not mutate the generated document');
    });
  }
}

test('final Generate waits for the new snapshot when state updates are deferred', () => {
  const app = readyApp(3, { deferredState: true });
  app.goToGenerate(); app.flushState();
  app.selectComparisonProposal(); app.flushState();
  app.openSelectedProposal(); app.flushState();
  assert.equal(app.state.view, 'comparison');
  assert.ok(app.state.proposalId);
  assert.equal(app.state.snapshot.documentFormat, 'comparison');
  assert.equal(app.state.snapshot.savedAlternatives.length, 3);
});

test('final Generate revalidates contact information after the format was selected', () => {
  const app = readyApp();
  app.goToGenerate();
  app.selectVisualProposal();
  app.state.customer.email = 'invalid-email';
  app.openSelectedProposal();
  assert.equal(app.state.view, 'calculator');
  assert.equal(app.state.activeStep, 'client');
  assert.ok(app.state.clientErrors.email);
  assert.match(app.state.clientTopError, /contact|email/i);
});

test('generating another format keeps a separate immutable PDF identity', () => {
  const app = readyApp(3);
  app.selectVisualProposal(); app.openSelectedProposal();
  const portraitId = app.state.proposalId;
  Object.assign(app.state, { view: 'calculator', activeStep: 'generate' });
  app.selectComparisonProposal(); app.openSelectedProposal();
  assert.equal(app.state.proposalId, portraitId + '-C');
  assert.equal(app.state.snapshot.documentFormat, 'comparison');
  Object.assign(app.state, { view: 'calculator', activeStep: 'generate' });
  app.selectVisualProposal(); app.openSelectedProposal();
  assert.equal(app.state.proposalId, portraitId);
});

test('reordering configured options creates a new document identity', () => {
  const app = readyApp(3);
  app.selectVisualProposal(); app.openSelectedProposal();
  const previousId = app.state.proposalId;
  Object.assign(app.state, { view: 'calculator', activeStep: 'generate' });
  app.state.configuredOptions.reverse();
  app.state.savedSignature = app.currentSelectionSignature(app.state);
  app.selectVisualProposal(); app.openSelectedProposal();
  assert.notEqual(app.state.proposalId, previousId);
  assert.deepEqual(clone(app.state.snapshot.savedAlternatives.map(option => option.optionId)), ['saved-3', 'saved-2', 'saved-1']);
});

test('final Generate refuses an empty saved selection with an actionable message', () => {
  const app = readyApp();
  app.goToGenerate();
  app.selectVisualProposal();
  app.state.savedAlternatives = [];
  app.state.configuredOptions = [];
  app.openSelectedProposal();
  assert.equal(app.state.view, 'calculator');
  assert.equal(app.state.activeStep, 'configuration');
  assert.match(app.state.generateBlockedMessage, /save|selection|option/i);
});

test('final Generate rejects a saved option without a valid investment', () => {
  const app = readyApp();
  app.goToGenerate();
  app.selectComparisonProposal();
  app.state.savedAlternatives[1].pricing.finalProposalPrice = 0;
  app.openSelectedProposal();
  assert.equal(app.state.view, 'calculator');
  assert.equal(app.state.activeStep, 'configuration');
  assert.match(app.state.generateBlockedMessage, /save|option|price/i);
});

test('final Generate rejects options changed since the saved selection', () => {
  const app = readyApp();
  app.goToGenerate();
  app.selectVisualProposal();
  app.state.configuredOptions[0].pricing.finalProposalPrice = 999999;
  app.openSelectedProposal();
  assert.equal(app.state.view, 'calculator');
  assert.equal(app.state.activeStep, 'configuration');
  assert.match(app.state.generateBlockedMessage, /unsaved|update|changed/i);
});

test('regeneration uses the current client and configured order instead of an older snapshot', () => {
  const app = readyApp(1);
  app.goToGenerate(); app.selectVisualProposal(); app.openSelectedProposal();
  const firstId = app.state.proposalId;
  assert.ok(firstId);
  const current = readyApp(3);
  Object.assign(app.state, {
    view: 'calculator', activeStep: 'recommendation',
    customer: { ...current.state.customer, name: 'Revised Client' },
    configuredOptions: clone([current.state.configuredOptions[2], current.state.configuredOptions[0], current.state.configuredOptions[1]]),
    savedAlternatives: clone(current.state.savedAlternatives),
  });
  app.state.savedSignature = app.currentSelectionSignature(app.state);
  app.goToGenerate(); app.selectComparisonProposal(); app.openSelectedProposal();
  assert.equal(app.state.view, 'comparison');
  assert.notEqual(app.state.proposalId, firstId);
  assert.equal(app.state.snapshot.customer.name, 'Revised Client');
  assert.deepEqual(clone(app.state.snapshot.savedAlternatives.map(option => option.optionId)), ['saved-3', 'saved-1', 'saved-2']);
  assert.equal(app.renderVals().comparisonPackages.length, 3);
});
