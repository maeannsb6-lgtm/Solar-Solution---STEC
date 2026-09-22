const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'solar-energy.html'), 'utf8');
const service = fs.readFileSync(require('node:path').join(__dirname, '..', 'data-service.js'), 'utf8');

assert(html.includes("blocking.push('BOQ configuration is not yet approved for this system."), 'missing approved-BOQ hard gate');
assert(!html.includes('documented temporary legacy fallback'), 'new Hybrid proposals must not silently use legacy fallback');
assert(html.includes('lines: JSON.parse(JSON.stringify(boq.approvedBoqLines || []))'), 'raw approved rows are not frozen');
assert(html.includes('validateFrozenAlternativeBoq(a)'), 'saved-option frozen BOQ gate is missing');
assert(html.includes('boqSnapshotVersion:'), 'saved-option BOQ version is not persisted');
assert(html.includes('boqPayload: a.boq || null'), 'complete saved-option BOQ payload is not persisted');
assert(html.includes('engineeringBoq: a.boq ? a.boq.engineeringBoq : null'), 'generated proposal payload lacks BOQ provenance');
assert(html.includes('boqLines: a.boq && Array.isArray(a.boq.lines) ? a.boq.lines : []'), 'generated proposal payload lacks frozen BOQ rows');
assert(service.includes(".eq('active', true)"), 'runtime query must read active approvals only');
assert(service.includes('loadApprovedBoqLines'), 'runtime must load the complete approved BOQ');

console.log('proposal BOQ freezing guards passed');
