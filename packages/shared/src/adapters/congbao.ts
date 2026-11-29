import { decodeEntities, htmlToText } from "../html";
import { docTypeName, issuerName, parseDocNumber } from "../legal";
import { type DateOnly, parseVnDateOnly } from "../time";
import { resolveSafeLink } from "../url";

/**
 * Adapter for list pages of the official gazette (congbao.chinhphu.vn), e.g.
 *   https://congbao.chinhphu.vn/van-ban-dang-cong-bao/bo-giao-duc-va-dao-tao-c4.htm
 * Live-verified 2026-11-29: the list page itself states, per document, the number
 * ("Ký hiệu"), title, gazette issue + date, issued date ("Ban hành") and effective date
 * ("Hiệu lực"). Each extracted date keeps the exact label text as an evidence quote.
 * The site's RSS (home.rss) returned 0 items on 2026-11-29, so HTML is used.
 *
 * CPU note: the full list page is ~760 KB; we scan with indexOf on bounded slices and cap
 * the number of items, which measured < 2 ms in Node for 10 items.
 */

export interface CongbaoEntry {
  externalId: string | null;
  url: string;
  number: string | null;
  docTypeCode: string | null;
  docType: string | null;
  issuerCode: string | null;
  issuer: string | null;
  title: string;
  gazetteIssue: string | null;
  gazetteDate: DateOnly | null;
  issuedDate: DateOnly | null;
  effectiveDate: DateOnly | null;
  /** Verbatim strings from the page backing each field. */
  evidence: { field: "number" | "issuedDate" | "effectiveDate" | "gazette"; quote: string }[];
  attachments: { label: string; url: string }[];
}

export const CONGBAO_HOSTS = ["congbao.chinhphu.vn"] as const;
export const CONGBAO_ATTACHMENT_HOSTS = ["congbao.chinhphu.vn", "cdnchinhphu.vn"] as const;

export function parseCongbaoList(html: string, pageUrl: string, maxItems = 20): CongbaoEntry[] {
  const out: CongbaoEntry[] = [];
  const MARK = '<div class="item--vb';
  let pos = html.indexOf(MARK);
  while (pos !== -1 && out.length < maxItems) {
    const next = html.indexOf(MARK, pos + MARK.length);
    let block = html.slice(pos, next === -1 ? Math.min(html.length, pos + 60_000) : next);
    // Everything we need ends with the dates row (".bot" → "list--bt"); the remainder of a block
    // is relation tables and download lists (~50 KB each). Cutting it keeps CPU within budget.
    const cut = block.indexOf('class="list--bt"');
    if (cut !== -1) block = block.slice(0, cut);
    const entry = parseBlock(block, pageUrl);
    if (entry) out.push(entry);
    pos = next;
  }
  return out;
}

function parseBlock(block: string, pageUrl: string): CongbaoEntry | null {
  const idM = /data-id="(\d+)"/.exec(block);
  // Title link: the "sapo" anchor in .middle.
  const titleM = /<a\s+href="(\/van-ban\/[^"#]+)"[^>]*class="sapo"[^>]*>([\s\S]*?)<\/a>/.exec(block)
    ?? /<a\s+href="(\/van-ban\/[^"#]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
  if (!titleM) return null;
  const url = resolveSafeLink(titleM[1]!, pageUrl, CONGBAO_HOSTS);
  if (!url) return null;
  const title = htmlToText(titleM[2]!).replace(/\s+/g, " ").trim();
  if (!title) return null;

  const evidence: CongbaoEntry["evidence"] = [];

  const khM = /Ký hiệu:\s*([^<]+)</.exec(decodeEntities(block));
  const numberRaw = khM ? khM[1]!.trim() : null;
  const parsed = parseDocNumber(numberRaw);
  if (khM) evidence.push({ field: "number", quote: `Ký hiệu: ${numberRaw}` });

  // Only the ".middle"/".bot" region carries gazette + dates; skip the download menu above it.
  const mid = block.indexOf('class="middle"');
  const text = htmlToText(mid === -1 ? block : block.slice(mid)).replace(/\s+/g, " ");
  const gazM = /Công báo số\s*(\d+)\s*ngày\s*(\d{4}-\d{2}-\d{2})/.exec(text);
  if (gazM) evidence.push({ field: "gazette", quote: gazM[0] });
  const banM = /\[Ban hành:\s*(\d{1,2}\/\d{1,2}\/\d{4})\]/.exec(text);
  if (banM) evidence.push({ field: "issuedDate", quote: banM[0] });
  const hlM = /\[Hiệu lực:\s*(\d{1,2}\/\d{1,2}\/\d{4})\]/.exec(text);
  if (hlM) evidence.push({ field: "effectiveDate", quote: hlM[0] });

  const attachments: CongbaoEntry["attachments"] = [];
  for (const a of block.matchAll(/<a\s+href="([^"]+)"[^>]*data-atc="download"[^>]*title="([^"]+)"/g)) {
    const safe = resolveSafeLink(decodeEntities(a[1]!), pageUrl, CONGBAO_ATTACHMENT_HOSTS);
    if (safe) attachments.push({ label: decodeEntities(a[2]!).split("/").pop() ?? "tệp", url: safe });
  }

  return {
    externalId: idM ? idM[1]! : null,
    url,
    number: parsed?.number ?? numberRaw,
    docTypeCode: parsed?.docTypeCode ?? null,
    docType: docTypeName(parsed?.docTypeCode ?? null),
    issuerCode: parsed?.issuerCode ?? null,
    issuer: issuerName(parsed?.issuerCode ?? null),
    title,
    gazetteIssue: gazM ? gazM[1]! : null,
    gazetteDate: gazM ? parseVnDateOnly(gazM[2]!) : null,
    issuedDate: banM ? parseVnDateOnly(banM[1]!) : null,
    effectiveDate: hlM ? parseVnDateOnly(hlM[1]!) : null,
    evidence,
    attachments,
  };
}
