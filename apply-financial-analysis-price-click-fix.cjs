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

// The DC runtime already supports callbacks stored on repeated list items (the same pattern used
// throughout the builder for step.onClick / modify / delete actions). Keep the selector on the
// repeated financial card itself instead of depending on a DOM event object, which the runtime
// does not reliably forward to top-level handlers.
replaceOnce(
  'financial card zero target flag',
  "        return { ...card, optionId, isFinancialActive: active, ariaPressed: active ? 'true' : 'false',",
  "        return { ...card, optionId, financialIndex: index, isZeroBillingTarget: raw.capacity === 'zero_billing' || raw.capacityMode === 'zero_billing' || raw.isZeroBillingTarget === true, isFinancialActive: active, ariaPressed: active ? 'true' : 'false',"
);

// Keep the price as a real accessible button, but bind directly to the per-card callback created
// by apply-financial-analysis-revision.cjs. This callback only changes activeFinancialOptionId.
replaceOnce(
  'price button reliable callback',
  '<button type="button" onClick="{{ fa.onPriceClick }}" aria-pressed="{{ fa.ariaPressed }}" aria-label="{{ fa.priceAriaLabel }}" style="{{ fa.priceButtonStyle }}">',
  '<button type="button" onClick="{{ fa.onPriceClick }}" aria-pressed="{{ fa.ariaPressed }}" aria-label="{{ fa.priceAriaLabel }}" style="{{ fa.priceButtonStyle }}">'
);

// Mark 0 Billing Target beside the price label instead of implying that every option is a
// standard package. The actual Expected After Solar value still comes from the selected option.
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

finance = finance.replace(
  'display:grid;grid-template-columns:1.3fr 1fr;gap:20px;margin-bottom:24px',
  'display:grid;grid-template-columns:1fr;gap:20px;margin-bottom:24px'
);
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
console.log('[financial-price-click-fix] reliable per-card price click retained; 0 Billing Target label added; Solar Coverage omitted.');
