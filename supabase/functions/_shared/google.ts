// Google helpers shared by the `google` and `jarvis` Edge Functions. Plain fetch, no Google SDK.
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET. The refresh token is encrypted with a key derived from the client secret,
// so the database alone can't use it. (Changing the client secret means everyone reconnects once.)

export const SCOPE_GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
export const SCOPE_CAL = "https://www.googleapis.com/auth/calendar.events";
export const SCOPES = ["openid", "email", SCOPE_GMAIL, SCOPE_CAL];

const env = (k: string) => Deno.env.get(k) ?? "";
export const clientId = () => env("GOOGLE_CLIENT_ID");
export const configured = () => !!(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET"));
export const redirectUri = () => `${env("SUPABASE_URL")}/functions/v1/google/callback`;

// ---------- token encryption (AES-GCM) ----------
let keyP: Promise<CryptoKey> | null = null;
const key = () => keyP ??= crypto.subtle.digest("SHA-256", new TextEncoder().encode("familychat-google-token:" + env("GOOGLE_CLIENT_SECRET")))
  .then((raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]));
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export async function enc(text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(text)));
  return `v1.${b64(iv)}.${b64(ct)}`;
}
export async function dec(s: string): Promise<string> {
  const [v, iv, ct] = s.split(".");
  if (v !== "v1") throw new Error("unknown token format");
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await key(), unb64(ct)));
}

// ---------- access tokens ----------
export class GoogleExpired extends Error {}
const cache = new Map<string, { token: string; until: number }>();
// deno-lint-ignore no-explicit-any
export async function accessToken(db: any, userId: string, acct?: any): Promise<string> {
  const c = cache.get(userId);
  if (c && c.until > Date.now()) return c.token;
  acct ??= (await db.rpc("google_account", { p_user: userId })).data;
  if (!acct) throw new GoogleExpired("not connected");
  if (acct.status !== "ok") throw new GoogleExpired("needs reconnecting");
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), refresh_token: await dec(acct.tokenEnc), grant_type: "refresh_token" }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (j.error === "invalid_grant" || j.error === "unauthorized_client") { await db.rpc("google_mark_expired", { p_user: userId }); throw new GoogleExpired("needs reconnecting"); }
    throw new Error(`Google token error ${res.status} ${j.error ?? ""}`);
  }
  cache.set(userId, { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 3600) - 120) * 1000 });
  return j.access_token;
}

async function gget(token: string, url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google ${res.status}: ${j?.error?.message ?? "request failed"}`);
  return j;
}

// ---------- time zones (Deno runs in UTC) ----------
const parts = (d: Date, tz: string) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit",
  day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
const offMin = (d: Date, tz: string) => { const p = parts(d, tz); return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000) / 60000; };
export function zoned(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  const t = Date.UTC(y, m - 1, d, hh, mm);
  const o1 = offMin(new Date(t), tz); let r = t - o1 * 60000;
  const o2 = offMin(new Date(r), tz); if (o2 !== o1) r = t - o2 * 60000;
  return new Date(r);
}
export const localYMD = (d: Date, tz: string) => { const p = parts(d, tz); return [+p.year, +p.month, +p.day] as const; };
export const fmtLocal = (d: Date, tz: string, withTime = true) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "2-digit", month: "short",
  ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}) }).format(d).replace(",", "");
const fmtTime = (d: Date, tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

// ---------- Gmail (read-only) ----------
const GM = "https://gmail.googleapis.com/gmail/v1/users/me";
export async function gmailList(token: string, q: string, max = 10): Promise<{ id: string; threadId: string }[]> {
  const j = await gget(token, `${GM}/messages?${new URLSearchParams({ q, maxResults: String(Math.min(Math.max(max, 1), 30)) })}`);
  return j.messages ?? [];
}
const header = (m: any, n: string) => (m.payload?.headers ?? []).find((h: any) => h.name.toLowerCase() === n.toLowerCase())?.value ?? "";
export async function gmailMeta(token: string, id: string) {
  const m = await gget(token, `${GM}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
  return { id: m.id, threadId: m.threadId, from: header(m, "From").slice(0, 120), subject: header(m, "Subject").slice(0, 200),
    date: header(m, "Date"), snippet: String(m.snippet ?? "").slice(0, 300), unread: (m.labelIds ?? []).includes("UNREAD") };
}
const b64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
const stripHtml = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
export async function gmailRead(token: string, id: string) {
  const m = await gget(token, `${GM}/messages/${encodeURIComponent(id)}?format=full`);
  let plain = "", html = "";
  const walk = (p: any) => {
    if (!p) return;
    if (p.mimeType === "text/plain" && p.body?.data && !plain) plain = b64url(p.body.data);
    else if (p.mimeType === "text/html" && p.body?.data && !html) html = b64url(p.body.data);
    (p.parts ?? []).forEach(walk);
  };
  walk(m.payload);
  const body = (plain || stripHtml(html) || m.snippet || "").replace(/\r/g, "").slice(0, 6000);
  return { id: m.id, threadId: m.threadId, from: header(m, "From"), to: header(m, "To"), subject: header(m, "Subject"), date: header(m, "Date"), body };
}

// ---------- Google Calendar ----------
const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
export async function calEvents(token: string, from: Date, to: Date, tz: string) {
  const j = await gget(token, `${CAL}?${new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "100" })}`);
  return (j.items ?? []).filter((e: any) => e.status !== "cancelled").map((e: any) => {
    const allDay = !!e.start?.date;
    const start = allDay ? e.start.date : e.start?.dateTime, end = allDay ? e.end?.date : e.end?.dateTime;
    return { title: e.summary ?? "(no title)", allDay, start, end, location: e.location ?? undefined, busy: e.transparency !== "transparent" && !allDay,
      when: allDay ? `${start} (all day)` : `${fmtLocal(new Date(start), tz)}–${fmtTime(new Date(end), tz)}` };
  });
}
export async function calCreate(token: string, input: any, tz: string) {
  const title = String(input.title ?? "").trim().slice(0, 200);
  if (!title) throw new Error("The event needs a title");
  const ev: any = { summary: title, description: input.notes ? String(input.notes).slice(0, 2000) : undefined, location: input.location ? String(input.location).slice(0, 300) : undefined };
  if (input.all_day || /^\d{4}-\d{2}-\d{2}$/.test(String(input.starts_at ?? ""))) {
    const s = String(input.starts_at).slice(0, 10);
    const e = input.ends_at ? String(input.ends_at).slice(0, 10) : s;
    const next = new Date(Date.parse(e + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);   // Google's all-day end is the day after
    ev.start = { date: s }; ev.end = { date: next };
  } else {
    const s = new Date(input.starts_at); if (isNaN(+s)) throw new Error("starts_at is not a valid time");
    const e = input.ends_at ? new Date(input.ends_at) : new Date(+s + 3600000); if (isNaN(+e) || e <= s) throw new Error("ends_at must be after starts_at");
    ev.start = { dateTime: s.toISOString(), timeZone: tz }; ev.end = { dateTime: e.toISOString(), timeZone: tz };
  }
  if (Number.isInteger(input.remind_min) && input.remind_min >= 0) ev.reminders = { useDefault: false, overrides: [{ method: "popup", minutes: Math.min(input.remind_min, 40320) }] };
  const j = await gget(token, CAL, { method: "POST", body: JSON.stringify(ev) });
  return { id: j.id, link: j.htmlLink, title, when: ev.start.date ? `${fmtLocal(new Date(ev.start.date + "T12:00:00Z"), "UTC", false)} (all day)` : fmtLocal(new Date(ev.start.dateTime), tz) };
}

// gaps of at least `minutes` between busy times, inside the waking-hours window of each day (pure: easy to test)
export function freeSlots(busy: { start: Date; end: Date }[], from: Date, to: Date, minutes: number, tz: string, dayStart = "08:00", dayEnd = "21:00", now = new Date()) {
  const [sh, sm] = dayStart.split(":").map(Number), [eh, em] = dayEnd.split(":").map(Number);
  const out: { start: string; end: string; minutes: number; when: string }[] = [];
  const b = busy.filter((x) => x.end > x.start).sort((x, y) => +x.start - +y.start);
  let [y, m, d] = localYMD(from, tz);
  for (let i = 0; i < 15 && out.length < 15; i++) {
    const day = new Date(Date.UTC(y, m - 1, d + i));
    const [yy, mm, dd] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
    let ws = zoned(yy, mm, dd, sh, sm, tz), we = zoned(yy, mm, dd, eh, em, tz);
    if (ws >= to) break;
    if (ws < from) ws = from; if (ws < now) ws = new Date(Math.ceil(+now / 900000) * 900000); if (we > to) we = to;
    let cur = ws;
    for (const x of [...b, { start: we, end: we }]) {
      if (x.end <= cur) continue;
      const gapEnd = x.start < we ? x.start : we;
      if (+gapEnd - +cur >= minutes * 60000) out.push({ start: cur.toISOString(), end: gapEnd.toISOString(), minutes: Math.round((+gapEnd - +cur) / 60000),
        when: `${fmtLocal(cur, tz)}–${fmtTime(gapEnd, tz)}` });
      if (x.end > cur) cur = x.end;
      if (cur >= we) break;
    }
  }
  return out.slice(0, 15);
}
