import { assertSafeUrl, UnsafeUrlError } from "@eduintel/shared";

/**
 * Bounded, SSRF-guarded fetch for public sources.
 * - HTTPS + allowlisted hosts only; every redirect hop is re-validated (manual redirects).
 * - Timeout and max response size; body is read incrementally and cut off.
 * - Conditional requests (ETag / Last-Modified) to save bandwidth and quota.
 * - Honest User-Agent; no cookie, login, paywall or CAPTCHA handling, by design.
 */
export const USER_AGENT = "EduIntelBot/0.1 (private research; single-owner; contact via repository)";

export interface FetchResult {
  status: number;
  url: string; // final URL
  body: string | null; // null on 304
  etag: string | null;
  lastModified: string | null;
  truncated: boolean;
  contentType: string | null;
}

export class FetchError extends Error {
  constructor(public readonly kind: "timeout" | "http" | "unsafe" | "too_many_redirects" | "network" | "content_type", message: string, public readonly status: number | null = null) {
    super(message);
    this.name = "FetchError";
  }
}

export interface SafeFetchOptions {
  allowedHosts: readonly string[];
  timeoutMs?: number;
  maxBytes?: number;
  etag?: string | null;
  lastModified?: string | null;
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
}

export async function safeFetch(url: string, o: SafeFetchOptions): Promise<FetchResult> {
  const f = o.fetchImpl ?? fetch;
  const timeoutMs = o.timeoutMs ?? 15_000;
  const maxBytes = o.maxBytes ?? 1_500_000;
  let current = url;
  for (let hop = 0; hop <= (o.maxRedirects ?? 3); hop++) {
    try {
      assertSafeUrl(current, o.allowedHosts);
    } catch (e) {
      throw new FetchError("unsafe", e instanceof UnsafeUrlError ? e.reason : "unsafe");
    }
    const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.5" };
    if (hop === 0 && o.etag) headers["If-None-Match"] = o.etag;
    if (hop === 0 && o.lastModified) headers["If-Modified-Since"] = o.lastModified;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await f(current, { headers, redirect: "manual", signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      if ((e as Error)?.name === "AbortError") throw new FetchError("timeout", `timeout after ${timeoutMs}ms`);
      throw new FetchError("network", "network error");
    }
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      clearTimeout(timer);
      const loc = res.headers.get("Location");
      if (!loc) throw new FetchError("http", "redirect without location", res.status);
      current = new URL(loc, current).toString();
      continue;
    }
    const meta = { status: res.status, url: current, etag: res.headers.get("ETag"), lastModified: res.headers.get("Last-Modified"), contentType: res.headers.get("Content-Type") };
    if (res.status === 304) {
      clearTimeout(timer);
      return { ...meta, body: null, truncated: false };
    }
    if (!res.ok) {
      clearTimeout(timer);
      throw new FetchError("http", `HTTP ${res.status}`, res.status);
    }
    const ct = (meta.contentType ?? "").toLowerCase();
    if (ct && !/(xml|html|rss|atom|text\/plain|json)/.test(ct)) {
      clearTimeout(timer);
      throw new FetchError("content_type", `unexpected content-type ${ct.slice(0, 60)}`, res.status);
    }
    try {
      const { text, truncated } = await readBounded(res, maxBytes);
      return { ...meta, body: text, truncated };
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw new FetchError("timeout", `timeout after ${timeoutMs}ms`);
      throw new FetchError("network", "body read failed");
    } finally {
      clearTimeout(timer);
    }
  }
  throw new FetchError("too_many_redirects", "too many redirects");
}

async function readBounded(res: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!res.body) return { text: "", truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return { text: new TextDecoder("utf-8").decode(buf), truncated };
}
