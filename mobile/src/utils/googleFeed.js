import ICAL from 'ical.js';
import { secureStorage } from '../lib/secureStorage';
import { logError } from './logger';
import { getGoogleFeed, setGoogleFeed } from '../api/chat.api';

// Read-only Google Calendar (or any calendar) import through the calendar's private "secret address in iCal format" link.
// The link is a secret. It is saved on the person's own account (owner-only on the server) so phone and desktop show the same calendar,
// and kept in secure storage here too so the calendar still works offline.
const KEY = 'fc_google_ics_url';
const TTL = 10 * 60 * 1000;
let cache = { url: null, at: 0, text: null };

const localUrl = async () => { try { return (await secureStorage.getItem(KEY)) || ''; } catch { return ''; } };
let urlMemo = { at: 0, url: null };
// Account first (so a link added on another device appears here); a phone that only has it locally uploads it once.
export const getFeedUrl = async () => {
  if (urlMemo.url !== null && Date.now() - urlMemo.at < 60000) return urlMemo.url;
  const local = await localUrl();
  let url = local;
  try {
    const server = await getGoogleFeed();
    const synced = (await secureStorage.getItem(KEY + '_synced')) === '1';
    if (server) { url = server; if (server !== local) await secureStorage.setItem(KEY, server); await secureStorage.setItem(KEY + '_synced', '1'); }
    else if (local && !synced) { await setGoogleFeed(local); await secureStorage.setItem(KEY + '_synced', '1'); }   // first time: share this phone's link with the account
    else if (local) { url = ''; await secureStorage.removeItem(KEY); }                                                 // it was removed on another device
  } catch { /* offline or signed out: use what is on this phone */ }
  urlMemo = { at: Date.now(), url };
  return url;
};
export const setFeedUrl = async (url) => {
  cache = { url: null, at: 0, text: null }; urlMemo = { at: 0, url: null };
  if (url) await secureStorage.setItem(KEY, url); else await secureStorage.removeItem(KEY);
  try { await setGoogleFeed(url || ''); await secureStorage.setItem(KEY + '_synced', '1'); } catch (e) { logError('utils/googleFeed.js', e); }
};

export const normaliseFeedUrl = (u) => {
  const t = String(u || '').trim().replace(/^webcal:/i, 'https:');
  if (!/^https:\/\/[^\s]+$/i.test(t)) throw new Error('That does not look like a calendar link. It should start with https:// (or webcal://).');
  return t;
};

const fetchText = async (url, force) => {
  if (!force && cache.url === url && Date.now() - cache.at < TTL && cache.text) return cache.text;
  const res = await fetch(url, { headers: { Accept: 'text/calendar' } });
  if (!res.ok) throw new Error(`Calendar link returned ${res.status}`);
  const text = await res.text();
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error('That link is not a calendar feed.');
  cache = { url, at: Date.now(), text };
  return text;
};

// A date-only value is a calendar day, so it becomes that same day at local midnight on any phone.
const toLocal = (t) => (t.isDate ? new Date(t.year, t.month - 1, t.day) : t.toJSDate());

/** Events (and repeats) of an iCal text that touch [from, to). Pure function: easy to test. */
export const eventsInRange = (icsText, from, to, maxPerEvent = 200) => {
  const out = [];
  const comp = new ICAL.Component(ICAL.parse(icsText));
  for (const vevent of comp.getAllSubcomponents('vevent')) {
    let ev; try { ev = new ICAL.Event(vevent); } catch { continue; }
    if (!ev.startDate) continue;
    const allDay = ev.startDate.isDate;
    const dur = ev.duration ? ev.duration.toSeconds() * 1000 : 0;
    const push = (startT, endT, key) => {
      const a = toLocal(startT);
      let b = endT ? toLocal(endT) : new Date(a.getTime() + dur);
      if (allDay) b = new Date(b.getFullYear(), b.getMonth(), b.getDate() - 1);   // iCal all-day end is the day AFTER the last day
      if (b < a) b = a;
      const endMs = allDay ? new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1).getTime() : b.getTime();
      if (endMs <= from.getTime() || a.getTime() >= to.getTime()) return;
      out.push({ id: `g:${ev.uid}:${key}`, title: ev.summary || '(no title)', notes: ev.description || null, startsAt: a.toISOString(), endsAt: b.toISOString(),
        allDay, scope: 'GOOGLE', canEdit: false, creatorName: 'Google Calendar', location: ev.location || null, isRepeat: ev.isRecurring() });
    };
    if (ev.isRecurring()) {
      const it = ev.iterator(); let n = 0, next;
      while ((next = it.next()) && n < maxPerEvent) {
        n++;
        const d = ev.getOccurrenceDetails(next);
        if (toLocal(d.startDate).getTime() >= to.getTime()) break;
        push(d.startDate, d.endDate, String(next.toUnixTime()));
      }
    } else push(ev.startDate, ev.endDate, '0');
  }
  return out;
};

/** What the Planner calls: events from the saved link in a range. Never throws — a broken link must not break the calendar. */
export const googleEvents = async (from, to, { force } = {}) => {
  try {
    const url = await getFeedUrl();
    if (!url) return { events: [], error: null, linked: false };
    return { events: eventsInRange(await fetchText(url, force), from, to), error: null, linked: true };
  } catch (e) { logError('utils/googleFeed.js', e); return { events: [], error: e.message || 'Could not read the calendar link', linked: true }; }
};
