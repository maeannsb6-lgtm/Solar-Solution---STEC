#!/usr/bin/env node
'use strict';

// Build-time source transform for the option-based System Configuration revision.
// The production app is a single large DC-runtime index.html. Keeping the transform isolated
// lets this branch preserve the existing pricing/BOQ/PDF/email implementation byte-for-byte
// except for the exact System Configuration/data-flow seams described below.
const fs = require('fs');
const path = require('path');

const indexPath = path.join(__dirname, 'index.html');
let src = fs.readFileSync(indexPath, 'utf8');

const fail = (label) => { throw new Error('[option-builder] Expected source marker not found: ' + label); };
const replaceOnce = (label, search, replacement) => {
  const before = src;
  src = typeof search === 'string' ? src.replace(search, replacement) : src.replace(search, replacement);
  if (src === before) fail(label);
};

// ---------------------------------------------------------------------------
// 1) State: savedAlternatives is authoritative; selectedFinance/selectedCapacities
//    now describe only the option currently being edited.
// ---------------------------------------------------------------------------
replaceOnce(
  'proposal option editor state',
  '    selectedCapacities: [],\n',
  '    selectedCapacities: [],\n' +
  "    // Option-based proposal builder: these fields scope the legacy configuration controls\n" +
  "    // to ONE draft option at a time. savedAlternatives remains the frozen source of truth\n" +
  "    // for Review / Comparison / PDF / Email.\n" +
  "    optionEditorOpen: false,\n" +
  "    optionEditorStep: 1,\n" +
  "    editingSavedOptionIndex: null,\n" +
  "    optionDraftStartedAt: null,\n"
);

// Do not auto-seed a hidden global capacity when entering System Configuration. A proposal
// option must start only from + Add Option / + Add Recommended Option.
replaceOnce(
  'disable global capacity seeding',
  /  seedCapacitySelection\(s\) \{[\s\S]*?\n  \}\n  goToConfiguration = \(\) => \{\n    if \(!this\.canLeaveClientStep\('configuration'\) \|\| !this\.canLeaveEnergyStep\('configuration'\)\) return;\n    this\.setState\(s => \(\{ activeStep: 'configuration', sidebarOpen: false, \.\.\.\(this\.seedCapacitySelection\(s\) \|\| \{\}\) \}\)\);\n  \};/,
  "  seedCapacitySelection(s) { return null; }\n" +
  "  goToConfiguration = () => {\n" +
  "    if (!this.canLeaveClientStep('configuration') || !this.canLeaveEnergyStep('configuration')) return;\n" +
  "    this.setState({ activeStep: 'configuration', sidebarOpen: false });\n" +
  "  };"
);

// ---------------------------------------------------------------------------
// 2) Zero Billing Target. It is a DESIGN TARGET, not a system type. Capacity is derived
//    from consumption and existing engineering production assumptions. Roof area is advisory
//    and causes PRELIMINARY/engineering-review status rather than a fake guaranteed zero bill.
// ---------------------------------------------------------------------------
replaceOnce(
  'zero billing capacity helper',
  "  // Resolves a capacity token ('custom' or a tier number) to the actual kW this alternative is\n  // priced at. 'custom' reads state.customKw, which the UI constrains to a positive number.\n  capacityKwOf(capacity, srcState) {\n    const s = srcState || this.state;\n    if (capacity === 'custom') return this.normalizeNonNegativeNumber(s.customKw);\n    return this.normalizeNonNegativeNumber(capacity);\n  }",
  "  // Near-zero-grid-energy target. Uses actual/derived kWh when available, the configured\n" +
  "  // capacity factor and peak-sun-hours, and measured roof area as an advisory feasibility\n" +
  "  // signal. It never promises a literal ₱0 utility bill.\n" +
  "  getZeroBillingTarget(srcState) {\n" +
  "    const s = srcState || this.state;\n" +
  "    const bills = (s.bills || []).map(Number).filter(v => Number.isFinite(v) && v > 0);\n" +
  "    const avgBill = bills.length ? bills.reduce((a,b) => a+b, 0) / bills.length : 0;\n" +
  "    const rate = this.normalizeNonNegativeNumber(s.rate);\n" +
  "    const monthlyFromBill = rate > 0 ? avgBill / rate : 0;\n" +
  "    const manualDaily = this.normalizeNonNegativeNumber(s.manualDailyKwh);\n" +
  "    const monthlyKwh = manualDaily > 0 ? manualDaily * 30 : monthlyFromBill;\n" +
  "    const cf = this.normalizeNonNegativeNumber(s.capacityFactor) / 100;\n" +
  "    const sun = this.normalizeNonNegativeNumber(s.peakSunHours);\n" +
  "    const rawKw = monthlyKwh > 0 && cf > 0 && sun > 0 ? monthlyKwh / (cf * sun * 30) : 0;\n" +
  "    const capacityKw = rawKw > 0 ? Math.ceil(rawKw * 10) / 10 : 0;\n" +
  "    const measuredRoofArea = this.getTotalMeasuredRoofArea(this.normalizeTechnicalInspection(s.technicalInspection || {}));\n" +
  "    const panelW = this.getEffectivePanelWattage();\n" +
  "    const panelCount = capacityKw > 0 && panelW > 0 ? Math.ceil(capacityKw * 1000 / panelW) : 0;\n" +
  "    // Conservative planning footprint only; final layout still belongs to engineering/site design.\n" +
  "    const planningAreaSqm = panelCount * 2.6;\n" +
  "    const roofConstrained = measuredRoofArea > 0 && planningAreaSqm > measuredRoofArea;\n" +
  "    const preliminary = !(monthlyKwh > 0 && cf > 0 && sun > 0) || measuredRoofArea <= 0 || roofConstrained;\n" +
  "    const dailyProduction = capacityKw * cf * sun;\n" +
  "    const offsetPercent = manualDaily > 0 ? Math.min(100, dailyProduction / manualDaily * 100) : (monthlyKwh > 0 ? Math.min(100, dailyProduction * 30 / monthlyKwh * 100) : 0);\n" +
  "    return { capacityKw, monthlyKwh, measuredRoofArea, planningAreaSqm, roofConstrained, preliminary, offsetPercent };\n" +
  "  }\n\n" +
  "  // Resolves a capacity token to the actual kW this alternative is priced at.\n" +
  "  capacityKwOf(capacity, srcState) {\n" +
  "    const s = srcState || this.state;\n" +
  "    if (capacity === 'custom') return this.normalizeNonNegativeNumber(s.customKw);\n" +
  "    if (capacity === 'zero_billing') return this.getZeroBillingTarget(s).capacityKw;\n" +
  "    return this.normalizeNonNegativeNumber(capacity);\n" +
  "  }"
);

// BuildAlternative already accepts an explicit system type, which is the central reason the
// existing pricing engine can support mixed proposals without new formulas.
replaceOnce(
  'zero billing alternative flags and label',
  "    const isRecommendedCapacity = capacity !== 'custom' && capacity === recommendedDisplayKw;\n    const tier = (capacityKw === 3 || capacityKw === 6 || capacityKw === 10) ? capacityKw : null;\n    const needsCustomAssessment = capacity === 'custom' || tier === null || (isRecommendedCapacity && isInvalidRange);",
  "    const isZeroBillingTarget = capacity === 'zero_billing';\n" +
  "    const isRecommendedCapacity = !isZeroBillingTarget && capacity !== 'custom' && capacity === recommendedDisplayKw;\n" +
  "    const tier = (capacityKw === 3 || capacityKw === 6 || capacityKw === 10) ? capacityKw : null;\n" +
  "    const needsCustomAssessment = capacity === 'custom' || isZeroBillingTarget || tier === null || (isRecommendedCapacity && isInvalidRange);"
);
replaceOnce(
  'zero billing alternative return',
  "      id: key, key, systemType, capacity, capacityKw, isRecommendedCapacity,\n      configurationMode: cfg.mode,\n      label: (capacity === 'custom' ? 'Custom' : capacity + ' kW') + ' · ' + (systemType === 'hybrid' ? 'Hybrid' : 'On-Grid'),",
  "      id: key, key, systemType, capacity, capacityKw, isRecommendedCapacity, isZeroBillingTarget,\n" +
  "      configurationMode: cfg.mode,\n" +
  "      label: (isZeroBillingTarget ? '0 Billing Target · ' + this.num(capacityKw, 1) + ' kW' : (capacity === 'custom' ? 'Custom' : capacity + ' kW')) + ' · ' + (systemType === 'hybrid' ? 'Hybrid' : 'On-Grid'),"
);

// Custom/0-billing systems use the existing BOQ/custom-package calculation path. A non-exact
// workbook match becomes an engineering-review warning, not an arbitrary zero price or a silent
// hardcoded tier. Unpriced products remain blocking.
replaceOnce(
  'custom engineering validation',
  "    if (!boq.excelAligned) blocking.push('The supplied BOQ workbook has exact pricing tables only for 3 kW, 6 kW, and 10 kW. Select one of those capacities so no unsupported pricing formula is used.');",
  "    if (!boq.excelAligned) {\n" +
  "      if (capacity === 'custom' || capacity === 'zero_billing') warnings.push('Custom / 0 Billing Target sizing requires engineering review because it is outside an exact standard-package workbook tier. Pricing shown uses the existing custom BOQ engine and remains subject to engineering validation.');\n" +
  "      else blocking.push('The supplied BOQ workbook has no exact pricing table for this capacity. Select a verified package or use Custom / 0 Billing Target with engineering review.');\n" +
  "    }"
);

// ---------------------------------------------------------------------------
// 3) Option editor actions. One draft at a time; saved options can be mixed system types.
// ---------------------------------------------------------------------------
replaceOnce(
  'single-capacity option editor',
  /  \/\/ --- Capacity selection \(1\.\.MAX_PROPOSAL_ALTERNATIVES alternatives\) ----------------------[\s\S]*?\n  setActiveAlt = \(key\) => this\.setState\(\{ activeAltKey: key, catalogSearch: '', mobileCartOpen: false \}\);/,
  "  // --- Option-based proposal editor ------------------------------------------------------\n" +
  "  startProposalOption = (useRecommendation) => {\n" +
  "    this.setState(s => {\n" +
  "      if ((s.savedAlternatives || []).length >= this.MAX_PROPOSAL_ALTERNATIVES) return { capacitySelectionNotice: 'Maximum of ' + this.MAX_PROPOSAL_ALTERNATIVES + ' proposal options reached.' };\n" +
  "      const rec = this.getSolarRecommendation(s);\n" +
  "      const systemType = useRecommendation && rec.status !== 'insufficient' ? rec.recommendedSystemType : 'ongrid';\n" +
  "      const cap = useRecommendation ? (rec.recommendedStandardKw != null ? rec.recommendedStandardKw : 'custom') : null;\n" +
  "      const key = cap == null ? '' : this.altKey(systemType, cap);\n" +
  "      return {\n" +
  "        optionEditorOpen: true, optionEditorStep: 1, editingSavedOptionIndex: null, optionDraftStartedAt: Date.now(),\n" +
  "        selectedFinance: systemType, selectedCapacities: cap == null ? [] : [cap], activeAltKey: key,\n" +
  "        capacitySelectionNotice: '', acknowledgedWarningKeys: [],\n" +
  "        ...(key ? { altConfigs: { ...s.altConfigs, [key]: this.emptyAltConfig() } } : {})\n" +
  "      };\n" +
  "    });\n" +
  "  };\n" +
  "  addProposalOption = () => this.startProposalOption(false);\n" +
  "  addRecommendedProposalOption = () => this.startProposalOption(true);\n" +
  "  cancelProposalOptionEditor = () => this.setState({ optionEditorOpen: false, optionEditorStep: 1, editingSavedOptionIndex: null, selectedCapacities: [], activeAltKey: '', capacitySelectionNotice: '' });\n" +
  "  setOptionEditorStep = (step) => this.setState({ optionEditorStep: Math.max(1, Math.min(4, Number(step) || 1)) });\n" +
  "  nextOptionEditorStep = () => this.setState(s => {\n" +
  "    if (s.optionEditorStep === 1 && !s.selectedFinance) return { capacitySelectionNotice: 'Choose On-Grid or Hybrid for this option.' };\n" +
  "    if (s.optionEditorStep === 2 && !(s.selectedCapacities || []).length) return { capacitySelectionNotice: 'Choose one capacity for this option.' };\n" +
  "    return { optionEditorStep: Math.min(4, (s.optionEditorStep || 1) + 1), capacitySelectionNotice: '' };\n" +
  "  });\n" +
  "  previousOptionEditorStep = () => this.setState(s => ({ optionEditorStep: Math.max(1, (s.optionEditorStep || 1) - 1), capacitySelectionNotice: '' }));\n" +
  "  modifyProposalOption = (index) => {\n" +
  "    const a = (this.state.savedAlternatives || [])[index];\n" +
  "    if (!a) return;\n" +
  "    const key = this.altKey(a.systemType, a.capacity);\n" +
  "    const inp = a.inputs || {};\n" +
  "    const cfg = { mode: a.configurationMode || 'recommended', panels: (a.cart && a.cart.panels) || [], inverters: (a.cart && a.cart.inverters) || [], batteries: (a.cart && a.cart.batteries) || [], inverterQty: inp.inverterQty == null ? null : inp.inverterQty };\n" +
  "    this.setState(s => ({\n" +
  "      optionEditorOpen: true, optionEditorStep: 1, editingSavedOptionIndex: index, optionDraftStartedAt: Date.now(),\n" +
  "      selectedFinance: a.systemType, selectedCapacities: [a.capacity], customKw: a.capacity === 'custom' ? a.capacityKw : s.customKw,\n" +
  "      activeAltKey: key, altConfigs: { ...s.altConfigs, [key]: cfg }, capacitySelectionNotice: '', acknowledgedWarningKeys: []\n" +
  "    }));\n" +
  "  };\n" +
  "  deleteProposalOption = (index) => {\n" +
  "    const a = (this.state.savedAlternatives || [])[index];\n" +
  "    if (!a) return;\n" +
  "    const label = a.label || ('Option ' + (index + 1));\n" +
  "    if (typeof window !== 'undefined' && window.confirm && !window.confirm('Delete ' + label + '?')) return;\n" +
  "    this.setState(s => ({ savedAlternatives: (s.savedAlternatives || []).filter((_, i) => i !== index), savedSelectionAt: Date.now(), savedSignature: '', capacitySelectionNotice: '' }), () => this.pushSavedAlternatives());\n" +
  "  };\n" +
  "  // Capacity belongs to the CURRENT draft option, therefore exactly one may be selected.\n" +
  "  toggleCapacity = (capacity) => {\n" +
  "    this.setState(s => {\n" +
  "      const oldKey = (s.selectedCapacities || []).length ? this.altKey(s.selectedFinance, s.selectedCapacities[0]) : '';\n" +
  "      const key = this.altKey(s.selectedFinance, capacity);\n" +
  "      return { selectedCapacities: [capacity], activeAltKey: key, capacitySelectionNotice: '', acknowledgedWarningKeys: [],\n" +
  "        // A fresh capacity starts from its own previously saved cart if one exists; otherwise Recommended Design.\n" +
  "        altConfigs: { ...s.altConfigs, [key]: (s.altConfigs && s.altConfigs[key]) ? s.altConfigs[key] : this.emptyAltConfig() } };\n" +
  "    });\n" +
  "  };\n" +
  "  setActiveAlt = (key) => this.setState({ activeAltKey: key, catalogSearch: '', mobileCartOpen: false });"
);

// Switching type in an existing draft must not carry hybrid-only cart items into On-Grid.
replaceOnce(
  'system type change revalidation',
  /  applySystemType = \(systemType\) => \{[\s\S]*?\n  \};\n  confirmSystemTypeSwitch/,
  "  applySystemType = (systemType) => {\n" +
  "    this.setState(s => {\n" +
  "      const cap = (s.selectedCapacities || [])[0];\n" +
  "      const oldKey = cap == null ? '' : this.altKey(s.selectedFinance, cap);\n" +
  "      const nextKey = cap == null ? '' : this.altKey(systemType, cap);\n" +
  "      const oldCfg = oldKey ? this.getAltConfig(oldKey, s) : this.emptyAltConfig();\n" +
  "      const nextCfg = nextKey && s.altConfigs && s.altConfigs[nextKey] ? this.getAltConfig(nextKey, s) : { ...oldCfg, batteries: systemType === 'hybrid' ? (oldCfg.batteries || []) : [] };\n" +
  "      return { selectedFinance: systemType, pendingSystemTypeSwitch: '', activeAltKey: nextKey, capacitySelectionNotice: '', acknowledgedWarningKeys: [],\n" +
  "        ...(nextKey ? { altConfigs: { ...s.altConfigs, [nextKey]: nextCfg } } : {}) };\n" +
  "    });\n" +
  "  };\n" +
  "  confirmSystemTypeSwitch"
);

// Save ONE draft option. Existing options remain frozen and untouched; editing replaces only
// the addressed saved option. An unfinished draft is never inserted into savedAlternatives.
replaceOnce(
  'save option instead of global selection',
  /  saveProposalSelection = \(\) => \{[\s\S]*?\n  \};\n\n  \/\/ Writes the saved options through/,
  "  saveProposalSelection = () => {\n" +
  "    let shouldPush = false;\n" +
  "    this.setState(s => {\n" +
  "      const cap = (s.selectedCapacities || [])[0];\n" +
  "      if (cap == null) return { capacitySelectionNotice: 'Choose one capacity before saving this option.' };\n" +
  "      const alt = this.buildAlternative(s.selectedFinance, cap, s);\n" +
  "      if (alt.validation.hasBlocking) return { capacitySelectionNotice: 'This option cannot be saved yet: ' + alt.validation.blocking[0] };\n" +
  "      if (alt.validation.hasWarnings && (s.acknowledgedWarningKeys || []).indexOf(alt.key) === -1) return { capacitySelectionNotice: 'Review and acknowledge the engineering warning before saving this option.' };\n" +
  "      const frozen = this.freezeAlternative(alt, s);\n" +
  "      const saved = [...(s.savedAlternatives || [])];\n" +
  "      const editIndex = Number.isInteger(s.editingSavedOptionIndex) ? s.editingSavedOptionIndex : null;\n" +
  "      if (editIndex != null && saved[editIndex]) saved[editIndex] = frozen;\n" +
  "      else {\n" +
  "        if (saved.length >= this.MAX_PROPOSAL_ALTERNATIVES) return { capacitySelectionNotice: 'Maximum of ' + this.MAX_PROPOSAL_ALTERNATIVES + ' proposal options reached.' };\n" +
  "        saved.push(frozen);\n" +
  "      }\n" +
  "      shouldPush = true;\n" +
  "      return { savedAlternatives: saved, savedSystemType: null, savedSelectionAt: Date.now(), savedSignature: '',\n" +
  "        optionEditorOpen: false, optionEditorStep: 1, editingSavedOptionIndex: null, optionDraftStartedAt: null,\n" +
  "        selectedCapacities: [], activeAltKey: '', capacitySelectionNotice: '' };\n" +
  "    }, () => { if (shouldPush) this.pushSavedAlternatives(); });\n" +
  "  };\n\n" +
  "  // Writes the saved options through"
);

// A draft editor does not make the already-frozen saved proposal "dirty". This is required so
// an unfinished Option 3 never silently enters or blocks a proposal containing saved Options 1/2.
replaceOnce(
  'saved selection validation wording/signature',
  "    if (!saved.length) return { ok: false, message: 'No proposal selection has been saved yet. Choose a system type and up to ' + this.MAX_PROPOSAL_ALTERNATIVES_WORD + ' capacities in System Configuration, then press Save Proposal Selection.' };",
  "    if (!saved.length) return { ok: false, message: 'No proposal option has been saved yet. Add an option in System Configuration, review it, then press Save Option.' };"
);
src = src.replace(/\n    if \(s\.savedSignature && s\.savedSignature !== this\.currentSelectionSignature\(s\)\) \{\n      return \{ ok: false, message: 'System Configuration has unsaved changes\.[^\n]*\n    \}/, '');

// Recommended action now pre-fills ONE option and also adopts the Energy Profile system-type
// guidance. It remains editable and is not auto-saved.
replaceOnce(
  'recommended option behavior',
  /  useRecommendedSystem = \(\) => \{[\s\S]*?\n  \};\n  setModeRecommended/,
  "  useRecommendedSystem = () => {\n" +
  "    this.setState(s => {\n" +
  "      const rec = this.getSolarRecommendation(s);\n" +
  "      const cap = rec.recommendedStandardKw != null ? rec.recommendedStandardKw : 'custom';\n" +
  "      const systemType = rec.status !== 'insufficient' ? rec.recommendedSystemType : s.selectedFinance;\n" +
  "      const key = this.altKey(systemType, cap);\n" +
  "      return { selectedFinance: systemType, mode: 'recommended', selectedCapacities: [cap], activeAltKey: key, capacitySelectionNotice: '',\n" +
  "        altConfigs: { ...s.altConfigs, [key]: this.emptyAltConfig() } };\n" +
  "    });\n" +
  "  };\n" +
  "  setModeRecommended"
);

// ---------------------------------------------------------------------------
// 4) UI: add Proposal Options overview and scope the existing four configuration sections
//    to the current option editor. Preserve the existing customization UI underneath.
// ---------------------------------------------------------------------------
const configStart = src.indexOf('      <!-- ============ STEP 04 — SYSTEM CONFIGURATION ============ -->');
const configEnd = src.indexOf('      <!-- ============ STEP 05 — FINANCIAL ANALYSIS ============ -->');
if (configStart < 0 || configEnd < 0 || configEnd <= configStart) fail('System Configuration section markers');
let cfg = src.slice(configStart, configEnd);

const oldHeader = "        <div style=\"margin-bottom:20px\">\n          <div style=\"font:800 22px 'Plus Jakarta Sans',sans-serif;color:#16232F\">Your Solar System</div>\n        </div>\n\n";
const newHeader = `        <div style="margin-bottom:20px">
          <div style="font:800 22px 'Plus Jakarta Sans',sans-serif;color:#16232F">System Configuration</div>
          <p style="margin:6px 0 0;font:400 13px/1.55 Inter,sans-serif;color:#667485">Build proposal choices one option at a time. Each saved option keeps its own system type, capacity, components, quantities and frozen price.</p>
        </div>

        <sc-if value="{{ optionOverviewVisible }}" hint-placeholder-val="{{ true }}">
          <div style="background:#fff;border:1px solid rgba(22,35,47,0.08);border-radius:18px;padding:24px;margin-bottom:20px">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;margin-bottom:18px">
              <div>
                <div style="font:700 10px Inter,sans-serif;color:#B9822A;letter-spacing:.08em;margin-bottom:5px">PROPOSAL OPTIONS</div>
                <div style="font:800 18px 'Plus Jakarta Sans',sans-serif;color:#16232F">Your Proposal Options</div>
                <p style="margin:5px 0 0;font:400 12px/1.5 Inter,sans-serif;color:#667485">Create up to {{ proposalOptionLimit }} alternatives. On-Grid and Hybrid options may be mixed in the same proposal.</p>
              </div>
              <div style="font:700 11px Inter,sans-serif;color:#667485">{{ proposalOptionCountText }}</div>
            </div>

            <div style="background:#FBF9F4;border:1px solid rgba(185,130,42,0.2);border-radius:12px;padding:13px 15px;margin-bottom:16px">
              <div style="font:700 9px Inter,sans-serif;color:#8A6A22;letter-spacing:.06em">ENERGY PROFILE RECOMMENDATION</div>
              <div style="font:800 15px 'Plus Jakarta Sans',sans-serif;color:#16232F;margin-top:3px">{{ recommendedSystemTypeLabel }} · {{ recommendedStandardDisplay }}</div>
              <div style="font:500 10px/1.5 Inter,sans-serif;color:#667485;margin-top:3px">Recommendation only — every proposal option remains independently editable.</div>
            </div>

            <sc-if value="{{ hasConfigurationOptionCards }}" hint-placeholder-val="{{ false }}">
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-bottom:16px">
                <sc-for list="{{ configurationOptionCards }}" as="opt" hint-placeholder-count="3">
                  <div style="background:#fff;border:1px solid rgba(22,35,47,0.11);border-radius:14px;padding:16px;min-width:0">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                      <div>
                        <div style="font:700 9px Inter,sans-serif;color:#98A3AD;letter-spacing:.06em">{{ opt.optionLabel }}</div>
                        <div style="font:800 18px 'Plus Jakarta Sans',sans-serif;color:#16232F;margin-top:3px">{{ opt.capacityLabel }}</div>
                        <div style="font:700 10px Inter,sans-serif;color:#B9822A;margin-top:3px">{{ opt.systemTypeLabel }}</div>
                      </div>
                      <span style="{{ opt.statusStyle }}">{{ opt.statusLabel }}</span>
                    </div>
                    <div style="font:800 17px 'Plus Jakarta Sans',sans-serif;color:#16232F;margin-top:13px">₱{{ opt.priceDisplay }}</div>
                    <div style="font:500 10px/1.45 Inter,sans-serif;color:#667485;margin-top:4px">{{ opt.componentSummary }}</div>
                    <div style="display:flex;gap:8px;margin-top:13px;flex-wrap:wrap">
                      <button onClick="{{ opt.onModify }}" aria-label="{{ opt.modifyAriaLabel }}" style="background:#16232F;color:#fff;border:none;border-radius:9px;padding:8px 12px;font:700 11px Inter,sans-serif;cursor:pointer">Modify</button>
                      <button onClick="{{ opt.onDelete }}" aria-label="{{ opt.deleteAriaLabel }}" style="background:#fff;color:#8A3B29;border:1px solid rgba(138,59,41,.24);border-radius:9px;padding:8px 12px;font:700 11px Inter,sans-serif;cursor:pointer">Delete</button>
                    </div>
                  </div>
                </sc-for>
              </div>
            </sc-if>

            <sc-if value="{{ showNoConfigurationOptions }}" hint-placeholder-val="{{ true }}">
              <div style="border:1px dashed rgba(22,35,47,0.18);border-radius:13px;padding:18px;text-align:center;margin-bottom:16px;color:#667485;font:500 12px/1.5 Inter,sans-serif">No proposal options saved yet. Add a recommended option or build a new option from scratch.</div>
            </sc-if>

            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <button onClick="{{ addRecommendedProposalOption }}" disabled="{{ addOptionDisabled }}" style="{{ addRecommendedOptionStyle }}">+ Add Recommended Option</button>
              <button onClick="{{ addProposalOption }}" disabled="{{ addOptionDisabled }}" style="{{ addOptionStyle }}">+ Add Option</button>
            </div>
            <sc-if value="{{ addOptionDisabled }}" hint-placeholder-val="{{ false }}">
              <div style="margin-top:10px;font:600 11px Inter,sans-serif;color:#8A6A22">Maximum of {{ proposalOptionLimit }} proposal options reached.</div>
            </sc-if>
          </div>
        </sc-if>

        <sc-if value="{{ optionEditorOpen }}" hint-placeholder-val="{{ false }}">
          <div style="position:sticky;top:74px;z-index:8;background:#16232F;color:#fff;border-radius:14px;padding:12px 16px;margin-bottom:16px;box-shadow:0 8px 22px rgba(22,35,47,.12);display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap">
            <div>
              <div style="font:700 9px Inter,sans-serif;color:#D9A441;letter-spacing:.07em">{{ optionEditorHeading }}</div>
              <div style="font:700 13px 'Plus Jakarta Sans',sans-serif;color:#fff;margin-top:2px">{{ optionEditorContext }}</div>
            </div>
            <div style="font:700 10px Inter,sans-serif;color:#B7C0C9">Step {{ optionEditorStep }} of 4</div>
          </div>
`;
if (!cfg.includes(oldHeader)) fail('System Configuration header');
cfg = cfg.replace(oldHeader, newHeader);

// Remove generic financial claims and BEST VALUE from system-type picker. Keep only relevant
// operational guidance; recommendation badge is derived from Energy Profile.
cfg = cfg.replace("          <p style=\"margin:0 0 16px;font:400 12px Inter,sans-serif;color:#667485\">Choose one system type. This applies to every proposal option.</p>",
  "          <p style=\"margin:0 0 16px;font:400 12px Inter,sans-serif;color:#667485\">Choose the system type for this option only. Other proposal options may use a different type.</p>");
cfg = cfg.replace(/\n                    <sc-if value=\"\{\{ stc\.isBest \}\}\"[\s\S]*?<\/sc-if>/, '');
cfg = cfg.replace(/\n                <div style=\"display:grid;grid-template-columns:1fr 1fr;gap:14px\">[\s\S]*?<\/div>\n                <div style=\"margin-top:18px;padding-top:16px;border-top:1px solid rgba\(22,35,47,0\.08\)\">/, '\n                <div style="margin-top:8px;padding-top:14px;border-top:1px solid rgba(22,35,47,0.08)">');

cfg = cfg.replace('Choose Proposal Capacities', 'Choose Capacity');
cfg = cfg.replace('CALCULATED REQUIREMENT', 'CALCULATED ENERGY REQUIREMENT');
cfg = cfg.replace('RECOMMENDED STANDARD PACKAGE', 'RECOMMENDED PACKAGE');
cfg = cfg.replace('role="checkbox"', 'role="radio"');

// Rename the current save action to option-level language. The same validation/blockers remain.
cfg = cfg.replace('{{ saveSelectionLabel }}', '{{ optionSaveLabel }}');
cfg = cfg.replace('Unsaved changes — the generated proposal still uses your last saved configuration. Press Update Saved Selection to apply these changes.', 'This option has unsaved edits. Save the option to update the proposal alternatives.');

// Close the editor before the configuration section itself closes.
const closeNeedle = '\n      </div>\n      </sc-if>\n\n';
const closeAt = cfg.lastIndexOf(closeNeedle);
if (closeAt < 0) fail('System Configuration closing marker');
cfg = cfg.slice(0, closeAt) + '\n        </sc-if>' + cfg.slice(closeAt);
src = src.slice(0, configStart) + cfg + src.slice(configEnd);

// ---------------------------------------------------------------------------
// 5) Render bindings for the option overview and zero-billing capacity card.
// ---------------------------------------------------------------------------
replaceOnce(
  'capacity cards zero billing',
  "      capacityCards: [3, 6, 10, 'custom'].map(kw => {\n        const isCustomCard = kw === 'custom';",
  "      capacityCards: [3, 6, 10, 'zero_billing', 'custom'].map(kw => {\n" +
  "        const isCustomCard = kw === 'custom';\n" +
  "        const isZeroBillingCard = kw === 'zero_billing';"
);
replaceOnce(
  'capacity card recommendation/label',
  "        const isRecommendedForUsage = isCustomCard\n          ? recExact.needsEngineeringDesign\n          : recExact.recommendedStandardKw === kw;\n        return {\n          kw, label: isCustomCard ? 'Custom' : kw + ' kW', isBestFit: isRecommendedForUsage, isRecommendedForUsage, selected,\n          recommendedBadgeText: isCustomCard && recExact.needsEngineeringDesign ? 'ENGINEERING DESIGN REQUIRED' : 'RECOMMENDED FOR YOUR USAGE',",
  "        const isRecommendedForUsage = isZeroBillingCard ? false : (isCustomCard ? recExact.needsEngineeringDesign : recExact.recommendedStandardKw === kw);\n" +
  "        return {\n" +
  "          kw, label: isZeroBillingCard ? '0 Billing Target' : (isCustomCard ? 'Custom' : kw + ' kW'), isBestFit: isRecommendedForUsage, isRecommendedForUsage, selected,\n" +
  "          recommendedBadgeText: isCustomCard && recExact.needsEngineeringDesign ? 'ENGINEERING DESIGN REQUIRED' : 'RECOMMENDED FOR YOUR ENERGY PROFILE',"
);

// Add option overview properties at the top of the single renderVals return object.
replaceOnce(
  'render option overview bindings',
  "    return {\n      isCalculatorView: s.view === 'calculator',",
  "    return {\n" +
  "      // --- Option-based System Configuration --------------------------------------------\n" +
  "      optionEditorOpen: !!s.optionEditorOpen,\n" +
  "      optionOverviewVisible: !s.optionEditorOpen,\n" +
  "      optionEditorStep: s.optionEditorStep || 1,\n" +
  "      optionEditorHeading: Number.isInteger(s.editingSavedOptionIndex) ? ('MODIFYING OPTION ' + (s.editingSavedOptionIndex + 1)) : ('CONFIGURING OPTION ' + ((s.savedAlternatives || []).length + 1)),\n" +
  "      optionEditorContext: ((s.selectedFinance || 'ongrid') === 'hybrid' ? 'Hybrid Solar System' : 'On-Grid Solar System') + ((s.selectedCapacities || []).length ? ' · ' + ((s.selectedCapacities[0] === 'zero_billing') ? '0 Billing Target' : (s.selectedCapacities[0] === 'custom' ? this.num(s.customKw, 1) + ' kW Custom' : s.selectedCapacities[0] + ' kW')) : ' · Choose capacity'),\n" +
  "      proposalOptionLimit: this.MAX_PROPOSAL_ALTERNATIVES,\n" +
  "      proposalOptionCountText: (s.savedAlternatives || []).length + ' of ' + this.MAX_PROPOSAL_ALTERNATIVES + ' saved',\n" +
  "      hasConfigurationOptionCards: (s.savedAlternatives || []).length > 0,\n" +
  "      showNoConfigurationOptions: (s.savedAlternatives || []).length === 0,\n" +
  "      addOptionDisabled: (s.savedAlternatives || []).length >= this.MAX_PROPOSAL_ALTERNATIVES,\n" +
  "      addProposalOption: this.addProposalOption,\n" +
  "      addRecommendedProposalOption: this.addRecommendedProposalOption,\n" +
  "      addOptionStyle: (s.savedAlternatives || []).length >= this.MAX_PROPOSAL_ALTERNATIVES ? 'background:#E7E2D8;color:#98A3AD;border:none;border-radius:10px;padding:11px 16px;font:700 12px Inter,sans-serif;cursor:not-allowed' : 'background:#16232F;color:#fff;border:none;border-radius:10px;padding:11px 16px;font:700 12px Inter,sans-serif;cursor:pointer',\n" +
  "      addRecommendedOptionStyle: (s.savedAlternatives || []).length >= this.MAX_PROPOSAL_ALTERNATIVES ? 'background:#E7E2D8;color:#98A3AD;border:none;border-radius:10px;padding:11px 16px;font:700 12px Inter,sans-serif;cursor:not-allowed' : 'background:linear-gradient(135deg,#E3A73B,#B9822A);color:#16232F;border:none;border-radius:10px;padding:11px 16px;font:700 12px Inter,sans-serif;cursor:pointer',\n" +
  "      configurationOptionCards: (s.savedAlternatives || []).map((a, i) => {\n" +
  "        const boq = a.boq || {}; const pricing = a.pricing || {}; const p = boq.pkg || {};\n" +
  "        const inv = a.systemType === 'hybrid' ? p.hybridInverter : p.gridInverter;\n" +
  "        const zero = a.capacity === 'zero_billing' || a.isZeroBillingTarget;\n" +
  "        return { optionLabel: 'OPTION ' + (i + 1), capacityLabel: zero ? ('0 Billing Target · ' + this.num(a.capacityKw, 1) + ' kW') : (a.capacity === 'custom' ? this.num(a.capacityKw, 1) + ' kW Custom' : a.capacityKw + ' kW'),\n" +
  "          systemTypeLabel: a.systemType === 'hybrid' ? 'Hybrid' : 'On-Grid', priceDisplay: this.num(pricing.finalProposalPrice, 0),\n" +
  "          statusLabel: zero ? '0 BILLING TARGET' : (a.configurationMode === 'custom' ? 'CUSTOMIZED' : (a.isRecommendedCapacity ? 'RECOMMENDED DESIGN' : 'SELECTED')),\n" +
  "          statusStyle: 'font:700 8px Inter,sans-serif;padding:5px 7px;border-radius:999px;background:' + (a.configurationMode === 'custom' ? '#FBF1DC' : '#E8F3EC') + ';color:' + (a.configurationMode === 'custom' ? '#8A6A22' : '#215E45'),\n" +
  "          componentSummary: (p.panelCount || 0) + ' panels · ' + ((inv && inv.qty) || 0) + ' inverter' + (((inv && inv.qty) || 0) === 1 ? '' : 's') + (a.systemType === 'hybrid' ? ' · battery included/configurable' : ' · no battery required by default'),\n" +
  "          onModify: () => this.modifyProposalOption(i), onDelete: () => this.deleteProposalOption(i),\n" +
  "          modifyAriaLabel: 'Modify Option ' + (i + 1) + ', ' + (a.systemType === 'hybrid' ? 'Hybrid' : 'On-Grid'), deleteAriaLabel: 'Delete Option ' + (i + 1) };\n" +
  "      }),\n" +
  "      zeroBillingTarget: this.getZeroBillingTarget(src),\n" +
  "      zeroBillingPreliminary: this.getZeroBillingTarget(src).preliminary,\n" +
  "      zeroBillingCapacityDisplay: this.num(this.getZeroBillingTarget(src).capacityKw, 1),\n" +
  "      zeroBillingOffsetDisplay: this.num(this.getZeroBillingTarget(src).offsetPercent, 0),\n" +
  "      cancelProposalOptionEditor: this.cancelProposalOptionEditor,\n" +
  "      nextOptionEditorStep: this.nextOptionEditorStep, previousOptionEditorStep: this.previousOptionEditorStep,\n" +
  "      optionSaveLabel: Number.isInteger(s.editingSavedOptionIndex) ? 'Update Option' : 'Save Option',\n" +
  "      isCalculatorView: s.view === 'calculator',"
);

// Replace save/dirty UI semantics so the button validates the ONE current option.
src = src.replace("      saveSelectionLabel: hasSavedSelection ? 'Update Saved Selection' : 'Save Proposal Selection',",
  "      saveSelectionLabel: Number.isInteger(s.editingSavedOptionIndex) ? 'Update Option' : 'Save Option',");
src = src.replace("      showSelectionDirty: selectionDirty,", "      showSelectionDirty: !!s.optionEditorOpen && !!(s.selectedCapacities || []).length,");

// Persist editor state locally/cloud-side so refresh during an option edit is recoverable, while
// savedAlternatives still remains the only data Proposal Review/Generate consume.
src = src.replace("        selectedCapacities: s.selectedCapacities, altConfigs: s.altConfigs, activeAltKey: s.activeAltKey,",
  "        selectedCapacities: s.selectedCapacities, altConfigs: s.altConfigs, activeAltKey: s.activeAltKey, optionEditorOpen: s.optionEditorOpen, optionEditorStep: s.optionEditorStep, editingSavedOptionIndex: s.editingSavedOptionIndex,");

// Legacy projects: if alternatives predate per-option systemType, normalize from the stored
// global type on restore. This is deliberately load-time only; it does not rewrite old records.
src = src.replace(/savedAlternatives: s\.savedAlternatives, savedSystemType: s\.savedSystemType,/g,
  "savedAlternatives: (s.savedAlternatives || []).map(a => a && a.systemType ? a : { ...a, systemType: s.savedSystemType || s.selectedFinance || 'hybrid' }), savedSystemType: s.savedSystemType,");

fs.writeFileSync(indexPath, src);
console.log('[option-builder] index.html revised for per-option System Configuration.');
