// Solar Digital Twin — modal priority.
//
// Suspends the 3D layer whenever a higher-priority app surface is open, WITHOUT touching the
// app's own modal/drawer logic. This reads the same state the render hook already delivers
// (see solar3d-state-adapter.js's documented mechanism) rather than rewriting or wrapping any
// existing show/hide function.
//
// index.html's own z-index ledger (verified this session): topbar 20, mobile sidebar 39/40,
// advanced/admin drawers 50, assistant FAB+panel 56, a confirmation-style modal 60, proposal
// preview (.pv-shell) 70 — the highest in the app. The 3D root is placed in normal document flow
// with no elevated z-index (see solar3d-bootstrap.js), so by construction it can never cover any
// of those; this module additionally pauses rendering and disables pointer input on the canvas
// while one of them is open, so it also can't steal focus/scroll/clicks from underneath them.
(function () {
  'use strict';

  // Fields read from the SAME `this.state` the render hook already passes through — see
  // solar3d-bootstrap.js's wiring. Listed explicitly so it's auditable which state this module
  // depends on: showAdvanced, showAdmin, assistantOpen, sidebarOpen (mobile drawer),
  // mobileCartOpen, previewFormat / view (proposal preview), showDeleteOptionConfirm.
  function isHighPriorityUiOpen(appState) {
    if (!appState) return false;
    return !!(
      appState.showAdvanced ||
      appState.showAdmin ||
      appState.assistantOpen ||
      appState.sidebarOpen ||
      appState.mobileCartOpen ||
      appState.previewFormat ||
      appState.view === 'proposal' ||
      appState.view === 'comparison' ||
      appState.showDeleteOptionConfirm
    );
  }

  function createModalPriorityGuard(core, canvasEl) {
    var lastOpen = false;
    function apply(appState) {
      var open = isHighPriorityUiOpen(appState);
      if (open === lastOpen) return;
      lastOpen = open;
      if (open) {
        core.suspend();
        if (canvasEl) {
          canvasEl.style.pointerEvents = 'none';
          canvasEl.setAttribute('aria-hidden', 'true');
          canvasEl.tabIndex = -1;
        }
      } else {
        core.resume();
        if (canvasEl) {
          canvasEl.style.pointerEvents = '';
          canvasEl.removeAttribute('aria-hidden');
          canvasEl.removeAttribute('tabindex');
        }
      }
    }
    return { apply: apply, isOpen: function () { return lastOpen; } };
  }

  window.Solar3DModalPriority = { isHighPriorityUiOpen: isHighPriorityUiOpen, create: createModalPriorityGuard };
})();
