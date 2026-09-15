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

- BOQ migration: **not implemented**.
- Proposal pricing logic: **unchanged**.
- Legacy hardcoded constants (`BOQ_EXCEL_SECTIONS`, `PACKAGES`, `HUAWEI_BOQ_PROFILES`,
  `HUAWEI_GRID_TIED_BOQ_PROFILES`, equipment catalogs): **untouched**, remain fallback-only candidates
  pending architecture approval.
- Grid-Tied literal `BOQ` model-source tracing (both families).
- Full 6/10 kW live section verification beyond the read-only source-map already built.
