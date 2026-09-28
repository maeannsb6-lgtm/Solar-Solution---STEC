const assert = require('node:assert/strict');
const fs = require('node:fs');

const runtime = require(require('node:path').join(__dirname, '..', 'approved-boq-runtime.js'));
const service = fs.readFileSync(require('node:path').join(__dirname, '..', 'data-service.js'), 'utf8');
const app = fs.readFileSync(require('node:path').join(__dirname, '..', 'app.html'), 'utf8');
const standardParser = fs.readFileSync(require('node:path').join(__dirname, '..', 'supabase', 'functions', 'boq-adapter', 'parsers', 'standard.ts'), 'utf8');
const migration = fs.readFileSync(require('node:path').join(__dirname, '..', 'supabase', 'migrations', '0031_freeze_saved_alternative_boq.sql'), 'utf8');

assert.equal(typeof runtime.getScope, 'function', 'approved BOQ scope gate is missing');
assert.equal(typeof runtime.freezeRows, 'function', 'approved BOQ row freezer is missing');
assert.equal(typeof runtime.buildSections, 'function', 'frozen BOQ section renderer is missing');
assert(service.includes(".eq('active', true)"), 'runtime query must read active approvals only');
assert(service.includes('loadApprovedBoqLines'), 'runtime must load the complete approved BOQ');
assert(app.includes('window.DataService.loadApprovedBoqLines()'), 'app must call the exported approved BOQ loader');
assert(!app.includes('loadApprovedBoqMajorComponents'), 'app must not call the removed BOQ loader name');
assert(!standardParser.includes('lookupUnitCost'), 'Standard BOQ prices must not fall back to Quotation');
assert(!standardParser.includes("if (code === 'H') continue"), 'Standard Section H must come from the BOQ tab');
assert(migration.includes('boq_snapshot_version'), 'saved alternatives do not persist snapshot provenance');
assert(migration.includes('boq_lines'), 'saved alternatives do not persist raw approved lines');
assert(migration.includes('boq_payload'), 'saved alternatives do not persist rendered BOQ payload');
assert(migration.includes("coalesce(v_alt ->> 'boqSource', '') <> 'google_sheets'"), 'Google Sheets source is not required');
assert(migration.includes('engineeringBoq,family'), 'saved payload family is not validated');
assert(migration.includes('engineeringBoq,version'), 'saved payload version is not validated');

console.log('proposal BOQ freezing guards passed');
