#!/usr/bin/env node
'use strict';

// Compatibility port of the latest Engineering Control Center presentation from
// integrate-engineering-ui onto current main. The historical branch is 24 commits behind main,
// so this script deliberately changes only the internal Admin / Engineering presentation seams.
// Current auth, Supabase writes, rules, pricing, products, audit, Excel import and proposal code
// stay authoritative on main.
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

const css = `
  /* ==================== ENGINEERING CONTROL CENTER — latest edited alignment ==================== */
  .engcc-root{position:fixed;inset:0;z-index:80;background:#F5F4F0;color:#16232F;overflow:hidden;box-sizing:border-box;font-family:Inter,system-ui,sans-serif}
  .engcc-root *{box-sizing:border-box}
  .engcc-root button{font-family:Inter,system-ui,sans-serif}
  .engcc-root :focus-visible{outline:2px solid #B9822A;outline-offset:2px;border-radius:6px}

  /* top application bar — mirrors the latest engineering branch */
  .engcc-topbar{height:62px;background:#fff;border-bottom:1px solid rgba(22,35,47,.10);display:flex;align-items:center;gap:14px;padding:0 18px;position:relative;z-index:6}
  .engcc-brand{display:flex;align-items:center;gap:10px;min-width:0;flex-shrink:0}
  .engcc-brand-mark{width:32px;height:32px;border-radius:9px;background:linear-gradient(135deg,#E3A73B,#B9822A);display:flex;align-items:center;justify-content:center;flex-shrink:0}
  .engcc-brand-mark:after{content:'';width:12px;height:12px;border-radius:50%;background:#fff}
  .engcc-brand-title{font:800 13px 'Plus Jakarta Sans',sans-serif;color:#16232F;line-height:1.15;letter-spacing:.02em}
  .engcc-brand-sub{font:600 9px Inter,sans-serif;color:#98A3AD;letter-spacing:.12em;text-transform:uppercase;margin-top:2px}
  .engcc-topbar-sep{width:1px;height:26px;background:rgba(22,35,47,.12);flex-shrink:0}
  .engcc-page-title{font:700 15px 'Plus Jakarta Sans',sans-serif;color:#16232F;white-space:nowrap}
  .engcc-breadcrumb{font:500 11px Inter,sans-serif;color:#98A3AD;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .engcc-close{margin-left:auto;height:38px;padding:0 15px;border:1px solid rgba(22,35,47,.16);border-radius:10px;background:#fff;color:#3A4756;font:700 12px Inter,sans-serif;cursor:pointer;white-space:nowrap}
  .engcc-close:hover{background:#F5F4F0;border-color:rgba(22,35,47,.3);color:#16232F}

  /* authenticated workspace: navy navigation + wide content, matching integrate-engineering-ui */
  .engcc-authenticated{height:calc(100vh - 62px);overflow-y:auto;padding:24px 30px 80px 280px;position:relative}
  .engcc-authbar{max-width:1320px;margin:0 auto 20px;background:#fff;border:1px solid rgba(22,35,47,.10);border-radius:14px;padding:14px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
  .engcc-authbar span{font:500 12px Inter,sans-serif;color:#667485}
  .engcc-authbar button{height:36px;padding:0 14px;border:1px solid rgba(22,35,47,.14)!important;border-radius:9px!important;background:#fff!important;color:#3A4756!important;font:700 11px Inter,sans-serif!important;cursor:pointer}
  .engcc-authbar button:hover{background:#F5F4F0!important;color:#16232F!important}

  /* the existing five admin sections become the left engineering navigation */
  .engcc-tabs{position:fixed;left:0;top:62px;bottom:0;width:250px;background:#16232F;padding:18px 12px 22px;margin:0;display:flex;flex-direction:column;align-items:stretch;gap:2px;overflow-y:auto;z-index:5}
  .engcc-nav-group-label{font:700 10px Inter,sans-serif;letter-spacing:.11em;color:#5B6B7A;padding:0 10px;margin:14px 0 7px;text-transform:uppercase}
  .engcc-nav-group-label:first-child{margin-top:0}
  .engcc-tab{width:100%;min-height:42px;border:none;border-radius:10px;padding:0 11px;text-align:left;font:600 13px Inter,sans-serif;cursor:pointer;white-space:normal;transition:background .15s ease,color .15s ease,box-shadow .15s ease;display:flex;align-items:center}
  .engcc-tab:hover{background:rgba(255,255,255,.07)!important;color:#fff!important}
  .engcc-tab[aria-current='page']{box-shadow:inset 2px 0 0 #E3A73B}
  .engcc-sidebar-foot{margin-top:auto;padding:16px 10px 0;border-top:1px solid rgba(255,255,255,.08);font:500 10px/1.6 Inter,sans-serif;color:#5B6B7A}

  /* content styling — preserves existing markup/data but gives it the edited branch's workspace language */
  .engcc-content-head{max-width:1320px;margin:0 auto 20px}
  .engcc-content-kicker{font:700 10px Inter,sans-serif;letter-spacing:.10em;color:#B9822A;text-transform:uppercase;margin-bottom:7px}
  .engcc-content-title{font:800 24px 'Plus Jakarta Sans',sans-serif;color:#16232F;margin:0 0 6px}
  .engcc-content-sub{font:400 13px/1.6 Inter,sans-serif;color:#667485;margin:0;max-width:78ch}
  .engcc-authenticated>sc-if,.engcc-authenticated>div:not(.engcc-authbar):not(.engcc-content-head){max-width:1320px;margin-left:auto;margin-right:auto}
  .engcc-root input,.engcc-root select,.engcc-root textarea{font-family:Inter,sans-serif}
  .engcc-root input[type='text'],.engcc-root input[type='number'],.engcc-root input[type='email'],.engcc-root input[type='password'],.engcc-root select,.engcc-root textarea{border:1px solid rgba(22,35,47,.15)!important;border-radius:9px!important;min-height:40px}
  .engcc-root input:focus,.engcc-root select:focus,.engcc-root textarea:focus{outline:2px solid #B9822A!important;outline-offset:1px!important;border-color:#B9822A!important}
  .engcc-authenticated [style*='border:1px solid #E7E2D7'],.engcc-authenticated [style*='border:1px solid rgba(22,35,47']{border-color:rgba(22,35,47,.10)!important;border-radius:14px!important;background:#fff!important}
  .engcc-authenticated [style*='background:#F8F6F1'],.engcc-authenticated [style*='background:#FAF8F3']{background:#fff!important}

  /* login state stays centered and uncluttered; sidebar only appears after authenticated */
  .engcc-root>sc-if:first-of-type{display:block;max-width:560px;margin:48px auto;padding:0 20px}

  @media(max-width:1024px){
    .engcc-tabs{width:220px}
    .engcc-authenticated{padding-left:246px;padding-right:20px}
    .engcc-breadcrumb{display:none}
  }
  @media(max-width:760px){
    .engcc-topbar{height:auto;min-height:62px;padding:10px 14px;flex-wrap:wrap;gap:10px}
    .engcc-page-title,.engcc-topbar-sep,.engcc-breadcrumb{display:none}
    .engcc-close{margin-left:auto}
    .engcc-authenticated{height:calc(100vh - 62px);padding:86px 14px 60px;overflow-y:auto}
    .engcc-tabs{top:62px;left:0;right:0;bottom:auto;width:100%;height:64px;display:flex;flex-direction:row;align-items:center;gap:6px;padding:9px 12px;overflow-x:auto;overflow-y:hidden;border-top:1px solid rgba(255,255,255,.05)}
    .engcc-nav-group-label,.engcc-sidebar-foot{display:none}
    .engcc-tab{flex:0 0 auto;width:auto;min-height:44px;padding:0 14px;white-space:nowrap}
    .engcc-authbar{padding:12px 14px}
    .engcc-content-title{font-size:20px}
  }
`;
replaceOnce('engineering CSS insertion', '</style>', css + '\n</style>');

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
      <div class="engcc-breadcrumb">Internal workspace · Admin-controlled source of truth</div>
      <button class="engcc-close" onClick="{{ closeAdminPanel }}" aria-label="Back to Proposal Builder">← Back to Proposal Builder</button>
    </header>`
);

// Give the authenticated content a real workspace area; the historical drawer had a plain div.
replaceOnce(
  'authenticated workspace wrapper',
  `<sc-if value="{{ isAdminAuthenticated }}" hint-placeholder-val="{{ false }}">
    <div>`,
  `<sc-if value="{{ isAdminAuthenticated }}" hint-placeholder-val="{{ false }}">
    <div class="engcc-authenticated">`
);

replaceOnce(
  'admin authenticated account bar',
  `      <div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0 18px">
        <span style="font:500 12px Inter,sans-serif;color:#667485">Signed in as {{ adminEmailDisplay }}</span>
        <button onClick="{{ adminLogout }}" style="background:#F0EDE5;color:#3A4756;font:700 11px Inter,sans-serif;border:none;border-radius:8px;padding:7px 12px;cursor:pointer">Log Out</button>
      </div>`,
  `      <div class="engcc-content-head">
        <div class="engcc-content-kicker">ENGINEERING CONTROL CENTER</div>
        <h1 class="engcc-content-title">Admin / Engineering</h1>
        <p class="engcc-content-sub">Manage the recommendation logic, pricing source, product catalog, audit history and controlled data imports used by the proposal builder.</p>
      </div>
      <div class="engcc-authbar">
        <span>Signed in as <b style="color:#16232F">{{ adminEmailDisplay }}</b> · Engineering administrator</span>
        <button onClick="{{ adminLogout }}">Log Out</button>
      </div>`
);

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
        <div class="engcc-nav-group-label">RULES & CALCULATIONS</div>
        <button class="engcc-tab" onClick="{{ setAdminTabRules }}" style="{{ adminRulesTabStyle }}" aria-current="{{ adminRulesTabCurrent }}">Recommendation Rules</button>
        <button class="engcc-tab" onClick="{{ setAdminTabPricing }}" style="{{ adminPricingTabStyle }}" aria-current="{{ adminPricingTabCurrent }}">Pricing</button>
        <div class="engcc-nav-group-label">CATALOG & DATA</div>
        <button class="engcc-tab" onClick="{{ setAdminTabProducts }}" style="{{ adminProductsTabStyle }}" aria-current="{{ adminProductsTabCurrent }}">Products</button>
        <button class="engcc-tab" onClick="{{ setAdminTabExcel }}" style="{{ adminExcelTabStyle }}" aria-current="{{ adminExcelTabCurrent }}">Excel Import</button>
        <div class="engcc-nav-group-label">GOVERNANCE</div>
        <button class="engcc-tab" onClick="{{ setAdminTabAudit }}" style="{{ adminAuditTabStyle }}" aria-current="{{ adminAuditTabCurrent }}">Audit Log</button>
        <div class="engcc-sidebar-foot">Changes made here remain internal and feed the same engineering/pricing sources used by the proposal workflow.</div>
      </nav>`
);

replaceOnce(
  'admin tab render bindings',
  `      adminTabBtnStyle: (active) => 'font:700 11px Inter,sans-serif;border:none;border-radius:8px;padding:8px 12px;cursor:pointer;' + (active ? 'background:#16232F;color:#fff' : 'background:#F0EDE5;color:#3A4756'),`,
  `      adminTabBtnStyle: (active) => 'font:700 11px Inter,sans-serif;border:none;border-radius:8px;padding:8px 12px;cursor:pointer;' + (active ? 'background:#16232F;color:#fff' : 'background:#F0EDE5;color:#3A4756'),
      adminRulesTabStyle: s.adminTab === 'rules' ? 'background:rgba(227,167,59,.15);color:#fff' : 'background:transparent;color:#B7C0C9',
      adminPricingTabStyle: s.adminTab === 'pricing' ? 'background:rgba(227,167,59,.15);color:#fff' : 'background:transparent;color:#B7C0C9',
      adminProductsTabStyle: s.adminTab === 'products' ? 'background:rgba(227,167,59,.15);color:#fff' : 'background:transparent;color:#B7C0C9',
      adminAuditTabStyle: s.adminTab === 'audit' ? 'background:rgba(227,167,59,.15);color:#fff' : 'background:transparent;color:#B7C0C9',
      adminExcelTabStyle: s.adminTab === 'excel' ? 'background:rgba(227,167,59,.15);color:#fff' : 'background:transparent;color:#B7C0C9',
      adminRulesTabCurrent: s.adminTab === 'rules' ? 'page' : 'false',
      adminPricingTabCurrent: s.adminTab === 'pricing' ? 'page' : 'false',
      adminProductsTabCurrent: s.adminTab === 'products' ? 'page' : 'false',
      adminAuditTabCurrent: s.adminTab === 'audit' ? 'page' : 'false',
      adminExcelTabCurrent: s.adminTab === 'excel' ? 'page' : 'false',`
);

fs.writeFileSync(indexPath, src);
console.log('[engineering-control-center] latest edited Engineering UI compatibility port applied.');
