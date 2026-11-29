import { decodeEntities, htmlToText } from "../html";
import { parseVnDateOnly, vnWallToUtc } from "../time";
import { resolveSafeLink } from "../url";

/**
 * Generic list-page adapter for sites without RSS (university news, notices).
 * Configured per source:
 *  - linkPattern: regex an article href (as written in the page) must match.
 *  - itemMarker (optional): substring that starts each item card; when given, the title, link and
 *    date are read from inside each card (date = first dd/mm/yyyy [HH:mm] in the card).
 * Without itemMarker, every matching anchor with ≥ 20 chars of text is an item and the date is
 * null (unknown — never guessed). indexOf/regex only, bounded by maxItems.
 */
export interface HtmlListConfig {
  linkPattern: string;
  itemMarker?: string | null;
}

export interface HtmlListEntry {
  title: string;
  link: string;
  publishedAt: string | null;
  excerpt: string | null;
}

const ANCHOR = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
const DATE = /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?:\s*(AM|PM))?)?/i;

function dateFrom(text: string): string | null {
  const m = DATE.exec(text);
  if (!m) return null;
  const d = parseVnDateOnly(`${m[1]}/${m[2]}/${m[3]}`);
  if (!d) return null;
  const [y, mo, dd] = d.split("-").map(Number) as [number, number, number];
  let h = m[4] ? Number(m[4]) : 0;
  if (m[6]?.toUpperCase() === "PM" && h < 12) h += 12;
  if (m[6]?.toUpperCase() === "AM" && h === 12) h = 0;
  return vnWallToUtc(y, mo, dd, h, m[5] ? Number(m[5]) : 0);
}

export function parseHtmlList(html: string, pageUrl: string, allowedHosts: readonly string[], cfg: HtmlListConfig, maxItems = 20): HtmlListEntry[] {
  let re: RegExp;
  try {
    re = new RegExp(cfg.linkPattern, "i");
  } catch {
    return [];
  }
  const out: HtmlListEntry[] = [];
  const seen = new Set<string>();
  // When an anchor wraps a whole card (heading + summary), the heading is the title.
  const titleOf = (inner: string) => /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(inner)?.[1] ?? inner;
  const push = (href: string, rawTitle: string, block: string | null) => {
    const link = resolveSafeLink(decodeEntities(href), pageUrl, allowedHosts);
    if (!link || seen.has(link)) return;
    const title = htmlToText(titleOf(rawTitle)).replace(/\s+/g, " ").trim();
    if (title.length < 20) return;
    seen.add(link);
    const text = block ? htmlToText(block).replace(/\s+/g, " ") : "";
    out.push({ title: title.slice(0, 400), link, publishedAt: block ? dateFrom(text) : null, excerpt: null });
  };

  if (cfg.itemMarker) {
    let pos = html.indexOf(cfg.itemMarker);
    while (pos !== -1 && out.length < maxItems) {
      const next = html.indexOf(cfg.itemMarker, pos + cfg.itemMarker.length);
      const block = html.slice(pos, next === -1 ? Math.min(html.length, pos + 8000) : Math.min(next, pos + 8000));
      // Longest-text matching anchor in the card is the title (image links have no text).
      let best: [string, string] | null = null;
      for (const a of block.matchAll(ANCHOR)) {
        if (!re.test(a[1]!)) continue;
        const t = htmlToText(a[2]!);
        if (!best || t.length > htmlToText(best[1]).length) best = [a[1]!, a[2]!];
      }
      // Fallback: heading text when the anchor wraps only an image.
      if (best && htmlToText(best[1]).length < 20) {
        const h = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(block);
        if (h) best = [best[0], h[1]!];
      }
      if (best) push(best[0], best[1], block);
      pos = next;
    }
    return out;
  }
  for (const a of html.matchAll(ANCHOR)) {
    if (out.length >= maxItems) break;
    if (re.test(a[1]!)) push(a[1]!, a[2]!, null);
  }
  return out;
}
