#!/usr/bin/env node
'use strict';

// Targeted build-time fix for the option-based System Configuration overview.
// The original Continue to Financial Analysis control became scoped inside optionEditorOpen,
// which made it disappear once the user returned to the saved-options overview.
// This restores one overview-level Continue action without changing option/pricing state.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const marker = `          </div>\n        </sc-if>\n\n        <sc-if value="{{ optionEditorOpen }}" hint-placeholder-val="{{ false }}">`;
if (!src.includes(marker)) {
  throw new Error('[system-config-overview-next] Expected Proposal Options overview boundary not found.');
}

const replacement = `          </div>\n\n          <!-- Saved proposal options are already the authoritative selection.\n               Continue reads the same savedAlternatives in Financial Analysis; it does not\n               create, clone, reprice, or mutate any proposal option. -->\n          <sc-if value="{{ hasConfigurationOptionCards }}" hint-placeholder-val="{{ false }}">\n            <div data-noprint style="display:flex;justify-content:flex-end;align-items:center;gap:12px;flex-wrap:wrap;margin-top:16px">\n              <div style="font:500 11px/1.45 Inter,sans-serif;color:#667485">{{ proposalOptionCountText }} · These saved options will continue to Financial Analysis.</div>\n              <button onClick="{{ goToFinance }}" aria-label="Continue with the saved proposal options to Financial Analysis" style="background:#16232F;color:#fff;font:700 13px 'Plus Jakarta Sans',sans-serif;border:none;border-radius:12px;padding:13px 24px;cursor:pointer;min-height:44px">Continue to Financial Analysis →</button>\n            </div>\n          </sc-if>\n        </sc-if>\n\n        <sc-if value="{{ optionEditorOpen }}" hint-placeholder-val="{{ false }}">`;

src = src.replace(marker, replacement);
fs.writeFileSync(indexPath, src);
console.log('[system-config-overview-next] restored overview Continue to Financial Analysis action.');
