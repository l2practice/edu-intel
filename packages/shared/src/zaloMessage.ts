import { dnuGroupOfTopic } from "./dnuGroups";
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

/** Keyword fallback for the owner's taxonomy (used when AI may not read the titles). Order matters. */
const RULES: [RegExp, string][] = [
  [/thi kết thúc học phần|lịch thi|coi thi|dời lịch thi/i, "Lịch thi và phân công coi thi"],
  [/đề thi|ngân hàng câu hỏi/i, "Nộp đề thi và ngân hàng câu hỏi"],
  [/chấm thi|phúc khảo/i, "Chấm thi và phúc khảo"],
  [/kiểm định|minh chứng|khảo sát|đảm bảo chất lượng/i, "Kiểm định chất lượng, minh chứng, khảo sát"],
  [/thời khóa biểu|thời khoá biểu|phân công giảng dạy/i, "Thời khóa biểu và phân công giảng dạy"],
  [/đề cương/i, "Rà soát đề cương chi tiết học phần"],
  [/thực tập|khóa luận|khoá luận/i, "Thực tập và khóa luận tốt nghiệp"],
  [/nhập điểm|điểm quá trình/i, "Nhập điểm quá trình"],
  [/dự giờ|thao giảng|sinh hoạt chuyên môn/i, "Sinh hoạt chuyên môn, dự giờ, thao giảng"],
  [/nghỉ lễ|dạy bù|đổi phòng|kế hoạch (học tập|đào tạo)|lịch học|thay đổi lịch|đào tạo thường xuyên|vừa làm vừa học/i, "Điều chỉnh kế hoạch học tập (nghỉ lễ, dạy bù, đổi phòng)"],
  [/quy chế đào tạo|chương trình đào tạo|chuẩn đầu ra|đào tạo trình độ|học chế tín chỉ|tuyển sinh/i, "Quy chế và chương trình đào tạo"],
  [/nghị quyết.*(đảng|nq\/đu|nq\/tw)|\d+-nq\/(đu|tw|tu)|đảng bộ|đảng ủy|đảng uỷ|chi bộ|đảng viên/i, "Sinh hoạt Đảng và phong trào"],
  [/thâm niên/i, "Phụ cấp thâm niên nhà giáo"],
  [/thu nhập tăng thêm|thưởng lễ|thưởng tết|chi tiêu nội bộ/i, "Thu nhập tăng thêm và thưởng lễ"],
  [/thưởng.*(bài báo|công bố|scopus|wos|sáng chế|giáo trình)/i, "Thưởng công bố khoa học và sở hữu trí tuệ"],
  [/đề tài|nckh|nghiên cứu khoa học/i, "Đăng ký đề tài NCKH"],
  [/nghiệm thu|quy đổi giờ/i, "Nghiệm thu và quy đổi giờ NCKH"],
  [/hội thảo|tạp chí|bài báo|tham luận/i, "Mời viết bài hội thảo, tạp chí"],
  [/tập huấn|bồi dưỡng/i, "Tập huấn, bồi dưỡng chuyên môn"],
  [/khối lượng|kê khai giờ|định mức giờ/i, "Kê khai khối lượng công tác"],
  [/đánh giá.*xếp loại|xếp loại.*viên chức|đánh giá viên chức/i, "Đánh giá viên chức cuối năm"],
  [/nâng bậc lương|nâng lương|cử đi học|chức danh nghề nghiệp/i, "Chế độ nhân sự (lương, cử đi học, chức danh)"],
  [/tài sản|phòng cháy|pccc|trực lễ|trực tết|quy chế nội bộ|hồ sơ điện tử|lưu trữ|chữ ký|con dấu|giới thiệu chức danh|mẫu dấu/i, "Hành chính định kỳ (kê khai tài sản, PCCC, trực lễ, quy chế)"],
  [/lao động tiên tiến|chiến sĩ thi đua|danh hiệu thi đua|bình xét thi đua/i, "Bình xét danh hiệu thi đua"],
  [/bằng khen|nhà giáo ưu tú|nhà giáo nhân dân/i, "Khen thưởng cấp cao, Nhà giáo Ưu tú/Nhân dân"],
  [/hướng dẫn sinh viên đạt giải|eur[eé]ka|olympic/i, "Khen thưởng hướng dẫn sinh viên đạt giải"],
  [/khen thưởng/i, "Khen thưởng đột xuất theo chuyên đề"],
  [/hỗ trợ kinh phí|đề án 89|nghiên cứu sinh/i, "Hỗ trợ kinh phí đào tạo và nghiên cứu"],
  [/khám sức khỏe|khám sức khoẻ|bảo hiểm sức kh/i, "Chăm sóc sức khỏe"],
  [/công đoàn|nghỉ dưỡng|thăm hỏi/i, "Phúc lợi Công đoàn"],
  [/cố vấn học tập|sinh hoạt lớp|điểm rèn luyện|cảnh báo học vụ/i, "Cố vấn học tập"],
  [/chi bộ|đảng viên|học tập nghị quyết|đoàn thanh niên|hội thi|cuộc thi|phong trào|ma túy|ma tuý|tình nguyện|văn nghệ/i, "Sinh hoạt Đảng và phong trào"],
  [/lương|phụ cấp|thù lao|thanh toán|thuế thu nhập|chế độ hỗ trợ/i, "Tài chính – kế toán (lương, thù lao, vượt giờ, thuế TNCN)"],
];

export function classifyTitleByKeywords(title: string): { group: string | null; topic: string | null } {
  for (const [re, topic] of RULES) if (re.test(title)) return { topic, group: dnuGroupOfTopic(topic) };
  return { group: null, topic: null };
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
