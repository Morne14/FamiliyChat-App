// Plain text out of an uploaded Word (.docx) or text file, for the recipe importer. PDFs go to Claude as they are.
// unzip is passed in (fflate's unzipSync) so this file can be tested outside Deno.
type Unzip = (data: Uint8Array, opts: { filter: (f: { name: string; originalSize: number }) => boolean }) => Record<string, Uint8Array>;

const MAX_XML = 8_000_000; // unpacked size: stops a tiny file that expands to gigabytes

const entities = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, "&");

const tidy = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** Returns null if this is not a readable Word document. */
export function docxText(bytes: Uint8Array, unzip: Unzip): string | null {
  let xml: Uint8Array | undefined;
  try {
    xml = unzip(bytes, { filter: (f) => f.name === "word/document.xml" && f.originalSize <= MAX_XML })["word/document.xml"];
  } catch { return null; }
  if (!xml) return null;
  // only the text runs count: tags such as field codes and drawing positions carry text that is not on the page
  const out: string[] = [];
  for (const m of new TextDecoder().decode(xml).matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab)\b[^>]*\/>|<w:(br|cr)\b[^>]*\/>|<\/w:(p)>|<\/w:(tc)>/g)) {
    out.push(m[1] !== undefined ? m[1] : m[2] || m[5] ? " " : "\n");
  }
  return tidy(entities(out.join("")));
}

export function plainText(bytes: Uint8Array): string | null {
  // Windows Notepad can save as UTF-16
  const enc = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  const s = new TextDecoder(enc).decode(bytes);
  return s.includes("\u0000") ? null : tidy(s); // a binary file renamed to .txt
}
