import { decodeEntities, excerpt, htmlToText } from "./html";
import { parseFeedDate } from "./time";

export interface FeedItem {
  title: string;
  link: string;
  guid: string | null;
  publishedAt: string | null; // UTC ISO or null
  rawDate: string | null;
  excerpt: string | null;
  author: string | null;
}

export interface ParsedFeed {
  title: string | null;
  items: FeedItem[];
  format: "rss" | "atom" | "unknown";
}

function tag(block: string, name: string): string | null {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i");
  const m = re.exec(block);
  if (!m) return null;
  const inner = m[1]!.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1");
  return inner;
}

function attr(block: string, tagName: string, attrName: string, where?: RegExp): string | null {
  const re = new RegExp(`<${tagName}\\b([^>]*)\\/?>`, "gi");
  for (const m of block.matchAll(re)) {
    const attrs = m[1]!;
    if (where && !where.test(attrs)) continue;
    const a = new RegExp(`${attrName}\\s*=\\s*"([^"]*)"|${attrName}\\s*=\\s*'([^']*)'`, "i").exec(attrs);
    if (a) return decodeEntities(a[1] ?? a[2] ?? "");
  }
  return null;
}

const clean = (s: string | null) => (s == null ? null : htmlToText(s).replace(/\s+/g, " ").trim() || null);

/**
 * Tolerant RSS 2.0 / Atom parser. Regex-based on purpose: Workers have no DOMParser and the
 * feeds we read are small. Bounded by `maxItems` to cap CPU. Untrusted input → plain text only.
 */
export function parseFeed(xml: string, maxItems = 100): ParsedFeed {
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const blocks: string[] = [];
  const re = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  for (const m of xml.matchAll(re)) {
    blocks.push(m[0]);
    if (blocks.length >= maxItems) break;
  }
  const channelTitle = clean(tag(xml.slice(0, 4000).replace(/<item[\s\S]*$/i, ""), "title"));
  const items: FeedItem[] = [];
  for (const b of blocks) {
    const title = clean(tag(b, "title"));
    let link: string | null;
    if (isAtom) {
      link = attr(b, "link", "href", /rel\s*=\s*["']alternate["']/i) ?? attr(b, "link", "href");
    } else {
      link = clean(tag(b, "link")) ?? clean(tag(b, "guid"));
    }
    if (!title || !link) continue;
    const rawDate = clean(tag(b, "pubDate")) ?? clean(tag(b, "published")) ?? clean(tag(b, "updated")) ?? clean(tag(b, "dc:date"));
    const desc = tag(b, "description") ?? tag(b, "summary") ?? tag(b, "content");
    items.push({
      title,
      link: link.trim(),
      guid: clean(tag(b, "guid")) ?? clean(tag(b, "id")),
      publishedAt: parseFeedDate(rawDate),
      rawDate,
      excerpt: desc ? excerpt(decodeEntities(desc), 300) || null : null,
      author: clean(tag(b, "author")) ?? clean(tag(b, "dc:creator")),
    });
  }
  return { title: channelTitle, items, format: isAtom ? "atom" : blocks.length || /<rss[\s>]/i.test(xml) ? "rss" : "unknown" };
}
