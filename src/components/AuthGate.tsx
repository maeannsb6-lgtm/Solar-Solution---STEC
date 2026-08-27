import { useEffect, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export interface AuthContextValue {
  user: User | null;
  role: 'client' | 'engineer' | 'admin';
  isDemo: boolean;
}

export function AuthGate({ children }: { children: (context: AuthContextValue) => ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<AuthContextValue['role']>('client');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    void client.auth.getUser().then(async ({ data }) => {
      setUser(data.user ?? null);
      if (data.user) {
        const { data: profile } = await client.from('profiles').select('role').eq('id', data.user.id).single();
        if (profile?.role) setRole(profile.role);
      }
      setLoading(false);
    });
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      setLoading(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (!isSupabaseConfigured) return <>{children({ user: null, role: 'client', isDemo: true })}</>;
  if (loading) return <main className="center-screen"><div className="loader" /><p>Securing your project…</p></main>;
  if (user) return <>{children({ user, role, isDemo: false })}</>;

  const sendMagicLink = async () => {
    setMessage('Sending secure sign-in link…');
    const { error } = await supabase!.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } });
    setMessage(error ? error.message : 'Check your email for the secure sign-in link.');
  };

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <div className="brand-mark">S</div>
        <p className="eyebrow">STEC SOLAR STUDIO</p>
        <h1>Plan your solar project with confidence.</h1>
        <p>Sign in to save your assessment, upload bills securely, and generate a project-specific proposal.</p>
        <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" /></label>
        <button className="primary-button" disabled={!email.includes('@')} onClick={() => void sendMagicLink()}>Send secure sign-in link</button>
        {message && <p className="form-message">{message}</p>}
      </section>
    </main>
  );
}
