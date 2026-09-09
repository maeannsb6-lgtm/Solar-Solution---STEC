#!/usr/bin/env node
'use strict';

// Removes Proposal Review from the client-facing flow while preserving all of its underlying
// validation/data helpers for proposal generation. System Recommendation now proceeds directly
// to Generate Proposal. No pricing, proposal data, PDF, saved-project, or calculation logic changes.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const replaceOnce = (label, search, replacement) => {
  if (!src.includes(search)) throw new Error('[skip-proposal-review] Expected source marker not found: ' + label);
  src = src.replace(search, replacement);
};

replaceOnce(
  'review navigation redirects to generate',
  "  goToReview = () => { if (this.canLeaveClientStep('review') && this.canLeaveEnergyStep('review')) this.setState({ activeStep: 'review', sidebarOpen: false }); };",
  "  goToReview = () => { if (this.canLeaveClientStep('generate') && this.canLeaveEnergyStep('generate')) this.setState({ activeStep: 'generate', sidebarOpen: false }); };"
);

replaceOnce(
  'client step order excludes proposal review',
  "    const stepOrder = ['client', 'energy', 'technical', 'configuration', 'finance', 'recommendation', 'review', 'generate'];",
  "    const stepOrder = ['client', 'energy', 'technical', 'configuration', 'finance', 'recommendation', 'generate'];"
);

// The recommendation action belongs with the page content at the bottom, not in the sticky topbar.
replaceOnce(
  'hide recommendation topbar continue action',
  "    const showTopbarContinueReview = s.activeStep === 'recommendation' && (!isHybrid || configCheck.ok);",
  "    const showTopbarContinueReview = false;"
);

replaceOnce(
  'recommendation CTA label',
  'Continue to Proposal Review →',
  'Continue to Generate Proposal →'
);

fs.writeFileSync(indexPath, src);
console.log('[skip-proposal-review] System Recommendation proceeds directly to Generate Proposal using the bottom-page action only.');
