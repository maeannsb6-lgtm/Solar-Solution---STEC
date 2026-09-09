// Sidebar-only cleanup: hide Proposal Review from the visible client navigation.
// The underlying review route, handlers, proposal generation, pricing, PDFs and saved data remain intact.
(function () {
  var LABEL = 'Proposal Review';
  var scheduled = false;

  function normalize(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function apply() {
    scheduled = false;
    var sidebar = document.querySelector('.app-sidebar');
    if (!sidebar) return;

    var controls = sidebar.querySelectorAll('button, a');
    var removed = false;

    controls.forEach(function (control) {
      var text = normalize(control.textContent);
      if (text.indexOf(LABEL) !== -1) {
        control.style.display = 'none';
        control.setAttribute('aria-hidden', 'true');
        control.setAttribute('tabindex', '-1');
        removed = true;
      }
    });

    // Keep the visible sequence coherent: Generate Proposal becomes step 07 after the hidden item.
    if (removed) {
      controls.forEach(function (control) {
        var text = normalize(control.textContent);
        if (text.indexOf('Generate Proposal') !== -1) {
          var badge = Array.prototype.find.call(control.querySelectorAll('span, div'), function (el) {
            return normalize(el.textContent) === '08';
          });
          if (badge) badge.textContent = '07';
        }
      });
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(apply);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedule, { once: true });
  } else {
    schedule();
  }

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true
  });
})();
