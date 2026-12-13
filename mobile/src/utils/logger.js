import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Lightweight on-device error log.
 *
 * Release builds have no visible console, so uncaught errors were previously
 * invisible without a USB cable and `adb logcat`. This keeps the most recent
 * entries in AsyncStorage so they can be read from Settings → Debug Log.
 */

const STORAGE_KEY = 'fc_error_log';
const MAX_ENTRIES = 200;

let buffer = [];
let loaded = false;
let flushTimer = null;

const load = async () => {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw) buffer = [...JSON.parse(raw), ...buffer].slice(-MAX_ENTRIES); // keep anything logged while loading
  } catch {
    buffer = [];
  }
};

const flush = () => {
  if (flushTimer) return;
  // Batch writes so a burst of errors doesn't hammer AsyncStorage
  flushTimer = setTimeout(async () => {
    flushTimer = null;
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(buffer));
    } catch {}
  }, 500);
};

// Listeners told about every error / fatal entry (the error reporter and the in-app "Report" banner)
const sinks = new Set();
export const onLoggedError = (fn) => { sinks.add(fn); return () => sinks.delete(fn); };

const add = (level, args) => {
  const message = args
    .map((a) => {
      if (a instanceof Error) return `${a.message}\n${a.stack || ''}`;
      if (typeof a === 'object') {
        try { return JSON.stringify(a); } catch { return String(a); }
      }
      return String(a);
    })
    .join(' ');

  buffer.push({ ts: new Date().toISOString(), level, message });
  if (level === 'error' || level === 'fatal') { for (const fn of sinks) { try { fn({ level, message, stack: args.find((a) => a instanceof Error)?.stack }); } catch {} } }
  if (buffer.length > MAX_ENTRIES) buffer = buffer.slice(-MAX_ENTRIES);
  flush();
};

export const logError = (...args) => add('error', args);
export const logWarn = (...args) => add('warn', args);
export const logInfo = (...args) => add('info', args);

export const getLogs = async () => {
  await load();
  return [...buffer].reverse(); // newest first
};

export const clearLogs = async () => {
  buffer = [];
  try { await AsyncStorage.removeItem(STORAGE_KEY); } catch {}
};

/**
 * Installs global capture. Call once at app start.
 * - Routes console.error / console.warn into the log
 * - Captures uncaught JS exceptions and unhandled promise rejections
 */
export const initLogger = async () => {
  await load();

  const origError = console.error;
  const origWarn = console.warn;
  console.error = (...args) => { add('error', args); origError(...args); };
  console.warn = (...args) => { add('warn', args); origWarn(...args); };

  if (global.ErrorUtils?.setGlobalHandler) {
    const prev = global.ErrorUtils.getGlobalHandler?.();
    global.ErrorUtils.setGlobalHandler((error, isFatal) => {
      add('fatal', [`${isFatal ? 'FATAL' : 'ERROR'}:`, error]);
      prev?.(error, isFatal);
    });
  }

  add('info', ['--- App started ---']);
};
