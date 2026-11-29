/**
 * URL canonicalisation and SSRF guard.
 *
 * The fetcher only talks to HTTPS hosts that are explicitly allowlisted per source.
 * Redirects are followed manually and each hop is re-checked with assertSafeUrl.
 * DNS rebinding: Workers' fetch does not let us pin the resolved IP, so the allowlist
 * of public hostnames (not IPs) is the primary control; IP literals are always rejected.
 */

const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|zarsrc|zacc|ref|source|_gl)$/i;

export function canonicalizeUrl(raw: string): string {
  const u = new URL(raw);
  u.hash = "";
  u.hostname = u.hostname.toLowerCase().replace(/\.$/, "");
  if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) u.port = "";
  const keep = [...u.searchParams.entries()].filter(([k]) => !TRACKING_PARAMS.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = "";
  for (const [k, v] of keep) u.searchParams.append(k, v);
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
  return u.toString();
}

export class UnsafeUrlError extends Error {
  constructor(public readonly reason: string, public readonly url: string) {
    super(`unsafe url (${reason}): ${url}`);
    this.name = "UnsafeUrlError";
  }
}

function isIpv4Literal(h: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || /^0x[0-9a-f]+$/i.test(h) || /^\d+$/.test(h);
}

const FORBIDDEN_HOST_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home", ".corp", ".intranet"];

/** Is `host` equal to or a subdomain of an allowlisted domain? */
export function hostAllowed(host: string, allowedHosts: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowedHosts.some((a) => {
    const d = a.toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
    return h === d || h.endsWith(`.${d}`);
  });
}

export function assertSafeUrl(raw: string, allowedHosts: readonly string[]): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UnsafeUrlError("unparseable", raw);
  }
  if (u.protocol !== "https:") throw new UnsafeUrlError("non-https", raw);
  if (u.username || u.password) throw new UnsafeUrlError("credentials-in-url", raw);
  if (u.port && u.port !== "443") throw new UnsafeUrlError("non-standard-port", raw);
  const host = u.hostname.toLowerCase();
  if (host.startsWith("[") || host.includes(":")) throw new UnsafeUrlError("ip-literal", raw);
  if (isIpv4Literal(host)) throw new UnsafeUrlError("ip-literal", raw);
  if (host === "localhost" || !host.includes(".")) throw new UnsafeUrlError("internal-host", raw);
  if (FORBIDDEN_HOST_SUFFIXES.some((s) => host.endsWith(s))) throw new UnsafeUrlError("internal-host", raw);
  if (!hostAllowed(host, allowedHosts)) throw new UnsafeUrlError("host-not-allowlisted", raw);
  return u;
}

/** Resolve a possibly-relative link from a page and return it only if safe, else null. */
export function resolveSafeLink(href: string, base: string, allowedHosts: readonly string[]): string | null {
  try {
    const abs = new URL(href, base).toString();
    assertSafeUrl(abs, allowedHosts);
    return canonicalizeUrl(abs);
  } catch {
    return null;
  }
}
