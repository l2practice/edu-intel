import type { PrivateDocument } from "./schemas";
import { addDays, diffDays, type DateOnly, vnDateOf } from "./time";
import { splitDocKind } from "./zaloMessage";

/**
 * Sổ công văn: processing state, timeliness, field search and the CSV register.
 * Ideas from office document registers (3 states, search by field, overdue rows in red,
 * "đúng hạn / trễ hạn", printable register) — written for one owner, no workflow roles.
 */

export type DocState = "open" | "done" | "reference";
export const DOC_STATE_LABEL: Record<DocState, string> = { open: "Cần xử lý", done: "Đã xử lý", reference: "Chỉ lưu tham khảo" };

export const docState = (d: Pick<PrivateDocument, "done"> & { reference?: boolean }): DocState => (d.done ? "done" : d.reference ? "reference" : "open");

/** Loại văn bản: from the subject ("Công văn V/v …"), else what OCR or AI read. */
export const docKind = (d: PrivateDocument): string | null => splitDocKind(d.subject ?? "").kind ?? d.textRead?.kind ?? d.extraction?.kind ?? null;

export const docReceived = (d: PrivateDocument): DateOnly => d.receivedDate ?? vnDateOf(d.createdAt);

/** Đánh giá tiến độ of a handled document with a deadline. */
export function docTimeliness(d: PrivateDocument): { onTime: boolean; lateDays: number } | null {
  if (!d.done || !d.deadline || !d.doneAt) return null;
  const late = diffDays(d.deadline, vnDateOf(d.doneAt));
  return { onTime: late <= 0, lateDays: Math.max(0, late) };
}

export type DueFilter = "any" | "has" | "overdue" | "soon" | "none";
export interface DocQuery {
  text: string;
  number: string;
  kind: string;
  issuer: string;
  signatory: string;
  /** Which date from/to apply to. */
  dateField: "received" | "issued";
  from: string;
  to: string;
  state: "all" | DocState;
  due: DueFilter;
}
export const EMPTY_DOC_QUERY: DocQuery = { text: "", number: "", kind: "", issuer: "", signatory: "", dateField: "received", from: "", to: "", state: "all", due: "any" };
const KEYS: Record<keyof DocQuery, string> = { text: "q", number: "so", kind: "loai", issuer: "noi", signatory: "ky", dateField: "theo", from: "tu", to: "den", state: "tt", due: "han" };

export function docQueryFrom(sp: URLSearchParams): DocQuery {
  const q = { ...EMPTY_DOC_QUERY };
  for (const k of Object.keys(KEYS) as (keyof DocQuery)[]) {
    const v = sp.get(KEYS[k]);
    if (v != null) (q as Record<string, string>)[k] = v;
  }
  if (!["received", "issued"].includes(q.dateField)) q.dateField = "received";
  if (!["all", "open", "done", "reference"].includes(q.state)) q.state = "all";
  if (!["any", "has", "overdue", "soon", "none"].includes(q.due)) q.due = "any";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.from)) q.from = "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.to)) q.to = "";
  return q;
}

/** Writes the query into the URL params (defaults are left out), keeping the others. */
export function docQueryInto(sp: URLSearchParams, q: DocQuery): URLSearchParams {
  const n = new URLSearchParams(sp);
  for (const k of Object.keys(KEYS) as (keyof DocQuery)[]) {
    if (q[k] && q[k] !== EMPTY_DOC_QUERY[k]) n.set(KEYS[k], q[k]);
    else n.delete(KEYS[k]);
  }
  return n;
}

export const activeFilters = (q: DocQuery) => (Object.keys(KEYS) as (keyof DocQuery)[]).filter((k) => k !== "dateField" && q[k] !== EMPTY_DOC_QUERY[k]).length;

/** Vietnamese-insensitive folding: "Đề cương" matches "de cuong". */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();
const has = (hay: string | null | undefined, needle: string) => !needle || fold(hay ?? "").includes(fold(needle));
/** All words of the query must appear (any order). */
const allWords = (hay: string, needle: string) => fold(needle).split(" ").filter(Boolean).every((w) => hay.includes(w));

export function docSearchText(d: PrivateDocument): string {
  return fold([d.fileName, d.subject, d.number, d.issuer, d.unit, d.signatory, d.category, d.topic, d.notes, d.extraction?.topic, ...(d.extraction?.summary ?? []), ...(d.log ?? []).map((l) => l.text)].filter(Boolean).join(" "));
}

export function matchesDocQuery(d: PrivateDocument, q: DocQuery, today: DateOnly): boolean {
  if (q.text && !allWords(docSearchText(d), q.text)) return false;
  if (!has(d.number ?? d.textRead?.fields.number ?? d.extraction?.fields.number, q.number) && !has(d.fileName, q.number)) return false;
  if (q.kind && fold(docKind(d) ?? "") !== fold(q.kind)) return false;
  if (!has([d.issuer, d.textRead?.fields.issuer, d.unit].filter(Boolean).join(" "), q.issuer)) return false;
  if (!has(d.signatory ?? d.textRead?.fields.signatory, q.signatory)) return false;
  const date = q.dateField === "issued" ? d.issuedDate : docReceived(d);
  if ((q.from || q.to) && !date) return false;
  if (q.from && date! < q.from) return false;
  if (q.to && date! > q.to) return false;
  const st = docState(d);
  if (q.state !== "all" && st !== q.state) return false;
  if (q.due === "has" && !d.deadline) return false;
  if (q.due === "none" && d.deadline) return false;
  if (q.due === "overdue" && !(st === "open" && d.deadline && d.deadline < today)) return false;
  if (q.due === "soon" && !(st === "open" && d.deadline && d.deadline >= today && d.deadline <= addDays(today, 7))) return false;
  return true;
}

/** Row tone in the register: overdue red, ≤ 3 days amber, handled/reference muted. */
export function docTone(d: PrivateDocument, today: DateOnly): "overdue" | "soon" | "closed" | null {
  const st = docState(d);
  if (st !== "open") return "closed";
  if (!d.deadline) return null;
  if (d.deadline < today) return "overdue";
  return diffDays(today, d.deadline) <= 3 ? "soon" : null;
}

const dmy = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
const cell = (v: string | number | null | undefined) => {
  const s = String(v ?? "");
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Sổ công văn đến as CSV (UTF-8 with BOM, opens in Excel). Rows oldest first, numbered. */
export function docRegisterCsv(docs: PrivateDocument[]): string {
  const head = ["STT", "Ngày đến", "Số ký hiệu", "Loại", "Ngày ban hành", "Nơi ban hành", "Người ký", "Trích yếu", "Nhóm", "Chủ đề", "Phân loại", "Hạn xử lý", "Trạng thái", "Ngày xử lý", "Tiến độ", "Nhật ký xử lý", "Liên kết"];
  const rows = [...docs]
    .sort((a, b) => docReceived(a).localeCompare(docReceived(b)) || a.createdAt.localeCompare(b.createdAt))
    .map((d, i) => {
      const t = docTimeliness(d);
      const { rest } = splitDocKind(d.subject ?? "");
      return [
        i + 1,
        dmy(docReceived(d)),
        d.number ?? d.textRead?.fields.number ?? "",
        docKind(d) ?? "",
        dmy(d.issuedDate),
        d.issuer ?? d.textRead?.fields.issuer ?? "",
        d.signatory ?? d.textRead?.fields.signatory ?? "",
        rest || d.fileName,
        d.category ?? "",
        d.topic ?? "",
        d.classification === "confidential" ? "Mật" : d.classification === "public" ? "Công khai" : "Nội bộ",
        dmy(d.deadline),
        DOC_STATE_LABEL[docState(d)],
        d.doneAt ? dmy(vnDateOf(d.doneAt)) : "",
        t ? (t.onTime ? "Đúng hạn" : `Trễ ${t.lateDays} ngày`) : "",
        (d.log ?? []).map((l) => `${dmy(vnDateOf(l.at))}: ${l.text}`).join(" | "),
        d.driveUrl ?? "",
      ].map(cell).join(",");
    });
  return `\uFEFF${[head.join(","), ...rows].join("\r\n")}\r\n`;
}
