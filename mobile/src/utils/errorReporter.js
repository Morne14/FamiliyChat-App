import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Updates from 'expo-updates';
import { supabase } from '../lib/supabase';
import { navigationRef } from '../navigation/navigationRef';
import { getLogs } from './logger';

// Sends errors to the developer (a protected table, read only by the developer). Automatic for every real error, plus a
// manual "Report" with a note. Anything that looks like a secret or an email address is scrubbed before leaving the phone.
// Reports that can't be sent (offline, signed out) wait in storage and go out next time.
const QUEUE_KEY = 'fc_error_queue';
const MAX_QUEUE = 30;

export const scrub = (s) => String(s == null ? '' : s)
  .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[token]')   // JWTs
  .replace(/\b(sbp_|sk-|sb_secret_|ghp_|AIza)[A-Za-z0-9_-]{8,}/g, '[key]')
  .replace(/(bearer|authorization|apikey|api_key|password|passwd|secret|token)(["'\s:=]+)([^\s"',}]{4,})/gi, '$1$2[hidden]')
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
  .replace(/\b[0-9a-f]{32,}\b/gi, '[hex]')
  .slice(0, 8000);

const NOISE = [/^Warning:/, /VirtualizedLists should never be nested/, /Require cycle:/, /new NativeEventEmitter/, /Sending `onAnimatedValueUpdate`/, /^--- App started ---/, /Network request failed/, /secure storage timed out/, /Unable to resolve host/, /JWT expired/];
export const isNoise = (msg) => NOISE.some((r) => r.test(String(msg).trim()));

const device = () => ({
  os: Platform.OS, osVersion: String(Platform.Version),
  model: Platform.constants?.Model || Platform.constants?.model || null,
  brand: Platform.constants?.Brand || null,
  runtime: Updates.runtimeVersion || null,
  channel: Updates.channel || null,
  embedded: Updates.isEmbeddedLaunch,
});

const currentScreen = () => { try { return navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name : null; } catch { return null; } };

const readQueue = async () => { try { return JSON.parse((await AsyncStorage.getItem(QUEUE_KEY)) || '[]'); } catch { return []; } };
const writeQueue = async (q) => { try { await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE))); } catch {} };

const send = async (report) => {
  const { data, error } = await supabase.rpc('fc_report_error', { p_report: report });
  if (error) throw error;
  return data;
};

let flushing = false;
export const flushQueue = async () => {
  if (flushing) return;
  flushing = true;
  try {
    const q = await readQueue();
    if (!q.length) return;
    const left = [];
    for (const r of q) { try { await send(r); } catch { left.push(r); } }
    await writeQueue(left);
  } finally { flushing = false; }
};

/** Report an error. `auto` = captured by the app (true) or pressed Report by the person (false). Never throws, never logs (no loops). */
export const reportError = async ({ message, stack, kind = 'error', auto = true, note, withLog = true }) => {
  try {
    let log = null;
    if (withLog) {
      const logs = await getLogs();
      log = logs.slice(0, 40).reverse().map((l) => scrub(`${l.ts.slice(11, 19)} ${l.level} ${l.message}`).slice(0, 500));
    }
    const report = {
      source: 'mobile', kind, auto,
      message: scrub(message).slice(0, 2000), stack: stack ? scrub(stack) : null,
      screen: currentScreen(), updateId: Updates.updateId || null,
      appVersion: Updates.createdAt ? `ota ${new Date(Updates.createdAt).toISOString().slice(0, 10)}` : 'embedded',
      device: device(), log, note: note ? scrub(note).slice(0, 1500) : null,
    };
    try { await send(report); return true; }
    catch { await writeQueue([...(await readQueue()), report]); return false; }
  } catch { return false; }
};

/** "Report a problem": the person's comment plus up to 3 screenshots (already shrunk, base64). Throws so the screen can say what went wrong. */
export const sendProblemReport = async ({ note, shots = [], screen = null }) => {
  const logs = await getLogs().catch(() => []);
  const log = logs.slice(0, 40).reverse().map((l) => scrub(`${l.ts.slice(11, 19)} ${l.level} ${l.message}`).slice(0, 500));
  const report = {
    source: 'mobile', kind: 'manual', auto: false, message: 'Problem report',
    screen: screen || currentScreen(), updateId: Updates.updateId || null,
    appVersion: Updates.createdAt ? `ota ${new Date(Updates.createdAt).toISOString().slice(0, 10)}` : 'embedded',
    device: device(), log, note: note ? scrub(note).slice(0, 1500) : null,
  };
  const { data, error } = await supabase.rpc('fc_report_problem', { p_report: report, p_shots: shots });
  if (error) throw error;
  return data;
};
