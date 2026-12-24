// Recipe import for the family cookbook. Called by the app with the signed-in user's token.
//   POST { url }                     web page, Pinterest pin or Instagram post
//   POST { imagePath }               a photo the app already uploaded to familychat-media (recipes/<uid>/…)
//   POST { text, url? }              pasted text (e.g. an Instagram caption)
//   POST { filePath }                a PDF, Word (.docx) or text file uploaded to recipes/<uid>/… (deleted once read)
// Returns a DRAFT recipe (nothing is saved here): the app shows it for checking, then calls fc_recipe_save.
//   { recipe: {...}, warnings: [], via: 'page-data' | 'claude' }   or   { error, needsText?: true }
// Web pages with built-in schema.org Recipe data are read without AI (free, exact). Everything else uses Claude,
// counted against Jarvis's monthly budget (familychat.recipe_import_check / recipe_import_log).
import Anthropic from "npm:@anthropic-ai/sdk@0.71.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { unzipSync } from "npm:fflate@0.8.2";
import { docxText, plainText } from "../_shared/doctext.ts";

const FAST = "claude-haiku-5-5";
const SMART = "claude-sonnet-5-5";          // photos and handwriting
const PRICE: Record<string, [number, number]> = { [FAST]: [0.10, 0.50], [SMART]: [2, 10] };
const BUCKET = "familychat-media";
const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const claude = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY")! });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Ing = { qty: number | null; unit: string | null; item: string; note: string | null; section: string | null };
type Step = { text: string; timerSec: number | null; ingredientRefs: number[] };
type Draft = { title: string; description: string | null; servings: number | null; prepMin: number | null; cookMin: number | null;
  ingredients: Ing[]; steps: Step[]; tags: string[]; photoUrl: string | null; originalPhotoUrl: string | null; sourceUrl: string | null; sourceKind: string };

// ---------- safety: only fetch public web addresses ----------
function safeUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new UserError("That doesn't look like a link"); }
  if (!/^https?:$/.test(u.protocol)) throw new UserError("Only http(s) links can be imported");
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h.includes(":") || /^\d+$/.test(h))
    throw new UserError("That link can't be imported");
  return u;
}
import { assertPublicHost } from "../_shared/netsafe.ts";
class UserError extends Error { needsText = false; constructor(m: string, needsText = false) { super(m); this.needsText = needsText; } }

async function get(url: URL, ua = UA, maxBytes = 3_000_000): Promise<{ text: string; finalUrl: string }> {
  let cur = url;
  for (let hop = 0; hop < 5; hop++) {             // follow redirects ourselves so every hop is checked
    await assertPublicHost(cur, (m) => new UserError(m));
    const res = await fetch(cur, { headers: { "User-Agent": ua, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-CA,en;q=0.9" },
      redirect: "manual", signal: AbortSignal.timeout(12000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { cur = safeUrl(new URL(res.headers.get("location")!, cur).toString()); continue; }
    if (!res.ok) throw new UserError(res.status === 403 || res.status === 429 ? "That site blocks apps from reading it. Copy the recipe text and paste it here, or screenshot it and add it as a photo." : `The site answered ${res.status}`, true);
    const buf = new Uint8Array(await res.arrayBuffer());
    return { text: new TextDecoder().decode(buf.slice(0, maxBytes)), finalUrl: cur.toString() };
  }
  throw new UserError("Too many redirects");
}

// ---------- 1) recipe data built into the page (schema.org/Recipe) ----------
function findRecipeLd(html: string): any | null {
  const blocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const isRecipe = (o: any) => o && (o["@type"] === "Recipe" || (Array.isArray(o["@type"]) && o["@type"].includes("Recipe")));
  const walk = (o: any): any => {
    if (!o || typeof o !== "object") return null;
    if (isRecipe(o)) return o;
    for (const v of Array.isArray(o) ? o : [o["@graph"], o.mainEntity, ...(Array.isArray(o) ? o : [])]) { const r = walk(v); if (r) return r; }
    return null;
  };
  for (const b of blocks) { try { const r = walk(JSON.parse(b.trim())); if (r) return r; } catch { /* broken block */ } }
  return null;
}
const meta = (html: string, prop: string) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']`, "i"))
    || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`, "i"));
  return m ? decodeEntities(m[1]) : null;
};
const decodeEntities = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const stripTags = (s: string) => decodeEntities(String(s ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const isoMin = (d: unknown) => { const m = String(d ?? "").match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i); if (!m || !m[0] || m[0] === "P") return null;
  const v = (+(m[1] || 0)) * 1440 + (+(m[2] || 0)) * 60 + (+(m[3] || 0)); return v > 0 ? v : null; };

// "1 1/2 cups flour, sifted" → { qty: 1.5, unit: 'cups', item: 'flour', note: 'sifted' }
const FRAC: Record<string, number> = { "½": .5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": .25, "¾": .75, "⅛": .125, "⅜": .375, "⅝": .625, "⅞": .875, "⅕": .2 };
const UNITS = "cups?|c\\.|tablespoons?|tbsps?|tbs|tbsp\\.|T|teaspoons?|tsps?|tsp\\.|t|grams?|g|kilograms?|kgs?|kg|ml|millilit(?:er|re)s?|l|lit(?:er|re)s?|oz|ounces?|lbs?|pounds?|pinch(?:es)?|dash(?:es)?|cloves?|cans?|tins?|packets?|packages?|pkg|sticks?|slices?|bunch(?:es)?|handfuls?|sprigs?|stalks?|heads?|pieces?|large|medium|small";
export function parseIngredient(raw: string, section: string | null = null): Ing {
  let s = stripTags(raw).replace(/[½⅓⅔¼¾⅛⅜⅝⅞⅕]/g, (f) => ` ${FRAC[f]} `).replace(/\s+/g, " ").trim();
  let qty: number | null = null;
  const num = s.match(/^(\d+(?:[.,]\d+)?)(?:\s+(\d+)\/(\d+)|\s+(0?\.\d+)|\/(\d+))?(?:\s*(?:-|–|to)\s*\d+(?:[.,]\d+)?)?\s*/);
  if (num) {
    const a = parseFloat(num[1].replace(",", "."));
    qty = num[2] ? a + +num[2] / +num[3] : num[4] ? a + parseFloat(num[4]) : num[5] ? a / +num[5] : a;
    s = s.slice(num[0].length);
  }
  let unit: string | null = null;
  const um = s.match(new RegExp(`^(${UNITS})(?=\\s|$|\\.)\\.?\\s*(?:of\\s+)?`, "i"));
  if (um && qty !== null) { unit = um[1].replace(/\.$/, ""); s = s.slice(um[0].length); }
  let note: string | null = null;
  const nm = s.match(/^(.*?)(?:,\s*|\s+\()(.+?)\)?$/);
  if (nm && nm[1].length > 1) { s = nm[1]; note = nm[2]; }
  return { qty: qty && isFinite(qty) && qty > 0 ? Math.round(qty * 1000) / 1000 : null, unit, item: s.trim() || stripTags(raw), note, section };
}

// which ingredients does a step mention? (word match on the main noun)
function linkSteps(ing: Ing[], steps: { text: string; timerSec: number | null }[]): Step[] {
  const keys = ing.map((i) => i.item.toLowerCase().replace(/\(.*?\)/g, "").split(/[\s,]+/).filter((w) => w.length > 2 && !/^(fresh|large|small|medium|chopped|diced|minced|sliced|ground|whole|dried|of|and|the|for)$/.test(w)));
  return steps.map((st) => {
    const t = st.text.toLowerCase();
    const refs = keys.flatMap((k, idx) => (k.length && k.some((w) => new RegExp(`\\b${w.replace(/(es|s)$/, "")}`, "i").test(t)) ? [idx] : []));
    return { ...st, ingredientRefs: refs };
  });
}
// "bake for 25 minutes", "simmer 1 hour", "rest 30-40 min" → seconds (first time mentioned; ranges take the low end)
export function timerFrom(text: string): number | null {
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(?:(?:-|–|to)\s*\d+(?:[.,]\d+)?\s*)?(hours?|hrs?|h\b|minutes?|mins?|m\b|seconds?|secs?)/i);
  if (!m) return null;
  const v = parseFloat(m[1].replace(",", ".")); const u = m[2].toLowerCase();
  const sec = u.startsWith("h") ? v * 3600 : u.startsWith("s") ? v : v * 60;
  return sec >= 5 && sec <= 86400 ? Math.round(sec) : null;
}

function fromLd(r: any, sourceUrl: string, kind: string): Draft {
  const ingredients = (Array.isArray(r.recipeIngredient) ? r.recipeIngredient : r.ingredients || []).map((x: string) => parseIngredient(String(x)));
  const steps: { text: string; timerSec: number | null }[] = [];
  const addStep = (x: any) => {
    if (!x) return;
    if (typeof x === "string") { stripTags(x).split(/\n+/).map((s) => s.trim()).filter(Boolean).forEach((s) => steps.push({ text: s, timerSec: timerFrom(s) })); return; }
    if (Array.isArray(x)) return x.forEach(addStep);
    if (x["@type"] === "HowToSection" || x.itemListElement) return addStep(x.itemListElement);
    const t = stripTags(x.text || x.name || ""); if (t) steps.push({ text: t, timerSec: timerFrom(t) });
  };
  addStep(r.recipeInstructions);
  const img = Array.isArray(r.image) ? r.image[0] : r.image; const imgUrl = typeof img === "string" ? img : img?.url;
  const yieldN = parseFloat(String(Array.isArray(r.recipeYield) ? r.recipeYield[0] : r.recipeYield ?? "").match(/\d+(?:\.\d+)?/)?.[0] ?? "");
  const kw = [r.recipeCategory, r.recipeCuisine, r.keywords].flat().filter(Boolean).flatMap((k: string) => String(k).split(",")).map((k) => k.trim().toLowerCase()).filter((k) => k && k.length <= 30);
  return {
    title: stripTags(r.name || "").slice(0, 160) || "Untitled recipe", description: stripTags(r.description || "").slice(0, 600) || null,
    servings: isFinite(yieldN) && yieldN > 0 ? yieldN : null, prepMin: isoMin(r.prepTime), cookMin: isoMin(r.cookTime) ?? (isoMin(r.totalTime) && !isoMin(r.prepTime) ? isoMin(r.totalTime) : null),
    ingredients, steps: linkSteps(ingredients, steps), tags: [...new Set(kw)].slice(0, 6),
    photoUrl: imgUrl || null, originalPhotoUrl: null, sourceUrl, sourceKind: kind,
  };
}

// ---------- 2) Claude reads text or a photo ----------
const RECIPE_TOOL = {
  name: "save_recipe",
  description: "Return the recipe in structured form.",
  input_schema: {
    type: "object", required: ["title", "ingredients", "steps"],
    properties: {
      title: { type: "string" }, description: { type: "string" },
      servings: { type: "number" }, prepMin: { type: "integer" }, cookMin: { type: "integer" },
      ingredients: { type: "array", items: { type: "object", required: ["item"], properties: {
        qty: { type: "number", description: "decimal amount, e.g. 1.5 for 1 1/2; omit if none" }, unit: { type: "string" },
        item: { type: "string" }, note: { type: "string", description: "e.g. chopped, room temperature" }, section: { type: "string", description: "e.g. For the sauce" } } } },
      steps: { type: "array", items: { type: "object", required: ["text"], properties: {
        text: { type: "string" }, timerSec: { type: "integer", description: "seconds if the step has a wait/cook time" },
        ingredientRefs: { type: "array", items: { type: "integer" }, description: "0-based positions of ingredients used in this step" } } } },
      tags: { type: "array", items: { type: "string" }, description: "2-5 short lowercase tags, e.g. dinner, chicken, vegetarian" },
      unclear: { type: "array", items: { type: "string" }, description: "anything you could not read or had to guess" },
      moreRecipes: { type: "array", items: { type: "string" }, description: "names of any OTHER recipes in the input. Return only the first recipe in full." },
      notARecipe: { type: "boolean", description: "true if there is no recipe in the input" },
    },
  },
};
const SYSTEM = "You turn recipes into structured data for a family cookbook. Keep the original wording of quantities and steps; do not invent ingredients or steps. " +
  "Keep the recipe's own units (do not convert). Split combined steps only if they are clearly separate. If there are several recipes, return the first and name the others in moreRecipes. Mark anything unreadable or guessed in 'unclear'. " +
  "If the input has no recipe, set notARecipe.";

async function askClaude(model: string, content: any[], user: string, what: string) {
  // Sonnet 5.5 (photos) thinks first and refuses a forced tool_choice, so it gets "auto" plus a clear instruction.
  // Haiku can be forced. Thinking also uses tokens, hence the larger budget for the photo model.
  const forced = model === FAST;
  const res = await claude.messages.create({ model, max_tokens: forced ? 4096 : 16000, system: SYSTEM, tools: [RECIPE_TOOL as any],
    tool_choice: forced ? { type: "tool", name: "save_recipe" } : { type: "auto" },
    messages: [{ role: "user", content: forced ? content : [...content, { type: "text", text: "Read the recipe above and answer only by calling save_recipe." }] }] });
  const [pin, pout] = PRICE[model];
  const cost = Math.round(res.usage.input_tokens * pin + res.usage.output_tokens * pout);
  await db.rpc("recipe_import_log", { p_user: user, p_what: what, p_model: model, p_in: res.usage.input_tokens, p_out: res.usage.output_tokens, p_cost: cost, p_ok: true, p_error: null });
  if (res.stop_reason === "max_tokens") throw new UserError("That recipe was too long to read in one go");
  const block: any = res.content.find((b: any) => b.type === "tool_use");
  if (!block) throw new UserError("Couldn't read a recipe from that");
  return block.input;
}
function fromClaude(x: any, base: Partial<Draft>): { draft: Draft; warnings: string[] } {
  if (!x || x.notARecipe || !Array.isArray(x.ingredients)) throw new UserError("I couldn't find a recipe in that. If it's in a video or caption, paste the text instead.", true);
  const ingredients: Ing[] = x.ingredients.filter((i: any) => i && String(i.item ?? "").trim()).map((i: any) => ({
    qty: typeof i.qty === "number" && i.qty > 0 ? i.qty : null, unit: i.unit?.trim() || null, item: String(i.item).trim(), note: i.note?.trim() || null, section: i.section?.trim() || null }));
  const steps: Step[] = (Array.isArray(x.steps) ? x.steps : []).filter((s: any) => s && String(s.text ?? "").trim()).map((s: any) => {
    const text = String(s.text).trim();
    return { text, timerSec: Number.isInteger(s.timerSec) && s.timerSec >= 5 ? s.timerSec : timerFrom(text),
      ingredientRefs: (Array.isArray(s.ingredientRefs) ? s.ingredientRefs : []).filter((n: any) => Number.isInteger(n) && n >= 0 && n < ingredients.length) };
  });
  const draft: Draft = { title: String(x.title || "Untitled recipe").slice(0, 160), description: x.description || null,
    servings: typeof x.servings === "number" && x.servings > 0 ? x.servings : null, prepMin: Number.isInteger(x.prepMin) ? x.prepMin : null,
    cookMin: Number.isInteger(x.cookMin) ? x.cookMin : null, ingredients, steps,
    tags: (Array.isArray(x.tags) ? x.tags : []).map((t: string) => String(t).toLowerCase().trim()).filter(Boolean).slice(0, 6),
    photoUrl: null, originalPhotoUrl: null, sourceUrl: null, sourceKind: "manual", ...base } as Draft;
  const warnings: string[] = (Array.isArray(x.unclear) ? x.unclear : []).map(String).slice(0, 10);
  const more: string[] = (Array.isArray(x.moreRecipes) ? x.moreRecipes : []).map(String).filter(Boolean);
  if (more.length) warnings.unshift(`Only "${draft.title}" was read. Also in there: ${more.slice(0, 8).join(", ")}${more.length > 8 ? "…" : ""}. Add those one at a time by pasting their text.`);
  return { draft, warnings };
}

// ---------- 3) an uploaded document ----------
const MAX_DOC = 4_000_000, MAX_DOC_TEXT = 30000;
async function importFile(path: string, user: string): Promise<{ draft: Draft; warnings: string[] }> {
  const { data: file, error } = await db.storage.from(BUCKET).download(path);
  if (error || !file) throw new UserError("Couldn't open that file");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_DOC) throw new UserError("That file is over 4 MB. Save just the recipe pages, or take a photo of the page.");
  if (path.endsWith(".pdf")) {
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new UserError("That isn't a readable PDF");
    let b64 = ""; for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const x = await askClaude(SMART, [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: btoa(b64) } },
      { type: "text", text: "Read the recipe in this document (it may be a scan)." }], user, "import pdf");
    return fromClaude(x, { sourceKind: "manual" });
  }
  const text = path.endsWith(".docx") ? docxText(bytes, unzipSync) : plainText(bytes);
  if (text === null) throw new UserError("I couldn't open that file. Save it as a PDF and try again.");
  if (text.length < 20) throw new UserError("I found no text in that file. If it's a picture of a recipe, add it as a photo.");
  const x = await askClaude(FAST, [{ type: "text", text: text.slice(0, MAX_DOC_TEXT) }], user, "import document");
  const out = fromClaude(x, { sourceKind: "manual" });
  if (text.length > MAX_DOC_TEXT) out.warnings.unshift("That document is long, so I only read the first part of it.");
  return out;
}

// keep a copy of the picture so the recipe doesn't break when the site / Instagram link expires
async function keepImage(src: string | null, user: string): Promise<string | null> {
  if (!src) return null;
  try {
    let u = safeUrl(src);
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {                      // redirects are followed by hand so each hop is checked
      await assertPublicHost(u, (m) => new UserError(m));
      res = await fetch(u, { headers: { "User-Agent": UA }, redirect: "manual", signal: AbortSignal.timeout(10000) });
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (!loc) break;
      await res.body?.cancel(); u = safeUrl(new URL(loc, u).toString()); res = null;
    }
    if (!res) return null;
    const type = res.headers.get("content-type") || "";
    if (!res.ok || !type.startsWith("image/")) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 8_000_000) return null;
    const path = `recipes/${user}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg"}`;
    const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: false });
    if (error) return null;
    return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;     // stored like chat media; the app signs it to show it
  } catch { return null; }
}

function kindOf(u: URL) {
  const h = u.hostname.replace(/^www\./, "");
  if (/(^|\.)instagram\.com$/.test(h) || h === "instagr.am") return "instagram";
  if (/(^|\.)pinterest\.[a-z.]+$/.test(h) || h === "pin.it") return "pinterest";
  return "web";
}

async function importUrl(raw: string, user: string, gate: () => Promise<void>, html?: string): Promise<{ draft: Draft; warnings: string[]; via: string }> {
  let url = safeUrl(raw);
  let kind = kindOf(url);
  // some sites block servers; the phone can fetch the page itself and send it along
  let page = typeof html === "string" && html.length > 200 ? { text: html.slice(0, 3_000_000), finalUrl: url.toString() } : await get(url, kind === "instagram" ? "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)" : UA).catch((e) => {
    if (kind === "instagram") throw new UserError("Instagram didn't let me read that post. Copy the caption and paste it here instead.", true);
    throw e;
  });
  if (kind === "pinterest") {
    // most pins point at the original recipe site: import from there
    kind = kindOf(new URL(page.finalUrl)) === "pinterest" ? "pinterest" : kind;
    const src = [...page.text.matchAll(/"(?:link|tracked_link|rich_metadata_url|url)"\s*:\s*"(https?:\\?\/\\?\/[^"]+)"/g)].map((m) => m[1].replace(/\\\//g, "/"))
      .find((l) => { try { return kindOf(new URL(l)) === "web" && !/pinimg\.com|pinterest/.test(l); } catch { return false; } });
    if (src) {
      try {
        const orig = await get(safeUrl(src));
        const ld = findRecipeLd(orig.text);
        if (ld) { const d = fromLd(ld, orig.finalUrl, "pinterest"); d.photoUrl = await keepImage(d.photoUrl, user); return { draft: d, warnings: [], via: "page-data" }; }
        page = orig; url = new URL(orig.finalUrl);
      } catch { /* fall back to the pin itself */ }
    }
  }
  const ld = kind === "instagram" ? null : findRecipeLd(page.text);
  if (ld) { const d = fromLd(ld, page.finalUrl, kind); d.photoUrl = await keepImage(d.photoUrl, user); return { draft: d, warnings: [], via: "page-data" }; }

  // no recipe data in the page: let Claude read the useful text
  const image = meta(page.text, "og:image");
  let text = kind === "instagram"
    ? [meta(page.text, "og:title"), meta(page.text, "og:description"), meta(page.text, "description")].filter(Boolean).join("\n")
    : stripTags(page.text.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, " ")).slice(0, 40000);
  if (kind === "instagram" && text.length < 80) throw new UserError("Instagram only showed me a preview of that post. Copy the caption and paste it here instead.", true);
  if (text.length < 80) throw new UserError("That page doesn't have a recipe I can read. Paste the recipe text instead.", true);
  await gate();
  const x = await askClaude(FAST, [{ type: "text", text: `Recipe source: ${url}\n\n${text}` }], user, `import ${kind}: ${url}`);
  const { draft, warnings } = fromClaude(x, { sourceUrl: url.toString(), sourceKind: kind });
  draft.photoUrl = await keepImage(image, user);
  return { draft, warnings, via: "claude" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who } = await db.auth.getUser(token);
  const user = who?.user?.id;
  if (!user) return json({ error: "Sign in first" }, 401);
  let body: any; try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const gate = async () => {                      // fail closed: if the budget can't be checked, don't spend
    const { data, error } = await db.rpc("recipe_import_check", { p_user: user });
    if (error) throw new Error("budget check failed: " + error.message);
    if (data) throw new UserError(String(data));
  };
  try {
    // (an active account is checked in recipe_import_check before any AI use, and again by fc_recipe_save when saving)
    if (typeof body.imagePath === "string") {
      // a photo of a card or a book page, already uploaded by the app under recipes/<me>/
      if (!new RegExp(`^recipes/${user}/[\\w.\\-]+$`).test(body.imagePath)) return json({ error: "That photo can't be used" }, 400);
      await gate();
      const { data: file, error } = await db.storage.from(BUCKET).download(body.imagePath);
      if (error || !file) return json({ error: "Couldn't open the photo" }, 400);
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.length > 5_000_000) return json({ error: "That photo is too large" }, 400);
      let b64 = ""; for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const media = (file.type && /^image\/(jpeg|png|webp|gif)$/.test(file.type)) ? file.type : "image/jpeg";
      const x = await askClaude(SMART, [{ type: "image", source: { type: "base64", media_type: media, data: btoa(b64) } },
        { type: "text", text: "Read the recipe in this photo (it may be handwritten or a cookbook page)." }], user, "import photo");
      const stored = db.storage.from(BUCKET).getPublicUrl(body.imagePath).data.publicUrl;
      const { draft, warnings } = fromClaude(x, { sourceKind: "photo", originalPhotoUrl: stored, photoUrl: null });
      return json({ recipe: draft, warnings, via: "claude" });
    }
    if (typeof body.filePath === "string") {
      if (!new RegExp(`^recipes/${user}/[\\w\\-]+\\.(pdf|docx|txt)$`).test(body.filePath)) return json({ error: "That file can't be used" }, 400);
      try {
        await gate();
        const { draft, warnings } = await importFile(body.filePath, user);
        return json({ recipe: draft, warnings, via: "claude" });
      } finally {
        await db.storage.from(BUCKET).remove([body.filePath]);   // only needed while reading it
      }
    }
    if (typeof body.text === "string" && body.text.trim()) {
      if (body.text.length > 30000) return json({ error: "That's too much text" }, 400);
      await gate();
      let base: Partial<Draft> = { sourceKind: "manual" };
      if (typeof body.url === "string" && body.url.trim()) { const u = safeUrl(body.url); base = { sourceUrl: u.toString(), sourceKind: kindOf(u) }; }
      const x = await askClaude(FAST, [{ type: "text", text: body.text }], user, "import pasted text");
      const { draft, warnings } = fromClaude(x, base);
      return json({ recipe: draft, warnings, via: "claude" });
    }
    if (typeof body.url === "string") {
      const r = await importUrl(body.url, user, gate, body.html);
      if (r.via === "page-data") await db.rpc("recipe_import_log", { p_user: user, p_what: `import page-data: ${body.url}`, p_model: null, p_in: 0, p_out: 0, p_cost: 0, p_ok: true, p_error: null });
      return json({ recipe: r.draft, warnings: r.warnings, via: r.via });
    }
    return json({ error: "Send a link, a photo, a document or some text" }, 400);
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message, needsText: e.needsText || undefined }, 200);
    console.error(e);
    await db.rpc("recipe_import_log", { p_user: user, p_what: "import", p_model: null, p_in: 0, p_out: 0, p_cost: 0, p_ok: false, p_error: String(e).slice(0, 400) });
    if (/credit balance|billing|overloaded|rate_limit/i.test(String(e))) return json({ error: "The AI reader is unavailable right now. Recipe websites still work, or tap \"start from a blank recipe\" to type it in.", needsText: true }, 200);
    return json({ error: "Something went wrong reading that. Try again, or paste the recipe text." }, 200);
  }
});
