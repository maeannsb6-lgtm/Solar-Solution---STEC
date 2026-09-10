// Solar Digital Twin — read-only scene state adapter.
//
// ==========================================================================================
// HOW DOES THE 3D SYSTEM KNOW THE APP STATE CHANGED? (mandatory deliverable, see Phase 1 spec)
// ==========================================================================================
// index.html's renderVals() — the single method the app's own render framework already calls
// on every re-render (verified: it is the one function building the giant props object the
// `text/x-dc` template consumes; `const s = this.state;` is its first line today) — has ONE
// additive line inserted right after that:
//
//     if (window.SolarDigitalTwin) window.SolarDigitalTwin.notifyRender(s);
//
// window.SolarDigitalTwin.notifyRender (solar3d-bootstrap.js) reads ONLY a small, explicit,
// primitive-valued subset of `s` and builds a brand-new plain object from those primitives —
// it never stores or forwards `s` itself. That subset is:
//
//     activeStep, showAdvanced, showAdmin, assistantOpen, sidebarOpen, mobileCartOpen,
//     previewFormat, view, showDeleteOptionConfirm
//
// Every one of those is a string/boolean/null on the app's own state object (verified against
// the state initializer in index.html) — never an array/object reference — so the snapshot this
// adapter hands to listeners cannot be used to mutate anything back into `this.state`, even by
// accident: primitives are copied by value, not aliased.
//
// This is:
//   - an EXPLICIT call from the UI's own render path (not a patch, not a wrapper, not an
//     override of setState/goToX/any business-logic function — renderVals() already ran this
//     code today; a call was added into it, in source, in the open, once);
//   - a no-op with zero cost when window.SolarDigitalTwin doesn't exist (3D not loaded / failed
//     to load / this file not present) — renderVals() behaves exactly as before;
//   - deduplicated here (see notify() below) so listeners fire only on an ACTUAL change to one
//     of the watched fields, not on every keystroke re-render.
//
// REJECTED ALTERNATIVES (documented per the Phase 1 instruction to justify the mechanism):
//   - setInterval polling of app state — explicitly disallowed by the brief; also wasteful,
//     since renderVals() already fires exactly when something changed.
//   - MutationObserver on a DOM attribute (e.g. data-screen-label) — explicitly discouraged
//     ("unnecessary MutationObserver use"); would also be a step behind the real state change
//     (observes the DOM AFTER React has already painted it) rather than synchronous with it.
//   - Monkey-patching this.setState / goToClient / goToEnergy / etc. — explicitly disallowed
//     ("monkey-patching core business functions"); setState is owned by DCLogic (the framework
//     base class in support.js, a generated/do-not-edit file), so patching it would mean patching
//     inherited framework behavior rather than adding a line to a method this app defines.
//   - A duplicate state store built by watching every individual field — explicitly disallowed
//     ("duplicate state stores"); this adapter holds no state beyond the last notified snapshot,
//     purely so a late subscriber can ask "what's the state right now" between events.
//
// FUTURE SCENES: only the fields above are wired for Phase 1 — enough for step-awareness and
// modal-priority suspension (see solar3d-modal-priority.js), nothing scene-specific. The full
// per-step state-identifier map (client/energy/technical/configuration/financial/recommendation/
// review/generate) was audited and is documented in the Phase 0 report handed back with this
// commit; wiring those fields through the adapter is Scene-implementation work, out of scope
// until Scene 01 is explicitly approved — building that pipe now, unused, would be exactly the
// kind of premature work this phase's brief says not to do.
(function () {
  'use strict';

  var WATCHED_KEYS = [
    'activeStep', 'showAdvanced', 'showAdmin', 'assistantOpen', 'sidebarOpen',
    'mobileCartOpen', 'previewFormat', 'view', 'showDeleteOptionConfirm'
  ];

  var listeners = [];
  var current = null; // null until the first render notifies us

  function snapshotFrom(state) {
    var out = {};
    for (var i = 0; i < WATCHED_KEYS.length; i++) {
      var k = WATCHED_KEYS[i];
      out[k] = state && (state[k] === undefined ? null : state[k]);
    }
    return out;
  }

  function shallowEqual(a, b) {
    if (!a || !b) return a === b;
    for (var i = 0; i < WATCHED_KEYS.length; i++) {
      if (a[WATCHED_KEYS[i]] !== b[WATCHED_KEYS[i]]) return false;
    }
    return true;
  }

  // Called with the app's live `this.state` — reads it synchronously and immediately discards
  // the reference; only ever stores/forwards the derived primitive snapshot.
  function notify(state) {
    var next = snapshotFrom(state);
    if (shallowEqual(current, next)) return;
    current = next;
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](current); } catch (err) { console.warn('[solar-3d] state-adapter listener threw', err); }
    }
  }

  // Subscribe to snapshot changes. Returns an unsubscribe function.
  function onChange(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    if (current) { try { fn(current); } catch (err) { console.warn('[solar-3d] state-adapter listener threw', err); } }
    return function unsubscribe() {
      var idx = listeners.indexOf(fn);
      if (idx !== -1) listeners.splice(idx, 1);
    };
  }

  function getSnapshot() { return current ? snapshotFrom(current) : null; }

  window.Solar3DStateAdapter = { notify: notify, onChange: onChange, getSnapshot: getSnapshot, WATCHED_KEYS: WATCHED_KEYS };
})();
