// Thin wrapper around the Supabase JS client. This file's only job is to construct the
// client from window.STEC_SUPABASE_URL / window.STEC_SUPABASE_ANON_KEY (set in index.html)
// and expose it as window.STECSupabase. The anon key is Supabase's public/publishable
// client key — safe here by design. No other secret is referenced anywhere in this file.
//
// Loaded via the Supabase CDN UMD build so no build step / bundler is required, matching
// the rest of this project (a static index.html with no package.json).
(function () {
  function init() {
    var url = window.STEC_SUPABASE_URL;
    var anonKey = window.STEC_SUPABASE_ANON_KEY;
    if (!url || !anonKey || !window.supabase) {
      window.STECSupabase = null;
      window.STECSupabaseConfigured = false;
      return;
    }
    window.STECSupabase = window.supabase.createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'stec-admin-auth' },
    });
    window.STECSupabaseConfigured = true;
  }
  // The CDN <script> for @supabase/supabase-js loads before this file (see index.html head),
  // so window.supabase should already exist; guard anyway in case of load-order issues.
  if (window.supabase) init();
  else window.addEventListener('load', init);
})();
