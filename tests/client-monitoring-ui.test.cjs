'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ui = require('../client-monitoring-ui.js');
const html = fs.readFileSync(path.join(__dirname, '../app.html'), 'utf8');
const code = html.match(/<script type="text\/x-dc" data-dc-script>([\s\S]*?)<\/script>/)[1];
function app(service = {}) {
  const timers = [];
  class DCLogic { setState(update, callback) { this.state = { ...this.state, ...(typeof update === 'function' ? update(this.state) : update) }; if (callback) callback(); } }
  const context = { DCLogic, console, setTimeout: fn => timers.push(fn), clearTimeout() {},
    window: { DataService: { isConfigured: () => false, ...service }, STECMonitoringUI: ui, ApprovedBoqRuntime: require('../approved-boq-runtime.js') } };
  vm.runInNewContext(code + '\nglobalThis.App = Component;', context);
  return { instance: new context.App({}), timers };
}
test('monitoring renders real records and preserves missing values without unsafe links', () => {
  const records = [{ record_key: 'project:1', project_code: 'STEC1', client_name: 'Mae', client_email: 'mae@example.test', stage: 'assessment_started', sync_status: 'pending' },
    { record_key: 'proposal:P1', project_code: 'STEC1', proposal_id: 'P1', proposal_total: 0, email_status: 'sent', sync_status: 'synced', drive_file_url: 'https://drive.google.com/file/d/one/view' },
    { record_key: 'project:2', project_code: 'STEC2', email_status: 'failed', sync_status: 'failed', drive_file_url: 'javascript:alert(1)' }];
  assert.deepEqual(ui.summary(records), { clients: 2, proposals: 1, emailsSent: 1, attention: 1 });
  assert.equal(ui.rows(records, 'mae@example').length, 1);
  assert.equal(ui.rows(records)[2].hasDriveUrl, false);
  assert.match(ui.rows(records)[1].totalDisplay, /0\.00/);
  assert.equal(ui.rows(records)[0].totalDisplay, '');
  assert.equal(ui.googleUrl('https://drive.google.com.attacker.test/file/d/x/view'), '');
});
test('staff monitoring never loads or exposes records to a public client', async () => {
  let reads = 0;
  const { instance: a } = app({ isConfigured: () => true, monitoringStatus: async () => { reads++; return {}; }, adminListMonitoring: async () => { reads++; return { ok: true, data: [] }; } });
  a.state.monitoringRecords = [{ client_name: 'Private client', project_code: 'P1' }];
  await a.refreshMonitoring();
  assert.equal(reads, 0);
  assert.equal(a.monitoringValues().monitoringRows.length, 0);
  a.state.adminSession = { isAdmin: true };
  await a.refreshMonitoring();
  assert.equal(reads, 2);
});
test('staff can load every monitoring page without replacing earlier client records', async () => {
  const all = Array.from({ length: 109 }, (_, index) => ({ id: index + 1, record_key: 'project:' + index, project_code: 'P' + index }));
  const { instance: a } = app({ isConfigured: () => true, monitoringStatus: async () => ({ connected: false }),
    adminListMonitoring: async (limit, offset) => ({ ok: true, data: all.slice(offset, offset + limit), total: all.length,
      hasMore: offset + limit < all.length, nextOffset: offset + limit < all.length ? offset + limit : null }) });
  a.state.adminSession = { isAdmin: true };
  await a.refreshMonitoring(); assert.equal(a.state.monitoringRecords.length, 100); assert.equal(a.state.monitoringHasMore, true);
  await a.loadMoreMonitoring(); assert.equal(a.state.monitoringRecords.length, 109); assert.equal(a.state.monitoringHasMore, false);
  assert.match(a.monitoringValues().monitoringLoadedMessage, /109 of 109/);
});
test('generated proposal archival works without sending an email and runs once per document', async () => {
  const { instance: a, timers } = app({ isConfigured: () => true });
  Object.assign(a.state, { view: 'proposal', proposalId: 'P1', supabaseAccessToken: 'token', proposalEmail: '' });
  const blob = new Blob(['%PDF-test']);
  let saves = 0;
  a.getProposalPdfBlob = async () => blob;
  a.saveProposalDocument = async (value) => { assert.strictEqual(value, blob); saves++; };
  a.maybeArchiveGeneratedProposal(); a.maybeArchiveGeneratedProposal();
  assert.equal(timers.length, 1);
  timers[0](); await new Promise(resolve => setImmediate(resolve));
  assert.equal(saves, 1);
  assert.equal(a.state.emailStep, 'idle', 'saving a document must not open or send email');
});
test('email and archive reuse the same PDF capture and persisted file', async () => {
  const { instance: a } = app();
  a.state.proposalId = 'P1'; a.state.supabaseAccessToken = 'token';
  let captures = 0, saves = 0;
  a.buildProposalPdf = async () => { captures++; return { output: () => new Blob(['exact']) }; };
  const [first, second] = await Promise.all([a.getProposalPdfBlob(), a.getProposalPdfBlob()]);
  assert.strictEqual(first, second); assert.equal(captures, 1);
  a.persistProposalDocument = async () => { saves++; return { proposalId: 'P1' }; };
  await Promise.all([a.saveProposalDocument(first, 'a@example.test'), a.saveProposalDocument(second, 'a@example.test')]);
  assert.equal(saves, 1);
});
test('a changed document layout gets its own PDF identity and does not trigger another automatic email', () => {
  const { instance: a } = app();
  Object.assign(a.state, { proposalId: 'P1', snapshot: { id: 'P1' }, selectedProposalFormat: 'visual' });
  a.openProposalDocument('visual'); assert.equal(a.state.proposalId, 'P1');
  a.chooseComparison(); assert.equal(a.state.proposalId, 'P1-C');
  assert.equal(a.state.snapshot.documentFormat, 'comparison');
  assert.equal(a._autoEmailTriggeredFor, 'P1-C');
  a.chooseVisual(); assert.equal(a.state.proposalId, 'P1');
});
test('a layout changed during PDF capture cannot upload the old bytes as the new proposal', async () => {
  const { instance: a } = app();
  a.state.proposalId = 'P1';
  let finish;
  a.buildProposalPdf = () => new Promise(resolve => { finish = resolve; });
  const capture = a.getProposalPdfBlob();
  a.state.proposalId = 'P2';
  finish({ output: () => new Blob(['old document']) });
  await assert.rejects(capture, /layout changed/);
});
