// Solar Digital Twin — bootstrap / public entry point (Phase 1: foundation only).
//
// IMPORTANT — Phase 1 scope: this file wires the foundation together but mounts NOTHING into
// the live app by default. No client step references any 3D container; no scene content is
// attached to any of the 8 steps. Every real user's experience of the app is byte-for-byte
// unchanged by this file being present. The only way anything 3D becomes visible is an explicit
// developer call — window.SolarDigitalTwin.mountDevPlaceholder() — used solely to verify the
// renderer/lifecycle/state-binding plumbing ahead of Scene 01, per the brief's own "use only a
// neutral development placeholder if needed" allowance for this phase.
//
// Load order (see the <script> tags in index.html): this file loads LAST among the solar-3d/*
// files, after loader/core/state-adapter/accessibility/modal-priority, and is the only one of
// them that touches the DOM or the network — the others are pure, side-effect-free definitions
// until this file calls into them.
(function () {
  'use strict';

  var webglOk = window.Solar3DAccessibility ? window.Solar3DAccessibility.detectWebGL() : false;
  var core = null;
  var modalGuard = null;
  var modalGuardUnsubscribe = null;
  var devMounted = false;
  var reducedMotionUnwatch = null;

  // Proposal output exclusion (Phase 1.N) — two independent guarantees, verified against the
  // actual code this session:
  //   1. DOM SCOPING (the strong one): downloadImage()/buildProposalPdf() in index.html call
  //      html2canvas(document.getElementById(activeDocumentElementId()), ...) — i.e. html2canvas
  //      is handed ONLY the #proposal-page or #comparison-page element, never document.body. It
  //      is structurally incapable of seeing anything outside that subtree. This container is
  //      never inserted into the DOM at all until a developer explicitly calls
  //      mountDevPlaceholder(), and even then only as a sibling appended to <body> — never as a
  //      descendant of #proposal-page or #comparison-page — so it cannot appear in a PDF, a
  //      downloaded image, or the email flow (which reuses the same PDF builder) regardless of
  //      any CSS state.
  //   2. data-noprint (the belt-and-suspenders one): `[data-noprint]{display:none!important}`
  //      under @media print already hides every other piece of app chrome the same way; this
  //      container carries the same attribute, so an actual browser Print (window.print(), which
  //      — unlike html2canvas — prints the live page and does rely on @media print) hides it too.
  // Proposal generation, PDF, image download, print and email therefore succeed identically
  // whether or not Three.js loaded, whether or not WebGL is supported, and whether or not a
  // developer currently has the placeholder mounted.
  function createContainer() {
    var el = document.createElement('div');
    el.id = 'solar3d-dev-root';
    el.setAttribute('data-noprint', '');
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Solar Digital Twin development preview (placeholder geometry, not a scene)');
    // Deliberately NOT fixed/absolute and NO elevated z-index — normal document flow, so it can
    // never cover the sidebar, topbar, modals, Google Maps, the assistant FAB, or the mobile
    // cart by construction, without needing to carefully out-rank any of their z-index values.
    el.style.position = 'relative';
    el.style.width = 'min(480px, 92vw)';
    el.style.height = 'min(320px, 46vh)';
    el.style.margin = '16px auto';
    el.style.border = '1px dashed rgba(22,35,47,0.25)';
    el.style.borderRadius = '12px';
    el.style.overflow = 'hidden';
    el.style.touchAction = 'pan-y'; // never traps vertical page scroll on mobile
    return el;
  }

  // Phase 1.5 hardening: this function does ONLY a synchronous, side-effect-free snapshot
  // capture (Solar3DStateAdapter.notify — builds a plain object, compares it, schedules a
  // deferred flush; never touches Three.js/canvas/camera/DOM). It used to also call
  // `modalGuard.apply(...)` synchronously right here, which reached into core.suspend()/resume()
  // and could trigger an immediate renderer.render() call WHILE still inside renderVals()'s own
  // call stack. modalGuard.apply is now registered as an onChange SUBSCRIBER instead (see
  // mountDevPlaceholder below), so it only ever runs from the state adapter's own deferred
  // requestAnimationFrame flush — never synchronously from the app's render path.
  function notifyRender(state) {
    if (window.Solar3DStateAdapter) window.Solar3DStateAdapter.notify(state);
  }

  function mountDevPlaceholder(targetEl) {
    if (!webglOk) { console.warn('[solar-3d] WebGL not available — dev placeholder cannot mount.'); return Promise.resolve(false); }
    if (devMounted) return Promise.resolve(true);
    return window.Solar3DLoader.ensureThree().then(function (ok) {
      if (!ok || devMounted) return ok;
      core = window.Solar3DCore.create();
      var container = targetEl || createContainer();
      if (!targetEl) document.body.appendChild(container);
      var mounted = core.initRenderer(container);
      if (!mounted) return false;
      var scene = core.buildDevPlaceholderScene();
      core.activateScene('dev-placeholder', scene, 'OFF'); // OFF: no motion for an unapproved placeholder
      core.setRenderMode('on-demand');
      modalGuard = window.Solar3DModalPriority.create(core, container.querySelector('canvas'));
      // Subscribed, not called directly: onChange() delivers only from the state adapter's
      // deferred rAF flush (see solar3d-state-adapter.js), so modalGuard.apply — which can call
      // core.suspend()/resume() and trigger a render — never runs synchronously inside the app's
      // own render path, including this first "catch up to current state" delivery.
      modalGuardUnsubscribe = window.Solar3DStateAdapter.onChange(function (snap) { modalGuard.apply(snap); });
      reducedMotionUnwatch = window.Solar3DAccessibility.watchReducedMotion(function (reduced) {
        if (reduced) core.setStableView(true); // reduced-motion overrides scene defaults, per spec
      });
      devMounted = true;
      return true;
    });
  }

  function unmountDevPlaceholder() {
    if (!devMounted) return;
    if (modalGuardUnsubscribe) { modalGuardUnsubscribe(); modalGuardUnsubscribe = null; }
    if (reducedMotionUnwatch) { reducedMotionUnwatch(); reducedMotionUnwatch = null; }
    if (core) { core.dispose(); core = null; }
    modalGuard = null;
    var el = document.getElementById('solar3d-dev-root');
    if (el && el.parentNode) el.parentNode.removeChild(el);
    devMounted = false;
  }

  window.SolarDigitalTwin = {
    webglSupported: webglOk,
    notifyRender: notifyRender,
    mountDevPlaceholder: mountDevPlaceholder,
    unmountDevPlaceholder: unmountDevPlaceholder,
    getCore: function () { return core; },
    getStateSnapshot: function () { return window.Solar3DStateAdapter ? window.Solar3DStateAdapter.getSnapshot() : null; }
  };

  // ==========================================================================================
  // Phase 1.6 Part C — local/dev-only auto-mount gate (production users are never affected)
  // ==========================================================================================
  // The only way this ever runs is a developer hand-typing ?solar3ddev=1 (or appending it to an
  // existing query string) into the local dev URL. There is no UI control, no link, no button,
  // and no other code path anywhere in this file or index.html that sets this flag — it is read
  // once, here, from window.location.search only. It never reads or writes application/business
  // state, never touches Supabase, never triggers proposal generation or email, and mounts
  // nothing but the same inert dev placeholder mountDevPlaceholder() already builds for manual
  // console use. Removing the flag (or simply never adding it, which is every real user's URL)
  // restores byte-for-byte normal behavior, since nothing here runs without it.
  try {
    var devFlagOn = /[?&]solar3ddev=1(?:&|$)/.test(window.location.search || '');
    if (devFlagOn) {
      // Part F — tiny, optional, dev-only diagnostic readout, defined here so it can be wired up
      // from the single mount call below. Same flag gate as the mount itself; never rendered for
      // a normal user. Shows only internal 3D-layer plumbing state (renderer presence, render
      // mode, live canvas/WebGL-context count, motion, stable-view) — no pricing, proposal,
      // client, or Supabase data of any kind. Refreshed only from the existing
      // Solar3DStateAdapter onChange subscription (already-verified rAF-deferred delivery, see
      // solar3d-state-adapter.js) — no new polling/setInterval is introduced.
      var diagEl = null;
      function renderDiagnostic() {
        if (!diagEl) return;
        var canvasCount = document.querySelectorAll('#solar3d-dev-root canvas').length;
        var motionState = core ? core.getMotionState() : null;
        var lines = [
          'Renderer: ' + (core ? 'active' : 'not mounted'),
          'Mode: ' + (core && core.isSuspended() ? 'suspended' : (core ? 'on-demand' : '—')),
          'Canvas/context count: ' + canvasCount + (canvasCount > 1 ? ' (!)' : ''),
          'Motion: ' + (motionState ? (motionState.paused ? 'paused' : 'running') + (motionState.reducedMotion ? ' (reduced-motion)' : '') : '—'),
          'Stable view: ' + (motionState ? (motionState.stableView ? 'on' : 'off') : '—')
        ];
        diagEl.textContent = lines.join(' · ');
      }
      mountDevPlaceholder().then(function (mounted) {
        if (!mounted) return;
        console.log('[solar-3d] ?solar3ddev=1 detected — dev placeholder mounted.');
        diagEl = document.createElement('div');
        diagEl.id = 'solar3d-dev-diagnostic';
        diagEl.setAttribute('data-noprint', '');
        diagEl.style.cssText = 'max-width:min(480px,92vw);margin:4px auto 16px;padding:6px 10px;' +
          'font:500 10px/1.4 Inter,sans-serif;color:#667485;background:#FAF8F3;' +
          'border:1px solid rgba(22,35,47,0.1);border-radius:8px;text-align:center';
        var root = document.getElementById('solar3d-dev-root');
        if (root && root.parentNode) root.parentNode.insertBefore(diagEl, root.nextSibling);
        renderDiagnostic();
        if (window.Solar3DStateAdapter) window.Solar3DStateAdapter.onChange(renderDiagnostic);
      });
    }
  } catch (e) {
    // Malformed location.search or an environment without window — never fatal, feature stays off.
  }
})();
