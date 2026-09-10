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
  var RESTING_DISTANCE = 6.2;
  var ENTRY_DISTANCE = 8.5;
  var ENTRY_ELEVATION_DEG = 40;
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
  var roofMesh = null;
  var markerGroup = null;
  var controlBar = null;
  var statusLabelEl = null;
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
  // Property model (Sections 6/7) — lightweight, procedural, clearly REPRESENTATIVE architecture.
  // Uses only the app's own palette. No shadow maps (perf rule); the "soft contact shadow" is a
  // cheap flattened, semi-transparent dark disc under the building footprint.
  // ==========================================================================================
  function buildPropertyScene(THREE) {
    var sc = new THREE.Scene();
    sc.background = new THREE.Color(0xFAF8F3);

    sc.add(new THREE.AmbientLight(0xEDE8DD, 0.55));
    var sun = new THREE.DirectionalLight(0xFFF1D6, 0.95);
    sun.position.set(4, 6, 3);
    sc.add(sun);

    var ground = new THREE.Mesh(
      new THREE.CircleGeometry(6, 40),
      new THREE.MeshStandardMaterial({ color: 0xF0EDE5, roughness: 1, metalness: 0 })
    );
    ground.rotation.x = -Math.PI / 2;
    sc.add(ground);

    var contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(2.5, 32),
      new THREE.MeshBasicMaterial({ color: 0x0B1B2B, transparent: true, opacity: 0.10 })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.005;
    sc.add(contactShadow);

    var propGroup = new THREE.Group();
    var wallMat = new THREE.MeshStandardMaterial({ color: 0xEDE8DD, roughness: 0.85, metalness: 0.02 });
    var body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.3, 1.9), wallMat);
    body.position.y = 0.65;
    propGroup.add(body);

    var roofMat = new THREE.MeshStandardMaterial({ color: 0x16232F, roughness: 0.6, metalness: 0.05 });
    var roof = new THREE.Mesh(new THREE.ConeGeometry(1.78, 0.75, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 1.3 + 0.375;
    propGroup.add(roof);
    sc.add(propGroup);

    // Property marker — a fixed, representative point near the building. Its presence/animation
    // reacts to WHETHER a location is confirmed; its position never reflects real coordinates.
    var marker = new THREE.Group();
    marker.position.set(1.7, 0, 1.1);
    var pin = new THREE.Mesh(
      new THREE.ConeGeometry(0.11, 0.32, 12),
      new THREE.MeshStandardMaterial({ color: 0xE3A73B, roughness: 0.35, metalness: 0.2 })
    );
    pin.rotation.x = Math.PI;
    pin.position.y = 0.32;
    marker.add(pin);
    var pinBase = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 12, 12),
      new THREE.MeshStandardMaterial({ color: 0xE3A73B, roughness: 0.35, metalness: 0.2 })
    );
    pinBase.position.y = 0.16;
    marker.add(pinBase);
    sc.add(marker);

    return { scene: sc, propertyGroup: propGroup, roofMesh: roof, markerGroup: marker };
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
    camera.position.set(horiz * Math.sin(azRad), y + 0.15, horiz * Math.cos(azRad));
    camera.lookAt(0, 0.55, 0);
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
  function addHotspot(wrap, worldPos, label, tooltip) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', label + '. ' + tooltip);
    btn.title = tooltip;
    btn.style.cssText = 'position:absolute;transform:translate(-50%,-50%);width:16px;height:16px;border-radius:50%;background:rgba(227,167,59,0.92);border:2px solid #fff;box-shadow:0 2px 6px rgba(11,27,43,0.35);cursor:pointer;pointer-events:auto;padding:0';
    var tip = document.createElement('span');
    tip.textContent = tooltip;
    tip.style.cssText = 'position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);white-space:nowrap;background:#16232F;color:#fff;font:600 10px Inter,sans-serif;padding:5px 9px;border-radius:6px;opacity:0;pointer-events:none;transition:opacity .12s ease';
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
      addHotspot(wrap, markerGroup.position.clone().add(new THREE.Vector3(0, 0.42, 0)), 'PROPERTY', 'Representative property. Visual project context only.');
    }
    if (propertyGroup) {
      addHotspot(wrap, new THREE.Vector3(propertyGroup.position.x, 1.3 + 0.75, propertyGroup.position.z), 'ROOF', 'Roof area. This is where the later solar design will be visualized.');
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
    if (!statusLabelEl) return;
    statusLabelEl.textContent = hasCoords ? 'PROPERTY LOCATION SET' : 'LOCATION NOT YET SET';
    statusLabelEl.style.color = hasCoords ? '#16232F' : '#667485';
    statusLabelEl.style.background = hasCoords ? 'rgba(227,167,59,0.85)' : 'rgba(255,255,255,0.82)';
  }

  // ==========================================================================================
  // Controls (Section 19) — Pause/Resume Motion, Stable View, Reset View. Keyboard-accessible
  // native <button> elements; default focus outline left intact.
  // ==========================================================================================
  function makeControlButton(label, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'background:rgba(255,255,255,0.08);color:#B7C0C9;font:600 10px Inter,sans-serif;border:1px solid rgba(255,255,255,0.16);border-radius:8px;padding:5px 9px;cursor:pointer;white-space:nowrap';
    b.addEventListener('click', onClick);
    return b;
  }

  function buildControlBar() {
    var bar = document.createElement('div');
    bar.setAttribute('data-noprint', '');
    bar.style.cssText = 'display:flex;gap:6px;margin-top:8px;flex-wrap:wrap';

    var pauseBtn = makeControlButton(core.motionLabel(), function () {
      var motionState = core.getMotionState();
      if (motionState.paused) { core.resumeMotion(); startLoop(); } else { core.pauseMotion(); }
      pauseBtn.textContent = core.motionLabel();
    });

    var stableBtn = makeControlButton(core.getMotionState().stableView ? 'Stable View: On' : 'Stable View: Off', function () {
      var next = !core.getMotionState().stableView;
      core.setStableView(next);
      stableBtn.textContent = next ? 'Stable View: On' : 'Stable View: Off';
      if (!next) startLoop();
    });

    var resetBtn = makeControlButton('Reset View', function () { resetToRestingCamera(); });

    bar.appendChild(pauseBtn);
    bar.appendChild(stableBtn);
    bar.appendChild(resetBtn);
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
    window.Solar3DLoader.ensureThree().then(function (ok) {
      if (!mounted) return; // navigated away again before THREE finished loading
      if (!ok) { var c = getContainer(); if (c) renderFallback(c); mounted = false; return; }
      container = getContainer();
      if (!container) { mounted = false; return; } // step DOM vanished before THREE finished loading

      // Status label overlay, added before the canvas so it can sit on top via z-index-free
      // DOM order (appended after canvas below, so it still paints above it).
      var THREE = window.THREE;
      core = window.Solar3DCore.create();
      var initOk = core.initRenderer(container);
      if (!initOk) { renderFallback(container); mounted = false; return; }
      canvas = container.querySelector('canvas');

      var built = buildPropertyScene(THREE);
      scene = built.scene; propertyGroup = built.propertyGroup; roofMesh = built.roofMesh; markerGroup = built.markerGroup;
      core.activateScene('scene01-client', scene, 'PRESENT');

      var camera = core.getCamera();
      positionRestingCamera(camera);

      statusLabelEl = document.createElement('div');
      statusLabelEl.style.cssText = 'position:absolute;top:10px;left:10px;font:700 9px Inter,sans-serif;letter-spacing:.06em;padding:5px 9px;border-radius:999px;pointer-events:none';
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
    core = null; canvas = null; scene = null; propertyGroup = null; roofMesh = null; markerGroup = null;
    controlBar = null; statusLabelEl = null; hotspotWrap = null; hotspotEls = [];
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
