#!/usr/bin/env node
'use strict';

// Keep vercel.json's buildCommand short and stable. Each step is intentionally executed as its
// own Node process because the revision scripts mutate index.html sequentially at build time.
const { execFileSync } = require('child_process');
const path = require('path');

const steps = [
  'apply-option-builder-revision.cjs',
  'apply-system-config-overview-next.cjs',
  'prepare-financial-analysis-boundary.cjs',
  'apply-financial-analysis-revision.cjs',
  'apply-financial-analysis-source-of-truth-fix.cjs',
  'apply-financial-analysis-price-click-fix.cjs',
  'apply-engineering-control-center-main.cjs',
  'generate-runtime-config.cjs'
];

for (const step of steps) {
  console.log('[build-revisions] running ' + step);
  execFileSync(process.execPath, [path.join(__dirname, step)], { stdio: 'inherit' });
}

console.log('[build-revisions] all revision steps completed.');
