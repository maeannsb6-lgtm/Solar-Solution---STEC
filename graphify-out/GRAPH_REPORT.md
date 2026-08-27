# Graph Report - Solar-Solution---STEC  (2026-08-28)

## Corpus Check
- 16 files · ~356,248 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 349 nodes · 608 edges · 37 communities (31 shown, 6 thin omitted)
- Extraction: 90% EXTRACTED · 10% INFERRED · 0% AMBIGUOUS · INFERRED: 63 edges (avg confidence: 0.79)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `e4b8211c`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- support.js
- ImageSlot
- get
- Component.buildCustomPackage
- Excel Component Database
- Complete Solar Package 12kW + 16kWh
- 6.0kWp Hybrid Package (Php 399,500.00)
- Comparison Proposal Screenshot (SPG-2026-600)
- Component.handleSurveyFile
- 8 kW Grid Tie Package (w/o backup)
- Major Components (Section H)
- 10kW Hybrid Solar BOQ Spreadsheet
- STEC Solar Proposal Builder - Multi-View Screenshot
- Suggested Solar PV Setup (3.5KW Package, 80% Capacity)
- 8 kW Grid Tie Package (no backup power)
- Northlight Energy Solutions Grid-Tie Ad Screenshot
- Major Components Sub-Total (228,000.00)
- BOQ Sub-Total and VAT Summary Screenshot
- 6 kW Hybrid Solar System Configuration
- System Components UI Section
- 3.2kW Hybrid Solar Package Proposal Screenshot
- System Sizing Calculator (Solar PV Spreadsheet)
- System Components UI Screenshot
- Goodwe 5kW Grid-Tied Inverter
- Goodwe 5kW Grid-Tied Inverter
- Choose Proposal Format Screen
- Choose Proposal Format Screen
- CLAUDE.md (Project Instructions)
- Component.generateProposal
- Component (DCLogic app class)
- Component.downloadImage
- Rooftop Solar Panel Array Photo
- index.ts
- data-service.js
- 1. Supabase
- vercel.json

## God Nodes (most connected - your core abstractions)
1. `ImageSlot` - 27 edges
2. `get()` - 23 edges
3. `createRuntime()` - 22 edges
4. `client()` - 19 edges
5. `configured()` - 18 edges
6. `boot()` - 12 edges
7. `Component.buildCustomPackage` - 11 edges
8. `Complete Solar Package 12kW + 16kWh` - 10 edges
9. `getReact()` - 9 edges
10. `walk()` - 9 edges

## Surprising Connections (you probably didn't know these)
- `AI-Assisted Site Survey Field Extraction` --semantically_similar_to--> `Self-Extracting Bundle Frame-Origin Security`  [INFERRED] [semantically similar]
  index.html → Solar Proposal Generator (Standalone).html
- `Goodwe 5kW Grid-Tied Inverter` --shares_data_with--> `Excel Component Database`  [INFERRED]
  uploads/pasted-1787561218788-0.png → uploads/pasted-1787560353138-0.png
- `Solar Proposal 'What's Included' Section` --shares_data_with--> `Excel Component Database`  [INFERRED]
  uploads/pasted-1787561218788-0.png → uploads/pasted-1787560353138-0.png
- `JA Solar 630W Panel (JAM66D45 LB)` --conceptually_related_to--> `Goodwe 5kW Grid-Tied Inverter`  [INFERRED]
  uploads/pasted-1787560353138-0.png → uploads/pasted-1787561218788-0.png
- `What's Included in Your Solar System (UI Screenshot)` --references--> `Excel Component Database`  [EXTRACTED]
  uploads/pasted-1787562043439-0.png → uploads/pasted-1787560353138-0.png

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Major Components Line Items Form BOQ Sub-Total** — uploads_pasted_1787560337250_0_ja_solar_630w_panel, uploads_pasted_1787560337250_0_solis_inverter, uploads_pasted_1787560337250_0_pylontech_battery [EXTRACTED 0.90]
- **6kW Hybrid System Major Components Bundle** — uploads_pasted_1787626280323_0_ja_solar_630w_panel, uploads_pasted_1787626280323_0_solis_inverter, uploads_pasted_1787626280323_0_pylontech_battery [EXTRACTED 0.95]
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

## Communities (37 total, 6 thin omitted)

### Community 0 - "support.js"
Cohesion: 0.09
Nodes (36): cdnScriptFor(), collectProps(), compileAttr(), compileTemplate(), contentKey(), cssToObj(), dcNameFromPath(), encodeCamelAttrs() (+28 more)

### Community 1 - "ImageSlot"
Cohesion: 0.13
Nodes (7): flushNow(), getSlot(), ImageSlot, load(), save(), setSlot(), toDataUrl()

### Community 2 - "get"
Cohesion: 0.12
Nodes (39): boot(), bundledBlob(), createComponentFactory(), getDC(), Dispatcher(), createExternalModules(), ensureBabel(), getError() (+31 more)

### Community 3 - "Component.buildCustomPackage"
Cohesion: 0.12
Nodes (19): Custom Package BOQ Interpolation (lerp between anchors), ANCHOR_10 (10kW BOQ anchor), ANCHOR_6 (6kW BOQ anchor), BATTERY spec (Pylontech FIDUS), BILL_BRACKETS sizing table, Component.buildBoq, Component.buildCustomPackage, Component.getRecommendedKw (+11 more)

### Community 4 - "Excel Component Database"
Cohesion: 0.30
Nodes (12): Excel Component Database, Goodwe 5kW Grid-Tied Inverter, Goodwe 5kW Grid-Tied Inverter, JA Solar 630W Panel (JAM66D45 LB), Solar Proposal 'What's Included' Section, Solar Proposal 'Included Components' UI Section, What's Included in Your Solar System (UI Screenshot), What's Included in Your Solar System (UI Screenshot) (+4 more)

### Community 5 - "Complete Solar Package 12kW + 16kWh"
Cohesion: 0.22
Nodes (11): Solana Power 12kW+16kWh Solar Package Ad, 10 Year Warranty Badge, AC & DC Wires / Protection Devices, Bifacial Solar Panel 600W+ Series (20 pcs), Installation Service, Mounting Accessories, Package Starting Price PHP 550,000, Solana Power Electrical Goods Trading (+3 more)

### Community 6 - "6.0kWp Hybrid Package (Php 399,500.00)"
Cohesion: 0.27
Nodes (11): 6.0kWp Hybrid Package (Php 399,500.00), 8.0kWp Hybrid Package (Php 476,000.00), Additional 10kWhr Battery (Php 145,000.00), Solar Hybrid Packages Flyer Screenshot, JA Solar Panel (610-630 Watts), Lampara Electrical Installation Services, Other Services (Quotation, Cleaning/Maintenance, After-Sales Support), Sigenergy Brand (+3 more)

### Community 7 - "Comparison Proposal Screenshot (SPG-2026-600)"
Cohesion: 0.29
Nodes (11): Comparison Proposal Screenshot (SPG-2026-600), Comparison Proposal Format, FOX ESS 5.76kWh Battery (100Ah, IP65), JA Solar 630W Panel, 10 kW Hybrid Solar Package, 3 kW Hybrid Solar Package, 6 kW Hybrid Solar Package, Pylontech FIDUS 16kWh 51.2V Battery (+3 more)

### Community 8 - "Component.handleSurveyFile"
Cohesion: 0.25
Nodes (6): AI-Assisted Site Survey Field Extraction, index.html (Solar Proposal Studio App), Component.applyAllDetected, Component.fileToBase64, Component.handleSurveyFile, Self-Extracting Bundle Frame-Origin Security

### Community 9 - "8 kW Grid Tie Package (w/o backup)"
Cohesion: 0.46
Nodes (8): 12 kW Grid Tie Package (w/o backup), 5 kW Grid Tie Package (w/o backup), 8 kW Grid Tie Package (w/o backup), 550W Canadian Solar Panel, GenX Engineering Services / GenXsolar Electrical Services, Net Metering Terms and Conditions (30K), GenX Solar Grid-Tie Quotation (3-Tier), Solax Inverter Brand

### Community 10 - "Major Components (Section H)"
Cohesion: 0.32
Nodes (8): 3kW Hybrid Solar BOQ Spreadsheet, FOX ESS 5.76kWh Battery (100Ah) IP65, Grounding System (Section G), JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial Panel (5 pcs), Major Components (Section H), Project Header (3kW Hybrid System, DC Capacity 3.000 kWp), BOQ Project Totals (VAT Ex/Inc, Profit 35%), SOLIS S6-EH1P5K-L-PLUS Inverter

### Community 11 - "10kW Hybrid Solar BOQ Spreadsheet"
Cohesion: 0.32
Nodes (8): 10kW Hybrid Solar BOQ Spreadsheet, Grounding System (Section G), 10kW Hybrid Solar System Type, JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial Panel (x16), Major Components (Section H), Pylontech FIDUS 16kWH 51.2V FB-L Battery, SOLIS S6-EH1P6K-L-PLUS Inverter (x2), Project Total Cost (VAT Ex 458,783.18 / VAT Inc 513,837.17 / With 35% Profit 619,357.30)

### Community 12 - "STEC Solar Proposal Builder - Multi-View Screenshot"
Cohesion: 0.43
Nodes (8): STEC Solar Proposal Builder - Multi-View Screenshot, 3D Energy Flow Explorer, Admin Dashboard (STEC Business Overview), Mobile View (Client), Products 3D View (Premium Components Viewer), Proposal Preview (Client View), System Configuration Summary (6.30 kWp, 10 Panels, 16 kWh Battery, Solis 6kW Inverter), System Recommendation Step (Proposal Builder Wizard)

### Community 13 - "Suggested Solar PV Setup (3.5KW Package, 80% Capacity)"
Cohesion: 0.33
Nodes (7): Average PHP/KWHR Consumption Calculation, Electricity Bill Input (5 monthly bills), Hybrid Setup Assumed Material Cost (₱175,000, partially visible), On-Grid Setup ROI Calculation (Months/Years), Note: 4 Peak Sun Hours Assumption for Metro Manila, Note: Peso/KWHR Metro Manila Rate is Editable, Suggested Solar PV Setup (3.5KW Package, 80% Capacity)

### Community 14 - "8 kW Grid Tie Package (no backup power)"
Cohesion: 0.62
Nodes (7): GenX Solar Grid-Tie Quotation (May 17, 2024), 12 kW Grid Tie Package (no backup power), 5 kW Grid Tie Package (no backup power), 8 kW Grid Tie Package (no backup power), 550W Canadian Solar Panel, GenX Engineering Services (Solar Provider), Solax Inverter Brand

### Community 15 - "Northlight Energy Solutions Grid-Tie Ad Screenshot"
Cohesion: 0.62
Nodes (7): Northlight Energy Solutions Grid-Tie Ad Screenshot, Grid-Tie 12.60kW Package (18x OSDA 700W Panels, DEYE 10kW Inverter, ₱347,999), Grid-Tie 18.20kW Package (26x OSDA 700W Panels, 2x DEYE 8kW Inverter, ₱517,999), Grid-Tie 23.80kW Package (34x OSDA 700W Panels, 2x DEYE 10kW Inverter, ₱646,999), DEYE Grid-Tie Inverter (8kW/10kW), Northlight Energy Solutions (Competitor), OSDA 700W Solar Panel

### Community 16 - "Major Components Sub-Total (228,000.00)"
Cohesion: 0.53
Nodes (6): BOQ Major Components Pricing Screenshot, BOQ Total (VAT Ex/Inc, with 25% Profit), JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial Panel, Major Components Sub-Total (228,000.00), Pylontech FIDUS 16 kWH 51.2V FB-L Battery, SOLIS S6-EH1P6K-L-PLUS Inverter

### Community 17 - "BOQ Sub-Total and VAT Summary Screenshot"
Cohesion: 0.53
Nodes (6): BOQ Sub-Total and VAT Summary Screenshot, Submitted by / Sub-Contractor signature block, SUB-TOTAL (G) = 228,000.00, TOTAL VAT EX = 340,765.65, TOTAL VAT INC = 381,657.53, Total with Profit (35%) = 460,033.6275

### Community 18 - "6 kW Hybrid Solar System Configuration"
Cohesion: 0.53
Nodes (6): 6kW Hybrid Solar BOQ Spreadsheet, 6 kW Hybrid Solar System Configuration, JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial Panel, Total With Profit Pricing Summary (PHP 472,127.38), Pylontech FIDUS 16 kWH 51.2V FB-L Battery, SOLIS S6-EH1P6K-L-PLUS Hybrid Inverter

### Community 19 - "System Components UI Section"
Cohesion: 0.70
Nodes (5): Inverter: Deye SUN-5K-SG04LP3-EU, Mounting System (Rails & Clamps), Protection System (Breakers & SPDs), Solar Panels (7 x 580W), System Components UI Section

### Community 20 - "3.2kW Hybrid Solar Package Proposal Screenshot"
Cohesion: 0.70
Nodes (5): 3.2kW Hybrid Solar Package Tier, Hybrid Inverter and 16KW Battery Product Images, Estimated Monthly/Annual Savings Metric (P3,720/mo, P44,640/yr), Handwritten Red Circle/Arrow Annotation on Equipment Photos, 3.2kW Hybrid Solar Package Proposal Screenshot

### Community 21 - "System Sizing Calculator (Solar PV Spreadsheet)"
Cohesion: 0.40
Nodes (5): Sheet Tab: HYBRID & ONGRID, Sheet Tab: Important Notice, Sheet Tab: Inverter Specs, Sheet Tab: OFFGRID, System Sizing Calculator (Solar PV Spreadsheet)

### Community 22 - "System Components UI Screenshot"
Cohesion: 0.70
Nodes (5): System Components UI Screenshot, Inverter Component (Deye SUN-5K-SG04LP3-EU), Mounting System Component (Rails & Clamps), Protection System Component (Breakers & SPDs), Solar Panels Component (7 x 580W)

### Community 23 - "Goodwe 5kW Grid-Tied Inverter"
Cohesion: 0.83
Nodes (4): What's Included in Your Solar System (Proposal Section), Excel Component Database, Goodwe 5kW Grid-Tied Inverter, JA Solar 630W Panel (JAM66D45 LB)

### Community 24 - "Goodwe 5kW Grid-Tied Inverter"
Cohesion: 1.00
Nodes (3): Goodwe 5kW Grid-Tied Inverter, JA Solar 630W Panel (JAM66D45 LB), Selected Components UI (Solar Panel + Inverter)

### Community 25 - "Choose Proposal Format Screen"
Cohesion: 1.00
Nodes (3): Choose Proposal Format Screen, Comparison Proposal Option, Visual Proposal Option

### Community 26 - "Choose Proposal Format Screen"
Cohesion: 1.00
Nodes (3): Choose Proposal Format Screen, Comparison Proposal Format Option, Visual Proposal Format Option

### Community 33 - "data-service.js"
Cohesion: 0.28
Nodes (19): adminImportRows(), adminListAuditLogs(), adminSignIn(), adminSignOut(), client(), configured(), createProposalRecord(), crud() (+11 more)

### Community 34 - "1. Supabase"
Cohesion: 0.15
Nodes (12): 1.1 Create the project, 1.2 Find your Project URL and anon key, 1.3 Run the migrations, 1.4 Create your first admin user, 1.5 Link the Supabase CLI (needed for 1.6), 1.6 Deploy the email Edge Function, 1.7 Set Edge Function secrets, 1. Supabase (+4 more)

### Community 35 - "vercel.json"
Cohesion: 0.33
Nodes (5): cleanUrls, headers, rewrites, $schema, trailingSlash

## Knowledge Gaps
- **63 isolated node(s):** `CORS_HEADERS`, `$schema`, `cleanUrls`, `trailingSlash`, `rewrites` (+58 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **6 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createRuntime()` connect `get` to `support.js`?**
  _High betweenness centrality (0.007) - this node is a cross-community bridge._
- **Why does `get()` connect `get` to `support.js`?**
  _High betweenness centrality (0.005) - this node is a cross-community bridge._
- **Are the 7 inferred relationships involving `createRuntime()` (e.g. with `adoptParsed()` and `dcUpdate()`) actually correct?**
  _`createRuntime()` has 7 INFERRED edges - model-reasoned connections that need verification._
- **What connects `CORS_HEADERS`, `$schema`, `cleanUrls` to the rest of the system?**
  _63 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `support.js` be split into smaller, more focused modules?**
  _Cohesion score 0.09435707678075855 - nodes in this community are weakly interconnected._
- **Should `ImageSlot` be split into smaller, more focused modules?**
  _Cohesion score 0.1319073083778966 - nodes in this community are weakly interconnected._
- **Should `get` be split into smaller, more focused modules?**
  _Cohesion score 0.12307692307692308 - nodes in this community are weakly interconnected._