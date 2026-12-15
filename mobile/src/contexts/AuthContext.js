import { logError } from '../utils/logger';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import * as Linking from 'expo-linking';
import * as Notifications from 'expo-notifications';
import { supabase } from '../lib/supabase';
import { updatePushToken, updateProfile } from '../api/user.api';
import { useChatStore, hydrateConversations } from '../store';

const AuthContext = createContext(null);

// Last known profile, so the app can open straight away instead of waiting on two network round trips
// (session refresh + profile fetch). It is re-checked in the background; no secrets in it.
const ME_KEY = 'fc_cached_me_v1';
const saveMe = (u) => { AsyncStorage.setItem(ME_KEY, JSON.stringify(u)).catch(() => {}); };
const dropMe = () => { AsyncStorage.removeItem(ME_KEY).catch(() => {}); };

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isResettingPassword, setIsResettingPassword] = useState(false);

  // Parse a Supabase deep-link URL and hand the recovery tokens back to the SDK.
  // Supabase then fires PASSWORD_RECOVERY in onAuthStateChange.
  const handleDeepLink = useCallback(async (url) => {
    if (!url) return;
    // Tokens live in the hash fragment: familychat://reset-password#access_token=...&type=recovery
    const hashPart = url.split('#')[1];
    if (!hashPart) return;
    const params = {};
    hashPart.split('&').forEach((pair) => {
      const idx = pair.indexOf('=');
      if (idx > -1) {
        params[pair.slice(0, idx)] = decodeURIComponent(pair.slice(idx + 1));
      }
    });
    if (params.type === 'recovery' && params.access_token) {
      await supabase.auth.setSession({
        access_token: params.access_token,
        refresh_token: params.refresh_token || '',
      });
      // setSession triggers PASSWORD_RECOVERY → handled in onAuthStateChange below
    }
  }, []);

  useEffect(() => {
    // App was launched cold via the deep link
    Linking.getInitialURL().then((url) => { if (url) handleDeepLink(url); });

    // App was already running and received a deep link
    const linkSub = Linking.addEventListener('url', ({ url }) => handleDeepLink(url));

    // Open instantly from the cached profile; the real session check below confirms or corrects it
    let gotSession = false;
    hydrateConversations();
    AsyncStorage.getItem(ME_KEY).then((raw) => {
      if (gotSession || !raw) return;
      try { const u = JSON.parse(raw); if (u?.id) { setUser(u); setLoading(false); } } catch { /* ignore a bad cache */ }
    }).catch(() => {});

    // Check existing session on mount
    supabase.auth.getSession().then(({ data: { session } }) => {
      gotSession = true;
      if (session) {
        fetchProfile(session.user.id, session.user.email);
        registerPushToken();
      } else {
        setUser(null); dropMe();
        setLoading(false);
      }
    });

    // Auth state listener
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        // A valid recovery session is now active — show the reset screen
        setIsResettingPassword(true);
        setLoading(false);
      } else if (event === 'SIGNED_IN' && session) {
        // Never await a Supabase call inside this callback: it runs while Supabase holds its internal auth lock,
        // and fetchProfile() needs that same lock -> permanent deadlock (an endless spinner on launch whenever the
        // stored session loaded slowly enough for this to fire during startup). Defer it out of the callback.
        setTimeout(() => {
          fetchProfile(session.user.id, session.user.email);
          registerPushToken();
        }, 0);
      } else if (event === 'SIGNED_OUT') {
        setUser(null); dropMe();
      }
    });

    return () => {
      subscription.unsubscribe();
      linkSub.remove();
    };
  }, [handleDeepLink]);

  const fetchProfile = async (id, email) => {
    try {
      const { data, error } = await supabase.rpc('fc_get_me');
      if (error || !data) {
        setUser((prev) => (prev?.id === id ? prev : { id, email, name: email?.split('@')[0] || 'User' }));
      } else {
        setUser(data); saveMe(data);
      }
    } catch {
      setUser((prev) => (prev?.id === id ? prev : { id, email, name: email?.split('@')[0] || 'User' }));
    } finally {
      setLoading(false);
    }
  };

  const registerPushToken = async () => {
    try {
      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== 'granted') {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }
      if (finalStatus !== 'granted') {
        console.log('[Push] Permission denied:', finalStatus);
        return;
      }

      const tokenData = await Notifications.getExpoPushTokenAsync({
        projectId: '61629900-412b-418b-a22f-482f9be8cda2',
      });
      const token = tokenData.data;
      await updatePushToken(token);
      console.log('[Push] Token saved to DB');
    } catch (err) {
      // Push registration is background setup, not a user action — failing
      // silently (like every other best-effort call in this file) is correct.
      // A raw Alert here used to interrupt login with a technical error message.
      logError('contexts/AuthContext.js:registerPushToken', err);
    }
  };

  const login = async (credentials) => {
    const { data, error } = await supabase.auth.signInWithPassword(credentials);
    if (error) throw error;
    return data.user;
  };

  const register = async ({ name, email, password, avatar }) => {
    const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name } },
    });
    if (signUpError) throw signUpError;

    // The chosen photo used to be collected by the form and then silently dropped.
    const saveAvatar = async () => {
      if (!avatar?.uri) return;
      try { await updateProfile({ name, about: null, avatar }); } catch (e) { logError('contexts/AuthContext.js:register-avatar', e); }
    };

    if (signUpData.session) {
      await new Promise((r) => setTimeout(r, 800));
      await saveAvatar();
      await fetchProfile(signUpData.user.id, signUpData.user.email);
      return { needsConfirmation: false };
    }

    const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (!signInError && signInData.session) {
      await new Promise((r) => setTimeout(r, 800));
      await saveAvatar();
      await fetchProfile(signInData.user.id, signInData.user.email);
      return { needsConfirmation: false };
    }

    return { needsConfirmation: true };
  };

  // Logging out used to only drop the session: the push token stayed on the account (so a logged-out phone
  // kept receiving message previews) and the previous account's chats stayed in memory for the next login.
  const logout = async () => {
    try { await updatePushToken(null); } catch (e) { logError('contexts/AuthContext.js:logout-token', e); }
    await supabase.auth.signOut();
    useChatStore.getState().resetAll();
    setUser(null); dropMe();
  };

  // For the "waiting for approval" screen: re-read the profile to see whether an admin has approved us.
  const refreshProfile = async () => {
    const { data } = await supabase.auth.getSession();
    if (data.session) await fetchProfile(data.session.user.id, data.session.user.email);
  };

  // Called by ResetPasswordScreen after a successful reset — clears the recovery state
  const clearPasswordReset = async () => {
    setIsResettingPassword(false);
    await supabase.auth.signOut();
    setUser(null);
  };

  const updateUser = async (updated) => {
    setUser((prev) => ({ ...prev, ...updated }));
    if (updated.name !== undefined || updated.about !== undefined) {
      try {
        await supabase.rpc('fc_update_profile', {
          p_name: updated.name ?? user?.name,
          p_about: updated.about ?? user?.about,
          p_avatar: null,
        });
      } catch (e) { logError('contexts/AuthContext.js', e); }
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refreshProfile, updateUser, isResettingPassword, clearPasswordReset }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
