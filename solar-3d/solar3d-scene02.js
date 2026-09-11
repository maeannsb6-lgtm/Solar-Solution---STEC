// Solar Digital Twin — Scene 02: Energy Profile Context Card
// ("A small architectural context card explaining the property's utility-energy relationship.")
//
// Architecture (unchanged, locked): EXISTING APPLICATION STATE -> READ-ONLY SCENE STATE ADAPTER
// -> THREE.JS. This file only ever READS window.Solar3DStateAdapter snapshots (activeStep,
// propertyType, rate, manualDailyKwh, bills, brownoutFrequency, netMeteringStatus, utilityProvider,
// otherUtilityProvider) and the DOM container index.html already renders inside the Energy Profile
// step's existing output column. It never computes electricity consumption, a bill, a utility
// rate, a brownout probability, a recommendation, or savings — every number it touches is read
// as-is from state the app already collected, then mapped through a purely presentational,
// continuous (never categorical/labelled) visual scale. See applyEnergyState()'s own comments for
// exactly which fields feed which visual, and why none of that crosses into business logic.
//
// DELIBERATELY a small CONTEXT CARD, not a hero panel: this scene mounts inside the Energy
// Profile step's existing right/output column as a normal sibling card (same visual language —
// light surface, existing card border/radius — as the KPI grid and bill-history chart next to it),
// never as a separate grid column and never as a dark floating aside. See index.html's own comment
// at the insertion point for the exact DOM position (between the bill-history card and the power-
// reliability recommendation card).
//
// Reuses the SAME representative property Scene 01 shows (solar-3d/solar3d-property-model.js) —
// same massing, materials, lighting, ground, site dressing — so this reads as "the same property,
// now showing its energy relationship" rather than a new, unrelated 3D model. The only property-
// model difference from Scene 01 is `includeMarker: false` (see that file's own comment): the
// location pin is a Client Information concern with no meaning here.
//
// Mounts/unmounts through REAL step activation (activeStep === 'energy'), not the ?solar3ddev=1
// diagnostic flag (that remains solar3d-bootstrap.js's own, separate, opt-in mount).
(function () {
  'use strict';

  // Camera reframed specifically for a compact context card (NOT reusing any previously-rejected
  // Scene 02 camera values) — closer distance + slightly narrower FOV than Scene 01's own 7.1/38
  // so the property fills roughly 65-75% of this much smaller viewport, per spec, while elevation
  // stays at Scene 01's own locked ~22deg reference (only azimuth shifts, to bring the utility pole
  // into frame).
  var RESTING_ELEVATION_DEG = 22;
  var RESTING_AZIMUTH_DEG = -28;
  var RESTING_DISTANCE = 5.2;
  var RESTING_FOV = 36;
  // Entry transition: starts from Scene 01's OWN resting camera (28deg elevation, -25deg azimuth,
  // 7.1 distance — see solar3d-scene01.js) and eases into this card's tighter resting camera, so a
  // forward client -> energy navigation reads as "the same camera, settling into a closer, quieter
  // context view" rather than a hard cut.
  var ENTRY_ELEVATION_DEG = 28;
  var ENTRY_AZIMUTH_DEG = -25;
  var ENTRY_DISTANCE = 7.1;
  var ENTRY_DURATION_MS = 820; // within the locked 700-900ms budget
  var SWEEP_PERIOD_MS = 18000; // slower than Scene 01's 16000 — "barely noticeable while reading"

  // Continuous flow-speed range — how fast the dash pattern advances along the energy connector.
  // Deliberately narrow (never stops entirely, never races) so the reaction to consumption stays
  // restrained, not a gauge.
  var FLOW_SPEED_MIN = 0.28;
  var FLOW_SPEED_MAX = 0.62;

  // Below this container width, two hotspot buttons start to visually crowd a viewport this
  // small (Section "HOTSPOTS" — "if hotspots materially clutter the viewport, hide visual hotspot
  // markers while retaining accessible context"). The container's own role="img" aria-label
  // already documents the utility<->property relationship, so hiding the markers loses nothing
  // for assistive tech — see mountScene's aria-label and the CSS rule in index.html.
  var HOTSPOT_MIN_WIDTH = 240;

  var webglOk = window.Solar3DAccessibility ? window.Solar3DAccessibility.detectWebGL() : false;

  var core = null;
  var mounted = false;
  var container = null;
  var canvas = null;
  var scene = null;
  var poleTopWorld = null;
  var meterWorld = null;
  var flowMesh = null;
  var flowMat = null;
  var flowTex = null;
  var returnMesh = null;
  var returnMat = null;
  var returnTex = null;
  var poleMat = null;
  var controlBar = null;
  var utilityLabelEl = null;
  var hotspotWrap = null;
  var hotspotEls = [];
  var resizeObserver = null;
  var reducedMotionUnwatch = null;
  var modalGuard = null;
  var formEl = null;
  var focusinHandler = null;
  var focusoutHandler = null;
  var formFocused = false;
  var canvasClickHandler = null;

  var rafId = null;
  var startTime = 0;
  var entryStart = null; // null = not yet started, undefined = done, number = in progress
  var lastNonEnergyStep = null; // the most recent activeStep value seen BEFORE entering 'energy'
  var flowSpeed = FLOW_SPEED_MIN;
  var flowOffset = 0;

  function getContainer() { return document.getElementById('solar3d-scene02-root'); }

  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

  // ==========================================================================================
  // WebGL fallback — the Energy Profile form and its calculated cards must remain fully
  // functional either way; this is a static, branded card, never a blocking error.
  // ==========================================================================================
  function renderFallback(el) {
    el.innerHTML = '';
    var card = document.createElement('div');
    card.style.cssText = 'width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;background:linear-gradient(155deg,#FAF8F3,#F0EDE5);box-sizing:border-box;text-align:center;padding:12px';
    var title = document.createElement('div');
    title.textContent = 'ENERGY CONTEXT';
    title.style.cssText = "font:700 10px Inter,sans-serif;letter-spacing:.08em;color:#16232F";
    var sub = document.createElement('div');
    sub.textContent = 'Visual context for this property.';
    sub.style.cssText = "font:500 10px Inter,sans-serif;color:#8A94A0";
    card.appendChild(title);
    card.appendChild(sub);
    el.appendChild(card);
  }

  // ==========================================================================================
  // Energy layer — a small utility pole + a meter + one restrained flowing connection, added on
  // top of the shared property model. Thin, architectural, low-emissive (plain MeshBasicMaterial,
  // no emissive/bloom) — never a lightning bolt, a glowing tube, or a real wiring diagram.
  // Positioned on the property's front-left, mirroring the shared model's own front-right site
  // dressing (landscape block + path), so the composition reads as one designed site. Every mesh
  // here is Scene-02-exclusive (never touches solar3d-property-model.js), so these never alter
  // Scene 01, which shares only the base property/site geometry.
  // ==========================================================================================
  function buildContactShadow(THREE, radius, opacity) {
    var mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(radius * 2, radius * 2),
      new THREE.MeshBasicMaterial({
        map: window.Solar3DPropertyModel.buildSoftShadowTexture(THREE),
        transparent: true, opacity: opacity, depthWrite: false
      })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.003;
    return mesh;
  }

  function buildUtilityPole(THREE) {
    var group = new THREE.Group();
    // Galvanized-steel shaft vs. a warmer, rougher timber crossarm — a small but real material
    // contrast cue instead of one flat gray for the whole pole.
    poleMat = new THREE.MeshStandardMaterial({ color: 0x8A94A0, roughness: 0.5, metalness: 0.4 });
    var armMat = new THREE.MeshStandardMaterial({ color: 0x6E5A44, roughness: 0.85, metalness: 0.04 });
    var poleHeight = 1.5;
    var shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, poleHeight, 10), poleMat);
    shaft.position.y = poleHeight / 2;
    group.add(shaft);
    var crossarm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.032, 0.032), armMat);
    crossarm.position.y = poleHeight - 0.11;
    group.add(crossarm);
    var insulatorMat = new THREE.MeshStandardMaterial({ color: 0xE7E1D2, roughness: 0.35, metalness: 0.12 });
    [-0.16, 0.16].forEach(function (ix) {
      var ins = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.05, 8), insulatorMat);
      ins.position.set(ix, poleHeight - 0.088, 0);
      group.add(ins);
    });
    var baseMat = new THREE.MeshStandardMaterial({ color: 0x545F6B, roughness: 0.9, metalness: 0.05 });
    var base = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.082, 0.045, 10), baseMat);
    base.position.y = 0.0225;
    group.add(base);
    group.add(buildContactShadow(THREE, 0.22, 0.2));
    return { group: group, topY: poleHeight - 0.09 };
  }

  function buildMeterBox(THREE) {
    var group = new THREE.Group();
    // Toned up so it reads clearly against the facade at a glance, with a dark bezel for contrast
    // rather than blending into the wall.
    var caseMat = new THREE.MeshStandardMaterial({ color: 0xF5F2EA, roughness: 0.45, metalness: 0.12 });
    var box = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.24, 0.095), caseMat);
    group.add(box);
    var bezelMat = new THREE.MeshStandardMaterial({ color: 0x2C3844, roughness: 0.5, metalness: 0.25 });
    var bezel = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, 0.01), bezelMat);
    bezel.position.set(0, 0.02, 0.049);
    group.add(bezel);
    var dialMat = new THREE.MeshStandardMaterial({ color: 0xFAF8F3, roughness: 0.25, metalness: 0.2 });
    var dial = new THREE.Mesh(new THREE.CircleGeometry(0.056, 20), dialMat);
    dial.position.set(0, 0.02, 0.054);
    group.add(dial);
    var rimMat = new THREE.MeshStandardMaterial({ color: 0x16232F, roughness: 0.4, metalness: 0.3 });
    var rim = new THREE.Mesh(new THREE.RingGeometry(0.056, 0.067, 20), rimMat);
    rim.position.set(0, 0.02, 0.0545);
    group.add(rim);
    return group;
  }

  // Small alternating opaque/transparent stripe texture, tiled along a tube's length via
  // RepeatWrapping — this is what makes the flow read as a thin, dashed, animated connection
  // while staying a real (visible) mesh rather than a 1px WebGL line, whose `linewidth` most
  // browsers ignore entirely. Plain MeshBasicMaterial, no emissive property — restrained/
  // low-emissive per spec, not a glow effect.
  function buildDashTexture(THREE, hex) {
    var w = 64, h = 8;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, Math.round(w * 0.55), h);
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(6, 1);
    return tex;
  }

  // ONE continuous curve through pole -> meter -> a short distance INTO the property (never a real
  // wiring route) so "UTILITY -> METER/SERVICE -> PROPERTY ENERGY USE" is visibly one connected
  // path with a clear bend at the meter, not a diagram of actual electrical design.
  function buildFlowTube(THREE, pathPoints, radius, opacity, hex) {
    var curve = new THREE.CatmullRomCurve3(pathPoints, false, 'catmullrom', 0.35);
    var geo = new THREE.TubeGeometry(curve, 28, radius, 6, false);
    var tex = buildDashTexture(THREE, hex);
    var mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: opacity, depthWrite: false });
    var mesh = new THREE.Mesh(geo, mat);
    return { mesh: mesh, material: mat, texture: tex };
  }

  function buildEnergyLayer(THREE, propScene) {
    var isCommercial = propScene.isCommercial;
    var footprintX = propScene.footprintX, footprintZ = propScene.footprintZ;

    var poleBuilt = buildUtilityPole(THREE);
    // Pulled in close to the building — this card's much closer resting camera (distance 5.2 vs.
    // Scene 01's 7.1) means the pole must sit nearer to camera-center to stay inside frame while
    // keeping clear separation from the facade (Section "UTILITY POLE").
    var poleX = -(footprintX / 2 + 0.75), poleZ = footprintZ / 2 + 0.45;
    poleBuilt.group.position.set(poleX, 0, poleZ);
    propScene.scene.add(poleBuilt.group);
    poleTopWorld = new THREE.Vector3(poleX, poleBuilt.topY, poleZ);

    // Representative service-point position on the front facade, offset away from the door/window
    // openings on each massing variant. Conceptual only — never a surveyed meter/service-entrance
    // location: if the app ever captures a real meter/service point, this is the seam to read it
    // from, never something Three.js should infer on its own.
    var meterX = isCommercial ? -(footprintX / 2 - 0.35) : -(footprintX / 2 * 0.68);
    var meterY = 0.16 + (isCommercial ? 0.42 : 0.5);
    var meterZ = footprintZ / 2 + 0.02;
    var meterGroup = buildMeterBox(THREE);
    meterGroup.position.set(meterX, meterY, meterZ);
    propScene.scene.add(meterGroup);
    meterWorld = new THREE.Vector3(meterX, meterY, meterZ);
    var meterShadow = buildContactShadow(THREE, 0.14, 0.13);
    meterShadow.position.set(meterX, 0.0035, meterZ + 0.05);
    propScene.scene.add(meterShadow);

    // Short conceptual continuation from the meter a little further into the facade — represents
    // "-> PROPERTY ENERGY USE" without implying a real interior wiring route.
    var propertyEndpoint = new THREE.Vector3(meterX * 0.55, meterY - 0.03, meterZ - 0.14);
    var arcApex = poleTopWorld.clone().add(meterWorld).multiplyScalar(0.5);
    arcApex.y = Math.max(poleTopWorld.y, meterWorld.y) + 0.16;

    var flowBuilt = buildFlowTube(
      THREE, [poleTopWorld, arcApex, meterWorld, propertyEndpoint], 0.018, 0.72, '#9FB6C7'
    );
    flowMesh = flowBuilt.mesh; flowMat = flowBuilt.material; flowTex = flowBuilt.texture;
    propScene.scene.add(flowMesh);

    // Net metering — a second, thinner, dimmer connection running the same route, animated in the
    // OPPOSITE direction, standing in for "GRID <-> PROPERTY" as a restrained concept only. Built
    // once; visibility is toggled by state, never rebuilt per toggle.
    var returnBuilt = buildFlowTube(
      THREE, [propertyEndpoint, meterWorld, arcApex, poleTopWorld], 0.011, 0.38, '#E3A73B'
    );
    returnMesh = returnBuilt.mesh; returnMat = returnBuilt.material; returnTex = returnBuilt.texture;
    returnMesh.visible = false;
    propScene.scene.add(returnMesh);
  }

  // ==========================================================================================
  // Camera — mirrors Scene 01's own orbit-camera formula exactly (kept local/duplicated rather
  // than extracted: it is seven lines, pure, and already proven correct in Scene 01; extracting it
  // would touch Scene 01's file for no safety benefit).
  // ==========================================================================================
  function positionCamera(camera, elevationDeg, azimuthDeg, distance) {
    var elevRad = elevationDeg * Math.PI / 180;
    var azRad = azimuthDeg * Math.PI / 180;
    var horiz = distance * Math.cos(elevRad);
    var y = distance * Math.sin(elevRad);
    camera.position.set(horiz * Math.sin(azRad), y + 0.15, horiz * Math.cos(azRad));
    camera.lookAt(0, 0.7, 0);
  }

  function positionRestingCamera(camera) {
    positionCamera(camera, RESTING_ELEVATION_DEG, RESTING_AZIMUTH_DEG, RESTING_DISTANCE);
  }

  // ==========================================================================================
  // Animation loop — self-stopping, exactly like Scene 01: runs only while there is an entry
  // transition, an active camera sweep, or an active dash flow; otherwise renders once and stops.
  // effectiveSweepDeg() already folds in paused/reducedMotion/stableView (solar3d-core.js), so
  // reusing it as the single "is decorative motion currently allowed" gate keeps the camera sweep
  // and the dash flow perfectly in sync without a second, separate motion flag.
  // ==========================================================================================
  function startLoop() {
    if (rafId != null || !mounted || formFocused) return;
    rafId = requestAnimationFrame(animate);
  }
  function stopLoop() {
    if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
  }

  function animate(ts) {
    rafId = null;
    if (!mounted || !core) return;
    if (core.isSuspended()) return;
    var camera = core.getCamera();
    if (!camera) return;
    if (!startTime) startTime = ts;
    var elapsed = ts - startTime;
    var didWork = false;

    if (entryStart === null) entryStart = ts;
    if (typeof entryStart === 'number') {
      var p = Math.min(1, (ts - entryStart) / ENTRY_DURATION_MS);
      var eased = easeOutCubic(p);
      var elev = ENTRY_ELEVATION_DEG + (RESTING_ELEVATION_DEG - ENTRY_ELEVATION_DEG) * eased;
      var az = ENTRY_AZIMUTH_DEG + (RESTING_AZIMUTH_DEG - ENTRY_AZIMUTH_DEG) * eased;
      var dist = ENTRY_DISTANCE + (RESTING_DISTANCE - ENTRY_DISTANCE) * eased;
      positionCamera(camera, elev, az, dist);
      didWork = true;
      if (p >= 1) { entryStart = undefined; startTime = ts; }
    } else {
      var sweep = core.effectiveSweepDeg();
      if (sweep > 0) {
        var sweepAz = RESTING_AZIMUTH_DEG + (sweep / 2) * Math.sin((elapsed / SWEEP_PERIOD_MS) * Math.PI * 2);
        positionCamera(camera, RESTING_ELEVATION_DEG, sweepAz, RESTING_DISTANCE);
        advanceFlow(ts);
        didWork = true;
      }
    }

    core.requestRender();
    positionHotspots();
    if (didWork && !formFocused) rafId = requestAnimationFrame(animate);
  }

  var lastFlowTs = null; // raw rAF timestamp (ms), monotonic — never wraps or goes negative
  function advanceFlow(tsMs) {
    if (lastFlowTs == null) { lastFlowTs = tsMs; return; }
    var dt = Math.max(0, (tsMs - lastFlowTs) / 1000);
    lastFlowTs = tsMs;
    flowOffset -= flowSpeed * dt;
    if (flowTex) flowTex.offset.x = flowOffset;
    if (returnTex && returnMesh && returnMesh.visible) returnTex.offset.x = -flowOffset * 0.8;
  }

  function resetToRestingCamera() {
    var camera = core && core.getCamera();
    if (!camera) return;
    entryStart = undefined;
    positionRestingCamera(camera);
    startTime = 0;
    lastFlowTs = null;
    core.requestRender();
    positionHotspots();
    startLoop();
  }

  // ==========================================================================================
  // Hotspots — maximum two, read-only: UTILITY (the pole) and PROPERTY USE (the meter/property
  // side). Same HTML-overlay projection technique as Scene 01. Hidden under HOTSPOT_MIN_WIDTH
  // (see that constant's own comment) rather than removed from accessible context entirely.
  // ==========================================================================================
  function ensureHotspotStyles() {
    if (document.getElementById('solar3d-hotspot-style')) return;
    var style = document.createElement('style');
    style.id = 'solar3d-hotspot-style';
    style.textContent =
      '@keyframes solar3dPulse{0%{transform:translate(-50%,-50%) scale(1);opacity:.45}70%{transform:translate(-50%,-50%) scale(2.1);opacity:0}100%{opacity:0}}' +
      '.solar3d-hotspot-ring{position:absolute;top:50%;left:50%;width:8px;height:8px;border-radius:50%;background:#E3A73B;animation:solar3dPulse 2.6s ease-out infinite;pointer-events:none}';
    document.head.appendChild(style);
  }

  function addHotspot(wrap, worldPos, label, tooltip) {
    ensureHotspotStyles();
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', label + '. ' + tooltip);
    btn.title = tooltip;
    btn.style.cssText = 'position:absolute;transform:translate(-50%,-50%);width:26px;height:26px;border-radius:50%;background:transparent;border:none;cursor:pointer;pointer-events:auto;padding:0;display:flex;align-items:center;justify-content:center';
    var ring = document.createElement('span');
    ring.className = 'solar3d-hotspot-ring';
    btn.appendChild(ring);
    var dot = document.createElement('span');
    dot.style.cssText = 'position:relative;width:8px;height:8px;border-radius:50%;background:#E3A73B;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(22,35,47,0.35)';
    btn.appendChild(dot);
    var tip = document.createElement('span');
    tip.textContent = tooltip;
    tip.style.cssText = 'position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);white-space:nowrap;background:#16232F;color:#fff;font:600 9px Inter,sans-serif;padding:3px 7px;border-radius:5px;opacity:0;pointer-events:none;transition:opacity .12s ease';
    btn.appendChild(tip);
    var show = function () { tip.style.opacity = '1'; };
    var hide = function () { tip.style.opacity = '0'; };
    btn.addEventListener('mouseenter', show);
    btn.addEventListener('mouseleave', hide);
    btn.addEventListener('focus', show);
    btn.addEventListener('blur', hide);
    wrap.appendChild(btn);
    hotspotEls.push({ el: btn, worldPos: worldPos });
  }

  function setupHotspots() {
    var wrap = document.createElement('div');
    wrap.className = 'solar3d-scene02-hotspots';
    wrap.style.cssText = 'position:absolute;inset:0;pointer-events:none;transition:opacity .15s ease';
    container.appendChild(wrap);
    hotspotWrap = wrap;
    hotspotEls = [];
    if (poleTopWorld) addHotspot(wrap, poleTopWorld, 'UTILITY', 'Utility supply');
    if (meterWorld) addHotspot(wrap, meterWorld, 'PROPERTY USE', 'Property energy use');
  }

  function positionHotspots() {
    if (!hotspotEls.length || !canvas || !container) return;
    var camera = core && core.getCamera();
    if (!camera) return;
    var canvasRect = canvas.getBoundingClientRect();
    var containerRect = container.getBoundingClientRect();
    // Section "HOTSPOTS": below HOTSPOT_MIN_WIDTH the markers would clutter this small a
    // viewport — hide them visually (the container's own aria-label remains the accessible
    // description either way, so no context is lost, only the redundant visual dots).
    var tooNarrow = containerRect.width < HOTSPOT_MIN_WIDTH;
    if (hotspotWrap) hotspotWrap.style.display = tooNarrow ? 'none' : '';
    if (tooNarrow) return;
    for (var i = 0; i < hotspotEls.length; i++) {
      var h = hotspotEls[i];
      var v = h.worldPos.clone().project(camera);
      var visible = v.z < 1;
      if (visible) {
        var x = (v.x * 0.5 + 0.5) * canvasRect.width + (canvasRect.left - containerRect.left);
        var y = (-v.y * 0.5 + 0.5) * canvasRect.height + (canvasRect.top - containerRect.top);
        h.el.style.left = x + 'px';
        h.el.style.top = y + 'px';
      }
      h.el.style.display = visible ? '' : 'none';
    }
  }

  // ==========================================================================================
  // Energy-state -> visual mapping — VISUAL MAPPINGS ONLY, computed here, never fed back into or
  // duplicating the app's own consumption/rate/recommendation math.
  //
  //   - flowSpeed: a CONTINUOUS scale (no thresholds/labels) from the average of the client's own
  //     entered monthly bill AMOUNTS (state.bills — pesos, not kWh). Deliberately NOT dailyKwh/
  //     avgBill-for-sizing (that is business logic computed elsewhere in index.html from
  //     bills+rate); this is a plain arithmetic mean of raw entered numbers, used only to pick a
  //     dash animation speed between FLOW_SPEED_MIN/MAX.
  //   - dimFactor: brownoutFrequency's position in the app's OWN already-defined, already-ordered
  //     enum (Never..Very Often) mapped to 0..1 — an app-defined ordering, not an invented
  //     category. Dims (never hides) the pole material and the flow connector's opacity.
  //   - net metering: netMeteringStatus === 'yes' toggles the second (return) connector's
  //     visibility. 'no'/'planning'/'' all render as one-way flow.
  //   - utility label: verbatim utilityProvider (or otherUtilityProvider when 'Other') as a small
  //     text label — never used to change geometry or infer a rate.
  // ==========================================================================================
  var BROWNOUT_ORDER = ['Never', 'Rarely', 'Sometimes', 'Often', 'Very Often'];

  function averageOfPositive(arr) {
    var valid = (arr || []).filter(function (b) { return typeof b === 'number' && isFinite(b) && b > 0; });
    if (!valid.length) return 0;
    var sum = valid.reduce(function (a, b) { return a + b; }, 0);
    return sum / valid.length;
  }

  function clamp01(v) { return Math.max(0, Math.min(1, v)); }

  function applyEnergyState(snap) {
    var avg = averageOfPositive(snap.bills);
    // Purely presentational normalization band (₱1,000-₱9,000) — not a bracket/category shown
    // anywhere, just the input domain for a continuous 0..1 blend.
    var usageT = clamp01((avg - 1000) / 8000);
    flowSpeed = FLOW_SPEED_MIN + (FLOW_SPEED_MAX - FLOW_SPEED_MIN) * usageT;
    if (flowMat) flowMat.opacity = 0.62 + 0.18 * usageT;

    var idx = BROWNOUT_ORDER.indexOf(snap.brownoutFrequency);
    var dimFactor = idx >= 0 ? idx / (BROWNOUT_ORDER.length - 1) : 0;
    if (poleMat) poleMat.color.set(0x8A94A0).lerp(new (poleMat.color.constructor)(0x4C555F), dimFactor * 0.6);
    if (flowMat) flowMat.opacity = flowMat.opacity * (1 - 0.4 * dimFactor);

    if (returnMesh) returnMesh.visible = snap.netMeteringStatus === 'yes';

    var providerName = snap.utilityProvider === 'Other'
      ? String(snap.otherUtilityProvider || '').trim()
      : String(snap.utilityProvider || '').trim();
    if (utilityLabelEl) {
      if (providerName) {
        utilityLabelEl.textContent = 'UTILITY: ' + providerName.toUpperCase();
        utilityLabelEl.style.display = '';
      } else {
        utilityLabelEl.style.display = 'none';
      }
    }
    if (core) core.requestRender();
  }

  // ==========================================================================================
  // Controls — Pause/Resume, Stable View, Reset. Compact icon-only pills (no visible text) styled
  // as a subtle card footer/action row, not three CTA buttons. Min-height stays 44px — the app's
  // own touch-target rule, not a visual-weight choice — even as the visible pill shrinks around it.
  // ==========================================================================================
  function makeControlButton(glyph, ariaLabel) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', ariaLabel);
    b.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;min-width:30px;min-height:30px;padding:0;background:transparent;color:#8CA0B3;font-size:11px;border:none;border-radius:8px;cursor:pointer';
    b.textContent = glyph;
    return b;
  }

  function buildControlBar() {
    var bar = document.createElement('div');
    bar.setAttribute('data-noprint', '');
    bar.style.cssText = 'display:flex;align-items:center;gap:2px;flex-shrink:0';

    var pause = makeControlButton('❚❚', core.motionLabel() + ' — energy context view');
    pause.addEventListener('click', function () {
      var motionState = core.getMotionState();
      if (motionState.paused) { core.resumeMotion(); startLoop(); pause.textContent = '❚❚'; } else { core.pauseMotion(); pause.textContent = '▶'; }
      pause.setAttribute('aria-label', core.motionLabel() + ' — energy context view');
    });

    var stableOn = core.getMotionState().stableView;
    var stable = makeControlButton('■', stableOn ? 'Stable View: On' : 'Stable View: Off');
    stable.setAttribute('aria-pressed', stableOn ? 'true' : 'false');
    stable.addEventListener('click', function () {
      var next = !core.getMotionState().stableView;
      core.setStableView(next);
      stable.setAttribute('aria-label', next ? 'Stable View: On' : 'Stable View: Off');
      stable.setAttribute('aria-pressed', next ? 'true' : 'false');
      if (!next) startLoop();
    });

    var reset = makeControlButton('↺', 'Reset the energy context view');
    reset.addEventListener('click', function () { resetToRestingCamera(); });

    bar.appendChild(pause);
    bar.appendChild(stable);
    bar.appendChild(reset);
    return bar;
  }

  // ==========================================================================================
  // Form focus behavior — pause decorative motion and dim hotspots while any Energy Profile field
  // has focus; never react per keystroke, never move the camera because of typing.
  // ==========================================================================================
  function setupFormFocusWatch() {
    formEl = document.getElementById('sec-energy');
    if (!formEl) return;
    focusinHandler = function () {
      formFocused = true;
      if (hotspotWrap) hotspotWrap.style.opacity = '0.35';
      if (core) core.pauseMotion();
    };
    focusoutHandler = function () {
      setTimeout(function () {
        if (!formEl || formEl.contains(document.activeElement)) return;
        formFocused = false;
        if (hotspotWrap) hotspotWrap.style.opacity = '1';
        if (core) { core.resumeMotion(); startLoop(); }
      }, 30);
    };
    formEl.addEventListener('focusin', focusinHandler);
    formEl.addEventListener('focusout', focusoutHandler);
  }

  // ==========================================================================================
  // Mount / dispose
  // ==========================================================================================
  function mountScene(cameFromClient) {
    var el = getContainer();
    if (!el) return;
    if (!webglOk) { renderFallback(el); return; }
    mounted = true;
    window.Solar3DLoader.ensureThree().then(function (ok) {
      if (!mounted) return; // navigated away again before THREE finished loading
      if (!ok) { var c = getContainer(); if (c) renderFallback(c); mounted = false; return; }
      container = getContainer();
      if (!container) { mounted = false; return; }

      var THREE = window.THREE;
      core = window.Solar3DCore.create();
      var initOk = core.initRenderer(container);
      if (!initOk) { renderFallback(container); mounted = false; return; }
      canvas = container.querySelector('canvas');

      var initSnap = window.Solar3DStateAdapter.getSnapshot();
      var propertyType = (initSnap && initSnap.propertyType) || 'Residential';
      var built = window.Solar3DPropertyModel.buildPropertyScene(THREE, propertyType, { includeMarker: false });
      scene = built.scene;
      core.activateScene('scene02-energy', scene, 'PRESENT');
      buildEnergyLayer(THREE, built);

      var camera = core.getCamera();
      camera.fov = RESTING_FOV;
      camera.updateProjectionMatrix();

      if (cameFromClient) { entryStart = null; } else { entryStart = undefined; positionRestingCamera(camera); }

      utilityLabelEl = document.createElement('div');
      utilityLabelEl.style.cssText = 'position:absolute;top:7px;left:7px;display:none;align-items:center;background:rgba(255,255,255,0.92);padding:4px 8px;border-radius:999px;pointer-events:none;box-shadow:0 1px 3px rgba(22,35,47,0.08);font:600 9px Inter,sans-serif;color:#16232F;letter-spacing:.02em';
      container.appendChild(utilityLabelEl);

      setupHotspots();
      setupFormFocusWatch();

      modalGuard = window.Solar3DModalPriority.create(core, canvas);
      reducedMotionUnwatch = window.Solar3DAccessibility.watchReducedMotion(function (isReduced) {
        if (isReduced) { core.setStableView(true); entryStart = undefined; positionRestingCamera(camera); }
      });

      canvasClickHandler = function () {
        if (typeof entryStart === 'number') { entryStart = undefined; positionRestingCamera(camera); }
      };
      canvas.addEventListener('click', canvasClickHandler);

      if (window.ResizeObserver) {
        resizeObserver = new ResizeObserver(function () { positionHotspots(); });
        resizeObserver.observe(container);
      }

      controlBar = buildControlBar();
      var footerRow = container.parentNode.querySelector('[data-solar3d-scene02-footer]');
      if (footerRow) footerRow.appendChild(controlBar);

      startTime = 0;
      lastFlowTs = null;
      var snap = window.Solar3DStateAdapter.getSnapshot();
      if (snap) applyEnergyState(snap);
      core.requestRender();
      startLoop();
      positionHotspots();
      if (modalGuard && snap) modalGuard.apply(snap);
    });
  }

  function disposeScene() {
    mounted = false;
    stopLoop();
    if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
    if (reducedMotionUnwatch) { reducedMotionUnwatch(); reducedMotionUnwatch = null; }
    if (formEl && focusinHandler) formEl.removeEventListener('focusin', focusinHandler);
    if (formEl && focusoutHandler) formEl.removeEventListener('focusout', focusoutHandler);
    if (canvas && canvasClickHandler) canvas.removeEventListener('click', canvasClickHandler);
    if (controlBar && controlBar.parentNode) controlBar.parentNode.removeChild(controlBar);
    if (core) { try { core.dispose(); } catch (e) {} }
    core = null; canvas = null; scene = null;
    poleTopWorld = null; meterWorld = null; flowMesh = null; flowMat = null; flowTex = null;
    returnMesh = null; returnMat = null; returnTex = null; poleMat = null;
    controlBar = null; utilityLabelEl = null;
    hotspotWrap = null; hotspotEls = [];
    formEl = null; focusinHandler = null; focusoutHandler = null; formFocused = false;
    canvasClickHandler = null; container = null; modalGuard = null;
    entryStart = null; startTime = 0; lastFlowTs = null;
  }

  // ==========================================================================================
  // State subscription — the only entry point. Mounts/disposes on activeStep transitions into and
  // out of 'energy'; tracks the immediately-preceding step (forward transition from 'client' plays
  // the authored camera move, any other prior step goes straight to resting); reacts to every
  // watched energy field.
  // ==========================================================================================
  if (window.Solar3DStateAdapter) {
    window.Solar3DStateAdapter.onChange(function (snap) {
      var isEnergyStep = snap.activeStep === 'energy';
      if (!isEnergyStep) {
        if (mounted) disposeScene();
        lastNonEnergyStep = snap.activeStep;
        return;
      }
      if (!mounted) {
        mountScene(lastNonEnergyStep === 'client');
      }
      if (mounted) applyEnergyState(snap);
      if (modalGuard) {
        modalGuard.apply(snap);
        if (core && !core.isSuspended()) startLoop();
      }
      lastNonEnergyStep = snap.activeStep;
    });
  }
})();
