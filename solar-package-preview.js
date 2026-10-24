(function () {
  'use strict';

  // The supplied PDFs show different panel quantities in their wiring and
  // mounting drawings. Preserve both sources instead of silently choosing one.
  const options = {
    3: {
      kw: 3, inverterKw: 3, batteryKwh: 5,
      sourceFile: 'SOLAR ROOFTOP - STEC BOQ-3kWpdf_1.pdf',
      electrical: { panelCount: 5, panelRows: 1, panelColumns: 5, batteryKwh: 5 },
      mounting: { panelCount: 6, panelRows: 2, panelColumns: 3 },
      hardware: { lFeet: 16, railSplices: 4, endClamps: 8, groundingClips: 8, midClamps: 8, groundingLugs: 4, rails1200: 4, rails2400: 4 }
    },
    6: {
      kw: 6, inverterKw: 6, batteryKwh: 16,
      sourceFile: 'SOLAR ROOFTOP - STEC BOQ-6kWpdf.pdf',
      electrical: { panelCount: 10, panelRows: 2, panelColumns: 5, batteryKwh: 16 },
      mounting: { panelCount: 12, panelRows: 2, panelColumns: 6 },
      hardware: { lFeet: 32, railSplices: 8, endClamps: 8, groundingClips: 20, midClamps: 20, groundingLugs: 4, rails1200: 0, rails2400: 12 }
    },
    10: {
      kw: 10, inverterKw: 10, batteryKwh: 16,
      sourceFile: 'SOLAR ROOFTOP - STEC BOQ-10kWpdf.pdf',
      electrical: { panelCount: 16, panelRows: 2, panelColumns: 8, batteryKwh: 16 },
      mounting: { panelCount: 18, panelRows: 3, panelColumns: 6 },
      hardware: { lFeet: 48, railSplices: 12, endClamps: 12, groundingClips: 30, midClamps: 30, groundingLugs: 6, rails1200: 0, rails2400: 18 }
    }
  };
  Object.values(options).forEach(option => {
    Object.freeze(option.electrical);
    Object.freeze(option.mounting);
    Object.freeze(option.hardware);
    Object.freeze(option);
  });
  Object.freeze(options);

  function get(kw, basis = 'electrical') {
    const option = options[Number(kw)];
    if (!option) throw new RangeError('Choose the 3, 6 or 10 kW solar option.');
    const sourceBasis = basis === 'mounting' ? 'mounting' : 'electrical';
    const layout = option[sourceBasis];
    return {
      kw: option.kw, basis: sourceBasis,
      panelCount: layout.panelCount, panelRows: layout.panelRows, panelColumns: layout.panelColumns,
      watts: 630, pvKwp: Number((layout.panelCount * 0.63).toFixed(2)),
      pvKwpConfirmed: sourceBasis === 'electrical',
      wiringPanelCount: option.electrical.panelCount,
      wiringPvKwp: Number((option.electrical.panelCount * 0.63).toFixed(2)),
      batteryKwh: option.batteryKwh, inverterKw: option.inverterKw,
      electricalDetails: {
        strings: option.kw === 3 ? 1 : 2, panelsPerString: option.kw === 10 ? 8 : 5,
        pvBreakerAt: 20, pvSpdKa: 40, pvSpdV: 1000, batteryBreakerAt: 150,
        acBreakerAt: option.kw === 3 ? 20 : option.kw === 6 ? 30 : 50,
        acSpdQuantity: 2, acSpdKa: 40, mainBreakerAt: 100,
        criticalBreakerAt: option.kw === 10 ? 50 : 30,
        acCableMm2: option.kw === 3 ? 3.5 : option.kw === 6 ? 5.5 : 14,
        acGroundUpstreamMm2: 2, acGroundDownstreamMm2: option.kw === 10 ? 3.5 : 2,
        dcCableMm2: 4, dcGroundMm2: 2, batteryCableMm2: 25, batteryCableQuantity: 2,
        ctSignalMm2: 1.25, ctRatio: '100 A : 100 mA', service: '230 V · 60 Hz',
        groundRodFeet: 8
      },
      hardware: { ...option.hardware },
      equipment: { inverter: 1, battery: 1, dcProtection: 1, acProtection: 1, ats: 1, criticalPanel: 1, mainPanel: 1, meter: 1, ctSensor: 1 },
      sourceFile: option.sourceFile,
      sourceLabel: sourceBasis === 'electrical' ? 'Wiring diagram' : 'Roof mounting drawing',
      hardwareSourceLabel: 'Roof mounting drawing', batterySourceLabel: 'Wiring diagram'
    };
  }

  // The original house scene reads this synchronously before it starts.
  // This file creates no renderer and no additional 3D model.
  window.STECSolarPackages = Object.freeze({ options, get });

  const section = document.getElementById('solar-packages');
  if (!section) return;
  const packageButtons = [...section.querySelectorAll('[data-house-package]')];
  const focusButtons = [...section.querySelectorAll('[data-house-focus]')];
  const basisSelect = document.getElementById('package-basis');
  const explanation = document.getElementById('package-explanation');
  const specs = document.getElementById('package-specs');
  const hardwareBody = document.getElementById('package-hardware');
  const sourceNote = document.getElementById('package-source-note');
  const status = document.getElementById('package-house-status');
  const applyButton = document.getElementById('package-apply');
  const rotateButton = document.getElementById('package-auto-rotate');
  const resetButton = document.getElementById('package-reset');
  const transparentButton = document.getElementById('package-transparency');
  const viewDescription = document.getElementById('package-view-description');
  const connections = document.getElementById('package-connections');
  const electricalDetails = document.getElementById('package-electrical');
  const sceneButtons = [...focusButtons, applyButton, rotateButton, resetButton, transparentButton].filter(Boolean);
  const initialButton = packageButtons.find(button => button.getAttribute('aria-pressed') === 'true');
  const state = {
    kw: Number(initialButton?.dataset.housePackage) || 6,
    basis: basisSelect?.value === 'mounting' ? 'mounting' : 'electrical',
    active: false, rotating: false, transparent: false, focus: 'house', ready: false, error: false
  };
  let engine = null;

  function setStatus(message) {
    if (status && status.textContent !== message) status.textContent = message;
  }

  function setRotating(rotating) {
    state.rotating = !!rotating;
    if (rotateButton) {
      rotateButton.setAttribute('aria-pressed', String(state.rotating));
      rotateButton.textContent = state.rotating ? 'Stop rotation' : 'Rotate house';
    }
  }

  function setTransparent(transparent) {
    state.transparent = !!transparent;
    section.dataset.transparent = String(state.transparent);
    if (transparentButton) {
      transparentButton.setAttribute('aria-pressed', String(state.transparent));
      transparentButton.textContent = state.transparent ? 'Close utility room' : 'Open utility room';
      transparentButton.setAttribute('aria-expanded', String(state.transparent));
      transparentButton.setAttribute('aria-label', state.transparent ? 'Close the utility room inspection opening' : 'Open the utility room to inspect all equipment and wiring');
    }
  }

  function stopRotation() {
    setRotating(false);
    engine?.rotate(false);
  }

  function specRow(label, value) {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    row.append(term, description);
    return row;
  }

  function updateDetails() {
    const selected = get(state.kw, state.basis);
    const option = options[state.kw];
    packageButtons.forEach(button => {
      const chosen = Number(button.dataset.housePackage) === state.kw;
      button.setAttribute('aria-pressed', String(chosen));
      button.classList.toggle('selected', chosen);
    });
    if (basisSelect) basisSelect.value = state.basis;
    if (explanation) explanation.textContent = `${state.kw} kW inverter · ${selected.panelCount} rooftop panels. ` +
      (state.basis === 'electrical'
        ? 'The house follows the panel quantity in this option’s wiring diagram.'
        : 'The house follows the panel quantity in this option’s roof mounting drawing.');
    if (specs) specs.replaceChildren(
      specRow('Panels on this house', `${selected.panelCount} units`),
      specRow('Panel rating in wiring diagram', '630 Wp'),
      specRow('PV rating in wiring diagram', `${selected.wiringPvKwp.toFixed(2)} kWp`),
      specRow(state.basis === 'electrical' ? 'Illustrative arrangement' : 'Roof drawing arrangement', `${selected.panelRows} ${selected.panelRows === 1 ? 'row' : 'rows'} × ${selected.panelColumns}`),
      specRow('Inverter', `1 × ${state.kw} kW`),
      specRow('Battery · wiring diagram', `1 unit · ${selected.batteryKwh} kWh`),
      specRow('DC protection box', '1 unit'),
      specRow('AC protection box', '1 unit')
    );
    const detail = selected.electricalDetails;
    if (connections) connections.replaceChildren(...[
      `${detail.strings} PV ${detail.strings === 1 ? 'string' : 'strings'} × ${detail.panelsPerString} panels → DC distribution with 20 AT PV breakers and 40 kA / 1,000 V DC surge protection → inverter.`,
      'Battery → 150 AT battery breaker inside the DC distribution box → inverter.',
      `Inverter GRID → ${detail.acBreakerAt} AT AC grid breaker and surge protection → main distribution board.`,
      `Inverter BACKUP → separate ${detail.acBreakerAt} AT AC backup breaker and surge protection → ATS RESERVE.`,
      `Main board ${detail.acBreakerAt} AT spare → ATS NORMAL. ATS output → ${detail.criticalBreakerAt} AT critical-load panel → essential circuits.`,
      'Service entrance → bidirectional meter → CT on the incoming main feed → 100 AT main breaker. CT signal wire connects to the inverter.',
      'Grounding and bonding connect to the service ground rod. House circuit branches are illustrative.'
    ].map(text => { const row = document.createElement('li'); row.textContent = text; return row; }));
    if (electricalDetails) electricalDetails.replaceChildren(
      specRow('PV protection', `${detail.strings} × 20 AT + ${detail.strings} × DC SPD`),
      specRow('AC protection', `2 × ${detail.acBreakerAt} AT + 2 × 40 kA SPD`),
      specRow('Transfer switch', `${detail.acBreakerAt} AT · 230 V · 2 poles`),
      specRow('PV cable / ground', '4.0 / 2.0 mm²'),
      specRow('Battery cables', '2 × 25 mm²'),
      specRow('AC cable · THHN', `${detail.acCableMm2} mm²`),
      specRow('AC ground · inverter to box', '2.0 mm²'),
      specRow('AC ground · downstream', `${detail.acGroundDownstreamMm2.toFixed(1)} mm²`),
      specRow('CT / signal wire', '100 A : 100 mA / 1.25 mm²'),
      specRow('Service / ground rod', '230 V · 60 Hz / 8 feet')
    );
    if (hardwareBody) {
      const equipmentRows = [
        ['Inverter', 'inverter'], ['Battery cabinet', 'battery'],
        ['AC protection box', 'acProtection'], ['DC protection box', 'dcProtection'],
        ['Automatic transfer switch (ATS)', 'ats'], ['Critical loads panel', 'criticalPanel'],
        ['Main panel board', 'mainPanel'], ['Bidirectional meter', 'meter'],
        ['Current transformer (CT sensor)', 'ctSensor']
      ];
      const mountingRows = [
        ['L-foot brackets', 'lFeet'], ['Rail splices', 'railSplices'],
        ['End clamps', 'endClamps'], ['Grounding clips', 'groundingClips'],
        ['Mid clamps', 'midClamps'], ['Grounding lugs', 'groundingLugs'],
        ['Rails · 1,200 mm', 'rails1200'], ['Rails · 2,400 mm', 'rails2400']
      ];
      const quantityRow = (label, value) => {
        const row = document.createElement('tr');
        const heading = document.createElement('th');
        const quantity = document.createElement('td');
        heading.scope = 'row';
        heading.textContent = label;
        quantity.textContent = String(value);
        row.append(heading, quantity);
        return row;
      };
      const groupRow = text => {
        const row = document.createElement('tr');
        const heading = document.createElement('th');
        row.className = 'package-inventory-heading';
        heading.colSpan = 2;
        heading.textContent = text;
        row.append(heading);
        return row;
      };
      hardwareBody.replaceChildren(
        groupRow('Core equipment · electrical / equipment drawings'),
        ...equipmentRows.map(([label, key]) => quantityRow(label, selected.equipment[key])),
        groupRow(`Roof hardware · ${option.mounting.panelCount}-panel mounting drawing`),
        ...mountingRows.map(([label, key]) => quantityRow(label, key === 'rails1200' && selected.hardware[key] === 0 ? 'Not listed' : selected.hardware[key]))
      );
      const caption = hardwareBody.closest('table')?.querySelector('caption');
      if (caption) caption.textContent = `${state.kw} kW source references. Roof hardware belongs to the ${option.mounting.panelCount}-panel mounting drawing; wiring shows ${option.electrical.panelCount} panels. Quantities need design confirmation.`;
    }
    if (sourceNote) sourceNote.textContent = `The PDF drawings differ: wiring shows ${option.electrical.panelCount} panels; roof mounting shows ${option.mounting.panelCount}. ` +
      (state.kw === 3 ? '' : 'Battery: wiring says 16 kWh; equipment drawing says 5 kWh. ') +
      `One battery cabinet is shown. The 630 Wp panel rating and ${selected.wiringPvKwp.toFixed(2)} kWp array rating belong to the ${option.electrical.panelCount}-panel wiring diagram. Its strings are schematic, not a dimensioned roof plan. Roof hardware follows the ${option.mounting.panelCount}-panel mounting drawing. Cable lengths, device clearances, conduit and ground-rod diameters are not specified. Final design needs confirmation.`;
    section.dataset.package = String(state.kw);
    section.dataset.basis = state.basis;
    if (!state.ready && !state.error) setStatus('Package details are ready. Preparing the interactive house…');
  }

  function announceApplied() {
    const selected = get(state.kw, state.basis);
    setStatus(`${state.kw} kW option · ${selected.panelCount} panels · 1 battery cabinet. Drag the house to explore, or choose a view.`);
  }

  function markHouseFocus(focus) {
    state.focus = focus;
    section.dataset.focus = focus;
    focusButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.houseFocus === focus)));
    const descriptions = {
      house: 'Your selected solar system, fitted to one example home.',
      roof: 'Explore the rooftop panels and their mounting arrangement.',
      equipment: 'Utility room open. The covered room follows the equipment drawing: main board above critical loads and ATS, inverter on the right, AC/DC boxes and battery below.',
      wiring: 'Utility room open. Colored paths trace the roof, protection boxes, battery, separate grid/backup circuits, CT signal and home. Colors are an illustrative guide.'
    };
    if (viewDescription) viewDescription.textContent = descriptions[focus] || descriptions.house;
  }

  // A deliberate scene action must work even if scrolling/focus changed before
  // the scroll observer could activate the explorer.
  function activateHouse() {
    if (!engine) return false;
    if (!state.active) {
      state.active = true;
      document.body.classList.remove('package-closing');
      document.body.classList.add('package-configuring');
      section.classList.add('configuring');
      engine.setActive(true);
    }
    return true;
  }

  function focusHouse(focus) {
    if (!activateHouse()) return;
    stopRotation();
    if (focus === 'equipment' || focus === 'wiring') {
      setTransparent(true);
      engine.setTransparent?.(true);
    }
    engine.focus(focus);
    markHouseFocus(focus);
  }

  function applySelection(focusHouse) {
    updateDetails();
    if (!engine) return;
    engine.applyPackage(state.kw, state.basis);
    stopRotation();
    engine.setTransparent?.(state.transparent);
    if (focusHouse && state.active) { const focus = state.transparent ? state.focus : 'house'; engine.focus(focus); markHouseFocus(focus); }
    announceApplied();
  }

  function connectHouse() {
    const available = window.STECHousePreview;
    if (!available || typeof available.applyPackage !== 'function') return;
    engine = available;
    state.ready = true;
    state.error = false;
    section.classList.add('house-ready');
    sceneButtons.forEach(button => { button.disabled = false; });
    engine.applyPackage(state.kw, state.basis);
    engine.setActive(state.active);
    engine.setTransparent?.(state.transparent);
    if (state.active) { engine.focus(state.focus); markHouseFocus(state.focus); }
    announceApplied();
  }

  // The house keeps rendering. This changes only its interaction mode when
  // the final section enters/leaves the viewport.
  function syncSection() {
    const bounds = section.getBoundingClientRect();
    const closingBounds = document.getElementById('start-with-stec')?.getBoundingClientRect();
    const closing = !!closingBounds && closingBounds.top < window.innerHeight * 0.55 && closingBounds.bottom > 0;
    document.body.classList.toggle('package-closing', closing);
    const active = !closing && bounds.top < window.innerHeight * 0.55 && bounds.bottom > 100;
    if (active === state.active) return;
    state.active = active;
    document.body.classList.toggle('package-configuring', active);
    section.classList.toggle('configuring', active);
    if (!engine) return;
    engine.setActive(active);
    if (active) {
      engine.applyPackage(state.kw, state.basis);
      engine.focus('house');
      markHouseFocus('house');
      announceApplied();
    } else { stopRotation(); }
  }

  packageButtons.forEach(button => button.addEventListener('click', () => {
    const kw = Number(button.dataset.housePackage);
    if (!options[kw]) return;
    state.kw = kw;
    applySelection(true);
  }));
  basisSelect?.addEventListener('change', () => {
    state.basis = basisSelect.value === 'mounting' ? 'mounting' : 'electrical';
    applySelection(true);
  });
  focusButtons.forEach(button => button.addEventListener('click', () => {
    focusHouse(button.dataset.houseFocus);
  }));
  applyButton?.addEventListener('click', () => { if (activateHouse()) applySelection(true); });
  rotateButton?.addEventListener('click', () => {
    if (!activateHouse()) return;
    setRotating(!state.rotating);
    engine.rotate(state.rotating);
  });
  resetButton?.addEventListener('click', () => {
    if (!activateHouse()) return;
    stopRotation();
    setTransparent(false);
    engine.setTransparent?.(false);
    engine.reset();
    markHouseFocus('house');
    announceApplied();
  });
  transparentButton?.addEventListener('click', () => {
    if (!activateHouse()) return;
    stopRotation();
    setTransparent(!state.transparent);
    engine.setTransparent?.(state.transparent);
    if (state.transparent) {
      engine.focus('equipment');
      markHouseFocus('equipment');
    } else if (state.focus === 'equipment' || state.focus === 'wiring') {
      engine.focus('house');
      markHouseFocus('house');
    }
    setStatus(state.transparent ? 'Utility room open. All equipment and permanent wiring are in place. Choose Wiring to trace every route.' : 'Utility room closed. The house and covered room are restored; all wiring stays installed inside.');
  });

  sceneButtons.forEach(button => { button.disabled = true; });
  setTransparent(false);
  markHouseFocus('house');
  updateDetails();
  window.addEventListener('stec:house-ready', connectHouse);
  window.addEventListener('stec:house-focus', event => {
    if (event.detail?.focus) markHouseFocus(event.detail.focus);
  });
  window.addEventListener('stec:package-change', event => {
    if (event.detail && typeof event.detail.rotating === 'boolean') setRotating(event.detail.rotating);
    if (event.detail && typeof event.detail.transparent === 'boolean') setTransparent(event.detail.transparent);
    if (event.detail?.focus) markHouseFocus(event.detail.focus);
  });
  window.addEventListener('stec:house-error', () => {
    engine = null;
    state.ready = false;
    state.error = true;
    setRotating(false);
    section.classList.remove('house-ready');
    sceneButtons.forEach(button => { button.disabled = true; });
    setStatus('The interactive house is unavailable on this device. Compare all three options and their PDF quantities here.');
  });
  window.addEventListener('scroll', syncSection, { passive: true });
  window.addEventListener('resize', () => {
    // Story chapters use viewport heights. Keep an active inspection visible
    // when rotation or window resizing changes the height of every chapter.
    if (state.active) {
      const bounds = section.getBoundingClientRect();
      if (bounds.top >= window.innerHeight * .55 || bounds.bottom <= 100) {
        section.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    }
    syncSection();
  });
  window.addEventListener('hashchange', syncSection);
  window.addEventListener('pageshow', () => { syncSection(); connectHouse(); });
  if ('ResizeObserver' in window) new ResizeObserver(syncSection).observe(section);
  syncSection();
  connectHouse();

  if (new URLSearchParams(location.search).get('qa') === '1') window.__packagePreviewQA = {
    getState: () => ({ ...state, selected: get(state.kw, state.basis), house: engine?.getState() || null }),
    select: (kw, basis = state.basis) => {
      if (!options[Number(kw)]) throw new RangeError('Unsupported solar option');
      state.kw = Number(kw);
      state.basis = basis === 'mounting' ? 'mounting' : 'electrical';
      applySelection(true);
    },
    sync: syncSection
  };
}());
