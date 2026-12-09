import { classifyByKeywords, DEFAULT_TAXONOMY, type DnuTaxonomy } from "./dnuGroups";
import { driveLinkFrom } from "./importer";

/**
 * Parse a Khoa/Phòng message pasted from Zalo, e.g.
 *   "Kính gửi quý thầy cô:
 *    1. Quyết định số 2311 V/v ban hành Quy chế …
 *    2. Công văn số 2319 V/v triển khai …
 *    Quý thầy cô xem văn bản tại link: https://drive.google.com/drive/folders/…
 *    VB ĐẾN 01.12.2026 - Google Drive"
 * into Drive links, one row per numbered document, and the received date.
 */
export interface RegisterRow {
  stt: number;
  kind: string | null; // Quyết định, Công văn, Kế hoạch…
  number: string | null; // 2311, 12/QĐ-ĐHĐN…
  subject: string; // "V/v …" (or the whole line when the pattern is unusual)
  raw: string;
}

export interface ParsedMessage {
  links: { url: string; kind: "folder" | "file"; id: string }[];
  rows: RegisterRow[];
  receivedDate: string | null; // YYYY-MM-DD
}

export const MESSAGE_DOC_KINDS = ["Quyết định", "Công văn", "Kế hoạch", "Thông báo", "Giấy mời", "Hướng dẫn", "Tờ trình", "Báo cáo", "Biên bản", "Nghị quyết", "Chỉ thị", "Quy chế", "Quy định", "Thông tư", "Nghị định", "Công điện", "Chương trình"];
const KIND_RE = new RegExp(`^(${MESSAGE_DOC_KINDS.join("|")})(?:\\s+số)?\\s+([0-9][\\w./-]*)\\s*[:,-]?\\s*(.*)$`, "iu");

export function parseZaloMessage(text: string, todayIso: string): ParsedMessage {
  const t = text.replace(/\r/g, "");
  const links: ParsedMessage["links"] = [];
  for (const m of t.matchAll(/https?:\/\/(?:drive|docs)\.google\.com\/[^\s<>"')]+/g)) {
    const url = m[0].replace(/[.,;:]+$/, "");
    const l = driveLinkFrom(url);
    if (l && !links.some((x) => x.id === l.id)) links.push({ url, ...l });
  }

  // Numbered entries; a line that is not numbered continues the previous entry (Zalo wraps).
  const rows: RegisterRow[] = [];
  let cur: { stt: number; text: string } | null = null;
  const flush = () => {
    if (!cur) return;
    const raw = cur.text.replace(/\s+/g, " ").trim();
    const m = KIND_RE.exec(raw);
    const kind = m ? MESSAGE_DOC_KINDS.find((k) => k.toLowerCase() === m[1]!.toLowerCase()) ?? m[1]! : null;
    rows.push({ stt: cur.stt, kind, number: m ? m[2]!.replace(/[.,]+$/, "") : null, subject: (m ? m[3]! : raw).trim() || raw, raw });
    cur = null;
  };
  for (const line of t.split("\n")) {
    const s = line.trim();
    const n = /^(\d{1,3})\s*[.)]\s+(.+)$/.exec(s);
    if (n) {
      flush();
      cur = { stt: Number(n[1]), text: n[2]! };
    } else if (cur && s && !/https?:\/\//.test(s) && !/^(quý thầy cô|trân trọng|kính gửi|vb đến)/i.test(s)) {
      cur.text += ` ${s}`;
    } else if (cur && (!s || /https?:\/\//.test(s) || /^(quý thầy cô|trân trọng|vb đến)/i.test(s))) {
      flush();
    }
  }
  flush();

  // Only an explicit "VB ĐẾN dd.mm.yyyy" (the Drive folder's name) is the received date: other dates
  // in the message are deadlines or issue dates ("gửi về khoa trước 16h00 ngày 03/12/2026").
  const receivedDate = receivedDateFrom(t) ?? todayIso;
  return { links, rows, receivedDate };
}

/** "VB ĐẾN 26.11.2026" → "2026-11-26" (also works on the Drive folder title). */
export function receivedDateFrom(text: string): string | null {
  const d = /VB\s*ĐẾN\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})/iu.exec(text);
  return d ? `${d[3]}-${d[2]!.padStart(2, "0")}-${d[1]!.padStart(2, "0")}` : null;
}

/** "Công văn V/v …" → { kind: "Công văn", rest: "V/v …" } (subjects filled from the Khoa's message). */
export function splitDocKind(subject: string): { kind: string | null; rest: string } {
  const k = MESSAGE_DOC_KINDS.find((x) => subject.toLowerCase().startsWith(`${x.toLowerCase()} `));
  return k ? { kind: k, rest: subject.slice(k.length).trim() } : { kind: null, rest: subject };
}

/** Keyword fallback for the owner's taxonomy (used when AI may not read the titles). */
export function classifyTitleByKeywords(title: string, t: DnuTaxonomy = DEFAULT_TAXONOMY): { group: string | null; topic: string | null } {
  return classifyByKeywords(t, title);
}

/** Find the imported document that matches a row: its number appears in the file name or the extracted number. */
export function matchesRow(row: RegisterRow, doc: { fileName: string; number: string | null }): boolean {
  if (!row.number) return false;
  const n = row.number.split("/")[0]!;
  if (!/^\d{2,}$/.test(n)) return false;
  const re = new RegExp(`(^|[^0-9])${n}([^0-9]|$)`);
  return re.test(doc.fileName) || (!!doc.number && re.test(doc.number));
}

export const REGISTER_COLUMNS = ["Ngày nhận", "Loại", "Số", "Trích yếu", "Nhóm", "Loại cụ thể", "Hạn (AI đọc)", "Tệp", "Thư mục", "STT trong tin", "Ghi chú"] as const;

const ATTACHMENT_RE = /(^|[^a-zà-ỹ])(kèm|kem)([^a-zà-ỹ]|$)/i;

/**
 * One entry per document: files sharing its number and subject (the Khoa's "kèm" attachments) are
 * listed under the main file instead of repeating the row.
 */
export function groupWithAttachments<T extends { fileName: string; number: string | null; subject: string | null }>(list: T[]): { main: T; attachments: T[] }[] {
  const out: { main: T; attachments: T[] }[] = [];
  const byKey = new Map<string, { main: T; attachments: T[] }>();
  for (const d of list) {
    const key = d.number && d.subject ? `${d.number}|${d.subject}` : null;
    const g = key ? byKey.get(key) : undefined;
    if (!g) {
      const e = { main: d, attachments: [] as T[] };
      out.push(e);
      if (key) byKey.set(key, e);
    } else if (ATTACHMENT_RE.test(g.main.fileName) && !ATTACHMENT_RE.test(d.fileName)) {
      g.attachments.push(g.main); // the main file came second
      g.main = d;
    } else g.attachments.push(d);
  }
  return out;
}

export interface ShortMessage {
  number: string | null;
  subject: string | null;
  deadline: { date: string; quote: string } | null;
}

/**
 * A one-file message sent with a PDF on Zalo ("Kính gửi quý thầy cô văn bản số 2360 V/v khảo sát …
 * Quý thầy cô thực hiện khảo sát đến ngày 11/12/2026 ạ!"): the number, the V/v subject and the
 * deadline the message states. A date with no year is taken in the coming 12 months.
 */
export function parseShortMessage(text: string, todayIso: string): ShortMessage {
  const t = text.replace(/\s+/g, " ").trim();
  const number = /(?:\bsố|\bCV|công văn|văn bản|thông báo|\bTB|\bQĐ)\s*:?\s*(\d{1,6}(?:\/[\p{L}\d.-]+)*)/iu.exec(t)?.[1] ?? null;
  const vv = /\bV\/v\b\s*([\s\S]+?)(?:[.!?](?:\s|$)|$)/iu.exec(t);
  const subject = vv ? `V/v ${vv[1]!.split(/,?\s+(?:hạn|đến hết|đến ngày|trước ngày|chậm nhất)\b/iu)[0]!.trim()}`.slice(0, 500) : null;
  const DL = /(?:đến hết|đến|trước|chậm nhất|hạn chót|hạn cuối|hạn nộp|hạn)\s+(?:\d{1,2}[hg:]\d{0,2}\s*)?(?:ngày\s*)?(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?/iu;
  const m = DL.exec(t);
  let deadline: ShortMessage["deadline"] = null;
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = m[3] ? Number(m[3]) : Number(todayIso.slice(0, 4));
    if (y < 100) y += 2000;
    let iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (!m[3] && iso < todayIso) iso = `${y + 1}${iso.slice(4)}`;
    const ok = mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && !Number.isNaN(Date.parse(iso));
    if (ok) {
      const at = m.index;
      deadline = { date: iso, quote: t.slice(Math.max(0, t.lastIndexOf(".", at) + 1, at - 100), Math.min(t.length, at + m[0].length + 20)).trim().slice(0, 300) };
    }
  }
  return { number, subject, deadline };
}
