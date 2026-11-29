import { foldVi, htmlToText } from "./html";
import { parseFeedDate, vnWallToUtc } from "./time";

/**
 * Publication date of an article page. Order: <meta article:published_time>, itemprop/JSON-LD
 * datePublished, then the first date that appears AFTER the article title in the page text
 * (site headers often show today's date, so dates before the title are ignored). null if unsure.
 */
export function extractArticleDate(html: string, title: string): string | null {
  const meta =
    /<meta[^>]+(?:property|name|itemprop)=["'](?:article:published_time|datePublished|pubdate|og:published_time)["'][^>]+content=["']([^"']+)["']/i.exec(html) ??
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["'](?:article:published_time|datePublished)["']/i.exec(html) ??
    /"datePublished"\s*:\s*"([^"]+)"/i.exec(html);
  if (meta) {
    const d = parseFeedDate(meta[1]!.replace(/\.\d+/, "")) ?? (Number.isNaN(Date.parse(meta[1]!)) ? null : new Date(meta[1]!).toISOString());
    if (d) return d;
  }
  const text = htmlToText(html.slice(0, 400_000)).replace(/\s+/g, " ");
  const folded = foldVi(text);
  const full = foldVi(title).replace(/\s+/g, " ").trim();
  const key = full.slice(0, 40);
  if (key.length < 10) return null;
  // Use the occurrence of the title right before the body (pages repeat titles in menus), and start
  // searching AFTER the whole title so dates inside the title (e.g. "20/11/1982") are ignored.
  let at = folded.indexOf(full);
  let len = full.length;
  if (at === -1) {
    at = folded.indexOf(key);
    len = key.length;
  }
  if (at === -1) return null;
  const again = folded.indexOf(full, at + len);
  if (again !== -1 && again - at < 5000) at = again;
  const window = text.slice(at + len, at + len + 1500);
  const m = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[^\d]{1,6}(\d{1,2}):(\d{2}))?/.exec(window);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000) return null;
  return vnWallToUtc(y, mo, d, m[4] ? Number(m[4]) : 0, m[5] ? Number(m[5]) : 0);
}

/** News and notices older than this are not ingested or listed (legal documents are exempt). */
export const MAX_NEWS_AGE_DAYS = 365;
export const tooOld = (publishedAt: string | null | undefined, now: Date) => !!publishedAt && now.getTime() - Date.parse(publishedAt) > MAX_NEWS_AGE_DAYS * 86_400_000;
