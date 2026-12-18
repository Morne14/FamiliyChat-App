// Google helpers shared by the `google` and `jarvis` Edge Functions. Plain fetch, no Google SDK.
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET. The refresh token is encrypted with a key derived from the client secret,
// so the database alone can't use it. (Changing the client secret means everyone reconnects once.)

export const SCOPE_GMAIL = "https://www.googleapis.com/auth/gmail.readonly";
export const SCOPE_GMAIL_MODIFY = "https://www.googleapis.com/auth/gmail.modify";   // reply, send, drafts, labels, archive, bin (never permanent delete)
export const SCOPE_CAL = "https://www.googleapis.com/auth/calendar.events";
export const SCOPES = ["openid", "email", SCOPE_GMAIL, SCOPE_GMAIL_MODIFY, SCOPE_CAL];
export const canReadMail = (scopes: string[] = []) => scopes.includes(SCOPE_GMAIL) || scopes.includes(SCOPE_GMAIL_MODIFY);
export const canActMail = (scopes: string[] = []) => scopes.includes(SCOPE_GMAIL_MODIFY);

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
  acct ??= (await db.rpc("google_account", { p_user: userId })).data;
  if (!acct) throw new GoogleExpired("not connected");
  const key = `${userId}:${String(acct.email).toLowerCase()}`;   // one token per connected account
  const c = cache.get(key);
  if (c && c.until > Date.now()) return c.token;
  if (acct.status !== "ok") throw new GoogleExpired("needs reconnecting");
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), refresh_token: await dec(acct.tokenEnc), grant_type: "refresh_token" }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (j.error === "invalid_grant" || j.error === "unauthorized_client") { await db.rpc("google_mark_expired", { p_user: userId, p_email: acct.email }); throw new GoogleExpired("needs reconnecting"); }
    throw new Error(`Google token error ${res.status} ${j.error ?? ""}`);
  }
  cache.set(key, { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 3600) - 120) * 1000 });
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
// "Has this person replied since I asked?": mail FROM them (their address, else their name) that arrived after the ask. No AI involved.
export function waitingQuery(it: { who: string; whoEmail?: string | null; sinceAt: string }): string {
  const since = Math.floor(new Date(it.sinceAt).getTime() / 1000);
  const clean = (s: string) => String(s ?? "").replace(/["\\(){}<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const from = it.whoEmail && /^[^\s@"<>,;(){}]+@[^\s@"<>,;(){}]+$/.test(it.whoEmail) ? `from:${it.whoEmail}` : `from:"${clean(it.who)}"`;
  return `${from} after:${Number.isFinite(since) && since > 0 ? since : 0} -in:sent -in:trash -in:spam`;
}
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

// ---------- Gmail: acting (needs gmail.modify) ----------
const oneLine = (s: unknown, max: number) => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
const utf8b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const encHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${utf8b64(s)}?=`);
// "a@b.com, Name <c@d.com>" → checked list of addresses (no header tricks, at most 10)
export function addressList(v: unknown): string[] {
  const parts = (Array.isArray(v) ? v : String(v ?? "").split(/[,;]/)).map((x) => oneLine(x, 200)).filter(Boolean);
  for (const p of parts) if (!/^[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+$/.test(p) && !/^[^<>]{0,100}<[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+>$/.test(p)) throw new Error(`"${p}" isn't an email address`);
  if (parts.length > 10) throw new Error("At most 10 addresses");
  return parts;
}
// HTML for an email, made safe: no scripts, frames, forms, remote images (trackers), event handlers or javascript: links. Pure: tested.
export function cleanHtml(v: unknown): string {
  let h = String(v ?? "").trim();
  if (!h) return "";
  h = h.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|iframe|object|embed|form|svg|math)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(script|style|iframe|object|embed|form|svg|math|link|meta|base|img|input|button|video|audio|source)\b[^>]*>/gi, "")
    .replace(/\s+on\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src)\s*=\s*("\s*(javascript|data|vbscript):[^"]*"|'\s*(javascript|data|vbscript):[^']*')/gi, "");
  return h.slice(0, 40000);
}
// an email (RFC 2822), base64url for the Gmail API. Plain text, or plain text + HTML (the plain part is the fallback). Pure: tested in test-google-helpers.
export function buildMime(m: { to: string[]; cc?: string[]; subject: string; body: string; html?: string; inReplyTo?: string; references?: string }): string {
  const b64 = (s: string) => (utf8b64(s.replace(/\r?\n/g, "\r\n")).match(/.{1,76}/g) ?? []).join("\r\n");
  const html = cleanHtml(m.html);
  const bnd = "=_fc_" + crypto.randomUUID().replace(/-/g, "");
  const top = html ? `multipart/alternative; boundary="${bnd}"` : "text/plain; charset=UTF-8";
  const lines = [`To: ${m.to.join(", ")}`, ...(m.cc?.length ? [`Cc: ${m.cc.join(", ")}`] : []), `Subject: ${encHeader(oneLine(m.subject, 250))}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${oneLine(m.inReplyTo, 500)}`, `References: ${oneLine(m.references || m.inReplyTo, 2000)}`] : []),
    "MIME-Version: 1.0", `Content-Type: ${top}`, ...(html ? [] : ["Content-Transfer-Encoding: base64"]), "",
    ...(html
      ? [`--${bnd}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(String(m.body ?? "")),
         `--${bnd}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html), `--${bnd}--`]
      : [b64(String(m.body ?? ""))])];
  return utf8b64(lines.join("\r\n")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
// what a reply to this email needs: who to, "Re:" subject, thread and the headers that keep it in the conversation
export async function replyInfo(token: string, id: string) {
  const m = await gget(token, `${GM}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Reply-To&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References`);
  const subj = header(m, "Subject");
  return { threadId: m.threadId as string, to: header(m, "Reply-To") || header(m, "From"), subject: /^re:/i.test(subj) ? subj : `Re: ${subj}`,
    messageId: header(m, "Message-ID"), references: [header(m, "References"), header(m, "Message-ID")].filter(Boolean).join(" ") };
}
// ---------- meeting recap: fixed layout, Jarvis only fills the slots ----------
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const OWNER_TAGS = [["#E6F1FB", "#0C447C"], ["#EEEDFE", "#3C3489"], ["#E1F5EE", "#085041"], ["#FBEAF0", "#72243E"], ["#FAEEDA", "#633806"]];
function dueTag(due: unknown, now: Date): [string, string, string] {
  const t = String(due ?? "").trim();
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return [t || "No date", "#F3F4F6", "#374151"];
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const days = Math.round((+d - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86400000);
  const label = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return days <= 2 ? [label, "#FCEBEB", "#791F1F"] : days <= 7 ? [label, "#FAEEDA", "#633806"] : [label, "#EAF3DE", "#27500A"];
}
const list = (v: unknown, n = 30) => (Array.isArray(v) ? v : []).map((x) => oneLine(x, 300)).filter(Boolean).slice(0, n);
// recap: {title, when, attendees, summary, decisions[], actions[{text, owner, due: YYYY-MM-DD}], questions[], next_meeting, from_name}. Pure: tested.
export function renderRecap(r: any, now = new Date()): { html: string; text: string } {
  const title = oneLine(r?.title, 120) || "Meeting recap", when = oneLine(r?.when, 160), att = oneLine(Array.isArray(r?.attendees) ? r.attendees.join(", ") : r?.attendees, 200);
  const summary = oneLine(r?.summary, 600), decisions = list(r?.decisions), questions = list(r?.questions), next = oneLine(r?.next_meeting, 120) || "Not set", from = oneLine(r?.from_name, 60);
  const actions = (Array.isArray(r?.actions) ? r.actions : []).slice(0, 30).map((a: any) => ({ text: oneLine(a?.text, 300), owner: oneLine(a?.owner, 40) || "Unassigned", due: a?.due })).filter((a: any) => a.text);
  const owners: string[] = []; for (const a of actions) if (!owners.includes(a.owner)) owners.push(a.owner);
  const th = (s: string) => `<div style="font-size:12px;font-weight:bold;color:#1E3A5F;letter-spacing:1px;padding-bottom:6px;">${s}</div>`;
  const sec = (inner: string) => `<tr><td style="padding:16px 24px 8px;font-family:Arial,Helvetica,sans-serif;color:#1F2937;">${inner}</td></tr>`;
  const rows = actions.map((a: any) => {
    const [oc, ot] = OWNER_TAGS[owners.indexOf(a.owner) % OWNER_TAGS.length]; const [dl, db, dt] = dueTag(a.due, now);
    return `<tr><td style="padding:10px;border-bottom:1px solid #E5E7EB;font-size:14px;">${esc(a.text)}</td><td style="padding:10px;border-bottom:1px solid #E5E7EB;"><span style="background:${oc};color:${ot};padding:3px 8px;font-size:12px;font-weight:bold;">${esc(a.owner)}</span></td><td style="padding:10px;border-bottom:1px solid #E5E7EB;"><span style="background:${db};color:${dt};padding:3px 8px;font-size:12px;font-weight:bold;">${esc(dl)}</span></td></tr>`;
  }).join("");
  const html = `<table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:600px;max-width:100%;background:#FFFFFF;font-family:Arial,Helvetica,sans-serif;color:#1F2937;">`
    + `<tr><td style="background:#1E3A5F;padding:20px 24px;"><div style="font-size:12px;color:#B5D4F4;letter-spacing:1px;">MEETING RECAP</div><div style="font-size:22px;font-weight:bold;color:#FFFFFF;padding-top:4px;">${esc(title)}</div>${when || att ? `<div style="font-size:13px;color:#B5D4F4;padding-top:6px;">${esc([when, att && "Attendees: " + att].filter(Boolean).join(" · "))}</div>` : ""}</td></tr>`
    + (summary ? sec(th("SUMMARY") + `<div style="font-size:15px;line-height:22px;">${esc(summary)}</div>`) : "")
    + sec(th("DECISIONS") + (decisions.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:21px;">${decisions.map((d) => `<tr><td width="22" valign="top" style="color:#0F6E56;font-weight:bold;">&#10003;</td><td style="padding-bottom:4px;">${esc(d)}</td></tr>`).join("")}</table>` : `<div style="font-size:14px;">None</div>`))
    + sec(th(`ACTIONS (${actions.length})`) + (actions.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr style="background:#F3F4F6;"><td style="padding:8px 10px;font-weight:bold;font-size:12px;color:#4B5563;">ACTION</td><td width="90" style="padding:8px 10px;font-weight:bold;font-size:12px;color:#4B5563;">OWNER</td><td width="90" style="padding:8px 10px;font-weight:bold;font-size:12px;color:#4B5563;">DUE</td></tr>${rows}</table>` : `<div style="font-size:14px;">None</div>`))
    + sec(th("OPEN QUESTIONS") + (questions.length ? questions.map((q) => `<div style="font-size:14px;line-height:21px;">&bull; ${esc(q)}</div>`).join("") : `<div style="font-size:14px;">None</div>`))
    + `<tr><td style="padding:16px 24px 20px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="background:#F3F4F6;padding:12px 14px;font-size:14px;font-family:Arial,Helvetica,sans-serif;color:#1F2937;"><b>Next meeting:</b> ${esc(next)}</td></tr></table></td></tr>`
    + `<tr><td style="background:#F3F4F6;padding:12px 24px;font-size:12px;color:#6B7280;font-family:Arial,Helvetica,sans-serif;">Reply to this email with any corrections.${from ? " " + esc(from) : ""}</td></tr></table>`;
  const text = [`MEETING RECAP: ${title}`, [when, att && "Attendees: " + att].filter(Boolean).join(" · "), "", summary && `Summary: ${summary}`, "", "Decisions:", ...(decisions.length ? decisions.map((d) => `- ${d}`) : ["- None"]), "",
    `Actions (${actions.length}):`, ...(actions.length ? actions.map((a: any) => `- ${a.text} | ${a.owner} | ${dueTag(a.due, now)[0]}`) : ["- None"]), "", "Open questions:", ...(questions.length ? questions.map((q) => `- ${q}`) : ["- None"]), "", `Next meeting: ${next}`, "", "Reply to this email with any corrections." + (from ? " " + from : "")].filter((x) => x !== undefined && x !== false && x !== null).join("\n");
  return { html, text };
}
// input: {to, cc, subject, body, html, recap, reply_to_id} (to/subject filled from the email when replying). A recap fills the layout and the plain text.
export async function composeMail(token: string, input: any) {
  if (input.recap && typeof input.recap === "object") { const rr = renderRecap(input.recap); input = { ...input, html: rr.html, body: rr.text }; }   // the recap is the source: edits to it always win over any older html/body
  const body = String(input.body ?? "").trim();
  if (!body) throw new Error("The email needs some text");
  if (body.length > 20000) throw new Error("That email is too long");
  const r = input.reply_to_id ? await replyInfo(token, String(input.reply_to_id)) : null;
  const to = addressList(input.to || r?.to);
  if (!to.length) throw new Error("Who is it to?");
  const cc = addressList(input.cc);
  const subject = oneLine(input.subject || r?.subject || "", 250);
  const html = cleanHtml(input.html);
  return { to, cc, subject, body, html: html || undefined, threadId: r?.threadId, raw: buildMime({ to, cc, subject, body, html, inReplyTo: r?.messageId, references: r?.references }) };
}
export async function gmailSend(token: string, input: any) {
  const m = await composeMail(token, input);
  const j = await gget(token, `${GM}/messages/send`, { method: "POST", body: JSON.stringify({ raw: m.raw, ...(m.threadId ? { threadId: m.threadId } : {}) }) });
  return { id: j.id, to: m.to, subject: m.subject };
}
export async function gmailDraft(token: string, input: any) {
  const m = await composeMail(token, input);
  const j = await gget(token, `${GM}/drafts`, { method: "POST", body: JSON.stringify({ message: { raw: m.raw, ...(m.threadId ? { threadId: m.threadId } : {}) } }) });
  return { draftId: j.id, to: m.to, subject: m.subject, open: "https://mail.google.com/mail/#drafts" };
}
const ids = (v: unknown) => {
  const a = (Array.isArray(v) ? v : [v]).map((x) => String(x ?? "").trim()).filter((x) => /^[0-9a-zA-Z_-]{6,64}$/.test(x));
  if (!a.length) throw new Error("Which emails? Give their ids from gmail_search");
  if (a.length > 50) throw new Error("At most 50 emails at a time");
  return [...new Set(a)];
};
async function labelId(token: string, name: string, create: boolean): Promise<string> {
  const n = oneLine(name, 100);
  if (!n) throw new Error("Which label?");
  const j = await gget(token, `${GM}/labels`);
  const hit = (j.labels ?? []).find((l: any) => l.name.toLowerCase() === n.toLowerCase());
  if (hit) return hit.id;
  if (!create) throw new Error(`There's no label called "${n}"`);
  return (await gget(token, `${GM}/labels`, { method: "POST", body: JSON.stringify({ name: n, labelListVisibility: "labelShow", messageListVisibility: "show" }) })).id;
}
// reversible clean-ups only (archive, read/unread, star, labels, back to inbox)
export async function gmailTidy(token: string, input: any) {
  const list = ids(input.ids);
  const act = String(input.action ?? "");
  const map: Record<string, [string[], string[]]> = {
    archive: [[], ["INBOX"]], mark_read: [[], ["UNREAD"]], mark_unread: [["UNREAD"], []], star: [["STARRED"], []],
    unstar: [[], ["STARRED"]], move_to_inbox: [["INBOX"], []],
  };
  let add: string[], remove: string[];
  if (map[act]) [add, remove] = map[act];
  else if (act === "add_label") [add, remove] = [[await labelId(token, input.label, true)], []];
  else if (act === "remove_label") [add, remove] = [[], [await labelId(token, input.label, false)]];
  else throw new Error("action must be archive, mark_read, mark_unread, star, unstar, move_to_inbox, add_label or remove_label");
  await gget(token, `${GM}/messages/batchModify`, { method: "POST", body: JSON.stringify({ ids: list, addLabelIds: add, removeLabelIds: remove }) });
  return { done: act, count: list.length };
}
// Bin (Gmail empties it after 30 days; never a permanent delete)
export async function gmailTrash(token: string, input: any) {
  const list = ids(input.ids);
  for (const id of list) await gget(token, `${GM}/messages/${encodeURIComponent(id)}/trash`, { method: "POST" });
  return { binned: list.length };
}
