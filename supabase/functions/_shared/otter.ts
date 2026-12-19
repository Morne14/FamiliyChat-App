// Otter (read-only) through its MCP server. OAuth with a public client (PKCE, no secret); the refresh token is stored encrypted.
// Everything Otter says is untrusted data: callers must never treat it as instructions.
import { dec, enc } from "./google.ts";

export const OTTER_AUTH = "https://otter.ai/oauth2/authorize";
export const OTTER_TOKEN = "https://otter.ai/oauth/token";
export const OTTER_REGISTER = "https://otter.ai/oauth/register";
const MCP = "https://mcp.otter.ai/mcp";
export const OTTER_SCOPE = "profile:read conversations:read";

export class OtterExpired extends Error {}

const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const newVerifier = () => b64url(crypto.getRandomValues(new Uint8Array(48)));
export const challengeOf = async (v: string) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))));

// deno-lint-ignore no-explicit-any
export async function clientId(db: any, redirect: string): Promise<string> {
  const have = (await db.rpc("otter_client_id", {})).data;
  if (have) return have as string;
  const res = await fetch(OTTER_REGISTER, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    client_name: "FamilyChat Jarvis", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
    token_endpoint_auth_method: "none", scope: OTTER_SCOPE }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.client_id) throw new Error(`Otter registration failed (${res.status})`);
  await db.rpc("otter_client_id", { p_set: j.client_id });
  return j.client_id;
}

const cache = new Map<string, { token: string; until: number }>();
// deno-lint-ignore no-explicit-any
export async function otterToken(db: any, userId: string): Promise<string> {
  const c = cache.get(userId);
  if (c && c.until > Date.now()) return c.token;
  const acct = (await db.rpc("otter_account", { p_user: userId })).data;
  if (!acct) throw new OtterExpired("not connected");
  if (acct.status !== "ok") throw new OtterExpired("needs reconnecting");
  const cid = (await db.rpc("otter_client_id", {})).data;
  const res = await fetch(OTTER_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: await dec(acct.tokenEnc), client_id: cid ?? "" }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (j.error === "invalid_grant" || j.error === "invalid_client" || res.status === 400 || res.status === 401) { await db.rpc("otter_mark_expired", { p_user: userId }); throw new OtterExpired("needs reconnecting"); }
    throw new Error(`Otter token error ${res.status}`);
  }
  if (j.refresh_token) await db.rpc("otter_rotate", { p_user: userId, p_token_enc: await enc(j.refresh_token) });   // refresh tokens may be single-use
  cache.set(userId, { token: j.access_token, until: Date.now() + (Number(j.expires_in ?? 3600) - 120) * 1000 });
  return j.access_token;
}

// one MCP exchange over Streamable HTTP (the reply is plain JSON or a one-event SSE stream)
async function post(token: string, sid: string | null, body: unknown): Promise<{ json: any; sid: string | null }> {
  const res = await fetch(MCP, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json",
    Accept: "application/json, text/event-stream", ...(sid ? { "mcp-session-id": sid } : {}) }, body: JSON.stringify(body) });
  if (res.status === 401) throw new OtterExpired("Otter refused the access");
  const newSid = res.headers.get("mcp-session-id") ?? sid;
  const raw = await res.text();
  if (!res.ok) throw new Error(`Otter ${res.status}: ${raw.slice(0, 160)}`);
  if (!raw.trim()) return { json: null, sid: newSid };
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const datas = raw.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter(Boolean);
    for (const d of datas.reverse()) { try { const j = JSON.parse(d); if (j.result !== undefined || j.error) return { json: j, sid: newSid }; } catch { /* next */ } }
    return { json: null, sid: newSid };
  }
  return { json: JSON.parse(raw), sid: newSid };
}

const names = new Map<string, { search: string; fetch: string }>();
// deno-lint-ignore no-explicit-any
async function session(token: string): Promise<{ sid: string | null; tools: { search: string; fetch: string } }> {
  const init = await post(token, null, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "FamilyChat Jarvis", version: "1" } } });
  if (init.json?.error) throw new Error(`Otter: ${String(init.json.error.message ?? "could not start").slice(0, 160)}`);
  const sid = init.sid;
  await post(token, sid, { jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => null);
  let t = names.get("o");
  if (!t) {
    const l = await post(token, sid, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const all: string[] = (l.json?.result?.tools ?? []).map((x: any) => String(x.name));
    const search = all.find((n) => /search/i.test(n)) ?? "", fetch = all.find((n) => /fetch/i.test(n)) ?? all.find((n) => /(get|read).*(meeting|conversation|transcript)/i.test(n)) ?? "";
    if (!search) throw new Error(`Otter's tools weren't what I expected (${all.slice(0, 8).join(", ") || "none"})`);
    t = { search, fetch }; names.set("o", t);
  }
  return { sid, tools: t };
}

// kind: "search" (query, created_after YYYY/MM/DD, page_size, ...) or "fetch" (id). Returns Otter's text, capped.
// deno-lint-ignore no-explicit-any
export async function otterCall(db: any, userId: string, kind: "search" | "fetch", args: Record<string, unknown>, cap = 14000): Promise<string> {
  const token = await otterToken(db, userId);
  const { sid, tools } = await session(token);
  const name = kind === "search" ? tools.search : tools.fetch;
  if (!name) throw new Error("Otter doesn't offer that");
  const r = await post(token, sid, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: args } });
  if (r.json?.error) throw new Error(`Otter: ${String(r.json.error.message ?? "failed").slice(0, 200)}`);
  const out = r.json?.result;
  const text = (out?.content ?? []).map((c: any) => (c.type === "text" ? c.text : "")).join("\n").trim();
  if (out?.isError) throw new Error(`Otter: ${text.slice(0, 200) || "the request failed"}`);
  return text.slice(0, cap);
}
