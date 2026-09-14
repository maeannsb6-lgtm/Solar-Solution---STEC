#!/usr/bin/env node
'use strict';

// Keep Generate Proposal previews aligned with the exact data confirmed by the client.
// Newer builds freeze that data in previewSnapshot and promote it to snapshot when the preview
// is accepted. Retain support for the older selector so historical deployments remain buildable.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const oldSource = "    const src = (s.snapshot && (s.view !== 'calculator' || s.previewFormat)) ? s.snapshot : s;";
const newSource = "    const src = (s.snapshot && s.view !== 'calculator') ? s.snapshot : s;";
const previewSnapshotSource = [
  '    const src = s.previewFormat',
  '      ? (s.previewSnapshot || s.snapshot || s)',
  "      : ((s.snapshot && s.view !== 'calculator') ? s.snapshot : s);"
].join('\n');

if (!src.includes(oldSource)) {
  if (src.includes(previewSnapshotSource)) {
    console.log('[preview-current-saved-options] Exact preview snapshot selector already applied.');
    process.exit(0);
  }
  if (src.includes(newSource)) {
    console.log('[preview-current-saved-options] Already applied.');
    process.exit(0);
  }
  throw new Error('[preview-current-saved-options] Expected preview source selector not found.');
}

src = src.replace(oldSource, newSource);
fs.writeFileSync(indexPath, src);
console.log('[preview-current-saved-options] Generate Proposal preview now uses current saved alternatives.');
