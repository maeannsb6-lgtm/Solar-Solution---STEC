# Dual-Sheet BOQ Integration — Continuation Checkpoint

Status snapshot for resuming the Standard/Huawei Google Sheets BOQ inspection. No BOQ migration,
pricing change, or Google Sheet write has happened yet — this document only records what has been
**confirmed by read-only inspection** so far.

## Workbook identity (confirmed via live content, not filename)

- **Standard** workbook ID: `1ugdkM3wgp4JSMmsLrMSaCyJqFYA1P-1GcohdYv9a1bA` (title `WEB-STEC -BOQ`)
- **Huawei** workbook ID: `1M83Ji_Bpc24bXZt1pCQ59eiCFpsO3pDE89RlsLMWgDE` (title `WEB-STEC-BOQ-Huawei`)
- These are set as `GOOGLE_STANDARD_SHEET_ID` / `GOOGLE_HUAWEI_SHEET_ID` Supabase secrets (values not
  reproduced here — see the Supabase project's secret store).
- Legacy `GOOGLE_SHEET_ID` (Engineering Master Sheet) is **untouched** and remains the fallback/reference
  integration for `sheets-sync` / `sheets-webhook`.
- `sheet_sync_state.auto_apply` remains `false`.
- A new read-only diagnostic function, `sheets-inspect`, was added (see
  `supabase/functions/sheets-inspect/index.ts`) — gated by its own `SHEETS_INSPECT_SECRET`, separate
  from `GOOGLE_SYNC_SECRET`. It only reads (`spreadsheets.get`); it has never written to either
  workbook.

## Standard 3 kW Hybrid — reconciled exactly

- Live workbook total: **₱394,229.77**
- Current website (`BOQ_EXCEL_SECTIONS`) total: **₱395,726.25**
- Gap: **₱1,496.48**, fully explained, isolated to Section F (Panelboards & Protective Devices) only —
  every other section (A1, B, C, D, E, G, H) matches the live sheet exactly, to the centavo:
  - "12 Ways Surface Mounted Distribution Box": code's hardcoded unit cost is stale vs. the live catalog price.
  - "Critical Loads Installation": code models it as one flat lot item; the live sheet itemizes it as
    several real material/labor rows whose sum differs from the flat figure.

## Huawei 3 kW Hybrid — structurally stale, not just one number

- Live workbook total: **₱484,184.70**
- Current code (`HUAWEI_BOQ_PROFILES[3].target`): **₱401,388.51**
- Gap: **₱82,796.19**
- Root cause is architectural, not a single stale price: the live sheet prices Huawei the same way it
  prices Standard (itemized lines, each with its own profit rate, section-summed). The current code
  path instead uses a fixed `target` constant plus a cosmetic 9-line breakdown with a residual "plug"
  line forced to make the display sum match that target — it was never wired to actually track the
  sheet.
- **Known inconsistency inside the live Huawei workbook itself** (not a code bug): the `SIZING` master
  table says the Hybrid 3 kW quantity for the inverter model actually used in `BOQ` (HUAWEI
  SUN2000-3K-LB0) should be **1**, but the live `BOQ` sheet currently shows a hardcoded quantity of
  **2** for that same row. Needs engineer review — not corrected by this inspection.
- The live sheet's actual Huawei sizing design appears to be "use more of the same small 3K-LB0
  inverter as capacity grows" (1 → 2 → 3 units across 3/6/10 kW), not "swap to a different, bigger SKU
  per tier" the way `HUAWEI_BOQ_PROFILES` assumes.

## Read-only source-of-truth mechanism (why writes are probably not needed)

- `SIZING!B:I` in both workbooks is a master equipment table where every model row has **six
  simultaneous quantity columns** — Hybrid 3/6/10 kW and Grid-Tied 3/6/10 kW — all present at once.
  These can be read directly for any tier without ever changing the sheet's active `C2`/`D2` scenario.
- Standard's inverter *model* selection (which SKU to use per tier) is a genuine formula
  (`SIZING!AD10`, an `IFS` keyed off `BOQ!C2`) — fully read-only derivable.
- Standard's model/quantity resolution is essentially complete via this mechanism.
- Huawei has **no equivalent working model-selection formula** found yet — its `SIZING!AD10` cell is a
  leftover template artifact still pointing at Standard/Solis models, not real. Huawei's actual
  Major-Components model cells are static pasted text.
- **Main unresolved item**: which cell/formula governs the Grid-Tied inverter *model* selection (as
  opposed to quantity, which the master table already gives) has not been located for either family.
  This is the next thing to inspect before finalizing the architecture decision.
- Given everything found so far, a **read-only adapter remains the preferred direction** over any
  temporary scenario-write approach — nothing inspected to date required writing to `C2`/`D2` to be
  resolved.

## Not yet done / explicitly deferred

- Proposal pricing logic: **unchanged**. Nothing in Phase 1 is read by the proposal engine yet.
- Legacy hardcoded constants (`BOQ_EXCEL_SECTIONS`, `PACKAGES`, `HUAWEI_BOQ_PROFILES`,
  `HUAWEI_GRID_TIED_BOQ_PROFILES`, equipment catalogs): **untouched**, remain fallback-only.
- Grid-Tied literal `BOQ` model-source tracing (both families) — still unresolved; see Phase 1
  status below.
- Full 6/10 kW live section verification beyond the read-only source-map already built.

---

# Phase 1 implementation status (architecture approved, read-only pipeline built)

Approved architecture: **Option 1 — read-only Google Sheets adapter**. No writes to `BOQ!C2` /
`BOQ!D2` or anywhere else in either workbook. Built on branch `feat/dual-sheet-boq-integration`,
checkpoint `8cbd873a`. Not merged to `main`. No runtime cutover — the existing proposal engine,
`sheets-sync`, `sheets-webhook`, `auto_apply=false`, and all legacy constants are untouched.

## What was built

**Migration** — `supabase/migrations/0027_boq_approved_snapshot.sql`
- `boq_snapshot_versions` — one row per admin-approved batch (family, source workbook, status,
  approver, timestamp).
- `boq_approved_lines` — the approved/versioned runtime snapshot, exact column set from the
  approved architecture (id, system_family, system_kw, system_type, section, item_code,
  description, quantity, unit, unit_cost_material, unit_cost_labor, profit_rate,
  extended_material, extended_labor, equipment_role, is_hybrid_only, source_workbook_id,
  source_tab, source_cell_or_range, source_formula, source_effective_value, source_checked_at,
  config_version, active, created_at, updated_at), plus `needs_engineer_confirmation`. Family
  CHECK constraint + composite uniqueness (family, kw, systemType, section, item_code,
  config_version) — Standard and Huawei cannot be mixed even by mistake.
- `boq_validation_issues` — drift/validation tracking for all seven required categories
  (source_disagreement, unresolved_model_mapping, missing_unit_cost, invalid_quantity,
  duplicate_logical_item, unknown_equipment, formula_output_mismatch), with severity and
  review_status.
- `boq_activate_snapshot_version(uuid)` — the only path that flips a version's lines to
  `active = true`; refuses (raises, does not silently skip) if the version contains any
  `needs_engineer_confirmation = true` line or an open `critical` validation issue for its scope.
  This is a database-level guarantee, not just an Edge Function check.
- RLS: admin-read-only via `is_active_admin()` (existing 0004 function); all writes are
  service_role only, matching `sheet_sync_state`/`sheet_sync_changes` (0020).

**Edge Function** — `supabase/functions/boq-adapter/` (new, isolated from `sheets-sync` /
`sheets-webhook` / `sheets-inspect` — no shared imports, per that family's existing isolation
convention)
- `google-read.ts` — read-only Google access (`spreadsheets.get` with `includeGridData=true`
  only; `spreadsheets.readonly` OAuth scope; never `values.update`/`batchUpdate`/`append`).
- `types.ts`, `table-helpers.ts`, `boq-sections.ts`, `validation.ts` — pure, dependency-free
  logic (no fetch, no Supabase client), directly unit-testable.
- `parsers/standard.ts` — Standard workbook: SIZING + BOQ (sections A1-G) + Quotation (STEC
  ACTUAL/PREVIOUS/AVERAGE unit-cost lookup). Section H (Major Components) is resolved from
  SIZING's quantity columns plus a **static, no-evaluation parse of the `SIZING!AD10` IFS formula
  text** (`parseIfsModelFormula`) — this extracts all three tiers' confirmed inverter models
  without ever reading or changing `BOQ!C2`, which is exactly the read-only mechanism this
  document's "why writes are probably not needed" section above describes.
- `parsers/huawei.ts` — Huawei workbook: itemized BOQ tab parsed directly section-by-section
  (including Section H — Huawei's Major Components are static pasted text, not
  formula-derived, so they are NOT synthesized from SIZING the way Standard's are). Does **not**
  route through `buildCustomPackage`-style logic and does not reproduce the fixed-target/residual
  pricing model — every line carries its own unit cost and the shared 35% profit rate.
  Grid-Tied lines are parsed (so the work isn't lost) but every one is forced
  `needsEngineerConfirmation = true`.
- `index.ts` — `Deno.serve` handler, admin-JWT-gated (same pattern as `sheets-sync`):
  `mode=preview` (parse + validate + diff against the current active snapshot, writes only
  diagnostic `boq_validation_issues` rows, never `boq_approved_lines`/`boq_snapshot_versions`) and
  `mode=approve` (writes only admin-approved, unblocked lines, then calls
  `boq_activate_snapshot_version`).

**Tests** — `supabase/functions/boq-adapter/tests/` (Deno.test, dependency-free — no network
needed to run; run with `deno test --allow-read tests/` from the function directory). **25/25
passing.**
- Standard 3/6/10 kW Hybrid parsing resolves the confirmed panel/inverter/battery figures,
  including the `SIZING!AD10` IFS-formula tier→model extraction.
- Huawei 3/6/10 kW Hybrid parsing reads itemized quantities/costs directly (not the fixed-target
  model), including the SmartGuard/Backup Box Hybrid-only flag.
- **The confirmed Huawei SIZING qty 1 vs live BOQ qty 2 disagreement is surfaced** by
  `detectSourceDisagreements` as a `critical` `source_disagreement` issue, generically (the check
  compares whatever the two sources say, not a hardcoded special case) — and does NOT fire for 6/10
  kW, where the fixture sources agree.
- Grid-Tied lines are parsed but always `needsEngineerConfirmation = true`, with a critical
  `unresolved_model_mapping` issue raised per tier.
- Standard/Huawei isolation: both families independently produce a Section H "panel" line at the
  same (kw, systemType, section, itemCode) key without ever cross-contaminating `systemFamily` or
  `sourceWorkbookId`.
- Missing unit cost and invalid quantity are both `critical` validation issues.
- Profit is applied exactly once: `extendedMaterial === quantity × unitCostMaterial` (no profit
  multiplier baked into stored figures anywhere in this adapter) — profit is metadata
  (`profit_rate = 0.35`) for a future consumer to apply, not applied twice.
- No VAT field exists anywhere on a parsed line — asserted structurally.
- Static source-guard tests confirm the adapter's own source contains no Google write
  endpoint/parameter (`batchUpdate`, `values.update`, `valueInputOption`, `append`) and no import
  from `sheets-sync`/`sheets-webhook`/`sheets-inspect`.
- Legacy fallback guard: confirms `BOQ_EXCEL_SECTIONS`, `PACKAGES`, `HUAWEI_BOQ_PROFILES`,
  `HUAWEI_GRID_TIED_BOQ_PROFILES`, and the confirmed `401388.51` / `0.35` figures are still present
  unchanged in `index.html`.

## Unresolved / explicitly deferred (carried forward, not solved by Phase 1)

- **Grid-Tied inverter model identity is still unresolved for both families.** Every Grid-Tied
  line the adapter produces is flagged `needs_engineer_confirmation = true`; the database
  (`boq_activate_snapshot_version`) refuses to activate any snapshot scope containing one. Grid-Tied
  cutover stays blocked until an engineer supplies the missing model mapping — no schema change
  needed when that happens, per the architecture's explicit requirement.
- **Exact tab names beyond `SIZING`/`BOQ`/`Quotation` were not independently re-verified for the
  Huawei workbook** in this pass — `boq-adapter`'s `mode`/`tabs` payload accepts an override
  (`payload.tabs`) precisely so a tab-name correction doesn't need a code change. Standard's tab
  names come from prior `sheets-inspect` findings recorded earlier in this document.
- **Column layout is header-text-driven, not fixed-letter**, deliberately (see
  `table-helpers.ts`'s `findColumn` comment): if a real column is not found, the parser skips it
  loudly (as a gap in output / a validation issue) rather than silently misreading an adjacent
  column. This should be spot-checked against a live `sheets-inspect` grid read of each tab before
  Phase 1D's admin preview screen is trusted for a real approval.
- **No live Google Sheets call has been made by `boq-adapter` yet** in this pass (no deployed
  environment / secrets available from this session) — all 25 tests exercise the parsers and
  validation against fixture data shaped like real `spreadsheets.get` responses, not a live fetch.
  Confirming `google-read.ts` against the real Standard/Huawei workbooks is the natural next step
  before Phase 1D (admin preview/diff UI) is built.
- **Phase 1D (admin preview/diff UI) and Phase 1E (proposal config-version fingerprint
  extension) are not yet built** — this pass completed 1A (schema), 1B (Standard adapter), 1C
  (Huawei adapter), and the required test suite. `boq-adapter`'s `mode=preview` response already
  carries the shape a 1D UI needs (`changes[]`, `issues[]`, `validationStatus`,
  `disagreementWarning`) but no frontend consumes it yet.
- **No runtime cutover** (Phase 1F) — confirmed untouched: `BOQ_EXCEL_SECTIONS`, `PACKAGES`,
  `HUAWEI_BOQ_PROFILES`, `HUAWEI_GRID_TIED_BOQ_PROFILES`, and the whole existing proposal engine.

---

# Phase 1D/1E continuation (from checkpoint 73624d0)

Built on top of Phase 1A-1C/tests above. Still branch `feat/dual-sheet-boq-integration`, still not
merged to `main`, still no proposal-runtime cutover.

## Phase 1D — Admin UI (Engineering Control Center -> "BOQ Snapshots" tab)

- `data-service.js`: added `boqAdapterPreview(source)`, `boqAdapterApprove(source, decisions,
  label)` (thin wrappers over `functions.invoke('boq-adapter', ...)`, same pattern as
  `sheetsSyncPreview`/`sheetsSyncApply`), plus read helpers `adminListBoqValidationIssues`,
  `adminListBoqSnapshotVersions`, `adminBoqApprovedLineCount` reading directly from the new
  admin-RLS-readable tables.
- `index.html`: new admin tab "BOQ Snapshots" (`adminTab === 'boq'`) with **two independently
  rendered cards** — "SOLAR SOLUTIONS STANDARD" and "HUAWEI INTEGRATED" — each showing status,
  masked workbook id, last-checked time, approved snapshot version + active line count, pending
  change count, validation issue/critical-blocker counts, and Sync/Preview + Review Changes
  buttons. Each family has its own review panel below its card (`#boq-diff-standard` /
  `#boq-diff-huawei`) with per-line Use Sheet / Keep Database / Skip buttons (identical
  interaction pattern to the existing Google Sheets tab). A `disagreement`-flagged line renders
  "SOURCE DISAGREEMENT — BOQ quantity: X · SIZING quantity: Y · Status: Engineer review required";
  a `needsEngineerConfirmation` line renders "Needs engineer confirmation — Grid-Tied inverter
  model not resolved" and its "Use Sheet" button is disabled. State for the two families is kept
  in two independent slices (`state.boq.standard` / `state.boq.huawei`) — verified by construction
  (one `boqCardVm(source)` builder called twice, spread separately) that Standard and Huawei can
  never merge into one list.
- `boq-adapter/index.ts` was extended (still additive, no adapter-tests regression — 25/25 still
  pass) so `mode=preview`'s `changes[]` now also carries `equipmentRole`, `needsEngineerConfirmation`,
  and a distinct `disagreement: { boqValue, sizingValue } | null` field (previously only a generic
  `disagreementWarning` boolean existed) — this is what lets the UI show the actual disputed BOQ
  vs SIZING quantities rather than just a generic "blocked" flag.
- Verified: the whole `<script type="text/x-dc" data-dc-script>` block still parses as valid JS
  (`node --check`), and the new HTML block's `sc-if`/`sc-for`/`div` tags are all balanced (checked
  programmatically). Not verified in an actual browser this session (no dev-server/browser tooling
  used) — see "Unresolved" below.

## Phase 1E — config version fingerprint is now BOQ-snapshot-aware

- New migration `0028_boq_snapshot_config_version.sql`:
  - `boq_snapshot_fingerprint(system_family text)` — one family's currently-active approved
    snapshot summary (version id, source workbook id, approved-at, active line count, most recent
    `source_checked_at`, whether any active line still needs engineer confirmation). Returns
    `null` when the family has no active snapshot yet (true today).
  - `engineering_config_version()` (0018) extended via `create or replace` (a **new** migration
    doing the replace — 0018 itself was not edited) with one additional key, `boqSnapshot: {
    standard, huawei }`. Purely additive: existing `rules`/`pricing`/`products`/`cableRules`/
    `settings`/`capturedAt` keys are unchanged, and this is provenance stamped into NEW proposals'
    `config_version` jsonb only — old proposals' already-frozen `config_version` is untouched, and
    nothing in the proposal engine reads this back to compute a price.
- New migration `0029_boq_snapshot_versions_clock_timestamp.sql` — a correctness fix **found by
  the regression test below**: `boq_snapshot_versions.approved_at` defaulted to `now()`, which is
  frozen for an entire Postgres transaction; two versions for the same family approved inside one
  transaction (as the regression test does, and as a future batch-approval script legitimately
  could) got an identical `approved_at`, making `boq_snapshot_fingerprint`'s "most recent version"
  ordering ambiguous. Switched the default to `clock_timestamp()`, which advances even within one
  transaction.

## Regression test — `supabase/tests/boq_snapshot_activation.test.sql` (NEW)

Self-contained: runs entirely inside `begin; ... rollback;` — every assertion happens against the
**live linked production database** (`yntqntptdxbqddcwxhgs`, "Solar Solutions v2"), and the
transaction is always rolled back at the end, so nothing it inserts is ever left behind (verified
afterward: `boq_approved_lines`/`boq_snapshot_versions`/`boq_validation_issues` all still count 0
live rows). Run with `supabase db query --linked --file supabase/tests/boq_snapshot_activation.test.sql`.

Covers, and — after the 0029 fix — **all currently pass against the live database**:
1-2. Standard and Huawei activate independently; neither can ever activate as the other (family
     scoping is enforced inside `boq_activate_snapshot_version`, not just by convention).
3. An open `critical` validation issue blocks activation (`unresolved_critical_validation_issue`).
4. An unconfirmed Grid-Tied model (`needs_engineer_confirmation = true`) blocks activation
   (`grid_tied_model_not_confirmed`).
5. `engineering_config_version()`'s `boqSnapshot` fingerprint reflects the active version AND
   changes when a different version is activated for the same family.
6. `engineering_config_version()` remains backward compatible — all six original 0018 keys still
   present.
7. The `system_family` CHECK constraint rejects an unrecognised family.
8. The composite uniqueness constraint rejects a duplicate logical item within one version.

## Live deployment performed this session

- `supabase db push` — applied `0027_boq_approved_snapshot.sql`, `0028_boq_snapshot_config_version.sql`,
  `0029_boq_snapshot_versions_clock_timestamp.sql` to the linked production project
  (`yntqntptdxbqddcwxhgs`, "Solar Solutions v2"). Confirmed via `supabase migration list` (all
  three now show a matching `remote` timestamp).
- `supabase functions deploy boq-adapter` — deployed, twice (once before, once after adding an
  explicit `[functions.boq-adapter]` block to `supabase/config.toml` mirroring `sheets-sync`'s
  `verify_jwt = true` + app-level admin re-check pattern, for clarity/consistency — no secrets were
  created or changed; `boq-adapter` reuses the already-configured `GOOGLE_SERVICE_ACCOUNT_JSON`,
  `GOOGLE_STANDARD_SHEET_ID`, `GOOGLE_HUAWEI_SHEET_ID`).
- Confirmed via `supabase secrets list` (names/hashes only, never raw values) that all three
  Google secrets the adapter needs already exist on the project.

## Live read-only Google Sheets validation — NOT run by this session; deferred to the operator

`boq-adapter mode=preview` requires a genuine admin session JWT (same JWT-then-`admin_profiles`
check as `sheets-sync`) — Supabase CLI project-owner access (used above for migrations/function
deploys) is a different credential and cannot satisfy that check, and no admin login credentials
were available in this session. Rather than weaken or bypass the admin check to self-test, the
operator was asked and chose to run the live preview themselves from the deployed "BOQ Snapshots"
admin tab. **The sanity-check values below (Standard panel qty 5/10/16, SOLIS inverter models,
Pylontech qty 1/1/1, Standard 3 kW ≈ ₱394,229.77; Huawei panel qty 5/10/16, SUN2000-3K-LB0 SIZING
qty 1/2/3, controller 1/1/1, battery 1/3/3, SmartGuard 1/1/1 Hybrid, the known 3 kW BOQ-vs-SIZING
disagreement, Huawei 3 kW ≈ ₱484,184.70 before resolving that disagreement) have NOT yet been
confirmed against the live workbooks by this session** — that remains an open item until the
operator runs Sync/Preview in the UI (or shares a session token) and results are recorded here.

## Unresolved / carried forward

- **Live Sync/Preview run against the real Standard/Huawei workbooks is still pending** (see
  above) — the whole pipeline (schema, adapters, UI, versioning) is deployed and ready; only the
  actual authenticated click-through hasn't happened yet this session.
- **Admin UI not exercised in an actual browser this session** — verified only by static analysis
  (JS syntax check of the whole `text/x-dc` script block, HTML tag-balance check of the new
  block). Should be spot-checked visually before relying on it for a real approval.
- Grid-Tied inverter model identity remains unresolved for both families (unchanged from Phase
  1A-1C) — still blocked at both the Edge Function and the database (`boq_activate_snapshot_version`)
  layers.
- Exact Huawei tab names beyond `SIZING`/`BOQ` still not independently re-verified against a live
  `sheets-inspect` read (unchanged from Phase 1A-1C) — `boq-adapter` accepts a `tabs` override in
  its request payload for exactly this reason.
- Phase 1E stamps BOQ snapshot provenance into `engineering_config_version()`'s jsonb blob (which
  proposals already store as `config_version`) rather than adding new dedicated top-level columns
  to the `proposals` table — the minimal, correctly-scoped interpretation of "make the versioning
  infrastructure aware of BOQ approved snapshot versions" without touching `proposals`'
  schema/`finalize_proposal()`'s signature or old-proposal semantics at all.
- Still no runtime cutover (Phase 1F/2) — `BOQ_EXCEL_SECTIONS`, `PACKAGES`, `HUAWEI_BOQ_PROFILES`,
  `HUAWEI_GRID_TIED_BOQ_PROFILES`, and the whole proposal engine remain exactly as they were.

---

## Phase 2 runtime cutover continuation (2026-09-22)

- The client now loads complete active `boq_approved_lines`, and a 3/6/10 kW Hybrid option is
  proposable only when one family-matched, single-version approved snapshot contains every A1-H
  section and no line needs engineering confirmation. There is no NEW-proposal legacy fallback.
- Grid-Tied remains blocked pending authoritative inverter-model evidence. Custom capacity and
  client-customized component scopes remain blocked until an exact approved BOQ exists.
- Saving an option freezes both its exact client-facing BOQ lines and its raw approved Google
  Sheets rows/version. Proposal Review, generated proposal payload, browser PDF and email all use
  that same saved object rather than rebuilding from the current active engineering data.
- Migration `0031_freeze_saved_alternative_boq.sql` persists BOQ family, source, snapshot version,
  approval time, lines and complete BOQ payload on `proposal_alternatives`, with database checks
  preventing incomplete Google-Sheets provenance.
- Site-specific AC/DC excess-route calculations remain a distinct frozen adjustment on top of the
  approved Sheet BOQ; the Sheet's per-line profit is not applied a second time.
- Live Standard/Huawei Sync / Preview and approval still require a genuine active admin session.
  No admin credential was available to this continuation, so no unvalidated row was activated.
