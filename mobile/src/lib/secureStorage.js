import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { logInfo, logError } from '../utils/logger';

// Supabase keeps the login session (including the long-lived refresh token) in whatever storage it is given.
// AsyncStorage is plain text on disk; this puts it in the Android Keystore-backed secure store instead.
//
// - SecureStore warns above ~2KB per value and a session JSON is bigger, so values are split into chunks.
// - An existing login in the old AsyncStorage is moved over on first read, so nobody is logged out by the update.
// - Login must NEVER depend on the keystore behaving: every secure operation has a time limit, and any failure or
//   stall drops to AsyncStorage for the rest of the run instead of leaving the app stuck on a spinner.
// - Supabase asks for the session before EVERY request, so once read or written it is kept in memory. Without that,
//   one slow keystore read at launch sent the rest of the run's requests signed out ("permission denied").
const CHUNK = 1800;
const LIMIT_MS = 12000;            // some phones take more than 4 s just after start
let secureBroken = false;
const memory = new Map();          // key -> value (null = signed out)
const reading = new Map();         // key -> the one read in progress, shared by everyone who asks meanwhile

const safeKey = (k) => String(k).replace(/[^\w.-]/g, '_');

const withLimit = (promise, what) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`secure storage timed out: ${what}`)), LIMIT_MS)),
]);

const markBroken = (e, what) => {
  if (!secureBroken) logError('lib/secureStorage.js', `falling back to AsyncStorage (${what}): ${e?.message || e}`);
  secureBroken = true;
};

const readSecure = async (key) => {
  const k = safeKey(key);
  const n = await SecureStore.getItemAsync(`${k}.n`);
  if (n == null) return null;
  const count = parseInt(n, 10);
  if (!Number.isFinite(count) || count < 1 || count > 50) return null;
  // all pieces at once: each keystore read is slow on some phones, so one after another added up at every launch
  const parts = await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${k}.${i}`)));
  if (parts.some((p) => p == null)) return null; // incomplete write: treat as signed out rather than hand back a broken session
  return parts.join('');
};

const writeSecure = async (key, value) => {
  const k = safeKey(key);
  const text = String(value);
  const prev = parseInt((await SecureStore.getItemAsync(`${k}.n`)) || '0', 10) || 0;
  const parts = [];
  for (let i = 0; i < text.length; i += CHUNK) parts.push(text.slice(i, i + CHUNK));
  for (let i = 0; i < parts.length; i += 1) await SecureStore.setItemAsync(`${k}.${i}`, parts[i]);
  await SecureStore.setItemAsync(`${k}.n`, String(parts.length));
  for (let i = parts.length; i < Math.min(prev, 50); i += 1) await SecureStore.deleteItemAsync(`${k}.${i}`);
};

const removeSecure = async (key) => {
  const k = safeKey(key);
  const prev = Math.min(parseInt((await SecureStore.getItemAsync(`${k}.n`)) || '0', 10) || 0, 50);
  for (let i = 0; i < prev; i += 1) await SecureStore.deleteItemAsync(`${k}.${i}`);
  await SecureStore.deleteItemAsync(`${k}.n`);
};

// secure store first; an older plain-text login is moved over once and not left behind
const load = async (key) => {
  const v = await readSecure(key);
  if (v != null) return v;
  const legacy = await AsyncStorage.getItem(key);
  if (legacy != null && !memory.has(key)) {   // not if a newer login was saved while we were reading
    await writeSecure(key, legacy);
    await AsyncStorage.removeItem(key);
    logInfo('lib/secureStorage.js', 'migrated existing session to secure storage');
  }
  return legacy;
};

const sharedLoad = (key) => {
  let p = reading.get(key);
  if (!p) {
    // the answer is kept even if it arrives after we stopped waiting; a save or sign-out meanwhile wins
    p = load(key).then((v) => { if (!memory.has(key)) memory.set(key, v); return v; })
      .finally(() => reading.delete(key));
    reading.set(key, p);
  }
  return p;
};

export const secureStorage = {
  async getItem(key) {
    if (memory.has(key)) return memory.get(key);
    if (!secureBroken) {
      try {
        await withLimit(sharedLoad(key), 'read');
        return memory.get(key) ?? null;
      } catch (e) {
        markBroken(e, 'getItem');
      }
    }
    const v = await AsyncStorage.getItem(key);
    if (memory.has(key)) return memory.get(key);   // the slow read, or a save, got there first
    if (v != null) memory.set(key, v);
    return v;
  },
  async setItem(key, value) {
    memory.set(key, String(value));
    if (!secureBroken) {
      try { await withLimit(writeSecure(key, value), 'write'); return; } catch (e) { markBroken(e, 'setItem'); }
    }
    await AsyncStorage.setItem(key, value);
  },
  async removeItem(key) {
    memory.set(key, null);
    if (!secureBroken) {
      try { await withLimit(removeSecure(key), 'remove'); } catch (e) { markBroken(e, 'removeItem'); }
    }
    await AsyncStorage.removeItem(key);
  },
};
