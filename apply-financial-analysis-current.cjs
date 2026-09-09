#!/usr/bin/env node
'use strict';

// Targeted Financial Analysis build pipeline for the current checked-in index.html.
// It only prepares compatibility for the existing finance-only revision scripts, applies them,
// then generates runtime config. It intentionally does not run the broader option-builder or
// engineering revision pipeline.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

// The existing finance revision was authored against a build that carried this harmless state
// marker. The current source already contains the option-builder UI but not that marker, so add
// it only as a compatibility anchor for the finance transform. It is not read by runtime logic.
if (!src.includes('    optionDraftStartedAt: null,')) {
  const anchor = "    activeStep: 'client',";
  if (!src.includes(anchor)) throw new Error('[financial-analysis-current] activeStep state anchor not found.');
  src = src.replace(anchor, anchor + "\n    optionDraftStartedAt: null,");
  fs.writeFileSync(indexPath, src);
  console.log('[financial-analysis-current] Added finance-transform compatibility marker.');
}

const steps = [
  'prepare-financial-analysis-boundary.cjs',
  'apply-financial-analysis-revision.cjs',
  'apply-financial-analysis-source-of-truth-fix.cjs',
  'generate-runtime-config.cjs'
];

for (const step of steps) {
  console.log('[financial-analysis-current] running ' + step);
  execFileSync(process.execPath, [path.join(__dirname, step)], { stdio: 'inherit' });
}

console.log('[financial-analysis-current] targeted Financial Analysis revision completed.');
