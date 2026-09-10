// Solar Digital Twin — shared rendering core (Phase 1 foundation only).
//
// Scope for this phase, deliberately: renderer/camera/scene lifecycle, motion-mode plumbing,
// viewport layout classes, quality defaults, and cleanup — with NO scene content. Scene 01–08
// geometry, materials, lighting, hotspots and labels are explicitly out of scope until approved.
//
// ONE renderer, reused: Solar3DCore owns a single THREE.WebGLRenderer for the whole client
// journey (never one per scene), matching the "no 8 WebGL contexts" requirement. Scenes (once
// built, in a future phase) will register/activate/deactivate against this one renderer+camera
// rather than each creating their own.
(function () {
  'use strict';

  // ---- Locked cross-scene motion sweep angles (degrees) — see project spec. -----------------
  var MOTION_MODES = { PRESENT: 25, INSPECT: 15, READ: 12, OFF: 0 };

  // ---- Locked viewport modes — foundation only; no scene wires into these yet. --------------
  var VIEWPORT_DESKTOP = { PANE: 'pane', COMPACT: 'compact', BANNER: 'banner' };
  var VIEWPORT_MOBILE = { STANDARD: 'standard', INSPECT: 'inspect', MINIMAL: 'minimal' };

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  // Lightweight, non-Supabase, non-proposal client preference — Stable View is explicitly a
  // display preference only, never project/proposal data (spec: "Do not store Stable View in
  // project data, proposal data, or Supabase proposal records").
  var STABLE_VIEW_KEY = 'solar3d.stableView';
  function getStableViewPref() {
    try { return window.localStorage.getItem(STABLE_VIEW_KEY) === '1'; } catch (e) { return false; }
  }
  function setStableViewPref(on) {
    try { window.localStorage.setItem(STABLE_VIEW_KEY, on ? '1' : '0'); } catch (e) { /* private mode, etc. — non-fatal */ }
  }

  function createCore() {
    var THREE = window.THREE;
    var renderer = null;
    var camera = null;
    var canvas = null;
    var container = null;
    var activeSceneId = null;
    var resizeObserver = null;
    var visibilityHandler = null;
    var rafId = null;
    var renderMode = 'on-demand'; // 'on-demand' | 'continuous' — no scene runs continuous by default
    var needsRender = false;
    var suspended = false; // true while a higher-priority modal owns the screen, or renderer not mounted
    var disposed = false;

    // -- Motion state: per-scene, reset to that scene's authored default on activation. --------
    var motion = {
      mode: 'OFF',
      sweepDeg: 0,
      paused: false,
      reducedMotion: prefersReducedMotion(),
      stableView: getStableViewPref()
    };

    function effectiveSweepDeg() {
      if (motion.paused || motion.reducedMotion || motion.stableView) return 0;
      return MOTION_MODES[motion.mode] || 0;
    }

    // Resets motion to a scene's authored default mode. Call on every scene activation — motion
    // state must never leak from one scene into the next.
    function setSceneMotionDefault(modeKey) {
      motion.mode = MOTION_MODES.hasOwnProperty(modeKey) ? modeKey : 'OFF';
      motion.sweepDeg = MOTION_MODES[motion.mode] || 0;
      motion.paused = false;
    }

    function pauseMotion() { motion.paused = true; requestRender(); }
    function resumeMotion() { if (!motion.reducedMotion && !motion.stableView) motion.paused = false; requestRender(); }
    function motionLabel() { return motion.paused ? 'Resume Motion' : 'Pause Motion'; }

    function setStableView(on) {
      motion.stableView = !!on;
      setStableViewPref(motion.stableView);
      requestRender();
    }

    function initRenderer(mountEl) {
      if (!THREE) { console.warn('[solar-3d] initRenderer called before THREE was ready — aborting.'); return false; }
      if (renderer) return true; // already initialized; reuse
      container = mountEl;
      canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'false');
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      try {
        renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
      } catch (err) {
        console.warn('[solar-3d] WebGLRenderer construction failed — no WebGL support. 3D preview disabled.', err);
        renderer = null;
        return false;
      }
      // Quality foundation: cap devicePixelRatio (perf requirement — no runaway 4K/5K canvases on
      // high-DPI displays) and default to a conservative mobile pixel ratio.
      var isSmallViewport = window.innerWidth < 768;
      var dprCap = isSmallViewport ? 1.5 : 2;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
      renderer.shadowMap.enabled = false; // explicitly no shadow maps in the foundation (perf rule)
      // Output quality only (Scene 01 realism patch) — sRGB encoding + filmic tone mapping is a
      // renderer-level setting, not a lifecycle/state/motion concern, so it belongs here rather
      // than duplicated per scene. Zero cost beyond what the renderer already does per frame;
      // does not affect shadowMap (still off, above) or anything scene-specific.
      renderer.outputEncoding = THREE.sRGBEncoding;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.02;
      container.appendChild(canvas);

      camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
      camera.position.set(0, 1.6, 6);

      setupResize();
      setupVisibilityPause();
      return true;
    }

    function setupResize() {
      if (!container) return;
      var doResize = function () {
        if (!renderer || !camera || !container) return;
        var w = container.clientWidth || 1;
        var h = container.clientHeight || 1;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        requestRender();
      };
      if (window.ResizeObserver) {
        resizeObserver = new ResizeObserver(doResize);
        resizeObserver.observe(container);
      } else {
        window.addEventListener('resize', doResize);
      }
      doResize();
    }

    // Page Visibility API: pause rendering entirely when the tab isn't visible, resume on return.
    function setupVisibilityPause() {
      visibilityHandler = function () {
        if (document.hidden) suspend('tab-hidden');
        else if (suspendedReason === 'tab-hidden') resume();
      };
      document.addEventListener('visibilitychange', visibilityHandler);
    }

    var suspendedReason = null;
    function suspend(reason) {
      suspended = true;
      suspendedReason = reason || 'unknown';
      if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
    }
    function resume() {
      if (!renderer) return;
      suspended = false;
      suspendedReason = null;
      requestRender();
      if (renderMode === 'continuous') startLoop();
    }

    function requestRender() { needsRender = true; if (renderMode !== 'continuous') tick(); }

    function setRenderMode(mode) {
      renderMode = mode === 'continuous' ? 'continuous' : 'on-demand';
      if (renderMode === 'continuous' && !suspended) startLoop();
      else if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
    }

    function startLoop() {
      if (rafId != null || suspended) return;
      var loop = function () {
        tick();
        if (renderMode === 'continuous' && !suspended) rafId = requestAnimationFrame(loop);
        else rafId = null;
      };
      rafId = requestAnimationFrame(loop);
    }

    function tick() {
      if (suspended || !renderer || !camera || !needsRender) {
        if (renderMode !== 'continuous') return;
      }
      needsRender = false;
      // No scene attached yet (Phase 1) — nothing to render against; renderer stays idle. A
      // future scene registers itself here via activateScene() below.
      if (activeSceneSource) {
        try { renderer.render(activeSceneSource, camera); } catch (err) { console.warn('[solar-3d] render() threw', err); }
      }
    }

    var activeSceneSource = null; // set by activateScene(); null in Phase 1 (no scenes exist yet)

    // Placeholder-only per the brief: a neutral ground plane, for verifying the pipeline end to
    // end without building any real scene content. Not attached to any client step by default.
    function buildDevPlaceholderScene() {
      if (!THREE) return null;
      var scene = new THREE.Scene();
      scene.background = new THREE.Color(0xF7F5EF); // app's own --color-page token, not a new color
      var ground = new THREE.Mesh(
        new THREE.PlaneGeometry(10, 10),
        new THREE.MeshBasicMaterial({ color: 0xE0E4E8, wireframe: true })
      );
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground);
      var box = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshBasicMaterial({ color: 0x16232F, wireframe: true })
      );
      box.position.y = 0.5;
      scene.add(box);
      return scene;
    }

    // activateScene/deactivateScene: the seam a future Scene module attaches through. Phase 1
    // ships the seam and a placeholder only — no story, no labels, no production content.
    function activateScene(sceneId, threeScene, motionModeKey) {
      activeSceneId = sceneId;
      activeSceneSource = threeScene || null;
      setSceneMotionDefault(motionModeKey || 'OFF');
      requestRender();
    }
    function deactivateScene() {
      activeSceneId = null;
      activeSceneSource = null;
      requestRender();
    }

    function resetView() {
      if (!camera) return;
      camera.position.set(0, 1.6, 6);
      camera.lookAt(0, 0, 0);
      requestRender();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      if (rafId != null) cancelAnimationFrame(rafId);
      if (resizeObserver && container) resizeObserver.disconnect();
      if (visibilityHandler) document.removeEventListener('visibilitychange', visibilityHandler);
      if (renderer) { try { renderer.dispose(); } catch (e) {} }
      if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
      renderer = null; camera = null; canvas = null; container = null; activeSceneSource = null;
    }

    return {
      MOTION_MODES: MOTION_MODES,
      VIEWPORT_DESKTOP: VIEWPORT_DESKTOP,
      VIEWPORT_MOBILE: VIEWPORT_MOBILE,
      initRenderer: initRenderer,
      activateScene: activateScene,
      deactivateScene: deactivateScene,
      buildDevPlaceholderScene: buildDevPlaceholderScene,
      requestRender: requestRender,
      setRenderMode: setRenderMode,
      suspend: function () { suspend('external'); },
      resume: resume,
      resetView: resetView,
      setStableView: setStableView,
      pauseMotion: pauseMotion,
      resumeMotion: resumeMotion,
      motionLabel: motionLabel,
      setSceneMotionDefault: setSceneMotionDefault,
      effectiveSweepDeg: effectiveSweepDeg,
      dispose: dispose,
      isSuspended: function () { return suspended; },
      getMotionState: function () { return { mode: motion.mode, paused: motion.paused, reducedMotion: motion.reducedMotion, stableView: motion.stableView }; },
      // Added for Scene 01: core owns and constructs the single shared camera (see initRenderer
      // above), so only core can hand it out. Phase 1 shipped no scene, so no scene needed to
      // read camera state yet; a scene positioning/animating its own authored camera view is
      // exactly the kind of scene-specific need Phase 1's own scope note anticipated. Read-only
      // by convention — callers reposition via camera.position/lookAt, never replace the object.
      getCamera: function () { return camera; }
    };
  }

  window.Solar3DCore = { create: createCore, MOTION_MODES: MOTION_MODES, VIEWPORT_DESKTOP: VIEWPORT_DESKTOP, VIEWPORT_MOBILE: VIEWPORT_MOBILE };
})();
