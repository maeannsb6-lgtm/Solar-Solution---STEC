#!/usr/bin/env node
'use strict';

// Targeted hotfix for the Financial Analysis interaction.
// Runs after the existing Financial Analysis transforms and does not change pricing formulas.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const fail = (label) => { throw new Error('[financial-price-click-fix] Expected source marker not found: ' + label); };
const replaceOnce = (label, search, replacement) => {
  const before = src;
  src = src.replace(search, replacement);
  if (src === before) fail(label);
};

// Use one top-level event handler rather than a nested callback stored inside each repeated card.
// The DC runtime reliably resolves top-level handlers; the clicked card supplies only its index.
replaceOnce(
  'event based finance selector',
  '  printProposal = () => window.print();',
  `  selectFinancialOptionFromEvent = (event) => {
    const target = event && event.currentTarget ? event.currentTarget : null;
    if (!target) return;
    const index = Number(target.getAttribute('data-financial-index'));
    if (!Number.isInteger(index) || index < 0) return;
    const option = (this.state.savedAlternatives || [])[index];
    if (!option) return;
    const optionId = option.id || option.key || ('saved-option-' + index);
    // Read-only selection only. No configuration, quantity, pricing, or saved alternative is changed.
    this.setState({ activeFinancialOptionId: optionId });
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        const el = document.getElementById('financial-analysis-details');
        if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 0);
    }
  };
  printProposal = () => window.print();`
);

// Each displayed card carries its stable list index plus a 0 Billing Target flag.
replaceOnce(
  'financial card index and zero target',
  '        return { ...card, optionId, isFinancialActive: active, ariaPressed: active ? \'true\' : \'false\',',
  '        return { ...card, optionId, financialIndex: index, isZeroBillingTarget: raw.capacity === \'zero_billing\' || raw.capacityMode === \'zero_billing\' || raw.isZeroBillingTarget === true, isFinancialActive: active, ariaPressed: active ? \'true\' : \'false\','
);

// Bind the actual price button to the top-level event handler. The price remains the primary trigger.
replaceOnce(
  'price button handler',
  '<button type="button" onClick="{{ fa.onPriceClick }}" aria-pressed="{{ fa.ariaPressed }}" aria-label="{{ fa.priceAriaLabel }}" style="{{ fa.priceButtonStyle }}">',
  '<button type="button" data-financial-index="{{ fa.financialIndex }}" onClick="{{ selectFinancialOptionFromEvent }}" aria-pressed="{{ fa.ariaPressed }}" aria-label="{{ fa.priceAriaLabel }}" style="{{ fa.priceButtonStyle }}">'
);

// Expose the top-level handler to the template.
replaceOnce(
  'finance event render binding',
  '      financialOptionCards: savedAltCards.map((card, index) => {',
  '      selectFinancialOptionFromEvent: this.selectFinancialOptionFromEvent,\n      financialOptionCards: savedAltCards.map((card, index) => {'
);

// Mark 0 Billing Target beside the price label instead of implying that every option is a standard package.
replaceOnce(
  'zero billing price label',
  '<div style="font:600 10px Inter,sans-serif;color:#667485;margin-bottom:5px">Final Project Price</div>',
  `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:5px">
                      <span style="font:600 10px Inter,sans-serif;color:#667485">Final Project Price</span>
                      <sc-if value="{{ fa.isZeroBillingTarget }}" hint-placeholder-val="{{ false }}"><span style="font:700 9px Inter,sans-serif;color:#8A6A22;background:#FBF1DC;border:1px solid rgba(185,130,42,.24);border-radius:999px;padding:4px 8px">0 BILLING TARGET</span></sc-if>
                    </div>`
);

// The requested reveal keeps the three savings cards and Before vs Expected After Solar,
// but removes the crossed-out Solar Coverage donut/card from this page.
const financeStart = src.indexOf('<!-- ============ STEP 05 — FINANCIAL ANALYSIS ============ -->');
const financeEnd = src.indexOf('<!-- ============ STEP 06', financeStart);
if (financeStart < 0 || financeEnd < 0) fail('finance section bounds');
let finance = src.slice(financeStart, financeEnd);

// Make Before/After occupy the available width once Solar Coverage is hidden.
finance = finance.replace(
  'display:grid;grid-template-columns:1.3fr 1fr;gap:20px;margin-bottom:24px',
  'display:grid;grid-template-columns:1fr;gap:20px;margin-bottom:24px'
);

// Tag the Solar Coverage title, then hide its containing card via :has(). This avoids disturbing
// the existing savings / Before-vs-Expected-After markup and calculations.
finance = finance.replace('>Solar Coverage</div>', ' class="finance-solar-coverage-title">Solar Coverage</div>');
src = src.slice(0, financeStart) + finance + src.slice(financeEnd);

replaceOnce(
  'hide solar coverage css',
  '</style>',
  `
  /* Financial Analysis: Solar Coverage donut intentionally omitted from the price-click reveal. */
  div:has(> .finance-solar-coverage-title){display:none!important}
  .finance-solar-coverage-title{display:none!important}
  </style>`
);

fs.writeFileSync(indexPath, src);
console.log('[financial-price-click-fix] price click reveal restored; 0 Billing Target labeling added; Solar Coverage card omitted.');
