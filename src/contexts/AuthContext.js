import React, { createContext, useContext, useEffect, useState } from 'react';
import * as Notifications from 'expo-notifications';
import { supabase } from '../lib/supabase';
import { updatePushToken } from '../api/user.api';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Check current session on mount
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        fetchProfile(session.user.id, session.user.email);
      } else {
        setLoading(false);
      }
    });

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_IN' && session) {
        await fetchProfile(session.user.id, session.user.email);
        registerPushToken();
      } else if (event === 'SIGNED_OUT') {
        setUser(null);
      } else if (event === 'TOKEN_REFRESHED') {
        // Session refreshed — nothing extra needed
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const fetchProfile = async (id, email) => {
    try {
      const { data, error } = await supabase.rpc('fc_get_me');
      if (error || !data) {
        // Profile might not exist yet (trigger hasn't fired) — use minimal info
        setUser({ id, email, name: email?.split('@')[0] || 'User' });
      } else {
        setUser(data);
      }
    } catch {
      setUser({ id, email, name: email?.split('@')[0] || 'User' });
    } finally {
      setLoading(false);
    }
  };

  const registerPushToken = async () => {
    try {
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') return;
      const { data: token } = await Notifications.getExpoPushTokenAsync();
      await updatePushToken(token);
    } catch {}
  };

  const login = async (credentials) => {
    const { data, error } = await supabase.auth.signInWithPassword(credentials);
    if (error) throw error;
    // onAuthStateChange will call fetchProfile
    return data.user;
  };

  const register = async ({ name, email, password, avatar }) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name } },
    });
    if (error) throw error;
    // Wait a moment for the trigger to create the profile
    await new Promise((r) => setTimeout(r, 800));
    return data.user;
  };

  const logout = async () => {
    await supabase.auth.signOut();
    setUser(null);
  };

  const updateUser = async (updated) => {
    setUser((prev) => ({ ...prev, ...updated }));
    // Persist changes to DB if name/about/avatar changed
    if (updated.name !== undefined || updated.about !== undefined) {
      try {
        await supabase.rpc('fc_update_profile', {
          p_name: updated.name ?? user?.name,
          p_about: updated.about ?? user?.about,
          p_avatar: null,
        });
      } catch {}
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
