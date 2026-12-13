// Stops the server being tricked into fetching private/internal addresses (SSRF).
// A public-looking name can point at an internal IP, so the name is resolved and every answer is checked.
const PRIVATE_V4 = [
  /^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^192\.0\.0\./, /^192\.0\.2\./,
  /^198\.1[89]\./, /^198\.51\.100\./, /^203\.0\.113\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^2(2[4-9]|[3-5]\d)\./,
];
const isPrivateIp = (ip: string): boolean => {
  const v = ip.toLowerCase();
  if (v.includes(":")) return v === "::" || v === "::1" || /^(fc|fd|fe[89ab])/.test(v) || v.startsWith("::ffff:") || v.startsWith("64:ff9b:");
  return PRIVATE_V4.some((r) => r.test(v));
};
/** Throws unless the host resolves only to public addresses. `fail` builds the error to throw. */
export async function assertPublicHost(u: URL, fail: (m: string) => Error): Promise<void> {
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isPrivateIp(h)) throw fail("That link can't be imported");
  if (/^[\d.]+$/.test(h)) return;                                     // a plain public IPv4 address
  const ips: string[] = [];
  for (const type of ["A", "AAAA"] as const) {
    try { ips.push(...await Deno.resolveDns(h, type)); } catch { /* no record of this type */ }
  }
  if (!ips.length) throw fail("That link can't be reached");
  if (ips.some(isPrivateIp)) throw fail("That link can't be imported");
}
