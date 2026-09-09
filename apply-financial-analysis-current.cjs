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
let changed = false;

// The finance revision was authored against an older option-builder snapshot that carried this
// harmless state anchor. The current source already contains the option-builder UI, so add the
// anchor only when missing. It is used solely by the transform and does not affect calculations.
if (!src.includes('    optionDraftStartedAt: null,')) {
  const anchor = "    activeStep: 'client',";
  if (!src.includes(anchor)) throw new Error('[financial-analysis-current] activeStep state anchor not found.');
  src = src.replace(anchor, anchor + "\n    optionDraftStartedAt: null,");
  changed = true;
  console.log('[financial-analysis-current] Added finance-transform state compatibility marker.');
}

// The legacy transform also expects an old read-only summary sentence that the current source no
// longer renders. The replacement is presentation-only and non-critical, so provide that exact
// source marker inside an HTML comment when absent. apply-financial-analysis-revision.cjs can then
// complete its strict transform without adding duplicate visible UI or changing any proposal data.
const legacyFinanceSummary = '            <div style="font:500 12px Inter,sans-serif;color:#667485;margin-bottom:6px">Saved system type: <b style="color:#16232F">{{ savedSystemTypeDisplay }}</b> · {{ savedAlternativeCount }} option(s) selected</div>';
if (!src.includes(legacyFinanceSummary)) {
  const financeMarker = '<!-- ============ STEP 05 — FINANCIAL ANALYSIS ============ -->';
  const financeStart = src.indexOf(financeMarker);
  if (financeStart < 0) throw new Error('[financial-analysis-current] Financial Analysis section marker not found.');
  src = src.slice(0, financeStart) + '<!-- financial-analysis legacy transform compatibility\n' + legacyFinanceSummary + '\n-->\n      ' + src.slice(financeStart);
  changed = true;
  console.log('[financial-analysis-current] Added non-rendered legacy finance summary compatibility marker.');
}

if (changed) fs.writeFileSync(indexPath, src);

const steps = [
  'prepare-financial-analysis-boundary.cjs',
  'apply-financial-analysis-revision.cjs',
  'apply-financial-analysis-source-of-truth-fix.cjs',
  'apply-skip-proposal-review.cjs',
  'apply-client-proposal-boq-summary.cjs',
  'apply-preview-current-saved-options.cjs',
  'generate-runtime-config.cjs'
];

for (const step of steps) {
  console.log('[financial-analysis-current] running ' + step);
  execFileSync(process.execPath, [path.join(__dirname, step)], { stdio: 'inherit' });
}

console.log('[financial-analysis-current] targeted Financial Analysis revision completed.');
