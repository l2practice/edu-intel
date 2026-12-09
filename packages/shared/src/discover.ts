import { decodeEntities, htmlToText } from "./html";
import { parseHtmlList } from "./adapters/htmlList";
import { hostAllowed } from "./url";

/**
 * Helpers for "Thêm nguồn": the owner pastes a link and the Worker works out how to read it
 * (RSS/Atom, a feed announced by the page, or a list page with a repeating article-link shape).
 * Pure functions on fetched text; no network here.
 */

/** Normalise what the owner pasted: trim, add https://, refuse anything but http(s). */
export function normalizePastedUrl(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.protocol = "https:";
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

/** The host a source is allowed to read: the pasted host without "www." (subdomains included). */
export const baseHost = (url: string): string => new URL(url).hostname.toLowerCase().replace(/^www\./, "");

/**
 * robots.txt check for one path, for our bot ("eduintelbot") or "*". Longest matching rule wins,
 * Allow wins a tie (RFC 9309). "*" and "$" wildcards are supported.
 */
export function robotsAllows(robotsTxt: string, pathAndQuery: string, agent = "eduintelbot"): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const line of robotsTxt.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const val = m[2]!;
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && cur) {
      lastWasAgent = false;
      if (val) cur.rules.push({ allow: key === "allow", path: val });
    } else lastWasAgent = false;
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  let best: { allow: boolean; len: number } | null = null;
  for (const r of use.flatMap((g) => g.rules)) {
    const re = new RegExp(`^${r.path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\?\$$/, "$")}`);
    if (!re.test(pathAndQuery)) continue;
    const len = r.path.length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { allow: r.allow, len };
  }
  return best ? best.allow : true;
}

/** <link rel="alternate" type="application/rss+xml|atom+xml" href> feeds a page announces, same host only. */
export function feedLinksIn(html: string, pageUrl: string, allowedHosts: readonly string[]): string[] {
  const out: string[] = [];
  for (const m of html.slice(0, 200_000).matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel\s*=\s*["']?alternate/i.test(tag) || !/type\s*=\s*["']?application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href) continue;
    try {
      const u = new URL(decodeEntities(href), pageUrl);
      u.protocol = "https:";
      if (hostAllowed(u.hostname, allowedHosts) && !out.includes(u.toString())) out.push(u.toString());
    } catch {
      /* skip */
    }
  }
  // Comment feeds are not news.
  return out.filter((u) => !/comments?\/feed|\/comments/i.test(u)).slice(0, 4);
}

/** The page <title>, cleaned. */
export function pageTitle(html: string): string | null {
  const head = html.slice(0, 50_000);
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const title = t ? htmlToText(t).replace(/\s+/g, " ").trim() : "";
  const siteRaw = /<meta[^>]+property\s*=\s*["']og:site_name["'][^>]*content\s*=\s*["']([^"']+)["']/i.exec(head)?.[1];
  const site = siteRaw ? htmlToText(siteRaw).trim() : "";
  const s = site && !title.toLowerCase().includes(site.toLowerCase()) ? (title ? `${site} — ${title}` : site) : title;
  return s ? s.slice(0, 160) : null;
}

const ANCHOR = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A path segment that names one article rather than a section: a long slug, or one with a number. */
const isVariable = (seg: string) => /\d{3,}/.test(seg) || /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+){3,}(?:\.[a-z]{2,5})?$/iu.test(decodeURIComponent(seg));

/** Character ranges of <nav>, <header>, <footer> and menu lists: links there are navigation, not news. */
function chromeRanges(html: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of html.matchAll(/<(nav|header|footer)\b[\s\S]*?<\/\1>/gi)) out.push([m.index!, m.index! + m[0].length]);
  for (const m of html.matchAll(/<ul\b[^>]*class\s*=\s*["'][^"']*\b(menu|nav|navbar|dropdown)[^"']*["'][\s\S]*?<\/ul>/gi)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

export interface InferredList {
  linkPattern: string;
  itemMarker: string | null;
}

/**
 * Infer an html_list config: group the page's same-host links that carry a headline (≥ 20
 * characters, outside menus/header/footer) by path shape (section words kept, article slugs/ids
 * generalised) and take the shape with the most headline text. Then look for the card class that
 * wraps those links (itemMarker), so menus are skipped and dates are read from each card. The
 * pattern matches the href as written in the page, relative or absolute.
 */
export function inferListConfig(html: string, pageUrl: string, allowedHosts: readonly string[], min = 4): InferredList | null {
  html = html.slice(0, 1_500_000);
  const chrome = chromeRanges(html);
  const inChrome = (i: number) => chrome.some(([a, b]) => i >= a && i < b);
  const groups = new Map<string, { re: string; score: number; links: Set<string>; at: number[] }>();
  const host = new URL(pageUrl).hostname;
  for (const a of html.matchAll(ANCHOR)) {
    if (inChrome(a.index!)) continue;
    const text = htmlToText(a[2]!).replace(/\s+/g, " ").trim();
    if (text.length < 20) continue;
    let u: URL;
    try {
      u = new URL(decodeEntities(a[1]!), pageUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || !hostAllowed(u.hostname, allowedHosts)) continue;
    const segs = u.pathname.split("/").filter(Boolean);
    const shape = segs.map((x) => (isVariable(x) ? null : x));
    let tail = "";
    const q = [...u.searchParams.entries()][0];
    if (q && /^\d+$/.test(q[1])) tail = `\\?${esc(q[0])}=\\d+`;
    if (!shape.some((x) => x === null) && !tail) continue;
    const key = `${shape.map((x) => (x === null ? "[^/?#]+" : esc(x))).join("/")}${tail}`;
    const g = groups.get(key) ?? { re: key, score: 0, links: new Set<string>(), at: [] };
    if (!g.links.has(u.pathname + u.search)) {
      g.links.add(u.pathname + u.search);
      g.score += Math.min(text.length, 120);
      g.at.push(a.index!);
    }
    groups.set(key, g);
  }
  const best = [...groups.values()].filter((g) => g.links.size >= min).sort((x, y) => y.score - x.score)[0];
  if (!best) return null;
  const hostRe = `(?:https?://(?:www\\.)?${esc(host.replace(/^www\./, ""))})?`;
  const linkPattern = `^${hostRe}/?${best.re}${best.re.endsWith("\\d+") ? "(?:[&#].*)?" : "(?:[?#].*)?"}$`;
  // The card: the nearest element with a class before each article link. Try each common one and
  // keep it when its cards give dates or clearly longer headlines than the bare pattern (menus out).
  const classes = new Map<string, number>();
  for (const at of best.at) {
    const before = html.slice(Math.max(0, at - 1500), at);
    const cls = [...before.matchAll(/<(?:div|li|article|section)\b[^>]*?class\s*=\s*"([^"]+)"/gi)].at(-1)?.[1]?.trim().split(/\s+/)[0];
    if (cls) classes.set(cls, (classes.get(cls) ?? 0) + 1);
  }
  const rate = (cfg: InferredList) => {
    const items = parseHtmlList(html, pageUrl, allowedHosts, cfg, 20);
    const avg = items.length ? items.reduce((n, i) => n + i.title.length, 0) / items.length : 0;
    return { cfg, n: items.length, dated: items.filter((i) => i.publishedAt).length, avg };
  };
  const bare = rate({ linkPattern, itemMarker: null });
  const cards = [...classes.entries()]
    .filter(([, n]) => n >= 3)
    .slice(0, 6)
    .map(([c]) => rate({ linkPattern, itemMarker: `class="${c}` }))
    .filter((r) => r.n >= 3)
    .sort((x, y) => y.dated - x.dated || y.avg - x.avg)[0];
  return cards && cards.n >= bare.n * 0.4 && (cards.avg > bare.avg + 10 || (cards.dated > 0 && cards.n >= bare.n * 0.7)) ? cards.cfg : bare.cfg;
}

/** First guess of the source's kind from its host and title; the owner confirms in the form. */
export function guessSourceKind(url: string, title: string | null): { type: "university" | "news" | "province" | "ministry" | "other"; trustTier: "official_university" | "official_gov" | "press" | "other"; region: "national" | "dong_nai" | "south" | "mekong" | "other" } {
  const h = new URL(url).hostname;
  const t = `${title ?? ""} ${h}`.toLowerCase();
  const region = /đồng nai|dong ?nai|dongnai/.test(t) ? "dong_nai" : "national";
  if (/\.edu\.vn$/.test(h) || /trường|đại học|university/.test(t)) return { type: "university", trustTier: "official_university", region: region === "national" ? "other" : region };
  if (h === "moet.gov.vn" || h.endsWith(".moet.gov.vn")) return { type: "ministry", trustTier: "official_gov", region: "national" };
  if (/\.gov\.vn$/.test(h)) return { type: "province", trustTier: "official_gov", region };
  if (/báo|tạp chí|news|tin tức|\.vn$/.test(t)) return { type: "news", trustTier: "press", region };
  return { type: "other", trustTier: "other", region };
}

/** A readable, unique-enough id for an owner-added source ("own_" marks it deletable). */
export function ownSourceId(url: string): string {
  const slug = baseHost(url).replace(/\.(edu|gov|com|org|net)?\.?vn$/, "").replace(/[^a-z0-9]+/g, "_").slice(0, 30).replace(/^_|_$/g, "");
  return `own_${slug || "src"}_${Math.random().toString(36).slice(2, 6)}`;
}
export const isOwnSource = (id: string) => id.startsWith("own_");
