// Pictures for the vision board. Called by the app with the signed-in user's token. Nothing is saved here: the app
// shows the choices, downloads the one picked and uploads it to the user's own boards/<id>/ folder.
//   POST { url }      a web page (Pinterest, Instagram, a holiday site…) or a direct picture link → its pictures
//   POST { search }   "white beach house" → free-to-use photos (Openverse). Parents only.
// Returns { images: [{ url, thumb, title, credit, landing }] }  or  { error }
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class UserError extends Error {}

// only public web addresses (same rule as the recipe importer)
function safeUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(String(raw).trim()); } catch { throw new UserError("That doesn't look like a link"); }
  if (!/^https?:$/.test(u.protocol)) throw new UserError("Only http(s) links work");
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h.includes(":") || /^\d+$/.test(h))
    throw new UserError("That link can't be used");
  return u;
}
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const meta = (html: string, prop: string): string[] => {
  const out: string[] = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const p = tag.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const c = tag.match(/content=["']([^"']*)["']/i)?.[1];
    if (p === prop && c) out.push(decode(c));
  }
  return out;
};

import { assertPublicHost } from "../_shared/netsafe.ts";
async function fetchHead(url: URL): Promise<{ kind: "image" | "html"; text?: string; finalUrl: string }> {
  let cur = url;
  for (let hop = 0; hop < 5; hop++) {
    await assertPublicHost(cur, (m) => new Error(m));
    const res = await fetch(cur, { headers: { "User-Agent": UA, "Accept": "text/html,image/*,*/*;q=0.8", "Accept-Language": "en-CA,en;q=0.9" }, redirect: "manual", signal: AbortSignal.timeout(12000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { cur = safeUrl(new URL(res.headers.get("location")!, cur).toString()); continue; }
    if (!res.ok) throw new UserError(res.status === 403 || res.status === 429 ? "That site doesn't let apps read it. Save the picture to your phone and add it from your photos instead." : `The site answered ${res.status}`);
    if ((res.headers.get("content-type") || "").startsWith("image/")) { await res.body?.cancel(); return { kind: "image", finalUrl: cur.toString() }; }
    const buf = new Uint8Array(await res.arrayBuffer());
    return { kind: "html", text: new TextDecoder().decode(buf.slice(0, 2_000_000)), finalUrl: cur.toString() };
  }
  throw new UserError("Too many redirects");
}

async function fromLink(raw: string) {
  const page = await fetchHead(safeUrl(raw));
  if (page.kind === "image") return [{ url: page.finalUrl, thumb: page.finalUrl, title: "", credit: null, landing: page.finalUrl }];
  const html = page.text!;
  const title = decode((html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || "").trim()).slice(0, 120);
  const cands = [...meta(html, "og:image"), ...meta(html, "og:image:url"), ...meta(html, "twitter:image"), ...meta(html, "twitter:image:src")];
  for (const m of html.matchAll(/<link\b[^>]*rel=["']image_src["'][^>]*>/gi)) { const h = m[0].match(/href=["']([^"']+)["']/i)?.[1]; if (h) cands.push(decode(h)); }
  // the page's own biggest-looking pictures, as a fallback (skip icons / trackers)
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = m[0].match(/\bsrc=["']([^"']+)["']/i)?.[1];
    const w = +(m[0].match(/\bwidth=["']?(\d+)/i)?.[1] || 0);
    if (src && !/^data:|\.svg|sprite|logo|icon|avatar|pixel|1x1/i.test(src) && (w === 0 || w >= 300)) cands.push(decode(src));
    if (cands.length > 24) break;
  }
  const seen = new Set<string>(); const images: any[] = [];
  for (const c of cands) {
    let u: URL; try { u = safeUrl(new URL(c, page.finalUrl).toString()); } catch { continue; }
    if (seen.has(u.toString())) continue; seen.add(u.toString());
    images.push({ url: u.toString(), thumb: u.toString(), title, credit: null, landing: page.finalUrl });
    if (images.length >= 12) break;
  }
  if (!images.length) throw new UserError("Couldn't find a picture on that page. Save one to your phone and add it from your photos.");
  return images;
}

async function search(q: string) {
  const term = q.trim().slice(0, 100);
  if (term.length < 2) throw new UserError("Say what picture you want");
  const res = await fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(term)}&page_size=20&mature=false&category=photograph`,
    { headers: { "User-Agent": "FamilyBoards/1.0", "Accept": "application/json" }, signal: AbortSignal.timeout(15000) });
  if (res.status === 429) throw new UserError("The picture library is busy. Try again in a minute.");
  if (!res.ok) throw new UserError("The picture library didn't answer. Try again.");
  const j = await res.json();
  return (j.results || []).filter((r: any) => r.url && /^https:/.test(r.url)).slice(0, 18).map((r: any) => ({
    url: r.url, thumb: r.thumbnail || r.url, title: String(r.title || "").slice(0, 120), landing: r.foreign_landing_url || null,
    credit: `${r.creator ? "Photo: " + r.creator : "Photo"} · ${String(r.license || "").toUpperCase()}${r.license_version ? " " + r.license_version : ""}`.slice(0, 120),
  }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    if (!u?.user) return json({ error: "Sign in again" }, 401);
    const body = await req.json().catch(() => ({}));
    const wantsSearch = typeof body.search === "string";
    if (!wantsSearch && typeof body.url !== "string") return json({ error: "Nothing to look up" }, 400);
    const { data: why } = await db.rpc("board_photo_check", { p_user: u.user.id, p_search: wantsSearch });
    if (why) return json({ error: why }, 403);
    return json({ images: wantsSearch ? await search(body.search) : await fromLink(body.url) });
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message });
    console.error(e);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
});
