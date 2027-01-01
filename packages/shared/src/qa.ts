import { foldVi } from "./html";
import type { PrivateDocument, Task } from "./schemas";
import { periodOf } from "./stats";
import { addDays, type DateOnly, diffDays } from "./time";

/**
 * Hỏi đáp: questions about the owner's own records are answered from stored fields (no AI);
 * only open questions ("quy định … là gì?") go to the AI over authorised sources.
 */

// ───────────────────────── Search (BM25 over folded syllables + syllable pairs) ─────────────────────────

const STOP = new Set(
  "a ai anh ban bao bi cac cai can cho chua chi co con cua da dang de den di do duoc em gi gium giup ha hay hoi khi khong kia la lam len luc ma minh moi mot muon nao nay ne neu nhe nhi nhung nua o ong phai ra roi sao se sau tai the thi thay thoi toi tren trong tu va van ve vi voi vay xem xin".split(" "),
);

/** Folded words plus adjacent pairs, so "đào tạo" matches as a phrase, not two loose syllables. */
export function qaTokens(s: string, dropStop = true): string[] {
  const words = foldVi(s).split(/[^a-z0-9]+/).filter((w) => w.length > 0);
  const kept = dropStop ? words.filter((w) => !STOP.has(w)) : words;
  const out = kept.filter((w) => w.length >= 2 || /\d/.test(w));
  for (let i = 0; i + 1 < words.length; i++) if (!STOP.has(words[i]!) || !STOP.has(words[i + 1]!)) out.push(`${words[i]}_${words[i + 1]}`);
  return out;
}

/** BM25 (k1 = 1.5, b = 0.75). Documents with no query term are dropped. */
export function bm25<T>(docs: T[], text: (d: T) => string, query: string | string[], limit = 20): { doc: T; score: number }[] {
  const q = [...new Set(Array.isArray(query) ? query : qaTokens(query))];
  if (!q.length || !docs.length) return [];
  const tf = docs.map((d) => {
    const m = new Map<string, number>();
    const toks = qaTokens(text(d), false);
    for (const t of toks) m.set(t, (m.get(t) ?? 0) + 1);
    return { m, len: toks.length };
  });
  const avg = tf.reduce((s, x) => s + x.len, 0) / docs.length || 1;
  const idf = new Map(q.map((t) => {
    const n = tf.filter((x) => x.m.has(t)).length;
    return [t, Math.log(1 + (docs.length - n + 0.5) / (n + 0.5))];
  }));
  return docs
    .map((doc, i) => {
      const { m, len } = tf[i]!;
      let score = 0;
      for (const t of q) {
        const f = m.get(t);
        if (f) score += idf.get(t)! * ((f * 2.5) / (f + 1.5 * (0.25 + (0.75 * len) / avg)));
      }
      return { doc, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// ───────────────────────── Understanding the question ─────────────────────────

export type QaIntent = "deadlines" | "docs" | "open_docs" | "count" | "lookup" | "free";
export interface QaRange { from: DateOnly; to: DateOnly; label: string }
export interface ParsedQuestion { intent: QaIntent; range: QaRange | null; number: string | null; terms: string[]; wantsExplanation: boolean }

const dm = (d: DateOnly) => `${d.slice(8)}/${d.slice(5, 7)}`;
const pad = (n: number) => String(n).padStart(2, "0");
const monthRange = (y: number, m: number): QaRange => {
  const from = `${y}-${pad(m)}-01`;
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`;
  return { from, to: addDays(next, -1), label: `tháng ${m}/${y}` };
};

/** Words that only express time or intent; they are removed from the search terms. */
const FRAME = /\b(hom nay|ngay mai|tuan nay|tuan sau|tuan toi|tuan truoc|thang nay|thang sau|thang toi|thang truoc|nam hoc nay|nam nay|\d+ ngay toi|sap toi|gan day|moi nhat|moi|han chot|han nop|den han|qua han|het han|deadline|han|cong van|van ban|thong bao|cv|so|bao nhieu|may|so luong|chua xu ly|da xu ly|xu ly|nhan duoc|nhan|gui|liet ke|danh sach|tim|nhung|cac|nao|gi|ve viec|noi dung|tom tat)\b/g;

export function parseQuestion(question: string, today: DateOnly): ParsedQuestion {
  const f = ` ${foldVi(question).replace(/\s+/g, " ")} `;
  const has = (re: RegExp) => re.test(f);
  const [y, m] = today.split("-").map(Number) as [number, number];

  let range: QaRange | null = null;
  const week = (anchor: DateOnly, label: string): QaRange => { const p = periodOf(anchor, "week"); return { from: p.from, to: p.to, label }; };
  let mm: RegExpMatchArray | null;
  if (has(/\bhom nay\b/)) range = { from: today, to: today, label: "hôm nay" };
  else if (has(/\bngay mai\b/)) range = { from: addDays(today, 1), to: addDays(today, 1), label: "ngày mai" };
  else if (has(/\btuan (sau|toi)\b/)) range = week(addDays(today, 7), "tuần sau");
  else if (has(/\btuan truoc\b/)) range = week(addDays(today, -7), "tuần trước");
  else if (has(/\btuan nay\b/)) range = week(today, "tuần này");
  else if (has(/\bthang (sau|toi)\b/)) range = { ...monthRange(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1), label: "tháng sau" };
  else if (has(/\bthang truoc\b/)) range = { ...monthRange(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1), label: "tháng trước" };
  else if (has(/\bthang nay\b/)) range = { ...monthRange(y, m), label: "tháng này" };
  else if ((mm = f.match(/\bthang (\d{1,2})(?:\s*(?:nam|\/)\s*(\d{4}))?\b/)) && Number(mm[1]) >= 1 && Number(mm[1]) <= 12) range = monthRange(mm[2] ? Number(mm[2]) : y, Number(mm[1]));
  else if (has(/\bnam hoc nay\b/)) { const p = periodOf(today, "school_year"); range = { from: p.from, to: p.to, label: p.label.toLowerCase() }; }
  else if ((mm = f.match(/\b(\d{1,3}) ngay toi\b/))) range = { from: today, to: addDays(today, Number(mm[1])), label: `${mm[1]} ngày tới` };
  else if ((mm = f.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/)) && Number(mm[2]) <= 12 && Number(mm[1]) <= 31) {
    const d = `${mm[3] ?? y}-${pad(Number(mm[2]))}-${pad(Number(mm[1]))}`;
    range = { from: d, to: d, label: dm(d) };
  }

  // A document number: "123/TB-ĐHĐN", "số 123", "CV 45".
  const num = question.match(/\b\d{1,5}\s*\/\s*(?:\d{4}\s*\/\s*)?[A-Za-zĐđ][\wĐđ-]*(?:\/[\wĐđ-]+)*/u)?.[0]?.replace(/\s+/g, "") ?? f.match(/\b(?:so|cv|cong van so)\s+(\d{1,5})\b/)?.[1] ?? null;

  const wantsExplanation = has(/\b(la gi|nhu the nao|the nao|ra sao|tai sao|vi sao|giai thich|quy dinh gi|noi gi|y nghia|anh huong|khac gi|so sanh|phan tich)\b/);
  const deadline = has(/\b(han|deadline|han chot|han nop|den han|qua han|het han|phai nop|can nop|phai hoan thanh)\b/);
  const open = has(/\bchua xu ly\b/);
  const count = has(/\b(bao nhieu|may cong van|may van ban|so luong|dem)\b/);
  const docs = has(/\b(cong van|van ban|thong bao|ke hoach|quyet dinh|cv|giay moi|to trinh)\b/);

  const intent: QaIntent = num ? "lookup" : deadline ? "deadlines" : open ? "open_docs" : count ? "count" : docs ? "docs" : "free";
  const stripped = f.replace(FRAME, " ").replace(/\b\d{1,2}\/\d{1,2}(\/\d{4})?\b/g, " ").replace(/\bthang \d{1,2}\b/g, " ");
  const terms = qaTokens(num ? stripped.replace(foldVi(num), " ") : stripped);
  return { intent, range, number: num, terms, wantsExplanation };
}

// ───────────────────────── Answers from stored records ─────────────────────────

export interface QaRow {
  id: string;
  docId: string | null;
  number: string | null;
  title: string;
  issuer: string | null;
  receivedDate: DateOnly | null;
  dueDate: DateOnly | null;
  done: boolean | null;
  url: string | null;
  confidential: boolean;
  summary: string[];
}
export interface DataAnswer { kind: Exclude<QaIntent, "free">; heading: string; rows: QaRow[]; total: number; empty: string }

const OPEN = new Set<Task["status"]>(["todo", "in_progress"]);
const docDay = (d: PrivateDocument) => d.receivedDate ?? d.createdAt.slice(0, 10);
const docText = (d: PrivateDocument) => [d.number, d.subject, d.subject, d.fileName, d.issuer, d.unit, d.category, d.topic, d.textRead?.fields.issuer, d.extraction?.kind, ...(d.extraction?.summary ?? [])].filter(Boolean).join(" ");
const inRange = (d: DateOnly | null, r: QaRange | null) => !r || (!!d && d >= r.from && d <= r.to);

export function docRow(d: PrivateDocument): QaRow {
  return {
    id: d.id, docId: d.id, number: d.number, title: d.subject ?? d.fileName, issuer: d.issuer ?? d.textRead?.fields.issuer ?? d.unit, receivedDate: d.receivedDate,
    dueDate: d.deadline, done: d.done, url: d.driveUrl, confidential: d.classification === "confidential", summary: (d.extraction?.summary ?? []).slice(0, 3),
  };
}

/** Null when the question is not about the owner's records (→ AI over sources). */
export function answerData(p: ParsedQuestion, x: { today: DateOnly; docs: PrivateDocument[]; tasks: Task[] }): DataAnswer | null {
  if (p.intent === "free") return null;
  const live = x.docs.filter((d) => !d.archived);
  const byId = new Map(live.map((d) => [d.id, d]));
  const when = p.range ? ` ${p.range.label}` : "";

  if (p.intent === "deadlines") {
    // A range that contains today also lists what is already overdue and still open.
    const base = p.range ?? { from: "0000-01-01", to: addDays(x.today, 14), label: "" };
    const r = base.from <= x.today && base.to >= x.today ? { ...base, from: "0000-01-01" } : base;
    let tasks = x.tasks.filter((t) => OPEN.has(t.status) && t.dueDate && t.dueDate >= r.from && t.dueDate <= r.to);
    if (p.terms.length) {
      const hit = new Set(bm25(tasks, (t) => `${t.title} ${t.notes ?? ""} ${docText(byId.get(t.id.replace(/^task_doc_/, "")) ?? ({} as PrivateDocument))}`, p.terms, 200).map((h) => h.doc.id));
      tasks = tasks.filter((t) => hit.has(t.id));
    }
    tasks.sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
    const rows = tasks.map((t): QaRow => {
      const d = t.id.startsWith("task_doc_") ? byId.get(t.id.slice(9)) : undefined;
      return d ? { ...docRow(d), id: t.id, dueDate: t.dueDate, done: false } : { id: t.id, docId: null, number: null, title: t.title, issuer: null, receivedDate: null, dueDate: t.dueDate, done: false, url: null, confidential: false, summary: [] };
    });
    return { kind: "deadlines", heading: p.range ? `Hạn${when}` : "Hạn còn mở (quá hạn và 14 ngày tới)", rows, total: rows.length, empty: `Không có hạn nào${when || " trong 14 ngày tới"}.` };
  }

  let docs = live.filter((d) => inRange(docDay(d), p.range));
  if (p.intent === "lookup" && p.number) {
    const n = foldVi(p.number).replace(/\s+/g, "");
    const exact = docs.filter((d) => {
      const dn = foldVi(d.number ?? "").replace(/\s+/g, "");
      return dn && (n.includes("/") ? dn === n || dn.startsWith(n) || n.startsWith(dn) : dn.split("/")[0] === n);
    });
    docs = exact.length ? exact : docs.filter((d) => foldVi(`${d.fileName} ${d.subject ?? ""}`).includes(n));
  }
  if (p.intent === "open_docs") docs = docs.filter((d) => !d.done && !d.reference);
  if (p.terms.length && p.intent !== "lookup") {
    docs = bm25(docs, docText, p.terms, 500).map((h) => h.doc);
  } else {
    docs.sort((a, b) => docDay(b).localeCompare(docDay(a)));
  }
  const rows = docs.map(docRow);
  const about = p.terms.length && p.intent !== "lookup" ? " khớp từ khoá" : "";
  const heading =
    p.intent === "lookup" ? `Công văn số ${p.number}` : p.intent === "open_docs" ? `Công văn chưa xử lý${when}${about}` : p.intent === "count" ? `Số công văn${when}${about}: ${rows.length}` : `Công văn${when}${about}`;
  return { kind: p.intent, heading, rows, total: rows.length, empty: p.intent === "lookup" ? `Không tìm thấy công văn số ${p.number} trong dữ liệu đã lưu.` : `Không có công văn nào${when}${about}.` };
}

// ───────────────────────── Telegram text ─────────────────────────

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export function rowLine(r: QaRow, today: DateOnly): string {
  if (r.confidential) return `🔒 Công văn Mật${r.dueDate ? ` — hạn ${dm(r.dueDate)}` : r.receivedDate ? ` — nhận ${dm(r.receivedDate)}` : ""} (mở app để xem)`;
  const due = r.dueDate ? (() => { const n = diffDays(today, r.dueDate); return ` — hạn ${dm(r.dueDate)} (${n < 0 ? `trễ ${-n} ngày` : n === 0 ? "hôm nay" : `còn ${n} ngày`})`; })() : "";
  const head = `${r.number ? `<b>${esc(r.number)}</b> ` : ""}${esc(r.title.slice(0, 160))}`;
  const meta = [r.issuer, r.receivedDate ? `nhận ${dm(r.receivedDate)}` : null, r.done ? "đã xử lý" : null].filter(Boolean).join(" · ");
  return `${r.url ? `<a href="${esc(r.url)}">${head}</a>` : head}${due}${meta ? `\n  <i>${esc(meta)}</i>` : ""}`;
}

export function dataAnswerTelegram(a: DataAnswer, today: DateOnly, appUrl: string | null, max = 12): string {
  if (!a.rows.length) return a.empty;
  const lines = a.rows.slice(0, max).map((r) => `• ${rowLine(r, today)}`);
  if (a.kind === "lookup" && a.rows.length === 1 && !a.rows[0]!.confidential) for (const s of a.rows[0]!.summary) lines.push(`  – ${esc(s)}`);
  if (a.rows.length > max) lines.push(`… và ${a.rows.length - max} mục nữa${appUrl ? ` — <a href="${esc(new URL("cong-van-dnu", appUrl).toString())}">xem trong app</a>` : ""}`);
  return `<b>${esc(a.heading)}</b>${a.kind === "count" ? "" : ` (${a.total})`}\n${lines.join("\n")}`.slice(0, 4000);
}
