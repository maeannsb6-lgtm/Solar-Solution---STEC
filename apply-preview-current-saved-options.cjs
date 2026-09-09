#!/usr/bin/env node
'use strict';

// Keep Generate Proposal previews aligned with the client's CURRENT saved alternatives.
// A stale proposal snapshot may exist from an earlier generation; preview modals should not
// resurrect that older option set. Final generated documents/PDF/email still use the fresh
// frozen snapshot created by generateProposal().
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const oldSource = "    const src = (s.snapshot && (s.view !== 'calculator' || s.previewFormat)) ? s.snapshot : s;";
const newSource = "    const src = (s.snapshot && s.view !== 'calculator') ? s.snapshot : s;";

if (!src.includes(oldSource)) {
  if (src.includes(newSource)) {
    console.log('[preview-current-saved-options] Already applied.');
    process.exit(0);
  }
  throw new Error('[preview-current-saved-options] Expected preview source selector not found.');
}

src = src.replace(oldSource, newSource);
fs.writeFileSync(indexPath, src);
console.log('[preview-current-saved-options] Generate Proposal preview now uses current saved alternatives.');
