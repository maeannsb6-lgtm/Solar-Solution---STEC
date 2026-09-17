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
