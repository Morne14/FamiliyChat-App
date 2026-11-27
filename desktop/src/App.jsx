import React, { useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { getMe } from './api/user.api';
import Login from './components/Login';
import Chat from './components/Chat';

export default function App() {
  const [session, setSession] = useState(null);
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadProfile = async (s) => {
    if (!s) { setMe(null); return; }
    try {
      const profile = await getMe();
      setMe(profile || { id: s.user.id, email: s.user.email, name: s.user.email });
    } catch {
      setMe({ id: s.user.id, email: s.user.email, name: s.user.email });
    }
  };

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session: s } }) => {
      setSession(s);
      await loadProfile(s);
      setLoading(false);
    });

    // Never await a Supabase call inside this callback (it runs while Supabase holds its auth lock and
    // loadProfile needs that lock -> deadlock). Defer it out of the callback instead.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setTimeout(() => { loadProfile(s); }, 0);
    });
    return () => subscription.unsubscribe();
  }, []);

  if (loading) {
    return <div className="empty" style={{ height: '100%' }}>Loading…</div>;
  }

  if (!session || !me) return <Login />;

  // Signed in but not approved yet (new sign-up) or disabled by a family admin: the server refuses all data
  // requests for such accounts, so say so instead of showing an empty, broken app.
  if (me.isActive === false) {
    return (
      <div className="empty" style={{ height: '100%', gap: 12, padding: 24, textAlign: 'center' }}>
        <div style={{ fontSize: 48 }}>⏳</div>
        <div style={{ fontSize: 20, fontWeight: 600 }}>Waiting for approval</div>
        <div style={{ maxWidth: 380, color: 'var(--text-dim)' }}>
          Your account isn’t active yet. A family admin needs to approve it before you can chat.
        </div>
        <button className="info-btn" onClick={() => loadProfile(session)}>Check again</button>
        <button className="info-link" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </div>
    );
  }

  return <Chat me={me} onMeChange={(p) => p && setMe((m) => ({ ...m, ...p }))} onSignOut={() => supabase.auth.signOut()} />;
}
