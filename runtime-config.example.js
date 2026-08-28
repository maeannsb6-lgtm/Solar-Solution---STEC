// Local-development template for runtime-config.js (which is gitignored and never
// committed — see generate-runtime-config.cjs / .gitignore).
//
// To use: copy this file to runtime-config.js and fill in a real Google Maps browser key for
// local testing, e.g.
//   cp runtime-config.example.js runtime-config.js
// then edit the copy. Or, skip this file entirely and run the generator directly with the
// env var set:
//   STEC_GOOGLE_MAPS_API_KEY=your_key_here node generate-runtime-config.cjs
//
// Leaving the key blank is fine — Client Information falls back to manual address entry with
// no Maps preview; nothing else in the app depends on this key.
window.STEC_GOOGLE_MAPS_API_KEY = "";
