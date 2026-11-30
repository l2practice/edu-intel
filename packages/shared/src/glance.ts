import { z } from "zod";
import { isDateOnly } from "./time";

/**
 * Brief "At a Glance" summary: a TL;DR plus the owner's field list for the document type
 * (general / công văn / văn bản pháp quy / nghị quyết–đề án / tin tức / bài báo khoa học).
 * Each field is a few short bullets; the model may pick a simple visual form only when the
 * content calls for it (table, timeline, steps, metrics, checklist, groups). Empty fields are
 * omitted. Items that state a date or number must carry a verbatim quote that contains it.
 */

export const DOC_TYPES = ["cong_van", "van_ban_phap_quy", "nghi_quyet_de_an", "quyet_dinh", "tin_tuc", "bai_bao_khoa_hoc", "khac"] as const;
export type GlanceDocType = (typeof DOC_TYPES)[number];
export const DOC_TYPE_LABEL: Record<GlanceDocType, string> = {
  cong_van: "Công văn · Thông báo",
  van_ban_phap_quy: "Nghị định · Thông tư · Quy định",
  nghi_quyet_de_an: "Nghị quyết · Chiến lược · Đề án",
  quyet_dinh: "Quyết định",
  tin_tuc: "Tin tức chuyên ngành",
  bai_bao_khoa_hoc: "Bài báo khoa học",
  khac: "Tài liệu khác",
};

export const DOC_STATUS = ["official", "draft", "proposal", "unknown"] as const;
export const DOC_STATUS_LABEL: Record<(typeof DOC_STATUS)[number], string> = { official: "Chính thức", draft: "Dự thảo", proposal: "Đề xuất / chưa thông qua", unknown: "Chưa rõ tình trạng" };

/** bullets (default) · table (so sánh/quyền–nghĩa vụ) · timeline (mốc) · steps (quy trình) · metrics (số liệu) · checklist (việc cần làm) · groups (nhóm nội dung). */
export const FORMS = ["bullets", "table", "timeline", "steps", "metrics", "checklist", "groups"] as const;
export type Form = (typeof FORMS)[number];

export const BriefItem = z.object({
  /** table: row label · metrics: caption · groups: group name · checklist: owner */
  label: z.string().max(80).nullable().optional(),
  text: z.string().min(1).max(300),
  /** table with a before/after comparison */
  before: z.string().max(160).nullable().optional(),
  /** metrics: the number to show (must appear in the quote) */
  value: z.string().max(40).nullable().optional(),
  /** timeline/checklist: YYYY-MM-DD (must appear in the quote) */
  date: z.string().refine(isDateOnly).nullable().optional(),
  quote: z.string().max(600).nullable().optional(),
  locator: z.string().max(120).nullable().optional(),
});
export type BriefItem = z.infer<typeof BriefItem>;

export const BriefSection = z.object({ title: z.string().min(1).max(60), form: z.enum(FORMS), items: z.array(BriefItem).min(1).max(8) });
export type BriefSection = z.infer<typeof BriefSection>;

export const GlanceOutput = z.object({
  docType: z.enum(DOC_TYPES),
  status: z.enum(DOC_STATUS).default("unknown"),
  tldr: z.string().min(1).max(320),
  sections: z.array(BriefSection).max(14).default([]),
});
export type GlanceOutput = z.infer<typeof GlanceOutput>;

/** Kinds kept for the legacy legal-event timeline (no longer produced by the brief prompt). */
export const LEGAL_DATE_KINDS = ["effective", "provision_effective", "transitional_deadline", "report_deadline", "expiry", "deadline"] as const;

// ───────────── Gemini responseSchema ─────────────

const S = { type: "STRING" };
const NS = { type: "STRING", nullable: true };

export function glanceItemSchema(): Record<string, unknown> {
  return {
    type: "OBJECT",
    properties: {
      itemId: S,
      docType: { type: "STRING", enum: [...DOC_TYPES] },
      status: { type: "STRING", enum: [...DOC_STATUS] },
      tldr: S,
      sections: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            title: S,
            form: { type: "STRING", enum: [...FORMS] },
            items: { type: "ARRAY", items: { type: "OBJECT", properties: { label: NS, text: S, before: NS, value: NS, date: NS, quote: NS, locator: NS }, required: ["text"] } },
          },
          required: ["title", "form", "items"],
        },
      },
      relevance: { type: "OBJECT", properties: { level: { type: "STRING", enum: ["high", "medium", "low", "none"] }, reason: S }, required: ["level", "reason"] },
    },
    required: ["itemId", "docType", "tldr", "sections", "relevance"],
  };
}

export const GLANCE_INSTRUCTION = `MỤC TIÊU: tóm tắt NGẮN để đọc trong 10–20 giây.
- docType: cong_van | van_ban_phap_quy (nghị định, thông tư, quy định) | nghi_quyet_de_an (nghị quyết, chiến lược, đề án) | quyet_dinh | tin_tuc | bai_bao_khoa_hoc | khac.
- status: official | draft (dự thảo) | proposal (đề xuất chưa thông qua) | unknown.
- tldr: MỘT câu ≤ 40 từ: nếu chỉ đọc một câu, cần biết điều gì.
- sections: title PHẢI là ĐÚNG tên trường trong danh sách của loại tài liệu dưới đây (không tự đặt tên khác, không gộp trường), theo thứ tự; BỎ trường không có thông tin. Mỗi trường 1–3 gạch đầu dòng (riêng "Các quy định quan trọng" và "Văn bản kèm theo" tối đa 6), mỗi dòng ≤ 20 từ, cụm từ ngắn.
- VĂN BẢN KÈM THEO: nhiều thông tư/nghị định/quyết định chỉ có vài điều "ban hành kèm theo" một Quy chế, Quy định, Nội quy, Điều lệ, Chương trình, Danh mục hoặc Phụ lục — NỘI DUNG CHÍNH NẰM Ở PHẦN KÈM THEO. Phải đọc HẾT tài liệu và lấy "Phạm vi", "Đối tượng", "Các quy định quan trọng", "Quyền lợi & nghĩa vụ", "Ngoại lệ"… từ phần kèm theo (locator ghi rõ, ví dụ "Quy chế, Điều 5" hoặc "Nội quy, mục 3"). Thêm trường "Văn bản kèm theo": mỗi văn bản kèm theo một dòng (label = tên văn bản, text = nội dung chính).
  • Chung (quyet_dinh, khac): Nội dung · Mục đích · Đối tượng · Thời gian · Trọng tâm · Số liệu · Điểm mới · Tác động · Hành động.
  • cong_van: Số hiệu & cơ quan ban hành · Ngày ban hành · Mục đích · Đối tượng thực hiện · Nhiệm vụ cần thực hiện · Thời hạn hoàn thành · Hồ sơ, biểu mẫu cần nộp · Nơi tiếp nhận, người phụ trách · Trách nhiệm của đơn vị.
  • van_ban_phap_quy: Số hiệu, tên văn bản, cơ quan ban hành · Văn bản kèm theo · Phạm vi điều chỉnh · Đối tượng áp dụng · Ngày có hiệu lực · Các quy định quan trọng · Điểm mới · Quyền lợi & nghĩa vụ · Ngoại lệ · Điều khoản chuyển tiếp · Tình trạng hiệu lực · Tác động đến trường, khoa, giảng viên · Công việc cần thực hiện.
  • nghi_quyet_de_an: Tầm nhìn · Mục tiêu · Chỉ tiêu · Ưu tiên · Giải pháp · Lộ trình · Nguồn lực · Trách nhiệm · Cơ hội cho ngành, trường, giảng viên.
  • tin_tuc: Sự kiện chính · Bối cảnh · Dữ kiện quan trọng · Số liệu · Các bên liên quan · Nguyên nhân · Hệ quả · Xu hướng · Ý nghĩa với giáo dục đại học/Sư phạm tiếng Anh · Cần theo dõi · Độ tin cậy nguồn.
  • bai_bao_khoa_hoc: Vấn đề nghiên cứu · Khoảng trống · Câu hỏi nghiên cứu · Phương pháp · Đối tượng & cỡ mẫu · Kết quả nổi bật · Số liệu thống kê · Ý nghĩa · Hạn chế · Ứng dụng vào giảng dạy · Hướng nghiên cứu tiếp.
- form: mặc định "bullets". Chỉ đổi khi nội dung đúng bản chất: "table" khi so sánh cũ–mới (before = cũ, text = mới, label = nội dung) hoặc quyền/nghĩa vụ theo đối tượng (label = đối tượng); "timeline" cho các mốc (date); "steps" cho quy trình theo thứ tự; "metrics" cho số liệu (value + text là chú thích); "checklist" cho việc cần làm (label = đơn vị thực hiện, date = hạn nếu có); "groups" cho nhóm nội dung ngang hàng (label = tên nhóm, text = các ý).
- Dòng nào nêu ngày, con số hoặc yêu cầu của văn bản: kèm quote (trích NGUYÊN VĂN, chứa đúng ngày/số đó) và locator (Điều/Khoản/Điểm/trang nếu có). Dòng nhận định/suy luận (tác động, ý nghĩa, cơ hội): không quote và mở đầu bằng "AI: ".
- Không nhầm ngày ban hành, ngày công bố, ngày hiệu lực, thời hạn. Phân biệt dữ kiện, ý kiến, đề xuất, dự báo. Không khẳng định tình trạng hiệu lực nếu nguồn không ghi.
- Bọc **…** quanh số liệu, thời hạn, từ khoá quan trọng.`;

// ───────────── Lenient coercion ─────────────

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const plain = (v: unknown, max: number): string | null => str(typeof v === "string" ? v.replace(/\*\*/g, "") : v, max);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []);
const oneOf = <T extends string>(v: unknown, xs: readonly T[], d: T | null): T | null => (xs.includes(v as T) ? (v as T) : d);

/** Returns null when the reply has no brief (older prompt shape). */
export function coerceGlance(a: Record<string, unknown>, _sid?: string): GlanceOutput | null {
  const tldr = str(a.tldr, 320);
  const docType = oneOf(a.docType, DOC_TYPES, null);
  if (!tldr || !docType) return null;
  const sections = arr(a.sections)
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const title = plain(o.title, 60);
      const items = arr(o.items)
        .map((it) => {
          if (typeof it === "string") return str(it, 300) ? { text: str(it, 300)! } : null;
          const i = (it ?? {}) as Record<string, unknown>;
          const text = str(i.text, 300);
          if (!text) return null;
          const d = str(i.date, 10);
          return { label: plain(i.label, 80), text, before: plain(i.before, 160), value: plain(i.value, 40), date: d && isDateOnly(d) ? d : null, quote: str(i.quote, 600), locator: plain(i.locator, 120) };
        })
        .filter((i): i is NonNullable<typeof i> => !!i)
        .slice(0, 8);
      return title && items.length ? { title, form: oneOf(o.form, FORMS, "bullets")!, items } : null;
    })
    .filter((s): s is NonNullable<typeof s> => !!s)
    .slice(0, 14);
  const r = GlanceOutput.safeParse({ docType, status: oneOf(a.status, DOC_STATUS, "unknown"), tldr, sections });
  return r.success ? r.data : null;
}

// ───────────── Verification ─────────────

export function dateForms(iso: string): string[] {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const p = (n: number) => String(n).padStart(2, "0");
  return [`${d}/${m}/${y}`, `${p(d)}/${p(m)}/${y}`, `${d}-${m}-${y}`, `${p(d)}-${p(m)}-${y}`, `ngày ${d} tháng ${m} năm ${y}`, `ngày ${p(d)} tháng ${p(m)} năm ${y}`, `${d}.${m}.${y}`, iso];
}
const digitsIn = (s: string) => s.match(/\d+(?:[.,]\d+)?/g) ?? [];

/**
 * `found(quote)` says whether a quote is verified for this document (verbatim text match for
 * HTML, always true for PDFs which cannot be text-checked here). An item with a quote that is not
 * found is dropped (it claimed a source it does not have). A date or number shown as data must
 * sit inside its own verified quote; otherwise the item is dropped.
 */
export function verifyGlance(g: GlanceOutput, found: (quote: string) => boolean, normalize: (s: string) => string): { glance: GlanceOutput; dropped: number } {
  let dropped = 0;
  const sections = g.sections
    .map((s) => ({
      ...s,
      items: s.items.filter((i) => {
        const qOk = !!i.quote && found(i.quote);
        const q = qOk ? normalize(i.quote!) : "";
        const pass =
          (!i.quote || qOk) &&
          (!i.date || (qOk && dateForms(i.date).some((f) => q.includes(f)))) &&
          (!i.value || digitsIn(i.value).length === 0 || (qOk && digitsIn(i.value).every((n) => q.includes(n))));
        if (!pass) dropped++;
        return pass;
      }),
    }))
    .filter((s) => s.items.length);
  return { glance: { ...g, sections }, dropped };
}

/** Split "**bold**" markup into segments for safe rendering (no HTML). */
export function boldSegments(s: string): { text: string; bold: boolean }[] {
  return s.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((t) => (t.startsWith("**") && t.endsWith("**") && t.length > 4 ? { text: t.slice(2, -2), bold: true } : { text: t.replace(/\*\*/g, ""), bold: false }));
}
export const stripBold = (s: string) => s.replace(/\*\*/g, "");
