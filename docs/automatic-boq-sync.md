# Automatic Google Sheets pricing

The live proposal app is `app.html`; `index.html` is the landing page.

`boq-adapter` now supports public `mode: sync`. It reads only the configured Standard or
Huawei workbook and fixed tabs. It accepts no client prices, workbook IDs, decisions or tab
overrides. Preview and manual approval still require an active admin account.

Complete, valid scopes are automatically approved. Missing sections, prices, unresolved model
identities, conflicting quantities, nonfinite values and duplicate items remain ineligible.
The existing workbook parsers resolve A1–G only for the workbook's current BOQ scenario;
this change does not invent those sections for other sizes. Such configurations show a source
data availability message, never a request for manual approval or a false success badge.

Clients refresh on load, every 60 seconds while visible, and before saving. The server shares
a 60-second cache across clients. This is polling, not an instantaneous Google Sheets push.
The source workbook link and last-check time are visible in Review Option. Google Drive's
existing sharing permissions still apply to the link; no sharing settings are changed.

The proposal uses the full validated sheet line set, with each line's profit applied once.
Saving freezes the price, source, version and lines, and continues to the proposal step.
Later sheet edits do not reprice saved options. Reopening/resaving uses current source data.

## Deploy in this order

1. Apply migration `0032_automatic_boq_sync.sql` to the existing Supabase project.
2. Deploy `boq-adapter` with the repository config (`verify_jwt = false` for public sync).
   The existing Google service account and both workbook secrets must already be configured.
3. Deploy the frontend changes (`app.html`, `data-service.js`, `approved-boq-runtime.js`) to Vercel.
4. Open `/app.html`, confirm each available scope's source and check time, save an option,
   and verify proposal generation. Check source-data errors separately from connectivity errors.

Do not deploy only the frontend: its sync endpoint depends on the migration and edge function.
No migration rewrites existing saved proposals. Database writes use a service-only transaction
and a per-family lock; an older concurrent sheet read cannot replace a newer result.

## Verification

`node --test --test-isolation=none tests/*.test.cjs`

The tests exercise the actual proposal component, automatic validation, both families,
source display, line totals, quantity changes, save/continue, and immutable saved prices.
Live Google credentials and Supabase deployment are needed for production integration checks.
