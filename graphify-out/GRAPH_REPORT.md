# Graph Report - Solar-Solution---STEC  (2026-09-22)

## Corpus Check
- 114 files · ~605,185 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 845 nodes · 1330 edges · 108 communities (97 shown, 11 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 69 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `5495516c`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- support.js
- boq-adapter/index.ts
- ImageSlot
- Major Components (Section H)
- 0003_core_schema.sql
- data-service.js
- Component.buildCustomPackage
- Excel Component Database
- 1. Supabase
- Solax Inverter Brand
- Complete Solar Package 12kW + 16kWh
- 6.0kWp Hybrid Package (Php 399,500.00)
- Component.handleSurveyFile
- STEC Solar Proposal Builder - Multi-View Screenshot
- Suggested Solar PV Setup (3.5KW Package, 80% Capacity)
- Northlight Energy Solutions Grid-Tie Ad Screenshot
- BOQ Sub-Total and VAT Summary Screenshot
- vercel.json
- System Components UI Section
- 3.2kW Hybrid Solar Package Proposal Screenshot
- System Sizing Calculator (Solar PV Spreadsheet)
- System Components UI Screenshot
- index.ts
- 0001_proposal_email.sql
- Choose Proposal Format Screen
- Choose Proposal Format Screen
- CLAUDE.md (Project Instructions)
- Component.generateProposal
- Component (DCLogic app class)
- Component.downloadImage
- Rooftop Solar Panel Array Photo
- assistant-chat/index.ts
- build-assistant-knowledge.cjs
- generate-runtime-config.cjs
- public.proposal_alternatives
- supabase/functions/sheets-sync/index.ts
- Codex Project Instructions
- Phase 1D/1E continuation (from checkpoint 73624d0)
- 0025_function_search_path_hardening.sql
- 0019_audit_provenance.sql
- apply-financial-analysis-revision.cjs
- apply-option-builder-revision.cjs
- apply-financial-analysis-price-click-fix.cjs
- roof-age-advisory.js
- engineering_config_version
- engineering_config_version
- 0027_boq_approved_snapshot.sql
- 0020_google_sheets_sync.sql
- apply-engineering-control-center-main.cjs
- apply-financial-analysis-current.cjs
- Frontend Design
- navigation-standard.js
- sheets-inspect/index.ts
- apply-financial-analysis-source-of-truth-fix.cjs
- apply-preview-current-saved-options.cjs
- apply-skip-proposal-review.cjs
- prepare-financial-analysis-boundary.cjs
- apply-client-proposal-boq-summary.cjs
- apply-system-config-overview-next.cjs
- apply-build-revisions.cjs
- sidebar-proposal-review-cleanup.js
- public.save_proposal_alternatives
- supabase/migrations/0016_cable_rules.sql

## God Nodes (most connected - your core abstractions)
1. `client()` - 34 edges
2. `configured()` - 33 edges
3. `ImageSlot` - 27 edges
4. `get()` - 23 edges
5. `createRuntime()` - 22 edges
6. `projects` - 15 edges
7. `parseStandardWorkbook()` - 14 edges
8. `Codex Project Instructions` - 13 edges
9. `parseStandardSizingTable()` - 12 edges
10. `boot()` - 12 edges

## Surprising Connections (you probably didn't know these)
- `AI-Assisted Site Survey Field Extraction` --semantically_similar_to--> `Self-Extracting Bundle Frame-Origin Security`  [INFERRED] [semantically similar]
  index.html → Solar Proposal Generator (Standalone).html
- `tierQtyColumns()` --calls--> `findTierColumns()`  [EXTRACTED]
  supabase/functions/boq-adapter/parsers/huawei.ts → supabase/functions/boq-adapter/table-helpers.ts
- `parseHybridOnly()` --calls--> `parseHuaweiWorkbook()`  [EXTRACTED]
  supabase/functions/boq-adapter/tests/huawei_parser.test.ts → supabase/functions/boq-adapter/parsers/huawei.ts
- `parse()` --calls--> `parseStandardWorkbook()`  [EXTRACTED]
  supabase/functions/boq-adapter/tests/standard_parser.test.ts → supabase/functions/boq-adapter/parsers/standard.ts
- `parseConfigTab()` --calls--> `coerce()`  [EXTRACTED]
  supabase/functions/sheets-sync/index.ts → supabase/functions/sheets-sync/mapping.ts

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Major Components Line Items Form BOQ Sub-Total** — uploads_pasted_1787560337250_0_ja_solar_630w_panel, uploads_pasted_1787560337250_0_solis_inverter [EXTRACTED 0.90]
- **6kW Hybrid System Major Components Bundle** — uploads_pasted_1787626280323_0_solis_inverter [EXTRACTED 0.95]
- **12kW+16kWh Package Bundled Components** — uploads_pasted_1787557179896_0_solar_package_12kw_16kwh, uploads_pasted_1787557179896_0_solax_inverter_x1_lite_12_0_lv, uploads_pasted_1787557179896_0_solax_battery_ld160 [EXTRACTED 0.95]
- **Solar PV Sizing Calculation Pipeline (bill input to ROI)** — uploads_pasted_1787555002360_0_electricity_bill_input, uploads_pasted_1787555002360_0_average_consumption_calculation, uploads_pasted_1787555002360_0_suggested_solar_pv_setup, uploads_pasted_1787555002360_0_ongrid_roi_calculation [EXTRACTED 0.95]
- **Proposal Format Selection Screen** — uploads_pasted_1787641378075_0, uploads_pasted_1787641378075_0_visual_proposal_option, uploads_pasted_1787641378075_0_comparison_proposal_option [EXTRACTED 1.00]
- **Solar System Components displayed together** — concept_solar_panels_580w, concept_inverter_deye_sun5k_sg04lp3_eu, concept_mounting_system_rails_clamps, concept_protection_system_breakers_spds [EXTRACTED 1.00]
- **Three Hybrid Packages Compared Side-by-Side** — uploads_pasted_1787643187169_0_package_3kw_hybrid, uploads_pasted_1787643187169_0_package_6kw_hybrid, uploads_pasted_1787643187169_0_package_10kw_hybrid [EXTRACTED 1.00]
- **GenX Grid-Tie Package Tiers (5kW/8kW/12kW) Form a Pricing Ladder** — uploads_pasted_1787555870681_0_5kw_grid_tie_package, uploads_pasted_1787555870681_0_8kw_grid_tie_package, uploads_pasted_1787555870681_0_12kw_grid_tie_package [INFERRED 0.75]
- **GenX 3-Tier Grid-Tie Solar Package Offering** — uploads_pasted_1787557249726_0_5kw_package, uploads_pasted_1787557249726_0_8kw_package, uploads_pasted_1787557249726_0_12kw_package [INFERRED 0.75]
- **STEC Solar Proposal Experience Across Admin Builder, Client Preview, and Mobile Views** — uploads_pasted_1787639311980_0_system_recommendation_step, uploads_pasted_1787639311980_0_proposal_preview_client_view, uploads_pasted_1787639311980_0_mobile_view_client [INFERRED 0.75]
- **Four Components Form Complete Solar Installation** — uploads_pasted_1787556683903_0_solar_panels_component, uploads_pasted_1787556683903_0_inverter_component, uploads_pasted_1787556683903_0_mounting_system_component [INFERRED 0.75]
- **BOQ Major Components Form 10kW Hybrid System** — uploads_pasted_1787626306900_0_ja_solar_panel, uploads_pasted_1787626306900_0_solis_inverter, uploads_pasted_1787626306900_0_pylontech_battery [INFERRED 0.75]
- **Verified 3/6/10kW Package Data Model** — index_component_packages, index_component_anchor_6, index_component_anchor_10, index_component_hybrid_inverters [INFERRED 0.80]
- **Duplicate / Bundled Proposal Generator Exports** — index, solar_proposal_generator_dc, solar_proposal_generator_standalone [INFERRED 0.85]
- **Solar Sizing & BOQ Pricing Pipeline** — index_component_getrecommendedkw, index_component_buildcustompackage, index_component_buildboq, index_component_rendervals [INFERRED 0.85]

## Communities (108 total, 11 thin omitted)

### Community 0 - "support.js"
Cohesion: 0.06
Nodes (75): boot(), bundledBlob(), cdnScriptFor(), collectProps(), compileAttr(), compileTemplate(), contentKey(), createComponentFactory() (+67 more)

### Community 1 - "boq-adapter/index.ts"
Cohesion: 0.05
Nodes (82): lookupUnitCost(), matchSectionHeader(), SECTION_DEFS, SectionDef, splitIntoSections(), UnitCostLookupResult, b64url(), b64urlStr() (+74 more)

### Community 2 - "ImageSlot"
Cohesion: 0.13
Nodes (7): flushNow(), getSlot(), ImageSlot, load(), save(), setSlot(), toDataUrl()

### Community 3 - "Major Components (Section H)"
Cohesion: 0.11
Nodes (30): BOQ Major Components Pricing Screenshot, BOQ Total (VAT Ex/Inc, with 25% Profit), JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial Panel, Major Components Sub-Total (228,000.00), SOLIS S6-EH1P6K-L-PLUS Inverter, 3kW Hybrid Solar BOQ Spreadsheet, FOX ESS 5.76kWh Battery (100Ah) IP65, Grounding System (Section G) (+22 more)

### Community 4 - "0003_core_schema.sql"
Cohesion: 0.05
Nodes (30): admin_profiles, app_settings, audit_logs, calculation_rules, client_information, energy_profiles, pricing_packages, products (+22 more)

### Community 5 - "data-service.js"
Cohesion: 0.17
Nodes (34): adminBoqApprovedLineCount(), adminImportRows(), adminListAuditLogs(), adminListBoqSnapshotVersions(), adminListBoqValidationIssues(), adminListSheetSyncChanges(), adminSignIn(), adminSignOut() (+26 more)

### Community 6 - "Component.buildCustomPackage"
Cohesion: 0.12
Nodes (19): Custom Package BOQ Interpolation (lerp between anchors), ANCHOR_10 (10kW BOQ anchor), ANCHOR_6 (6kW BOQ anchor), BATTERY spec (Pylontech FIDUS), BILL_BRACKETS sizing table, Component.buildBoq, Component.buildCustomPackage, Component.getRecommendedKw (+11 more)

### Community 7 - "Excel Component Database"
Cohesion: 0.29
Nodes (13): Excel Component Database, Solar Proposal 'What's Included' Section, Solar Proposal 'Included Components' UI Section, Goodwe 5kW Grid-Tied Inverter, JA Solar 630W Panel (JAM66D45 LB), What's Included in Your Solar System (UI Screenshot), What's Included in Your Solar System (Proposal Section), What's Included in Your Solar System (UI Screenshot) (+5 more)

### Community 8 - "1. Supabase"
Cohesion: 0.11
Nodes (18): 1.1 Create the project, 1.2 Find your Project URL and anon key, 1.3 Run the migrations, 1.4 Create your first admin user, 1.5 Link the Supabase CLI (needed for 1.6), 1.6 Deploy the email Edge Function, 1.7 Set Edge Function secrets, 1.8.1 Engineering knowledge sources (curated fallback vs. Graphify export) (+10 more)

### Community 9 - "Solax Inverter Brand"
Cohesion: 0.33
Nodes (13): GenX Solar Grid-Tie Quotation (May 17, 2024), 12 kW Grid Tie Package (no backup power), 5 kW Grid Tie Package (no backup power), 8 kW Grid Tie Package (no backup power), GenX Engineering Services (Solar Provider), Solax Inverter Brand, 12 kW Grid Tie Package (w/o backup), 5 kW Grid Tie Package (w/o backup) (+5 more)

### Community 10 - "Complete Solar Package 12kW + 16kWh"
Cohesion: 0.22
Nodes (11): Solana Power 12kW+16kWh Solar Package Ad, 10 Year Warranty Badge, AC & DC Wires / Protection Devices, Bifacial Solar Panel 600W+ Series (20 pcs), Installation Service, Mounting Accessories, Package Starting Price PHP 550,000, Solana Power Electrical Goods Trading (+3 more)

### Community 11 - "6.0kWp Hybrid Package (Php 399,500.00)"
Cohesion: 0.27
Nodes (11): 6.0kWp Hybrid Package (Php 399,500.00), 8.0kWp Hybrid Package (Php 476,000.00), Additional 10kWhr Battery (Php 145,000.00), Solar Hybrid Packages Flyer Screenshot, JA Solar Panel (610-630 Watts), Lampara Electrical Installation Services, Other Services (Quotation, Cleaning/Maintenance, After-Sales Support), Sigenergy Brand (+3 more)

### Community 12 - "Component.handleSurveyFile"
Cohesion: 0.25
Nodes (6): AI-Assisted Site Survey Field Extraction, index.html (Solar Proposal Studio App), Component.applyAllDetected, Component.fileToBase64, Component.handleSurveyFile, Self-Extracting Bundle Frame-Origin Security

### Community 13 - "STEC Solar Proposal Builder - Multi-View Screenshot"
Cohesion: 0.43
Nodes (8): STEC Solar Proposal Builder - Multi-View Screenshot, 3D Energy Flow Explorer, Admin Dashboard (STEC Business Overview), Mobile View (Client), Products 3D View (Premium Components Viewer), Proposal Preview (Client View), System Configuration Summary (6.30 kWp, 10 Panels, 16 kWh Battery, Solis 6kW Inverter), System Recommendation Step (Proposal Builder Wizard)

### Community 14 - "Suggested Solar PV Setup (3.5KW Package, 80% Capacity)"
Cohesion: 0.33
Nodes (7): Average PHP/KWHR Consumption Calculation, Electricity Bill Input (5 monthly bills), Hybrid Setup Assumed Material Cost (₱175,000, partially visible), On-Grid Setup ROI Calculation (Months/Years), Note: 4 Peak Sun Hours Assumption for Metro Manila, Note: Peso/KWHR Metro Manila Rate is Editable, Suggested Solar PV Setup (3.5KW Package, 80% Capacity)

### Community 15 - "Northlight Energy Solutions Grid-Tie Ad Screenshot"
Cohesion: 0.62
Nodes (7): Northlight Energy Solutions Grid-Tie Ad Screenshot, Grid-Tie 12.60kW Package (18x OSDA 700W Panels, DEYE 10kW Inverter, ₱347,999), Grid-Tie 18.20kW Package (26x OSDA 700W Panels, 2x DEYE 8kW Inverter, ₱517,999), Grid-Tie 23.80kW Package (34x OSDA 700W Panels, 2x DEYE 10kW Inverter, ₱646,999), DEYE Grid-Tie Inverter (8kW/10kW), Northlight Energy Solutions (Competitor), OSDA 700W Solar Panel

### Community 16 - "BOQ Sub-Total and VAT Summary Screenshot"
Cohesion: 0.53
Nodes (6): BOQ Sub-Total and VAT Summary Screenshot, Submitted by / Sub-Contractor signature block, SUB-TOTAL (G) = 228,000.00, TOTAL VAT EX = 340,765.65, TOTAL VAT INC = 381,657.53, Total with Profit (35%) = 460,033.6275

### Community 17 - "vercel.json"
Cohesion: 0.25
Nodes (7): buildCommand, cleanUrls, headers, outputDirectory, rewrites, $schema, trailingSlash

### Community 18 - "System Components UI Section"
Cohesion: 0.70
Nodes (5): Inverter: Deye SUN-5K-SG04LP3-EU, Mounting System (Rails & Clamps), Protection System (Breakers & SPDs), Solar Panels (7 x 580W), System Components UI Section

### Community 19 - "3.2kW Hybrid Solar Package Proposal Screenshot"
Cohesion: 0.70
Nodes (5): 3.2kW Hybrid Solar Package Tier, Hybrid Inverter and 16KW Battery Product Images, Estimated Monthly/Annual Savings Metric (P3,720/mo, P44,640/yr), Handwritten Red Circle/Arrow Annotation on Equipment Photos, 3.2kW Hybrid Solar Package Proposal Screenshot

### Community 20 - "System Sizing Calculator (Solar PV Spreadsheet)"
Cohesion: 0.40
Nodes (5): Sheet Tab: HYBRID & ONGRID, Sheet Tab: Important Notice, Sheet Tab: Inverter Specs, Sheet Tab: OFFGRID, System Sizing Calculator (Solar PV Spreadsheet)

### Community 21 - "System Components UI Screenshot"
Cohesion: 0.70
Nodes (5): System Components UI Screenshot, Inverter Component (Deye SUN-5K-SG04LP3-EU), Mounting System Component (Rails & Clamps), Protection System Component (Breakers & SPDs), Solar Panels Component (7 x 580W)

### Community 24 - "Choose Proposal Format Screen"
Cohesion: 1.00
Nodes (3): Choose Proposal Format Screen, Comparison Proposal Option, Visual Proposal Option

### Community 25 - "Choose Proposal Format Screen"
Cohesion: 1.00
Nodes (3): Choose Proposal Format Screen, Comparison Proposal Format Option, Visual Proposal Format Option

### Community 35 - "assistant-chat/index.ts"
Cohesion: 0.12
Nodes (11): callGemini(), CORS_HEADERS, GRAPHIFY_NODES, GRAPHIFY_RELATIONSHIPS, GraphNode, GraphRelationship, json(), KNOWLEDGE (+3 more)

### Community 36 - "build-assistant-knowledge.cjs"
Cohesion: 0.27
Nodes (9): build(), fs, OUT_FILE, parseFrontmatter(), parseRelationship(), path, ROOT, SOURCE_DIR (+1 more)

### Community 72 - "supabase/functions/sheets-sync/index.ts"
Cohesion: 0.12
Nodes (19): b64url(), b64urlStr(), Change, CORS_HEADERS, fetchTab(), getGoogleAccessToken(), json(), parseConfigTab() (+11 more)

### Community 76 - "Codex Project Instructions"
Cohesion: 0.08
Nodes (23): Backend Tasks, Codex Project Instructions, Context Efficiency, Editing Rules, Frontend Design, General solar questions, Graphify, graphify (+15 more)

### Community 78 - "Phase 1D/1E continuation (from checkpoint 73624d0)"
Cohesion: 0.12
Nodes (16): Dual-Sheet BOQ Integration — Continuation Checkpoint, Huawei 3 kW Hybrid — structurally stale, not just one number, Live deployment performed this session, Live read-only Google Sheets validation — NOT run by this session; deferred to the operator, Not yet done / explicitly deferred, Phase 1 implementation status (architecture approved, read-only pipeline built), Phase 1D/1E continuation (from checkpoint 73624d0), Phase 1D — Admin UI (Engineering Control Center -> "BOQ Snapshots" tab) (+8 more)

### Community 81 - "0025_function_search_path_hardening.sql"
Cohesion: 0.19
Nodes (10): public.admin_profiles, public.assistant_conversations, public.assistant_touch_conversation(), public.create_project(), public.finalize_project(), public.get_project_by_token(), public.is_active_admin(), public.save_project_progress() (+2 more)

### Community 84 - "0019_audit_provenance.sql"
Cohesion: 0.27
Nodes (8): fn_touch_updated(), fn_audit_log, trg_audit_cable_rules, trg_touch_app_settings, trg_touch_cable_rules, trg_touch_calculation_rules, trg_touch_pricing_packages, trg_touch_products

### Community 85 - "apply-financial-analysis-revision.cjs"
Cohesion: 0.20
Nodes (10): fail(), financeEnd, financeOnlyReplacements, financeSection, financeStart, fs, indexPath, path (+2 more)

### Community 86 - "apply-option-builder-revision.cjs"
Cohesion: 0.20
Nodes (10): cfg, closeAt, configEnd, configStart, fail(), fs, indexPath, path (+2 more)

### Community 89 - "apply-financial-analysis-price-click-fix.cjs"
Cohesion: 0.22
Nodes (9): fail(), finance, financeEnd, financeStart, fs, indexPath, path, replaceOnce() (+1 more)

### Community 90 - "roof-age-advisory.js"
Cohesion: 0.44
Nodes (9): createCard(), ensureStyles(), getAdvisory(), handleFieldEvent(), isPoorCondition(), normalizeCondition(), scheduleSync(), start() (+1 more)

### Community 95 - "engineering_config_version"
Cohesion: 0.20
Nodes (9): public.proposals, engineering_config_version(), finalize_proposal(), public.app_settings, public.cable_rules, public.calculation_rules, public.pricing_packages, public.products (+1 more)

### Community 96 - "engineering_config_version"
Cohesion: 0.20
Nodes (9): boq_snapshot_fingerprint(), engineering_config_version(), public.app_settings, public.boq_approved_lines, public.boq_snapshot_versions, public.cable_rules, public.calculation_rules, public.pricing_packages (+1 more)

### Community 97 - "0027_boq_approved_snapshot.sql"
Cohesion: 0.31
Nodes (8): public.boq_validation_issues, boq_activate_snapshot_version(), boq_approved_lines, boq_snapshot_versions, boq_validation_issues, auth.users, public.boq_approved_lines, public.boq_snapshot_versions

### Community 104 - "0020_google_sheets_sync.sql"
Cohesion: 0.25
Nodes (4): auth, sheet_sync_changes, sheet_sync_state, auth.users

### Community 105 - "apply-engineering-control-center-main.cjs"
Cohesion: 0.33
Nodes (6): fail(), fs, indexPath, path, replaceOnce(), src

### Community 106 - "apply-financial-analysis-current.cjs"
Cohesion: 0.29
Nodes (6): { execFileSync }, fs, indexPath, path, src, steps

### Community 107 - "Frontend Design"
Cohesion: 0.29
Nodes (6): Design principles, Frontend Design, Ground your designs in the subject matter, More on writing in design, Process: plan, review against the brief, build, critique, Restraint and self-critique

### Community 108 - "navigation-standard.js"
Cohesion: 0.57
Nodes (6): classifyButton(), ensureStyles(), normalizedText(), scheduleSync(), start(), syncNavigation()

### Community 112 - "sheets-inspect/index.ts"
Cohesion: 0.48
Nodes (5): b64url(), b64urlStr(), getGoogleAccessToken(), json(), SOURCE_ENV

### Community 113 - "apply-financial-analysis-source-of-truth-fix.cjs"
Cohesion: 0.33
Nodes (4): fs, indexPath, path, src

### Community 114 - "apply-preview-current-saved-options.cjs"
Cohesion: 0.33
Nodes (5): fs, indexPath, path, previewSnapshotSource, src

### Community 115 - "apply-skip-proposal-review.cjs"
Cohesion: 0.33
Nodes (4): fs, indexPath, path, src

### Community 116 - "prepare-financial-analysis-boundary.cjs"
Cohesion: 0.33
Nodes (5): financeStart, fs, indexPath, path, src

### Community 125 - "apply-client-proposal-boq-summary.cjs"
Cohesion: 0.40
Nodes (4): fs, indexPath, path, src

### Community 126 - "apply-system-config-overview-next.cjs"
Cohesion: 0.40
Nodes (4): fs, indexPath, path, src

### Community 133 - "apply-build-revisions.cjs"
Cohesion: 0.50
Nodes (3): { execFileSync }, path, steps

### Community 134 - "sidebar-proposal-review-cleanup.js"
Cohesion: 0.83
Nodes (3): apply(), normalize(), schedule()

## Knowledge Gaps
- **212 isolated node(s):** `{ execFileSync }`, `path`, `steps`, `fs`, `path` (+207 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **11 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Are the 7 inferred relationships involving `createRuntime()` (e.g. with `adoptParsed()` and `dcUpdate()`) actually correct?**
  _`createRuntime()` has 7 INFERRED edges - model-reasoned connections that need verification._
- **What connects `{ execFileSync }`, `path`, `steps` to the rest of the system?**
  _212 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `support.js` be split into smaller, more focused modules?**
  _Cohesion score 0.060678962844159315 - nodes in this community are weakly interconnected._
- **Should `boq-adapter/index.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.052650494159928125 - nodes in this community are weakly interconnected._
- **Should `ImageSlot` be split into smaller, more focused modules?**
  _Cohesion score 0.1319073083778966 - nodes in this community are weakly interconnected._
- **Should `Major Components (Section H)` be split into smaller, more focused modules?**
  _Cohesion score 0.11494252873563218 - nodes in this community are weakly interconnected._
- **Should `0003_core_schema.sql` be split into smaller, more focused modules?**
  _Cohesion score 0.054078014184397165 - nodes in this community are weakly interconnected._