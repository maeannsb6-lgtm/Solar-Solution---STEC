import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  supabaseUrl && publishableKey && !supabaseUrl.includes('YOUR_PROJECT') && !publishableKey.includes('REPLACE_ME'),
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl!, publishableKey!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;

export const requireSupabase = () => {
  if (!supabase) throw new Error('Supabase is not configured. Add the browser-safe values from .env.example.');
  return supabase;
};
