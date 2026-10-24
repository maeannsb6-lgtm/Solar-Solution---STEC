// Thin loader for the Google Maps JavaScript SDK (Maps + Places + Geocoding), mirroring
// supabase-client.js's role for Supabase: reads its key from a plain global
// (window.STEC_GOOGLE_MAPS_API_KEY, set in index.html — no Vite/build step in this repo, so
// import.meta.env is not available here) and exposes a single load() entry point.
//
// Guarantees the <script> tag is inserted at most once no matter how many times load() is
// called (repeated calls share the same in-flight/resolved promise), and never attempts to
// load with a blank/missing key. Resolves to `false` (never rejects) on a missing key or any
// load failure, so callers can treat "Maps unavailable" as a normal, expected outcome and
// fall back to manual address entry.
(function () {
  var loadPromise = null;
  var authFailed = false;

  // Google calls this global callback when a browser Maps key is rejected
  // (e.g. referrer restrictions, disabled billing, or API not enabled).
  // Script.onload alone is NOT proof of a usable map.
  var previousAuthFailure = window.gm_authFailure;
  window.gm_authFailure = function () {
    authFailed = true;
    window.dispatchEvent(new Event('stec-maps-auth-failure'));
    if (typeof previousAuthFailure === 'function') previousAuthFailure();
  };

  function ready() {
    var maps = window.google && window.google.maps;
    return !authFailed && !!(maps && typeof maps.Map === 'function'
      && typeof maps.Marker === 'function' && typeof maps.Geocoder === 'function'
      && maps.places && typeof maps.places.Autocomplete === 'function');
  }
  function load() {
    if (authFailed) return Promise.resolve(false);
    if (loadPromise) return loadPromise;
    var key = window.STEC_GOOGLE_MAPS_API_KEY;
    if (!key) return (loadPromise = Promise.resolve(false));
    if (ready()) return (loadPromise = Promise.resolve(true));
    loadPromise = new Promise(function (resolve) {
      var settled = false;
      var timeout;
      function finish(ok) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        window.removeEventListener('stec-maps-auth-failure', fail);
        resolve(ok);
      }
      function fail() { finish(false); }
      // loading=async requires the SDK callback; script.onload may run before Map exists.
      window.__stecMapsReady = function () { finish(ready()); };
      window.addEventListener('stec-maps-auth-failure', fail);
      timeout = setTimeout(fail, 12000);
      var existing = document.getElementById('stec-google-maps-sdk');
      if (existing) {
        existing.addEventListener('error', fail, { once: true });
        if (ready()) finish(true);
        return;
      }
      var script = document.createElement('script');
      script.id = 'stec-google-maps-sdk';
      script.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key)
        + '&libraries=places&loading=async&callback=__stecMapsReady';
      script.async = true;
      script.defer = true;
      script.onerror = fail;
      document.head.appendChild(script);
    });
    return loadPromise;
  }

  window.STECMaps = {
    load: load,
    isConfigured: function () { return !!window.STEC_GOOGLE_MAPS_API_KEY; },
    hasAuthFailed: function () { return authFailed; },
  };
})();

// Keep shared client-flow navigation styling in its own small asset while preserving the
// existing single-file calculator template. This only loads presentation behavior; it does not
// change Google Maps behavior, proposal logic, validation, pricing, or step handlers.
(function loadNavigationStandard() {
  if (document.querySelector('script[data-flow-navigation-standard]')) return;
  var script = document.createElement('script');
  script.src = './navigation-standard.js';
  script.async = false;
  script.setAttribute('data-flow-navigation-standard', 'true');
  document.head.appendChild(script);
})();

// Technical Site Inspection roof-age advisory. Kept as a separate presentation-only asset so
// the existing inspection state, validation, calculations and saved-project behavior stay intact.
(function loadRoofAgeAdvisory() {
  if (document.querySelector('script[data-roof-age-advisory]')) return;
  var script = document.createElement('script');
  script.src = './roof-age-advisory.js';
  script.async = false;
  script.setAttribute('data-roof-age-advisory', 'true');
  document.head.appendChild(script);
})();

// System Recommendation presentation cleanup. This hides only the large dark recommendation
// visual identified in the client UI and leaves System Overview and proposal logic untouched.
(function loadRecommendationVisualCleanup() {
  if (document.querySelector('script[data-recommendation-visual-cleanup]')) return;
  var script = document.createElement('script');
  script.src = './recommendation-visual-cleanup.js';
  script.async = false;
  script.setAttribute('data-recommendation-visual-cleanup', 'true');
  document.head.appendChild(script);
})();

// Sidebar-only cleanup requested for the client flow. Proposal Review remains functional in the
// wizard and proposal pipeline; only its visible sidebar navigation item is removed.
(function loadSidebarProposalReviewCleanup() {
  if (document.querySelector('script[data-sidebar-proposal-review-cleanup]')) return;
  var script = document.createElement('script');
  script.src = './sidebar-proposal-review-cleanup.js';
  script.async = false;
  script.setAttribute('data-sidebar-proposal-review-cleanup', 'true');
  document.head.appendChild(script);
})();
