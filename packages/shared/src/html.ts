/** Minimal, dependency-free HTML helpers that run in Workers, Node and browsers. */

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  agrave: "à", aacute: "á", acirc: "â", atilde: "ã", egrave: "è", eacute: "é", ecirc: "ê",
  igrave: "ì", iacute: "í", ograve: "ò", oacute: "ó", ocirc: "ô", otilde: "õ",
  ugrave: "ù", uacute: "ú", yacute: "ý",
  Agrave: "À", Aacute: "Á", Acirc: "Â", Atilde: "Ã", Egrave: "È", Eacute: "É", Ecirc: "Ê",
  Igrave: "Ì", Iacute: "Í", Ograve: "Ò", Oacute: "Ó", Ocirc: "Ô", Otilde: "Õ",
  Ugrave: "Ù", Uacute: "Ú", Yacute: "Ý",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

function decodeOnce(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, ent: string) => {
    if (ent[0] === "#") {
      const cp = ent[1] === "x" || ent[1] === "X" ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(cp);
      } catch {
        return whole;
      }
    }
    return NAMED[ent] ?? whole;
  });
}

/**
 * Decode HTML entities. Some feeds (Thanh Niên) double-encode, e.g. "nu&amp;ocirc;i",
 * so we decode up to 2 passes while the string keeps changing.
 */
export function decodeEntities(s: string): string {
  let out = decodeOnce(s);
  if (/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/.test(out)) out = decodeOnce(out);
  return out;
}

/** Strip tags, scripts and styles; collapse whitespace. Output is plain text, never HTML. */
export function htmlToText(s: string): string {
  return decodeEntities(
    s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/<(script|style|noscript|iframe|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h\d)>/gi, "\n")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/[ \t  ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Single-line plain text, truncated on a word boundary. */
export function excerpt(s: string, max = 280): string {
  const t = htmlToText(s).replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()}…`;
}

/** Normalise Vietnamese text for keyword search: lowercase, strip diacritics, đ→d. */
export function foldVi(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

/** Whitespace/quote-insensitive normalisation used to check AI-quoted evidence. */
export function normalizeForQuote(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[“”«»"]/g, '"')
    .replace(/[‘’']/g, "'")
    .replace(/[  \s]+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Main text of a news/notice page for AI analysis: the <p> paragraphs that look like prose
 * (≥ 40 chars), in page order, deduplicated and capped. Navigation, menus and footers rarely use
 * long <p> blocks, so this is a cheap, dependency-free "readability" pass (regex only, bounded).
 */
export function articleParagraphs(html: string, maxChars = 10_000): string {
  const body = html.length > 600_000 ? html.slice(0, 600_000) : html;
  const out: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const m of body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const t = htmlToText(m[1]!).replace(/\s+/g, " ").trim();
    if (t.length < 40 || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    total += t.length + 1;
    if (total >= maxChars) break;
  }
  return out.join("\n").slice(0, maxChars);
}
