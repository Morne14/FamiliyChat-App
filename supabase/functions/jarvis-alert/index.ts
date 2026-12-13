// One-address alerts into Jarvis (like a Telegram bot token). Deploy with --no-verify-jwt.
//   POST https://<project>.supabase.co/functions/v1/jarvis-alert?token=SECRET     body: {"text": "what happened"}   (or ?text=...)
// The token is checked by the database (stored only as a hash); alerts show up in the owner's Jarvis chat as 🚨.
Deno.serve(async (req) => {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") || req.headers.get("x-alert-token") || "";
  let text = url.searchParams.get("text") || "";
  if (req.method === "POST") {
    const ct = req.headers.get("content-type") || "";
    try {
      if (ct.includes("json")) { const b = await req.json(); text = String(b?.text ?? b?.message ?? text); }
      else { const t = await req.text(); if (t) text = t; }
    } catch { /* keep query text */ }
  }
  if (!token) return new Response("no", { status: 401 });
  if (!text.trim()) return new Response("text is required", { status: 400 });
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/fc_jarvis_alert`, {
    method: "POST",
    headers: { apikey: Deno.env.get("SUPABASE_ANON_KEY")!, "Content-Type": "application/json" },
    body: JSON.stringify({ p_secret: token, p_text: text.slice(0, 2000) }),
  });
  if (!r.ok) {
    const e = await r.text();
    return new Response(/Not allowed/.test(e) ? "no" : /Too many/.test(e) ? "slow down" : "error", { status: /Not allowed/.test(e) ? 401 : /Too many/.test(e) ? 429 : 500 });
  }
  return new Response("sent", { status: 200 });
});
