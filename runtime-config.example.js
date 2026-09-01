// Local-development template for runtime-config.js (which is gitignored and never
// committed — see generate-runtime-config.cjs / .gitignore).
//
// To use: copy this file to runtime-config.js and fill in real values for local testing, e.g.
//   cp runtime-config.example.js runtime-config.js
// then edit the copy. Or, skip this file entirely and run the generator directly with the
// env vars set:
//   STEC_GOOGLE_MAPS_API_KEY=your_key_here STEC_SUPABASE_URL=https://xxx.supabase.co STEC_SUPABASE_ANON_KEY=your_anon_key node generate-runtime-config.cjs
//
// Leaving the Maps key blank is fine — Client Information falls back to manual address entry
// with no Maps preview. Leaving the Supabase values blank is also fine — the app runs in
// local-only mode (localStorage session, no cloud autosave/admin/Solar Assistant) instead of
// failing; see supabase-client.js's isConfigured() check.
window.STEC_GOOGLE_MAPS_API_KEY = "";
window.STEC_SUPABASE_URL = "";
window.STEC_SUPABASE_ANON_KEY = "";
