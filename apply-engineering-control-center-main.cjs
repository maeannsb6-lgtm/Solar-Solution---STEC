#!/usr/bin/env node
'use strict';

// Safe forward-port of the Engineering Control Center UI from integrate-engineering-ui.
// The old branch diverged from current main, so we intentionally port only the internal
// Admin / Engineering presentation seams and keep current main's auth, Supabase actions,
// recommendation rules, pricing, product catalog, audit log, and Excel import logic intact.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const fail = (label) => { throw new Error('[engineering-control-center] Expected source marker not found: ' + label); };
const replaceOnce = (label, search, replacement) => {
  const before = src;
  src = src.replace(search, replacement);
  if (src === before) fail(label);
};

// Scoped styling follows the rebuilt engineering branch: full-screen internal workspace,
// brand topbar, dense responsive navigation, and clear active-state tabs. Nothing here is
// used by the client proposal screens.
const css = `
  /* ==================== ENGINEERING CONTROL CENTER — forward port ==================== */
  .engcc-root{position:fixed;inset:0;z-index:80;background:#F5F4F0;color:#16232F;overflow-y:auto;box-sizing:border-box;padding:0 30px 60px;font-family:Inter,system-ui,sans-serif}
  .engcc-root *{box-sizing:border-box}
  .engcc-root :focus-visible{outline:3px solid #D9A441;outline-offset:2px}
  .engcc-topbar{position:sticky;top:0;z-index:4;margin:0 -30px 24px;padding:0 30px;height:68px;background:#fff;border-bottom:1px solid rgba(22,35,47,.10);display:flex;align-items:center;gap:14px}
  .engcc-brand{display:flex;align-items:center;gap:10px;min-width:0}
  .engcc-brand-mark{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#E3A73B,#B9822A);display:flex;align-items:center;justify-content:center;flex-shrink:0}
  .engcc-brand-mark:after{content:'';width:12px;height:12px;border-radius:50%;background:#fff}
  .engcc-brand-title{font:800 15px 'Plus Jakarta Sans',sans-serif;color:#16232F;line-height:1.1}
  .engcc-brand-sub{font:700 9px Inter,sans-serif;color:#98A3AD;letter-spacing:.12em;margin-top:3px}
  .engcc-topbar-sep{width:1px;height:28px;background:rgba(22,35,47,.12);margin:0 4px}
  .engcc-page-title{font:700 14px 'Plus Jakarta Sans',sans-serif;color:#3A4756}
  .engcc-close{margin-left:auto;width:40px;height:40px;border:1px solid rgba(22,35,47,.12);border-radius:10px;background:#fff;color:#667485;font:700 21px Inter,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center}
  .engcc-close:hover{background:#F0EDE5;color:#16232F}
  .engcc-authbar{max-width:1320px;margin:0 auto 18px;background:#fff;border:1px solid rgba(22,35,47,.09);border-radius:14px;padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .engcc-authbar span{font:500 12px Inter,sans-serif;color:#667485}
  .engcc-authbar button{height:36px;padding:0 14px;border:1px solid rgba(22,35,47,.12)!important;border-radius:9px!important;background:#F0EDE5!important;color:#3A4756!important;font:700 11px Inter,sans-serif!important;cursor:pointer}
  .engcc-tabs{position:sticky;top:82px;z-index:3;max-width:1320px;margin:0 auto 20px;background:#16232F;border-radius:14px;padding:7px;display:flex;gap:5px;flex-wrap:wrap;box-shadow:0 10px 28px -24px rgba(22,35,47,.6)}
  .engcc-tab{height:38px;border:none;border-radius:9px;padding:0 14px;font:700 11px Inter,sans-serif;cursor:pointer;white-space:nowrap;transition:background .15s ease,color .15s ease}
  .engcc-content-width{max-width:1320px;margin-left:auto;margin-right:auto}
  .engcc-root input,.engcc-root select,.engcc-root textarea{font-family:Inter,sans-serif}
  .engcc-root input[type='text'],.engcc-root input[type='number'],.engcc-root input[type='email'],.engcc-root input[type='password'],.engcc-root select,.engcc-root textarea{border:1px solid rgba(22,35,47,.15);border-radius:9px;min-height:38px}
  .engcc-root button{font-family:Inter,sans-serif}
  .engcc-root [style*='border-radius:12px'],.engcc-root [style*='border-radius:11px']{box-shadow:0 1px 2px rgba(22,35,47,.025)}
  @media(max-width:760px){
    .engcc-root{padding:0 14px 44px}
    .engcc-topbar{margin:0 -14px 18px;padding:0 14px;height:62px}
    .engcc-page-title,.engcc-topbar-sep{display:none}
    .engcc-tabs{top:72px;overflow-x:auto;flex-wrap:nowrap;border-radius:11px}
    .engcc-tab{flex:0 0 auto;min-height:44px}
    .engcc-brand-title{font-size:13px}
  }
`;
replaceOnce('engineering CSS insertion', '</style>', css + '\n</style>');

// Convert the old narrow drawer into the full application surface used by the edited branch.
replaceOnce(
  'admin drawer root',
  '<div data-noprint style="position:fixed;top:0;right:0;height:100vh;width:640px;max-width:96vw;background:#fff;z-index:50;box-shadow:-12px 0 40px rgba(0,0,0,0.2);padding:28px 26px;overflow-y:auto;box-sizing:border-box">',
  '<div data-noprint class="engcc-root">'
);

replaceOnce(
  'admin header',
  `    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
      <div style="font:700 15px 'Plus Jakarta Sans',sans-serif;color:#16232F">Admin / Engineering</div>
      <button onClick="{{ closeAdminPanel }}" style="background:none;border:none;color:#98A3AD;font:600 22px Inter,sans-serif;cursor:pointer;line-height:1">×</button>
    </div>`,
  `    <header class="engcc-topbar">
      <div class="engcc-brand">
        <div class="engcc-brand-mark" aria-hidden="true"></div>
        <div>
          <div class="engcc-brand-title">SOLAR SOLUTIONS</div>
          <div class="engcc-brand-sub">ENGINEERING</div>
        </div>
      </div>
      <div class="engcc-topbar-sep" aria-hidden="true"></div>
      <div class="engcc-page-title">Engineering Control Center</div>
      <button class="engcc-close" onClick="{{ closeAdminPanel }}" aria-label="Close Engineering Control Center">×</button>
    </header>`
);

replaceOnce(
  'admin authenticated account bar',
  `      <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0 18px">
        <span style="font:500 12px Inter,sans-serif;color:#667485">Signed in as {{ adminEmailDisplay }}</span>
        <button onClick="{{ adminLogout }}" style="background:#F0EDE5;color:#3A4756;font:700 11px Inter,sans-serif;border:none;border-radius:8px;padding:7px 12px;cursor:pointer">Log Out</button>
      </div>`,
  `      <div class="engcc-authbar">
        <span>Signed in as <b style="color:#16232F">{{ adminEmailDisplay }}</b> · Active administrator</span>
        <button onClick="{{ adminLogout }}">Log Out</button>
      </div>`
);

// The old template attempted to call adminTabBtnStyle(...) directly. The DC template cannot
// resolve call expressions in bindings; the rebuilt branch fixed this with concrete render
// bindings. Port the same fix here so active tabs are visibly styled.
replaceOnce(
  'admin tabs',
  `      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px">
        <button onClick="{{ setAdminTabRules }}" style="{{ adminTabBtnStyle(isAdminTabRules) }}">Recommendation Rules</button>
        <button onClick="{{ setAdminTabPricing }}" style="{{ adminTabBtnStyle(isAdminTabPricing) }}">Pricing</button>
        <button onClick="{{ setAdminTabProducts }}" style="{{ adminTabBtnStyle(isAdminTabProducts) }}">Products</button>
        <button onClick="{{ setAdminTabAudit }}" style="{{ adminTabBtnStyle(isAdminTabAudit) }}">Audit Log</button>
        <button onClick="{{ setAdminTabExcel }}" style="{{ adminTabBtnStyle(isAdminTabExcel) }}">Excel Import</button>
      </div>`,
  `      <nav class="engcc-tabs" aria-label="Engineering sections">
        <button class="engcc-tab" onClick="{{ setAdminTabRules }}" style="{{ adminRulesTabStyle }}" aria-current="{{ adminRulesTabCurrent }}">Recommendation Rules</button>
        <button class="engcc-tab" onClick="{{ setAdminTabPricing }}" style="{{ adminPricingTabStyle }}" aria-current="{{ adminPricingTabCurrent }}">Pricing</button>
        <button class="engcc-tab" onClick="{{ setAdminTabProducts }}" style="{{ adminProductsTabStyle }}" aria-current="{{ adminProductsTabCurrent }}">Products</button>
        <button class="engcc-tab" onClick="{{ setAdminTabAudit }}" style="{{ adminAuditTabStyle }}" aria-current="{{ adminAuditTabCurrent }}">Audit Log</button>
        <button class="engcc-tab" onClick="{{ setAdminTabExcel }}" style="{{ adminExcelTabStyle }}" aria-current="{{ adminExcelTabCurrent }}">Excel Import</button>
      </nav>`
);

replaceOnce(
  'admin tab render bindings',
  `      adminTabBtnStyle: (active) => 'font:700 11px Inter,sans-serif;border:none;border-radius:8px;padding:8px 12px;cursor:pointer;' + (active ? 'background:#16232F;color:#fff' : 'background:#F0EDE5;color:#3A4756'),`,
  `      adminTabBtnStyle: (active) => 'font:700 11px Inter,sans-serif;border:none;border-radius:8px;padding:8px 12px;cursor:pointer;' + (active ? 'background:#16232F;color:#fff' : 'background:#F0EDE5;color:#3A4756'),
      adminRulesTabStyle: s.adminTab === 'rules' ? 'background:#E3A73B;color:#16232F' : 'background:transparent;color:#C9D3DC',
      adminPricingTabStyle: s.adminTab === 'pricing' ? 'background:#E3A73B;color:#16232F' : 'background:transparent;color:#C9D3DC',
      adminProductsTabStyle: s.adminTab === 'products' ? 'background:#E3A73B;color:#16232F' : 'background:transparent;color:#C9D3DC',
      adminAuditTabStyle: s.adminTab === 'audit' ? 'background:#E3A73B;color:#16232F' : 'background:transparent;color:#C9D3DC',
      adminExcelTabStyle: s.adminTab === 'excel' ? 'background:#E3A73B;color:#16232F' : 'background:transparent;color:#C9D3DC',
      adminRulesTabCurrent: s.adminTab === 'rules' ? 'page' : 'false',
      adminPricingTabCurrent: s.adminTab === 'pricing' ? 'page' : 'false',
      adminProductsTabCurrent: s.adminTab === 'products' ? 'page' : 'false',
      adminAuditTabCurrent: s.adminTab === 'audit' ? 'page' : 'false',
      adminExcelTabCurrent: s.adminTab === 'excel' ? 'page' : 'false',`
);

fs.writeFileSync(indexPath, src);
console.log('[engineering-control-center] full-screen Engineering Control Center UI port applied.');
