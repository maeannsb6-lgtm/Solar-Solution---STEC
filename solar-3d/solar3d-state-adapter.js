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
// ==========================================================================================
// SYNC vs. ASYNC BOUNDARY (Phase 1.5 hardening — read this before adding a subscriber)
// ==========================================================================================
// notify(state) itself is 100% synchronous and stays that way: it builds a plain snapshot object
// and compares it against the last one. That part MUST be synchronous — it's cheap, has no
// visual/DOM/WebGL side effects, and doing it inline during renderVals() is exactly what makes
// this adapter correct (it sees the real value, not a stale one from a later tick).
//
// Delivering that snapshot to SUBSCRIBERS is a different matter. Phase 1 originally called
// `listeners[i](current)` synchronously, in the same call stack as notify() — meaning any
// subscriber that touches Three.js/canvas/camera/DOM (e.g. solar3d-modal-priority.js calling
// core.suspend()/resume(), which calls renderer.render()) would run WHILE the app's own
// renderVals()/React render was still on the stack. That's a real risk: a slow or misbehaving
// subscriber could delay the app's own render, and a subscriber that itself triggers a DOM
// mutation during React's render phase is the kind of thing that causes hard-to-diagnose bugs.
//
// Fixed by moving listener delivery behind requestAnimationFrame:
//
//   renderVals() (app render, synchronous)
//     -> notify(state): build snapshot, compare, store as `pending` (synchronous, cheap)
//     -> scheduleFlush(): requestAnimationFrame(flush) IF NOT ALREADY SCHEDULED (coalesces any
//        number of notify() calls between two frames into exactly one flush)
//   -- next animation frame, after the browser is done with the current render/paint cycle --
//     -> flush(): if `pending` differs from the last DELIVERED snapshot, deliver it to every
//        subscriber; otherwise skip (no duplicate notifications for an unchanged value)
//
// requestAnimationFrame was chosen over queueMicrotask because a microtask runs before the
// browser paints — effectively still "during" the same render/paint cycle from the browser's
// point of view — whereas rAF explicitly runs on the next frame, after layout/paint, which is
// the lowest-risk point for a subscriber to safely touch a live WebGL canvas. Falls back to a
// ~1-frame setTimeout only in an environment with no requestAnimationFrame (e.g. this file being
// loaded in a non-browser smoke test) — never falls back to setInterval.
//
// Guarantees this gives every subscriber, by construction:
//   - never invoked synchronously from renderVals()/notify() — always at least one frame later;
//   - never invoked more than once per animation frame, regardless of how many app renders
//     happened in that frame (coalesced);
//   - never invoked with a snapshot equal to the last one it (and every other subscriber) already
//     received (deduplicated at flush time, not just at capture time — a value that changed and
//     changed back before the next frame correctly produces zero deliveries).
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
//     ("duplicate state stores"); this adapter holds no state beyond the last delivered snapshot,
//     purely so a late subscriber can ask "what's the state right now" between events.
//   - queueMicrotask for delivery — considered and rejected: runs before paint, so a subscriber
//     doing WebGL work there is still effectively coupled to the current render cycle's timing;
//     rAF is the more clearly "after the app is done" boundary for this runtime.
//
// FUTURE SCENES: only the fields above are wired for Phase 1 — enough for step-awareness and
// modal-priority suspension (see solar3d-modal-priority.js), nothing scene-specific. The full
// per-step state-identifier map (client/energy/technical/configuration/financial/recommendation/
// review/generate) was audited and is documented in the Phase 0 report handed back with this
// commit; wiring those fields through the adapter is Scene-implementation work, out of scope
// until Scene 01 is explicitly approved — building that pipe now, unused, would be exactly the
// kind of premature work this phase's brief says not to do.
//
// ==========================================================================================
// LOCKED APPLICATION CONSTRAINTS (Phase 0/1.5 audit — binding on every future scene mapping)
// ==========================================================================================
// CONSTRAINT A — no authoritative feasibility state exists.
//   Searched exhaustively: `totalMeasuredRoofArea` (the one real measured-area value in the app)
//   is used only for a completion checklist and a display string — it is never compared against
//   panel count, panel footprint area, or system capacity anywhere in index.html. There is no
//   "panels fit the roof" / "array exceeds measured area" / roof-feasibility boolean or number
//   anywhere in the codebase.
//   -> A future Scene 04 (or any scene) consuming this adapter MUST NOT independently compute or
//      imply a feasibility/overflow judgment (visually or otherwise) from roof-plane and panel-
//      count data. Three.js may only visualize the SUPPLIED panel quantity representatively — it
//      is a renderer of already-decided numbers, never a source of a fit/no-fit decision. If a
//      real feasibility state is ever added to the application, it must be added as actual
//      business logic in index.html first, then exposed through this adapter like any other
//      field — never computed independently inside the 3D layer.
//
// CONSTRAINT B — "warning exists" and "warning acknowledged" are the only two real states.
//   alt.validation.hasWarnings (live-recomputed every render from current config) is the sole
//   authority for whether a warning EXISTS. state.acknowledgedWarningKeys (an array of option
//   keys) is the sole authority for whether it has been ACKNOWLEDGED. There is no third
//   "resolved" state: if hasWarnings recomputes to false because the underlying config changed,
//   the warning simply stops being reported — acknowledgedWarningKeys is never automatically
//   cleared when that happens, so a stale acknowledgement can persist for an option whose warning
//   has since changed to a different one.
//   -> A future scene's visual warning indicator must read ONLY hasWarnings as the trigger for
//      "show a warning affordance at all". acknowledgedWarningKeys may inform a quieter/
//      acknowledged visual treatment of that SAME indicator, but must never be used to hide it —
//      an acknowledged-but-still-hasWarnings=true option is still an ACTIVE warning, not a
//      resolved one, and the 3D layer must never infer resolution on its own from silence,
//      elapsed time, or any other heuristic. This is a business-logic property of the app to
//      observe faithfully, not a gap to "fix" from inside the 3D task.
//
// STRUCTURED SNAPSHOTS (arrays/objects), for future phases: when a future scene needs e.g. roof
// plane data or saved-alternative quantities, extend snapshotFrom() to copy ONLY the specific
// primitive fields Three.js needs out of each array item into new plain objects/arrays — never
// store or forward the app's own array/object references. The same notify -> coalesce -> rAF
// flush -> deliver pipeline below already works unchanged for object/array-shaped snapshots, since
// shallowEqual would need to become a slightly deeper (but still bounded, still non-recursive-into-
// arbitrary-depth) comparison at that point. Not implemented now — Phase 1.5 proves the mechanism
// is sound with primitives; wiring real structured data is Scene-implementation work.
(function () {
  'use strict';

  var WATCHED_KEYS = [
    'activeStep', 'showAdvanced', 'showAdmin', 'assistantOpen', 'sidebarOpen',
    'mobileCartOpen', 'previewFormat', 'view', 'showDeleteOptionConfirm'
  ];

  // Scene 01 (Client Information) needs to know only WHETHER the application's own authoritative
  // location state currently has coordinates — never where, and never computed independently —
  // so it can react to "location confirmed" without geocoding, searching, or inferring anything
  // itself. locationLat/locationLng live on state.customer (a nested object), so they're copied
  // out here as two flat, primitive top-level snapshot fields, exactly as the "STRUCTURED
  // SNAPSHOTS" note above always anticipated — never the customer object reference itself.
  // propertyType (also on state.customer) lets Scene 01 pick a representative massing variant —
  // still never an authoritative building shape, just which generic silhouette to show.
  var WATCHED_CUSTOMER_KEYS = ['locationLat', 'locationLng', 'propertyType'];

  // Scene 02 (Energy Profile Context Card) additions. Every one of these is read directly off the
  // app's own top-level `state` — never computed/derived (that would mean Three.js consuming, or
  // worse re-deriving, business-logic output like dailyKwh/avgBill/recommendation, which the
  // Scene 02 brief explicitly forbids). `bills` is the one array among them; per this file's own
  // "STRUCTURED SNAPSHOTS" note above, it is copied element-by-element into a NEW array of
  // primitive numbers in snapshotFrom() below — never the app's own array reference — and compared
  // by value (see billsEqual) rather than by reference so an unrelated re-render doesn't cause a
  // spurious delivery.
  var WATCHED_ENERGY_KEYS = [
    'rate', 'manualDailyKwh', 'brownoutFrequency', 'netMeteringStatus',
    'utilityProvider', 'otherUtilityProvider'
  ];
  var ALL_SNAPSHOT_KEYS = WATCHED_KEYS.concat(WATCHED_CUSTOMER_KEYS).concat(WATCHED_ENERGY_KEYS);

  var listeners = [];
  var current = null;   // last snapshot actually DELIVERED to subscribers
  var pending = null;   // latest captured snapshot, awaiting the next animation frame
  var flushScheduled = false;

  var raf = (typeof window.requestAnimationFrame === 'function')
    ? function (fn) { return window.requestAnimationFrame(fn); }
    : function (fn) { return setTimeout(fn, 16); }; // non-browser fallback only; never setInterval

  function snapshotFrom(state) {
    var out = {};
    for (var i = 0; i < WATCHED_KEYS.length; i++) {
      var k = WATCHED_KEYS[i];
      out[k] = state && (state[k] === undefined ? null : state[k]);
    }
    var customer = state && state.customer;
    for (var j = 0; j < WATCHED_CUSTOMER_KEYS.length; j++) {
      var ck = WATCHED_CUSTOMER_KEYS[j];
      out[ck] = (customer && customer[ck] !== undefined) ? customer[ck] : null;
    }
    for (var e = 0; e < WATCHED_ENERGY_KEYS.length; e++) {
      var ek = WATCHED_ENERGY_KEYS[e];
      out[ek] = state && (state[ek] === undefined ? null : state[ek]);
    }
    // Fresh array of primitive numbers only — see the WATCHED_ENERGY_KEYS comment above.
    out.bills = (state && Array.isArray(state.bills)) ? state.bills.slice() : [];
    return out;
  }

  function billsEqual(a, b) {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) { if (a[i] !== b[i]) return false; }
    return true;
  }

  function shallowEqual(a, b) {
    if (!a || !b) return a === b;
    for (var i = 0; i < ALL_SNAPSHOT_KEYS.length; i++) {
      if (a[ALL_SNAPSHOT_KEYS[i]] !== b[ALL_SNAPSHOT_KEYS[i]]) return false;
    }
    return billsEqual(a.bills, b.bills);
  }

  function scheduleFlush() {
    if (flushScheduled) return; // coalesce: one flush per frame no matter how many notify() calls
    flushScheduled = true;
    raf(flush);
  }

  function flush() {
    flushScheduled = false;
    var next = pending;
    pending = null;
    if (!next || shallowEqual(current, next)) return; // dedupe: no change since last delivery
    current = next;
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](current); } catch (err) { console.warn('[solar-3d] state-adapter listener threw', err); }
    }
  }

  // Called synchronously from renderVals() with the app's live `this.state`. Reads it, builds a
  // plain snapshot, and returns immediately — no listener runs on this call stack. Safe to call
  // as often as every keystroke; delivery is coalesced to at most once per animation frame.
  function notify(state) {
    pending = snapshotFrom(state);
    scheduleFlush();
  }

  // Subscribe to snapshot changes. Returns an unsubscribe function. The callback is ALWAYS
  // invoked asynchronously (next animation frame at the earliest), including the initial
  // "catch up to current state" call below — a new subscriber never runs synchronously inside
  // whatever call stack it subscribed from either.
  function onChange(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    if (current) {
      pending = pending || current;
      scheduleFlush();
    }
    return function unsubscribe() {
      var idx = listeners.indexOf(fn);
      if (idx !== -1) listeners.splice(idx, 1);
    };
  }

  // Pure read, no side effects either way: the freshest known value (a not-yet-flushed pending
  // snapshot if one exists, else the last delivered one), as a fresh shallow copy so a caller
  // mutating the returned object can never affect this module's internal state.
  function getSnapshot() {
    var src = pending || current;
    return src ? Object.assign({}, src) : null;
  }

  window.Solar3DStateAdapter = {
    notify: notify, onChange: onChange, getSnapshot: getSnapshot,
    WATCHED_KEYS: WATCHED_KEYS, WATCHED_CUSTOMER_KEYS: WATCHED_CUSTOMER_KEYS,
    WATCHED_ENERGY_KEYS: WATCHED_ENERGY_KEYS
  };
})();
