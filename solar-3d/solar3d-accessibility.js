// Solar Digital Twin — accessibility foundation.
//
// The proposal journey must remain fully usable with the 3D layer absent, failed, or disabled.
// This module owns: prefers-reduced-motion (which overrides every scene default per the locked
// spec), keyboard operability for the (future) camera/motion controls, ARIA plumbing, and the
// WebGL-capability check used to decide whether to attempt anything at all.
(function () {
  'use strict';

  function detectWebGL() {
    try {
      var canvas = document.createElement('canvas');
      var gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      return !!gl;
    } catch (e) {
      return false;
    }
  }

  function watchReducedMotion(onChange) {
    if (!window.matchMedia) return function () {};
    var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    var handler = function () { onChange(mq.matches); };
    if (mq.addEventListener) mq.addEventListener('change', handler);
    else if (mq.addListener) mq.addListener(handler); // older Safari
    onChange(mq.matches);
    return function unwatch() {
      if (mq.removeEventListener) mq.removeEventListener('change', handler);
      else if (mq.removeListener) mq.removeListener(handler);
    };
  }

  // Applies the standard keyboard contract to a control button: Enter/Space activate, and the
  // element must already be a real <button> (or have tabindex+role) to receive focus — this
  // helper does not itself grant focusability, it only normalizes activation keys for elements
  // that already have it, so it never creates a keyboard trap or a focusable-but-inert control.
  function makeKeyActivatable(el, onActivate) {
    if (!el) return;
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        onActivate(e);
      }
    });
  }

  // Screen-reader-friendly state text for a toggle control, e.g. Pause/Resume Motion, Stable
  // View on/off — pairs with aria-pressed on the button itself (set by the caller, since only the
  // caller knows which control this is for).
  function toggleStateLabel(isOn, onLabel, offLabel) {
    return isOn ? onLabel : offLabel;
  }

  window.Solar3DAccessibility = {
    detectWebGL: detectWebGL,
    watchReducedMotion: watchReducedMotion,
    makeKeyActivatable: makeKeyActivatable,
    toggleStateLabel: toggleStateLabel
  };
})();
