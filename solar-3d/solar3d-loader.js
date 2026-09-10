// Solar Digital Twin — Three.js loader.
//
// WHY THIS SHAPE: the app already has an established, working pattern for loading a pinned
// third-party UMD/global build at runtime — see support.js's loadReactUmd()/cdnScriptFor()
// (React 18.3.1, ReactDOM 18.3.1, Babel Standalone 7.29.0, each a pinned unpkg URL + SRI hash,
// injected via document.createElement('script')). This file does the SAME thing for Three.js,
// for consistency with the rest of the app and because there is no bundler/ES-module pipeline
// here to do it any other way (verified: no package.json, no bundler config, every other script
// in this app is a classic script exposing a window global).
//
// VERSION CHOICE: Three.js stopped publishing a global/UMD build (build/three.min.js, the file
// that sets window.THREE) after r149 — from r150 onward the npm package ships ES modules only.
// r149 is therefore the newest release that can be loaded as a plain classic <script> and match
// this app's existing loading strategy without introducing `type="module"`, an import map, or any
// build step. Pinned exactly; never "latest".
//
// FAILURE HANDLING: unlike support.js's loadReactUmd() (whose failure is fatal — React is the
// whole app's rendering engine, so it rethrows and the app does not boot), Three.js here is a
// pure enhancement. A failed/blocked/slow load must never throw an unhandled rejection and must
// never block or delay the rest of the page. Every call site gets a settled promise: resolve with
// `true` on success, resolve (never reject) with `false` on any failure.
(function () {
  'use strict';

  var THREE_URL = 'https://unpkg.com/three@0.149.0/build/three.min.js';
  var THREE_SRI = 'sha384-RRHfJ6w1mTlKUBMYT/hvnRiOzEB/vyRV3DrQOseb6oYfvaZSfdd0byS4bHps0k2R';
  // Verified 2026-09-10: byte-identical download from unpkg.com and cdn.jsdelivr.net, hash
  // computed locally via `openssl dgst -sha384 -binary | openssl base64 -A` against that file.

  var loadingPromise = null;

  function injectScript(src, integrity) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      if (integrity) {
        s.integrity = integrity;
        s.crossOrigin = 'anonymous';
      }
      s.async = false; // preserve load order if ever paired with a future addon script
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('[solar-3d] failed to load ' + src)); };
      document.head.appendChild(s);
    });
  }

  // Resolves true/false. Never rejects, never throws past this function — every caller in the
  // 3D layer can `await ensureThree()` without its own try/catch and still be safe.
  function ensureThree() {
    if (window.THREE) return Promise.resolve(true);
    if (loadingPromise) return loadingPromise;
    loadingPromise = injectScript(THREE_URL, THREE_SRI)
      .then(function () { return !!window.THREE; })
      .catch(function (err) {
        console.warn('[solar-3d] Three.js unavailable — 3D preview disabled, rest of the app is unaffected.', err);
        return false;
      });
    return loadingPromise;
  }

  window.Solar3DLoader = { ensureThree: ensureThree, THREE_URL: THREE_URL, THREE_SRI: THREE_SRI };
})();
