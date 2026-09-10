// Solar Digital Twin — Scene 01: Client Information ("Where will your solar journey begin?")
//
// Architecture (unchanged, locked): EXISTING APPLICATION STATE -> READ-ONLY SCENE STATE ADAPTER
// -> THREE.JS. This file only ever READS window.Solar3DStateAdapter snapshots (activeStep,
// locationLat, locationLng) and the DOM container index.html already renders inside the Client
// Information step. It never validates, saves, prices, recommends, mutates customer/form state,
// determines location, controls Google Maps, or touches proposal state. The existing application
// remains authoritative for all of that; see solar3d-state-adapter.js's own locked-constraints
// header for the two binding rules (no feasibility state; hasWarnings/acknowledgedWarningKeys as
// the only two real warning states) this file must never violate if extended later.
//
// Mounts/unmounts through REAL client-step activation (activeStep === 'client'), not the
// ?solar3ddev=1 flag — that flag remains solar3d-bootstrap.js's own, separate, opt-in diagnostic
// mount, untouched by this file. The building shown is explicitly REPRESENTATIVE: fixed,
// generic massing that never reflects the client's actual roof shape, orientation, height, or any
// satellite/survey precision — only WHETHER an authoritative location has been confirmed (never
// WHERE) changes anything visual here.
(function () {
  'use strict';

  var RESTING_ELEVATION_DEG = 28;
  var RESTING_AZIMUTH_DEG = -25;
  var RESTING_DISTANCE = 4.7; // tightened so the property fills ~65-75% of the viewport, not a
  // distant object floating in dead space
  var ENTRY_DISTANCE = 6.4;
  var ENTRY_ELEVATION_DEG = 38;
  var ENTRY_DURATION_MS = 820;
  var SETTLE_DURATION_MS = 620;
  var SWEEP_PERIOD_MS = 16000; // one full slow oscillation cycle — calm, not dramatic

  var webglOk = window.Solar3DAccessibility ? window.Solar3DAccessibility.detectWebGL() : false;

  var core = null;
  var mounted = false;
  var everMounted = false; // first-ever mount in this tab only — gates the one-time entry move
  var container = null;
  var canvas = null;
  var scene = null;
  var propertyGroup = null;
  var roofAnchor = null;
  var markerGroup = null;
  var currentPropertyType = null;
  var controlBar = null;
  var statusLabelEl = null;
  var statusDotEl = null;
  var statusTextEl = null;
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
  var entryStart = null;   // null = not yet started, undefined = done, number = in progress
  var settleStart = null;
  var hadLocation = false;

  function getContainer() { return document.getElementById('solar3d-scene01-root'); }

  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

  // ==========================================================================================
  // WebGL fallback (Scene 01 Section 20) — the Client Information form must remain fully
  // functional either way; this is a static, branded card, never a blocking error.
  // ==========================================================================================
  function renderFallback(el) {
    el.innerHTML = '';
    var card = document.createElement('div');
    card.style.cssText = 'width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;background:linear-gradient(155deg,#FAF8F3,#F0EDE5);box-sizing:border-box;text-align:center;padding:16px';
    var title = document.createElement('div');
    title.textContent = 'PROPERTY VISUALIZATION';
    title.style.cssText = "font:700 11px Inter,sans-serif;letter-spacing:.08em;color:#16232F";
    var sub = document.createElement('div');
    sub.textContent = 'Visual project context for this proposal.';
    sub.style.cssText = "font:500 11px Inter,sans-serif;color:#8A94A0";
    card.appendChild(title);
    card.appendChild(sub);
    el.appendChild(card);
  }

  // ==========================================================================================
  // Property model (visual polish pass) — lightweight, procedural, clearly REPRESENTATIVE
  // architectural massing. Two variants selected by state.customer.propertyType (Residential vs
  // Commercial and Industrial — the only two values this app's own propertyTypes list has; any
  // other/unknown value falls back to the Residential massing as the neutral default). Uses only
  // the app's own palette. No shadow maps (perf rule, locked in solar3d-core.js, untouched) — the
  // "contact shadow" is a cheap flattened, semi-transparent ellipse sized to each variant's
  // footprint, and light/mid/shadow-side readability comes from a three-light rig, not from real
  // shadows.
  // ==========================================================================================
  function buildGridTexture(THREE) {
    var size = 256;
    var c = document.createElement('canvas');
    c.width = size; c.height = size;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#F1EEE6';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(22,35,47,0.05)';
    ctx.lineWidth = 1;
    var step = size / 8;
    for (var i = 0; i <= size; i += step) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    return tex;
  }

  function addWindows(THREE, group, mat, faceZ, count, spanX, y, width, height) {
    var startX = -spanX / 2 + spanX / (count * 2);
    for (var i = 0; i < count; i++) {
      var pane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
      pane.position.set(startX + i * (spanX / count), y, faceZ);
      group.add(pane);
    }
  }

  function buildResidentialMassing(THREE, wallMat, plinthMat, roofMat, fasciaMat, glassMat, doorMat) {
    var group = new THREE.Group();

    var plinth = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.16, 2.15), plinthMat);
    plinth.position.y = 0.08;
    group.add(plinth);

    var body = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.32, 1.7), wallMat);
    body.position.y = 0.16 + 1.32 / 2;
    group.add(body);

    // Secondary volume — a lower attached wing (garage/entry), giving the massing a second read
    // instead of one plain box.
    var wing = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.98, 1.35), wallMat);
    wing.position.set(-1.35, 0.16 + 0.98 / 2, -0.05);
    group.add(wing);

    var wallTop = 0.16 + 1.32;
    var eave = new THREE.Mesh(new THREE.BoxGeometry(2.3 + 0.34, 0.07, 1.7 + 0.34), fasciaMat);
    eave.position.y = wallTop + 0.035;
    group.add(eave);

    var roofHeight = 0.72;
    var roof = new THREE.Mesh(new THREE.ConeGeometry(1.9, roofHeight, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = wallTop + 0.07 + roofHeight / 2;
    group.add(roof);

    var wingTop = 0.16 + 0.98;
    var wingEave = new THREE.Mesh(new THREE.BoxGeometry(1.05 + 0.26, 0.05, 1.35 + 0.26), fasciaMat);
    wingEave.position.set(-1.35, wingTop + 0.025, -0.05);
    group.add(wingEave);
    var wingRoof = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 1.45), roofMat);
    wingRoof.position.set(-1.35, wingTop + 0.05 + 0.07, -0.05);
    group.add(wingRoof);

    addWindows(THREE, group, glassMat, 1.7 / 2 + 0.01, 2, 2.3, 0.16 + 0.82, 0.42, 0.48);

    var door = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.78, 0.04), doorMat);
    door.position.set(0.75, 0.16 + 0.39, 1.7 / 2 + 0.02);
    group.add(door);

    return { group: group, roofPeakY: wallTop + 0.07 + roofHeight, footprintX: 2.3, footprintZ: 1.7 };
  }

  function buildCommercialMassing(THREE, wallMat, plinthMat, roofMat, fasciaMat, glassMat, doorMat) {
    var group = new THREE.Group();

    var plinth = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.16, 2.05), plinthMat);
    plinth.position.y = 0.08;
    group.add(plinth);

    // Wide, low-rise warehouse-style main volume.
    var body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.95, 1.85), wallMat);
    body.position.y = 0.16 + 0.95 / 2;
    group.add(body);

    // Taller entry/office wing — a common low-rise commercial cue against a lower warehouse mass.
    var wing = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.25, 0.95), wallMat);
    wing.position.set(-1.55, 0.16 + 1.25 / 2, 0.35);
    group.add(wing);

    var wallTop = 0.16 + 0.95;
    // Flat/low-slope roof with a subtle parapet rim (four thin frame pieces) rather than a peak.
    var roofSlab = new THREE.Mesh(new THREE.BoxGeometry(3.2 + 0.2, 0.1, 1.85 + 0.2), roofMat);
    roofSlab.position.y = wallTop + 0.05;
    group.add(roofSlab);
    var parapetH = 0.12, parapetT = 0.06;
    var pW = 3.2 + 0.2, pD = 1.85 + 0.2;
    var parapetMat = fasciaMat;
    var pFront = new THREE.Mesh(new THREE.BoxGeometry(pW, parapetH, parapetT), parapetMat);
    pFront.position.set(0, wallTop + 0.1 + parapetH / 2, pD / 2 - parapetT / 2);
    group.add(pFront);
    var pBack = pFront.clone(); pBack.position.z = -(pD / 2 - parapetT / 2); group.add(pBack);
    var pLeft = new THREE.Mesh(new THREE.BoxGeometry(parapetT, parapetH, pD), parapetMat);
    pLeft.position.set(pW / 2 - parapetT / 2, wallTop + 0.1 + parapetH / 2, 0);
    group.add(pLeft);
    var pRight = pLeft.clone(); pRight.position.x = -(pW / 2 - parapetT / 2); group.add(pRight);

    var wingTop = 0.16 + 1.25;
    var wingSlab = new THREE.Mesh(new THREE.BoxGeometry(0.95 + 0.16, 0.08, 0.95 + 0.16), roofMat);
    wingSlab.position.set(-1.55, wingTop + 0.04, 0.35);
    group.add(wingSlab);

    // Horizontal ribbon glazing — a commercial cue, distinct from residential punched windows.
    addWindows(THREE, group, glassMat, 1.85 / 2 + 0.01, 4, 3.0, 0.16 + 0.62, 0.55, 0.3);

    var door = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.66, 0.04), doorMat);
    door.position.set(0.9, 0.16 + 0.33, 1.85 / 2 + 0.02);
    group.add(door);

    return { group: group, roofPeakY: wallTop + 0.1 + parapetH, footprintX: 3.4, footprintZ: 2.05 };
  }

  function buildPropertyScene(THREE, propertyType) {
    var sc = new THREE.Scene();
    sc.background = new THREE.Color(0xFAF8F3);

    // Three-light rig for readable light/mid/shadow sides without real shadow maps: a warm key
    // sun, a soft sky/ground hemisphere fill, and a low-intensity cool-neutral fill from the
    // opposite side so the shadow-facing wall reads as a midtone rather than going flat/black.
    sc.add(new THREE.HemisphereLight(0xFFF7E8, 0xD9D2C2, 0.55));
    var sun = new THREE.DirectionalLight(0xFFEFCE, 1.05);
    sun.position.set(4, 6, 3);
    sc.add(sun);
    var fill = new THREE.DirectionalLight(0xC9D6E0, 0.22);
    fill.position.set(-5, 3, -4);
    sc.add(fill);

    var ground = new THREE.Mesh(
      new THREE.PlaneGeometry(11, 8.5),
      new THREE.MeshStandardMaterial({ color: 0xF0EDE5, roughness: 1, metalness: 0, map: buildGridTexture(THREE) })
    );
    ground.rotation.x = -Math.PI / 2;
    sc.add(ground);

    var isCommercial = propertyType === 'Commercial and Industrial';

    var wallMat = new THREE.MeshStandardMaterial({ color: 0xEFEAE0, roughness: 0.82, metalness: 0.02 });
    var plinthMat = new THREE.MeshStandardMaterial({ color: 0xD9D2C2, roughness: 0.9, metalness: 0.02 });
    var roofMat = new THREE.MeshStandardMaterial({ color: 0x16232F, roughness: 0.55, metalness: 0.08 });
    var fasciaMat = new THREE.MeshStandardMaterial({ color: 0x3A4756, roughness: 0.5, metalness: 0.25 });
    var glassMat = new THREE.MeshStandardMaterial({ color: 0xAEC2D1, roughness: 0.12, metalness: 0.35 });
    var doorMat = new THREE.MeshStandardMaterial({ color: 0x2C3844, roughness: 0.6, metalness: 0.1 });

    var built = isCommercial
      ? buildCommercialMassing(THREE, wallMat, plinthMat, roofMat, fasciaMat, glassMat, doorMat)
      : buildResidentialMassing(THREE, wallMat, plinthMat, roofMat, fasciaMat, glassMat, doorMat);
    var propGroup = built.group;
    sc.add(propGroup);

    // Contact shadow — a soft, stretched ellipse matched to the footprint, not a generic circle.
    var contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(1, 32),
      new THREE.MeshBasicMaterial({ color: 0x0B1B2B, transparent: true, opacity: 0.12 })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.scale.set(built.footprintX / 2 + 0.35, built.footprintZ / 2 + 0.35, 1);
    contactShadow.position.y = 0.004;
    sc.add(contactShadow);

    // Faint property-boundary cue — a thin rectangular outline, well outside the footprint.
    var boundaryPts = [];
    var bw = built.footprintX / 2 + 1.4, bd = built.footprintZ / 2 + 1.1;
    var corners = [[-bw, -bd], [bw, -bd], [bw, bd], [-bw, bd], [-bw, -bd]];
    for (var ci = 0; ci < corners.length; ci++) boundaryPts.push(new THREE.Vector3(corners[ci][0], 0.006, corners[ci][1]));
    var boundaryGeo = new THREE.BufferGeometry().setFromPoints(boundaryPts);
    var boundary = new THREE.Line(boundaryGeo, new THREE.LineBasicMaterial({ color: 0x16232F, transparent: true, opacity: 0.10 }));
    sc.add(boundary);

    // Two minimal abstract site elements — a low landscape/planting block and a short path —
    // deliberately understated so the site reads as architectural, not a product turntable.
    var landscapeMat = new THREE.MeshStandardMaterial({ color: 0xC9BFA8, roughness: 0.95, metalness: 0 });
    var landscape = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.4), landscapeMat);
    landscape.position.set(built.footprintX / 2 + 0.55, 0.06, built.footprintZ / 2 - 0.1);
    sc.add(landscape);

    var pathMat = new THREE.MeshStandardMaterial({ color: 0xDDD7C9, roughness: 0.95, metalness: 0 });
    var path = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 1.3), pathMat);
    path.rotation.x = -Math.PI / 2;
    path.position.set(0.6, 0.005, built.footprintZ / 2 + 0.75);
    sc.add(path);

    // Property marker — a fixed, representative point near the building. Its presence/animation
    // reacts to WHETHER a location is confirmed; its position never reflects real coordinates.
    var marker = new THREE.Group();
    marker.position.set(built.footprintX / 2 + 0.55, 0, -(built.footprintZ / 2 - 0.15));
    var pin = new THREE.Mesh(
      new THREE.ConeGeometry(0.1, 0.3, 14),
      new THREE.MeshStandardMaterial({ color: 0xE3A73B, roughness: 0.3, metalness: 0.25 })
    );
    pin.rotation.x = Math.PI;
    pin.position.y = 0.3;
    marker.add(pin);
    var pinBase = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 14, 14),
      new THREE.MeshStandardMaterial({ color: 0xE3A73B, roughness: 0.3, metalness: 0.25 })
    );
    pinBase.position.y = 0.15;
    marker.add(pinBase);
    sc.add(marker);

    var roofAnchor = new THREE.Vector3(0, built.roofPeakY, 0);
    return { scene: sc, propertyGroup: propGroup, markerGroup: marker, roofAnchor: roofAnchor, footprintX: built.footprintX, footprintZ: built.footprintZ };
  }

  // ==========================================================================================
  // Camera — one canonical authored resting position (28deg elevation). PRESENT motion oscillates
  // azimuth only, around that same resting position; never changes elevation/distance in steady
  // state, never flips, never shows an underside view.
  // ==========================================================================================
  function positionCamera(camera, elevationDeg, azimuthDeg, distance) {
    var elevRad = elevationDeg * Math.PI / 180;
    var azRad = azimuthDeg * Math.PI / 180;
    var horiz = distance * Math.cos(elevRad);
    var y = distance * Math.sin(elevRad);
    camera.position.set(horiz * Math.sin(azRad), y + 0.2, horiz * Math.cos(azRad));
    camera.lookAt(0, 0.85, 0);
  }

  function positionRestingCamera(camera) {
    positionCamera(camera, RESTING_ELEVATION_DEG, RESTING_AZIMUTH_DEG, RESTING_DISTANCE);
  }

  // ==========================================================================================
  // Animation loop — runs only while there is actual work to do (entry move, settle move, or
  // active sweep motion); stops itself when idle instead of looping at 60fps for nothing.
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
    if (core.isSuspended()) return; // a higher-priority modal/drawer owns the screen — see
    // Solar3DModalPriority; the onChange handler below restarts the loop once it closes.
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
      var dist = ENTRY_DISTANCE + (RESTING_DISTANCE - ENTRY_DISTANCE) * eased;
      positionCamera(camera, elev, RESTING_AZIMUTH_DEG, dist);
      didWork = true;
      if (p >= 1) { entryStart = undefined; startTime = ts; }
    } else if (typeof settleStart === 'number') {
      var sp = Math.min(1, (ts - settleStart) / SETTLE_DURATION_MS);
      var seased = easeOutCubic(sp);
      if (markerGroup) {
        markerGroup.scale.setScalar(0.7 + 0.3 * seased);
        markerGroup.position.y = (1 - seased) * 0.15;
      }
      didWork = true;
      if (sp >= 1) {
        settleStart = undefined;
        if (markerGroup) { markerGroup.scale.setScalar(1); markerGroup.position.y = 0; }
      }
    } else {
      var sweep = core.effectiveSweepDeg();
      if (sweep > 0) {
        var az = RESTING_AZIMUTH_DEG + (sweep / 2) * Math.sin((elapsed / SWEEP_PERIOD_MS) * Math.PI * 2);
        positionCamera(camera, RESTING_ELEVATION_DEG, az, RESTING_DISTANCE);
        didWork = true;
      }
    }

    core.requestRender();
    positionHotspots();
    if (didWork && !formFocused) rafId = requestAnimationFrame(animate);
  }

  function triggerSettle() {
    settleStart = performance.now();
    startLoop();
  }

  function resetToRestingCamera() {
    var camera = core && core.getCamera();
    if (!camera) return;
    entryStart = undefined;
    settleStart = undefined;
    positionRestingCamera(camera);
    startTime = performance.now();
    core.requestRender();
    positionHotspots();
    startLoop();
  }

  // ==========================================================================================
  // Hotspots (Section 13) — maximum two, HTML overlay buttons projected from 3D world positions.
  // Read-only tooltips only; no measured dimensions, suitability, or engineering data (Scene 03).
  // ==========================================================================================
  function ensureHotspotStyles() {
    if (document.getElementById('solar3d-hotspot-style')) return;
    var style = document.createElement('style');
    style.id = 'solar3d-hotspot-style';
    style.textContent =
      '@keyframes solar3dPulse{0%{transform:translate(-50%,-50%) scale(1);opacity:.45}70%{transform:translate(-50%,-50%) scale(2.1);opacity:0}100%{opacity:0}}' +
      '.solar3d-hotspot-ring{position:absolute;top:50%;left:50%;width:9px;height:9px;border-radius:50%;background:#E3A73B;animation:solar3dPulse 2.6s ease-out infinite;pointer-events:none}';
    document.head.appendChild(style);
  }

  function addHotspot(wrap, worldPos, label, tooltip) {
    ensureHotspotStyles();
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', label + '. ' + tooltip);
    btn.title = tooltip;
    // 8px visible dot on a 28px touch target (Section 9's 44px applies to real controls below;
    // a scene hotspot is a small read-only marker, sized to stay proportionate to the building).
    btn.style.cssText = 'position:absolute;transform:translate(-50%,-50%);width:28px;height:28px;border-radius:50%;background:transparent;border:none;cursor:pointer;pointer-events:auto;padding:0;display:flex;align-items:center;justify-content:center';
    var ring = document.createElement('span');
    ring.className = 'solar3d-hotspot-ring';
    btn.appendChild(ring);
    var dot = document.createElement('span');
    dot.style.cssText = 'position:relative;width:9px;height:9px;border-radius:50%;background:#E3A73B;border:1.5px solid #fff;box-shadow:0 1px 4px rgba(11,27,43,0.4)';
    btn.appendChild(dot);
    var tip = document.createElement('span');
    tip.textContent = tooltip;
    tip.style.cssText = 'position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);white-space:nowrap;background:#16232F;color:#fff;font:600 10px Inter,sans-serif;padding:4px 8px;border-radius:5px;opacity:0;pointer-events:none;transition:opacity .12s ease';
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

  function setupHotspots(THREE) {
    var wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;pointer-events:none;transition:opacity .15s ease';
    container.appendChild(wrap);
    hotspotWrap = wrap;
    hotspotEls = [];
    if (markerGroup) {
      addHotspot(wrap, markerGroup.position.clone().add(new THREE.Vector3(0, 0.4, 0)), 'PROPERTY', 'Representative property. Visual project context only.');
    }
    if (roofAnchor) {
      addHotspot(wrap, roofAnchor.clone(), 'ROOF', 'Roof area. This is where the later solar design will be visualized.');
    }
  }

  function positionHotspots() {
    if (!hotspotEls.length || !canvas || !container) return;
    var camera = core && core.getCamera();
    if (!camera) return;
    var canvasRect = canvas.getBoundingClientRect();
    var containerRect = container.getBoundingClientRect();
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
  // Location status (Sections 9/10) — reacts only to whether state.customer.locationLat/Lng are
  // both numbers, delivered via the state adapter's WATCHED_CUSTOMER_KEYS. Never geocodes,
  // never reads the address text, never positions the marker at a real coordinate.
  // ==========================================================================================
  function updateLocationStatus(hasCoords) {
    if (!statusLabelEl || !statusDotEl || !statusTextEl) return;
    statusTextEl.textContent = hasCoords ? 'Property location set' : 'Location not yet set';
    statusDotEl.style.background = hasCoords ? '#E3A73B' : '#B7BEC7';
    statusTextEl.style.color = hasCoords ? '#16232F' : '#8A94A0';
  }

  // ==========================================================================================
  // Controls (Section 19) — Pause/Resume Motion, Stable View, Reset View. Keyboard-accessible
  // native <button> elements; default focus outline left intact.
  // ==========================================================================================
  // Compact, professional control bar — quiet by design (Continue remains the primary CTA on
  // this step). 44px min touch target via padding/min-height even though the visible pill is
  // small; a short glyph + label rather than a developer-style text-only button row.
  function makeControlButton(glyph, label, ariaLabel) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', ariaLabel || label);
    b.style.cssText = 'display:inline-flex;align-items:center;gap:5px;min-height:44px;background:#fff;color:#3A4756;font:600 10px Inter,sans-serif;border:1px solid rgba(22,35,47,0.12);border-radius:999px;padding:0 12px;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(22,35,47,0.05)';
    var g = document.createElement('span');
    g.textContent = glyph;
    g.setAttribute('aria-hidden', 'true');
    g.style.cssText = 'font-size:11px;color:#B9822A;line-height:1';
    var t = document.createElement('span');
    t.textContent = label;
    b.appendChild(g);
    b.appendChild(t);
    return { el: b, textEl: t };
  }

  function buildControlBar() {
    var bar = document.createElement('div');
    bar.setAttribute('data-noprint', '');
    bar.style.cssText = 'display:flex;gap:6px;margin-top:10px;flex-wrap:wrap';

    var pause = makeControlButton('❚❚', core.motionLabel(), core.motionLabel() + ' — property view');
    pause.el.addEventListener('click', function () {
      var motionState = core.getMotionState();
      if (motionState.paused) { core.resumeMotion(); startLoop(); } else { core.pauseMotion(); }
      pause.textEl.textContent = core.motionLabel();
      pause.el.setAttribute('aria-label', core.motionLabel() + ' — property view');
    });

    var stableOn = core.getMotionState().stableView;
    var stable = makeControlButton('■', stableOn ? 'Stable View: On' : 'Stable View: Off', 'Toggle Stable View for the property visualization');
    stable.el.setAttribute('aria-pressed', stableOn ? 'true' : 'false');
    stable.el.addEventListener('click', function () {
      var next = !core.getMotionState().stableView;
      core.setStableView(next);
      stable.textEl.textContent = next ? 'Stable View: On' : 'Stable View: Off';
      stable.el.setAttribute('aria-pressed', next ? 'true' : 'false');
      if (!next) startLoop();
    });

    var reset = makeControlButton('↺', 'Reset View', 'Reset the property view to its default position');
    reset.el.addEventListener('click', function () { resetToRestingCamera(); });

    bar.appendChild(pause.el);
    bar.appendChild(stable.el);
    bar.appendChild(reset.el);
    return bar;
  }

  // ==========================================================================================
  // Form focus behavior (Section 14) — pause decorative motion and dim hotspots while any
  // Client Information field has focus; never react to individual keystrokes (focusin/focusout
  // fire once per focus change, not per character), never move the camera because of typing.
  // ==========================================================================================
  function setupFormFocusWatch() {
    formEl = document.getElementById('sec-client');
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
  function mountScene() {
    var el = getContainer();
    if (!el) return;
    if (!webglOk) { renderFallback(el); return; }
    mounted = true;
    var initSnap = window.Solar3DStateAdapter.getSnapshot();
    currentPropertyType = (initSnap && initSnap.propertyType) || 'Residential';
    window.Solar3DLoader.ensureThree().then(function (ok) {
      if (!mounted) return; // navigated away again before THREE finished loading
      if (!ok) { var c = getContainer(); if (c) renderFallback(c); mounted = false; return; }
      container = getContainer();
      if (!container) { mounted = false; return; } // step DOM vanished before THREE finished loading

      var THREE = window.THREE;
      core = window.Solar3DCore.create();
      var initOk = core.initRenderer(container);
      if (!initOk) { renderFallback(container); mounted = false; return; }
      canvas = container.querySelector('canvas');

      var built = buildPropertyScene(THREE, currentPropertyType);
      scene = built.scene; propertyGroup = built.propertyGroup; roofAnchor = built.roofAnchor; markerGroup = built.markerGroup;
      core.activateScene('scene01-client', scene, 'PRESENT');

      var camera = core.getCamera();
      positionRestingCamera(camera);

      // Status chip — small dot + short text, deliberately subordinate to the scene itself
      // (Section 8): no large banner, no dominant color block.
      statusLabelEl = document.createElement('div');
      statusLabelEl.style.cssText = 'position:absolute;top:10px;left:10px;display:flex;align-items:center;gap:6px;background:rgba(255,255,255,0.92);padding:5px 10px 5px 8px;border-radius:999px;pointer-events:none;box-shadow:0 1px 3px rgba(22,35,47,0.08)';
      statusDotEl = document.createElement('span');
      statusDotEl.style.cssText = 'width:7px;height:7px;border-radius:50%;flex-shrink:0;transition:background .2s ease';
      statusTextEl = document.createElement('span');
      statusTextEl.style.cssText = 'font:600 10px Inter,sans-serif;transition:color .2s ease';
      statusLabelEl.appendChild(statusDotEl);
      statusLabelEl.appendChild(statusTextEl);
      container.appendChild(statusLabelEl);

      setupHotspots(THREE);
      setupFormFocusWatch();

      modalGuard = window.Solar3DModalPriority.create(core, canvas);
      // watchReducedMotion invokes this callback synchronously, once, with the CURRENT state as
      // soon as it's registered (see solar3d-accessibility.js) — so an already-reduced-motion
      // environment correctly skips the opening move below without any separate mount-time check.
      reducedMotionUnwatch = window.Solar3DAccessibility.watchReducedMotion(function (reduced) {
        if (reduced) { core.setStableView(true); entryStart = undefined; }
      });
      // Section 15: only a genuine first-ever mount in this tab gets the opening move; a later
      // re-entry (back/edit/resume) goes directly to the authored resting camera.
      if (everMounted) entryStart = undefined;
      everMounted = true;

      canvasClickHandler = function () {
        if (typeof entryStart === 'number') { entryStart = undefined; positionRestingCamera(camera); }
      };
      canvas.addEventListener('click', canvasClickHandler);

      if (window.ResizeObserver) {
        resizeObserver = new ResizeObserver(function () { positionHotspots(); });
        resizeObserver.observe(container);
      }

      controlBar = buildControlBar();
      container.parentNode.insertBefore(controlBar, container.nextSibling);

      startTime = 0;
      core.requestRender();
      startLoop();
      positionHotspots();

      var snap = window.Solar3DStateAdapter.getSnapshot();
      if (snap) {
        var hasCoords = typeof snap.locationLat === 'number' && typeof snap.locationLng === 'number';
        hadLocation = hasCoords;
        updateLocationStatus(hasCoords);
        if (modalGuard) modalGuard.apply(snap);
      } else {
        updateLocationStatus(false);
      }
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
    core = null; canvas = null; scene = null; propertyGroup = null; roofAnchor = null; markerGroup = null;
    controlBar = null; statusLabelEl = null; statusDotEl = null; statusTextEl = null;
    hotspotWrap = null; hotspotEls = [];
    formEl = null; focusinHandler = null; focusoutHandler = null; formFocused = false;
    canvasClickHandler = null; container = null; modalGuard = null;
    entryStart = null; settleStart = null; hadLocation = false; startTime = 0;
  }

  // ==========================================================================================
  // State subscription — the only entry point. Mounts/disposes on activeStep transitions into
  // and out of 'client'; reacts to locationLat/locationLng transitioning to "both set" only.
  // ==========================================================================================
  if (window.Solar3DStateAdapter) {
    window.Solar3DStateAdapter.onChange(function (snap) {
      var isClientStep = snap.activeStep === 'client';
      if (!isClientStep) {
        if (mounted) disposeScene();
        return;
      }
      // Property Type changed while mounted (Section 2) — rebuild with the matching massing
      // variant. A full dispose+remount reuses the exact same, already-tested mount path rather
      // than a separate partial-rebuild code path; everMounted stays true so this does not replay
      // the one-time entry move.
      var propertyType = snap.propertyType || 'Residential';
      if (mounted && propertyType !== currentPropertyType) disposeScene();
      if (!mounted) mountScene();

      var hasCoords = typeof snap.locationLat === 'number' && typeof snap.locationLng === 'number';
      if (mounted && statusLabelEl) {
        if (hasCoords && !hadLocation) triggerSettle();
        hadLocation = hasCoords;
        updateLocationStatus(hasCoords);
      }
      if (modalGuard) {
        modalGuard.apply(snap);
        if (!core.isSuspended()) startLoop();
      }
    });
  }
})();
