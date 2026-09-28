const assert = require('node:assert/strict');
const fs = require('node:fs');

const runtime = require(require('node:path').join(__dirname, '..', 'approved-boq-runtime.js'));
const service = fs.readFileSync(require('node:path').join(__dirname, '..', 'data-service.js'), 'utf8');
const migration = fs.readFileSync(require('node:path').join(__dirname, '..', 'supabase', 'migrations', '0031_freeze_saved_alternative_boq.sql'), 'utf8');

assert.equal(typeof runtime.getScope, 'function', 'approved BOQ scope gate is missing');
assert.equal(typeof runtime.freezeRows, 'function', 'approved BOQ row freezer is missing');
assert.equal(typeof runtime.buildSections, 'function', 'frozen BOQ section renderer is missing');
assert(service.includes(".eq('active', true)"), 'runtime query must read active approvals only');
assert(service.includes('loadApprovedBoqLines'), 'runtime must load the complete approved BOQ');
assert(migration.includes('boq_snapshot_version'), 'saved alternatives do not persist snapshot provenance');
assert(migration.includes('boq_lines'), 'saved alternatives do not persist raw approved lines');
assert(migration.includes('boq_payload'), 'saved alternatives do not persist rendered BOQ payload');
assert(migration.includes("coalesce(v_alt ->> 'boqSource', '') <> 'google_sheets'"), 'Google Sheets source is not required');
assert(migration.includes('engineeringBoq,family'), 'saved payload family is not validated');
assert(migration.includes('engineeringBoq,version'), 'saved payload version is not validated');

console.log('proposal BOQ freezing guards passed');
