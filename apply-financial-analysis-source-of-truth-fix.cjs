#!/usr/bin/env node
'use strict';

// Follow-up source-of-truth correction for the targeted Financial Analysis interaction.
// Runs after apply-financial-analysis-revision.cjs and changes only bindings introduced there.
// It does NOT alter pricing, BOQ, recommendation, proposal, PDF, or email formulas.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const replaceOnce = (label, search, replacement) => {
  const before = src;
  src = src.replace(search, replacement);
  if (src === before) throw new Error('[financial-analysis-fix] Expected source marker not found: ' + label);
};

// Solar Coverage must use the SAME production-vs-consumption calculation already used by
// savedAlternativeCards / proposal comparison, never a new savings-to-bill percentage.
replaceOnce(
  'active finance offset percent source of truth',
  "      activeFinanceOffsetPercentDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const m=a&&a.pricing?a.pricing.monthlySavings:null; const pct=(m==null||!(avgBill>0))?0:Math.min(100,m/avgBill*100); return this.num(pct,0); })(),",
  "      activeFinanceOffsetPercentDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; if(!a) return '0'; const inp=(a.inputs&&a.inputs.capacityFactor!=null)?a.inputs:{capacityFactor:src.capacityFactor,peakSunHours:src.peakSunHours}; const kw=Number(a.capacityKw)||0; const daily=kw*((Number(inp.capacityFactor)||0)/100)*(Number(inp.peakSunHours)||0); const pct=dailyKwh>0?Math.min(100,(daily/dailyKwh)*100):0; return this.num(pct,0); })(),"
);
replaceOnce(
  'active finance offset degrees source of truth',
  "      activeFinanceOffsetDeg: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const m=a&&a.pricing?a.pricing.monthlySavings:null; return ((m==null||!(avgBill>0))?0:Math.min(100,m/avgBill*100))*3.6; })(),",
  "      activeFinanceOffsetDeg: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; if(!a) return 0; const inp=(a.inputs&&a.inputs.capacityFactor!=null)?a.inputs:{capacityFactor:src.capacityFactor,peakSunHours:src.peakSunHours}; const kw=Number(a.capacityKw)||0; const daily=kw*((Number(inp.capacityFactor)||0)/100)*(Number(inp.peakSunHours)||0); return (dailyKwh>0?Math.min(100,(daily/dailyKwh)*100):0)*3.6; })(),"
);

// Surface the selected option's payback/system/equipment in the existing small "Currently
// Viewing" strip. This is intentionally compact and does not restructure the page.
replaceOnce(
  'active viewing strip details',
  "          <span style=\"font:700 11px Inter,sans-serif;color:#16232F;background:#FBF1DC;border:1px solid rgba(185,130,42,.24);border-radius:999px;padding:6px 10px\">{{ activeFinancialOptionLabel }}</span>\n        </div>",
  "          <span style=\"font:700 11px Inter,sans-serif;color:#16232F;background:#FBF1DC;border:1px solid rgba(185,130,42,.24);border-radius:999px;padding:6px 10px\">{{ activeFinancialOptionLabel }}</span>\n          <span style=\"font:600 10px Inter,sans-serif;color:#667485\">Payback · {{ activeFinancePaybackDisplay }} yrs</span>\n          <span style=\"font:600 10px Inter,sans-serif;color:#667485\">Battery · {{ activeFinanceBatteryDisplay }}</span>\n        </div>"
);

replaceOnce(
  'active finance additional bindings',
  "      activeFinanceMonthlySavingsDisplay: (() => {",
  "      activeFinancePaybackDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); const a=i>=0?(src.savedAlternatives||[])[i]:null; const v=a&&a.pricing?a.pricing.paybackMonths:null; return v == null ? '—' : this.num(v/12,2); })(),\n" +
  "      activeFinanceBatteryDisplay: (() => { const id=s.activeFinancialOptionId; const i=(src.savedAlternatives || []).findIndex((a,j)=>(a.id||a.key||('saved-option-'+j))===id); if(i<0) return '—'; const a=(src.savedAlternatives||[])[i]; const card=savedAltCards[i]; if(!a||!card) return '—'; return a.systemType==='hybrid' ? ((card.batteryLines||[]).join(' · ') || 'Configured battery') : 'Not Included'; })(),\n" +
  "      activeFinanceMonthlySavingsDisplay: (() => {"
);

fs.writeFileSync(indexPath, src);
console.log('[financial-analysis-fix] option-specific financial source-of-truth bindings corrected.');
