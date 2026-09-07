#!/usr/bin/env node
'use strict';

// Build helper for the targeted Financial Analysis transform.
// The source app ends the Financial Analysis screen at </main> and does not have a STEP 06
// comment marker. apply-financial-analysis-revision.cjs intentionally scopes its replacements
// between STEP 05 and STEP 06, so provide a harmless build-time boundary marker immediately
// before </main>. This changes no runtime UI, formulas, state, or proposal data.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const financeMarker = '<!-- ============ STEP 05 — FINANCIAL ANALYSIS ============ -->';
const boundaryMarker = '<!-- ============ STEP 06 — FINANCIAL ANALYSIS BOUNDARY ============ -->';

const financeStart = src.indexOf(financeMarker);
if (financeStart < 0) {
  throw new Error('[financial-analysis-boundary] STEP 05 Financial Analysis marker not found.');
}

if (src.indexOf(boundaryMarker, financeStart) < 0) {
  const mainClose = src.indexOf('\n    </main>', financeStart);
  if (mainClose < 0) {
    throw new Error('[financial-analysis-boundary] Could not find </main> after Financial Analysis.');
  }
  src = src.slice(0, mainClose) + '\n      ' + boundaryMarker + src.slice(mainClose);
  fs.writeFileSync(indexPath, src);
  console.log('[financial-analysis-boundary] Added build-time STEP 06 boundary marker.');
} else {
  console.log('[financial-analysis-boundary] Boundary marker already present.');
}
