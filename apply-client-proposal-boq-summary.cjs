#!/usr/bin/env node
'use strict';

// Client-facing proposal cleanup only.
// Removes the long per-item BOQ table from proposal option cards while preserving the complete
// frozen BOQ data, pricing calculations, saved alternatives, comparison math, PDFs and database.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const pattern = /\n\s*<!-- Frozen bill of quantities for THIS option\.[\s\S]*?<div style="overflow-x:auto;margin-bottom:8px">\s*<table[\s\S]*?<\/table>\s*<\/div>/g;
const matches = src.match(pattern) || [];
if (!matches.length) {
  throw new Error('[client-proposal-boq-summary] Client proposal BOQ table marker not found.');
}

src = src.replace(pattern, '\n            <!-- Detailed BOQ intentionally hidden from the client-facing proposal.\n                 Full frozen BOQ data remains available to pricing, saved options and internal logic. -->');

fs.writeFileSync(indexPath, src);
console.log('[client-proposal-boq-summary] Removed ' + matches.length + ' detailed client-facing BOQ table(s).');
