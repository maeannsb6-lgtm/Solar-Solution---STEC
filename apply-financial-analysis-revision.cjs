#!/usr/bin/env node
'use strict';

// Targeted build-time transform for Financial Analysis interaction only.
// Runs after apply-option-builder-revision.cjs. It preserves the existing Financial Analysis
// layout/calculations and makes a saved option's project price the explicit read-only selector.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const fail = (label) => { throw new Error('[financial-analysis] Expected source marker not found: ' + label); };
const replaceOnce = (label, search, replacement) => {
  const before = src;
  src = src.replace(search, replacement);
  if (src === before) fail(label);
};

// 1) Read-only selector state. Null means the client has not intentionally opened an analysis.
replaceOnce(
  'active financial option state',
  '    optionDraftStartedAt: null,\n',
  '    optionDraftStartedAt: null,\n' +
  "    // Financial Analysis is intentionally collapsed until a saved option price is clicked.\n" +
  "    // This stores only identity; all figures continue to come from savedAlternatives.\n" +
  "    activeFinancialOptionId: null,\n"
);

// Reset the reveal when entering Financial Analysis so Option 1/recommended is never auto-opened.
replaceOnce(
  'finance navigation reset',
  "  goToFinance = () => {",
  "  goToFinance = () => {\n    if (this.state.activeStep !== 'finance') this.setState({ activeFinancialOptionId: null });"
);

// Read-only price selector. No pricing/configuration state is mutated.
replaceOnce(
  'financial option selector method',
  "  printProposal = () => window.print();",
  "  selectFinancialOption = (optionId) => {\n" +
  "    if (!optionId) return;\n" +
  "    this.setState({ activeFinancialOptionId: optionId }, () => {\n" +
  "      if (typeof document === 'undefined') return;\n" +
  "      const el = document.getElementById('financial-analysis-details');\n" +
  "      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });\n" +
  "    });\n" +
  "  };\n" +
  "  printProposal = () => window.print();"
);

// 2) Keep Investment & Return / option cards visible, but hide the detailed analysis until click.
const financeDetailStart = "        <div style=\"display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:20px;margin-bottom:24px\">\n";
replaceOnce(
  'finance details conditional open',
  financeDetailStart,
  "        <sc-if value=\"{{ hasActiveFinancialOption }}\" hint-placeholder-val=\"{{ false }}\">\n" +
  "        <div id=\"financial-analysis-details\" style=\"animation:fadeUp .18s ease\">\n" +
  "        <div style=\"display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:-6px 0 14px\">\n" +
  "          <span style=\"font:600 11px Inter,sans-serif;color:#667485\">Currently Viewing</span>\n" +
  "          <span style=\"font:700 11px Inter,sans-serif;color:#16232F;background:#FBF1DC;border:1px solid rgba(185,130,42,.24);border-radius:999px;padding:6px 10px\">{{ activeFinancialOptionLabel }}</span>\n" +
  "        </div>\n" +
  financeDetailStart
);

// Close the detail wrapper immediately before Investment & Return. The option cards therefore
// stay visible in their existing location even while analysis metrics are collapsed.
replaceOnce(
  'finance details conditional close',
  "        <div style=\"background:#fff;border:1px solid rgba(22,35,47,0.08);border-radius:18px;padding:28px;margin-bottom:24px\">\n          <!-- READ-ONLY. System type and capacities are owned solely by System Configuration;",
  "        </div>\n        </sc-if>\n\n" +
  "        <sc-if value=\"{{ !hasActiveFinancialOption }}\" hint-placeholder-val=\"{{ true }}\">\n" +
  "          <div style=\"background:#FBF9F4;border:1px solid rgba(185,130,42,.18);border-radius:12px;padding:12px 16px;margin-bottom:18px;font:500 12px/1.5 Inter,sans-serif;color:#667485\">Click a project price below to view the estimated savings and return for that option.</div>\n" +
  "        </sc-if>\n\n" +
  "        <div style=\"background:#fff;border:1px solid rgba(22,35,47,0.08);border-radius:18px;padding:28px;margin-bottom:24px\">\n          <!-- READ-ONLY. System type and capacities are owned solely by System Configuration;"
);

// 3) The existing finance metrics render from finance-specific bindings selected by price click.
// No formula source is duplicated; final price/monthly savings/payback come from the frozen option.
const financeOnlyReplacements = [
  ['₱{{ monthlySavingsDisplay }}', '₱{{ activeFinanceMonthlySavingsDisplay }}'],
  ['₱{{ annualSavingsDisplay }}', '₱{{ activeFinanceAnnualSavingsDisplay }}'],
  ['₱{{ tenYearSavingsDisplay }}', '₱{{ activeFinanceTenYearSavingsDisplay }}'],
  ['₱{{ afterBillDisplay }}', '₱{{ activeFinanceAfterBillDisplay }}'],
  ['width:{{ afterBillWidthPct }}%', 'width:{{ activeFinanceAfterBillWidthPct }}%'],
  ['{{ offsetDeg }}deg', '{{ activeFinanceOffsetDeg }}deg'],
  ['{{ offsetPercentDisplay }}%', '{{ activeFinanceOffsetPercentDisplay }}%']
];
// Restrict replacements to STEP 05 only, avoiding proposal/PDF bindings elsewhere.
const financeStart = src.indexOf('<!-- ============ STEP 05 — FINANCIAL ANALYSIS ============ -->');
const financeEnd = src.indexOf('<!-- ============ STEP 06', financeStart);
if (financeStart < 0 || financeEnd < 0) fail('finance section bounds');
let financeSection = src.slice(financeStart, financeEnd);
for (const [from, to] of financeOnlyReplacements) financeSection = financeSection.replace(from, to);
financeSection = financeSection.replace('>AFTER SOLAR<', '>EXPECTED AFTER SOLAR<');
src = src.slice(0, financeStart) + financeSection + src.slice(financeEnd);

// 0 Billing modeled-zero disclaimer appears only when the active frozen option actually models 0.
replaceOnce(
  'zero billing disclaimer',
  "            <p style=\"margin:18px 0 0;font:400 12px Inter,sans-serif;color:#98A3AD;line-height:1.6\">Actual electricity savings depend on solar production, daytime consumption, weather, system design and utility policies.</p>",
  "            <p style=\"margin:18px 0 0;font:400 12px Inter,sans-serif;color:#98A3AD;line-height:1.6\">Actual electricity savings depend on solar production, daytime consumption, weather, system design and utility policies.</p>\n" +
  "            <sc-if value=\"{{ showZeroBillingModeledDisclaimer }}\" hint-placeholder-val=\"{{ false }}\">\n" +
  "              <p style=\"margin:8px 0 0;font:400 10px/1.5 Inter,sans-serif;color:#8A6A22\">*₱0 represents the modeled energy-charge target based on current consumption and system assumptions. Fixed utility charges, taxes, minimum charges, demand charges, actual usage, weather, and applicable Net Metering rules may still apply.</p>\n" +
  "            </sc-if>"
);

// Mixed options: the finance summary no longer claims one saved global system type.
replaceOnce(
  'mixed saved finance summary',
  "            <div style=\"font:500 12px Inter,sans-serif;color:#667485;margin-bottom:6px\">Saved system type: <b style=\"color:#16232F\">{{ savedSystemTypeDisplay }}</b> · {{ savedAlternativeCount }} option(s) selected</div>",
  "            <div style=\"font:500 12px Inter,sans-serif;color:#667485;margin-bottom:6px\">{{ savedAlternativeCount }} saved proposal option(s). Select a project price to inspect one option at a time.</div>"
);

// 4) Price is the primary accessible trigger. Remove duplicated detailed finance figures from
// each option card; details live in the one reusable analysis section above.
replaceOnce(
  'finance cards use selectable wrappers',
  '<sc-for list="{{ savedAlternativeCards }}" as="fa" hint-placeholder-count="2">',
  '<sc-for list="{{ financialOptionCards }}" as="fa" hint-placeholder-count="2">'
);
replaceOnce(
  'clickable final project price',
  "                    <div style=\"font:600 10px Inter,sans-serif;color:#667485\">Final Project Price</div>\n                    <div style=\"font:800 22px 'Plus Jakarta Sans',sans-serif;color:#16232F;margin-bottom:10px\">₱{{ fa.investmentDisplay }}</div>\n                    <div style=\"display:grid;grid-template-columns:1fr 1fr;gap:10px\">\n                      <div><div style=\"font:600 10px Inter,sans-serif;color:#667485\">Monthly Savings</div><div style=\"font:800 16px 'Plus Jakarta Sans',sans-serif;color:#16232F\">₱{{ fa.monthlySavingsDisplay }}</div></div>\n                      <div><div style=\"font:600 10px Inter,sans-serif;color:#667485\">Annual Savings</div><div style=\"font:800 16px 'Plus Jakarta Sans',sans-serif;color:#16232F\">₱{{ fa.annualSavingsDisplay }}</div></div>\n                      <div><div style=\"font:600 10px Inter,sans-serif;color:#667485\">Payback</div><div style=\"font:800 16px 'Plus Jakarta Sans',sans-serif;color:#16232F\">{{ fa.paybackDisplay }} yrs</div></div>\n                      <div><div style=\"font:600 10px Inter,sans-serif;color:#667485\">10-Year Savings</div><div style=\"font:800 16px 'Plus Jakarta Sans',sans-serif;color:#16232F\">₱{{ fa.tenYearSavingsDisplay }}</div></div>\n                    </div>",
  "                    <div style=\"font:600 10px Inter,sans-serif;color:#667485;margin-bottom:5px\">Final Project Price</div>\n" +
  "                    <button type=\"button\" onClick=\"{{ fa.onPriceClick }}\" aria-pressed=\"{{ fa.ariaPressed }}\" aria-label=\"{{ fa.priceAriaLabel }}\" style=\"{{ fa.priceButtonStyle }}\">\n" +
  "                      <span style=\"font:800 22px 'Plus Jakarta Sans',sans-serif\">₱{{ fa.investmentDisplay }}</span>\n" +
  "                      <sc-if value=\"{{ fa.isFinancialActive }}\" hint-placeholder-val=\"{{ false }}\"><span style=\"font:700 9px Inter,sans-serif;letter-spacing:.04em\">✓ VIEWING ANALYSIS</span></sc-if>\n" +
  "                    </button>"
);

// 5) Add computed finance bindings beside the existing financeOptionGridStyle return property.
// Exact 0 values use null/undefined checks, never truthiness fallbacks.
replaceOnce(
  'financial analysis render bindings',
  "      financeOptionGridStyle: 'display:grid;grid-template-columns:' + (isMobile ? '1fr' : 'repeat(auto-fit,minmax(260px,1fr))') + ';gap:16px;align-items:stretch',",
  "      financeOptionGridStyle: 'display:grid;grid-template-columns:' + (isMobile ? '1fr' : 'repeat(auto-fit,minmax(260px,1fr))') + ';gap:16px;align-items:stretch',\n" +
  "      financialOptionCards: savedAltCards.map((card, index) => {\n" +
  "        const raw = (src.savedAlternatives || [])[index] || {};\n" +
  "        const optionId = raw.id || raw.key || ('saved-option-' + index);\n" +
  "        const active = s.activeFinancialOptionId === optionId;\n" +
  "        return { ...card, optionId, isFinancialActive: active, ariaPressed: active ? 'true' : 'false',\n" +
  "          onPriceClick: () => this.selectFinancialOption(optionId),\n" +
  "          priceAriaLabel: 'View Financial Analysis for ' + card.optionNumberLabel + ', ' + card.capacityDisplay + ', ' + card.systemTypeLabel + ' system, project price ' + card.investmentDisplay + ' pesos.',\n" +
  "          priceButtonStyle: 'width:100%;min-height:48px;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;border-radius:10px;padding:9px 11px;cursor:pointer;transition:border-color .15s ease,background .15s ease;outline-offset:2px;' + (active ? 'background:#FBF1DC;border:2px solid #E3A73B;color:#16232F' : 'background:#FAF8F3;border:1px solid rgba(185,130,42,.24);color:#16232F')\n" +
  "        };\n" +
  "      }),\n" +
  "      hasActiveFinancialOption: (() => { const id=s.activeFinancialOptionId; return !!id && (src.savedAlternatives || []).some((a,i) => (a.id || a.key || ('saved-option-' + i)) === id); })(),\n" +
  "      activeFinancialOptionLabel: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); return i>=0 && savedAltCards[i] ? savedAltCards[i].optionNumberLabel + ' — ' + savedAltCards[i].capacityDisplay + ' ' + savedAltCards[i].systemTypeLabel : ''; })(),\n" +
  "      activeFinanceMonthlySavingsDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const v=a&&a.pricing?a.pricing.monthlySavings:null; return v == null ? '—' : this.num(v,0); })(),\n" +
  "      activeFinanceAnnualSavingsDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const v=a&&a.pricing?a.pricing.monthlySavings:null; return v == null ? '—' : this.num(v*12,0); })(),\n" +
  "      activeFinanceTenYearSavingsDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const v=a&&a.pricing?a.pricing.monthlySavings:null; return v == null ? '—' : this.num(v*120,0); })(),\n" +
  "      activeFinanceAfterBillDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const m=a&&a.pricing?a.pricing.monthlySavings:null; if(m==null) return '—'; const after=Math.max(0,avgBill-m); const zero=!!(a&&(a.capacity==='zero_billing'||a.isZeroBillingTarget))&&after<=0.005; return zero?'0*':this.num(after,0); })(),\n" +
  "      activeFinanceAfterBillWidthPct: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const m=a&&a.pricing?a.pricing.monthlySavings:null; if(m==null||!(avgBill>0)) return 3; return Math.max(3,(Math.max(0,avgBill-m)/avgBill)*100); })(),\n" +
  "      activeFinanceOffsetPercentDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const m=a&&a.pricing?a.pricing.monthlySavings:null; const pct=(m==null||!(avgBill>0))?0:Math.min(100,m/avgBill*100); return this.num(pct,0); })(),\n" +
  "      activeFinanceOffsetDeg: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const m=a&&a.pricing?a.pricing.monthlySavings:null; return ((m==null||!(avgBill>0))?0:Math.min(100,m/avgBill*100))*3.6; })(),\n" +
  "      showZeroBillingModeledDisclaimer: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const m=a&&a.pricing?a.pricing.monthlySavings:null; return !!(a&&(a.capacity==='zero_billing'||a.isZeroBillingTarget)&&m!=null&&Math.max(0,avgBill-m)<=0.005); })(),"
);

fs.writeFileSync(indexPath, src);
console.log('[financial-analysis] targeted price-click Financial Analysis revision applied.');
