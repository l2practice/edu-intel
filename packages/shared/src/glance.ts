import { z } from "zod";
import { isDateOnly } from "./time";

/**
 * "At a Glance" analysis (Actionable Intelligence). One shape for every document type; the model
 * fills only the fields that fit the type and leaves the rest empty. Facts that matter (points,
 * figures, dates, before/after, rights, process steps, mandatory actions) carry a verbatim quote
 * and are checked against the source; AI judgements (role impact, opportunities, risks, mind map,
 * suggested actions) carry no quote and are labelled as AI opinion in the UI.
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

export const ROLES = ["truong_dai_hoc", "khoa_ngoai_ngu", "su_pham_tieng_anh", "to_truong", "giang_vien", "sinh_vien", "kiem_dinh", "nghien_cuu", "cong_nghe_ai"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = {
  truong_dai_hoc: "Trường đại học",
  khoa_ngoai_ngu: "Khoa Ngoại ngữ",
  su_pham_tieng_anh: "Ngành Sư phạm tiếng Anh",
  to_truong: "Tổ trưởng chuyên môn",
  giang_vien: "Giảng viên đại học",
  sinh_vien: "Sinh viên",
  kiem_dinh: "Kiểm định chất lượng",
  nghien_cuu: "Nghiên cứu khoa học",
  cong_nghe_ai: "Công nghệ & AI trong giáo dục",
};
/** 0 = không liên quan … 4 = rất cao. */
export const LEVEL_LABEL = ["Không liên quan", "Thấp", "Trung bình", "Cao", "Rất cao"] as const;

export const DATE_KINDS = ["issued", "published", "effective", "provision_effective", "transitional_deadline", "report_deadline", "expiry", "deadline", "phase", "event"] as const;
export type DateKind = (typeof DATE_KINDS)[number];
export const DATE_KIND_LABEL: Record<DateKind, string> = {
  issued: "Ban hành",
  published: "Công bố",
  effective: "Có hiệu lực",
  provision_effective: "Điều khoản có hiệu lực",
  transitional_deadline: "Hết chuyển tiếp",
  report_deadline: "Hạn báo cáo",
  expiry: "Hết hiệu lực",
  deadline: "Hạn thực hiện",
  phase: "Giai đoạn",
  event: "Sự kiện",
};
/** Kinds that become legal events (owner review) — the legacy `timeline`. */
export const LEGAL_DATE_KINDS = ["effective", "provision_effective", "transitional_deadline", "report_deadline", "expiry", "deadline"] as const;

export const NATURES = ["fact", "opinion", "proposal", "forecast"] as const;
export const NATURE_LABEL: Record<(typeof NATURES)[number], string> = { fact: "Dữ kiện", opinion: "Ý kiến", proposal: "Đề xuất", forecast: "Dự báo" };

const Ev = z.object({ sourceId: z.string().min(1).max(80), quote: z.string().min(4).max(600), locator: z.string().max(120).nullable().optional() });
const Claim = z.object({ text: z.string().min(1).max(600), nature: z.enum(NATURES).nullable().optional(), evidence: z.array(Ev).min(1).max(3) });

export const GlanceOutput = z.object({
  docType: z.enum(DOC_TYPES),
  status: z.enum(DOC_STATUS).default("unknown"),
  tldr: z.string().min(1).max(320),
  actionable: z
    .object({ know: z.string().max(240).nullable(), change: z.string().max(240).nullable(), impact: z.string().max(240).nullable(), do: z.string().max(240).nullable(), when: z.string().max(240).nullable() })
    .default({ know: null, change: null, impact: null, do: null, when: null }),
  purpose: z.string().max(300).nullable().default(null),
  keyFigures: z.array(z.object({ value: z.string().max(40), label: z.string().max(90), evidence: Ev })).max(6).default([]),
  keyDates: z.array(z.object({ date: z.string().refine(isDateOnly), kind: z.enum(DATE_KINDS), label: z.string().max(90), provision: z.string().max(120).nullable().optional(), evidence: Ev })).max(8).default([]),
  beforeAfter: z.array(z.object({ aspect: z.string().max(90), before: z.string().max(160), after: z.string().max(160), evidence: Ev })).max(6).default([]),
  rights: z.array(Claim).max(5).default([]),
  exceptions: z.array(Claim).max(4).default([]),
  process: z.array(Claim).max(8).default([]),
  mindMap: z.array(z.object({ group: z.string().max(40), items: z.array(z.string().max(90)).max(4) })).max(4).default([]),
  actions: z.array(z.object({ task: z.string().max(200), owner: z.string().max(100).nullable().optional(), deadline: z.string().refine(isDateOnly).nullable().optional(), required: z.boolean(), evidence: Ev.nullable().optional() })).max(6).default([]),
  roleImpact: z.array(z.object({ role: z.enum(ROLES), level: z.number().int().min(0).max(4), reason: z.string().max(200) })).max(9).default([]),
  opportunities: z.array(z.string().max(200)).max(3).default([]),
  risks: z.array(z.string().max(200)).max(3).default([]),
  whatsNext: z.array(z.string().max(200)).max(3).default([]),
  keywords: z.array(z.string().max(40)).max(8).default([]),
  research: z
    .object({
      problem: z.string().max(300).nullable(),
      gap: z.string().max(300).nullable(),
      method: z.string().max(300).nullable(),
      participants: z.string().max(200).nullable(),
      findings: z.array(z.string().max(300)).max(5),
      limitations: z.string().max(300).nullable(),
      applications: z.string().max(300).nullable(),
    })
    .nullable()
    .default(null),
});
export type GlanceOutput = z.infer<typeof GlanceOutput>;
type GEv = z.infer<typeof Ev>;
type GClaim = z.infer<typeof Claim>;

// ───────────── Gemini responseSchema (OpenAPI subset, inlined) ─────────────

const S = { type: "STRING" };
const NS = { type: "STRING", nullable: true };
const EVIDENCE = { type: "OBJECT", properties: { sourceId: S, quote: S, locator: NS }, required: ["sourceId", "quote"] };
const CLAIM = { type: "OBJECT", properties: { text: S, nature: { type: "STRING", enum: [...NATURES], nullable: true }, evidence: { type: "ARRAY", items: EVIDENCE } }, required: ["text", "evidence"] };
const SARR = { type: "ARRAY", items: S };

/** One analysis = legacy fields the rest of the system uses + the glance block. */
export function glanceItemSchema(): Record<string, unknown> {
  return {
    type: "OBJECT",
    properties: {
      itemId: S,
      docType: { type: "STRING", enum: [...DOC_TYPES] },
      status: { type: "STRING", enum: [...DOC_STATUS] },
      tldr: S,
      actionable: { type: "OBJECT", properties: { know: NS, change: NS, impact: NS, do: NS, when: NS } },
      purpose: NS,
      keyPoints: { type: "ARRAY", items: CLAIM },
      whatsNew: { type: "ARRAY", items: CLAIM },
      keyFigures: { type: "ARRAY", items: { type: "OBJECT", properties: { value: S, label: S, evidence: EVIDENCE }, required: ["value", "label", "evidence"] } },
      keyDates: { type: "ARRAY", items: { type: "OBJECT", properties: { date: S, kind: { type: "STRING", enum: [...DATE_KINDS] }, label: S, provision: NS, evidence: EVIDENCE }, required: ["date", "kind", "label", "evidence"] } },
      beforeAfter: { type: "ARRAY", items: { type: "OBJECT", properties: { aspect: S, before: S, after: S, evidence: EVIDENCE }, required: ["aspect", "before", "after", "evidence"] } },
      rights: { type: "ARRAY", items: CLAIM },
      exceptions: { type: "ARRAY", items: CLAIM },
      process: { type: "ARRAY", items: CLAIM },
      mindMap: { type: "ARRAY", items: { type: "OBJECT", properties: { group: S, items: SARR }, required: ["group", "items"] } },
      actions: { type: "ARRAY", items: { type: "OBJECT", properties: { task: S, owner: NS, deadline: NS, required: { type: "BOOLEAN" }, evidence: { ...EVIDENCE, nullable: true } }, required: ["task", "required"] } },
      audience: SARR,
      roleImpact: { type: "ARRAY", items: { type: "OBJECT", properties: { role: { type: "STRING", enum: [...ROLES] }, level: { type: "INTEGER" }, reason: S }, required: ["role", "level", "reason"] } },
      opportunities: SARR,
      risks: SARR,
      whatsNext: SARR,
      keywords: SARR,
      research: { type: "OBJECT", nullable: true, properties: { problem: NS, gap: NS, method: NS, participants: NS, findings: SARR, limitations: NS, applications: NS } },
      relevance: { type: "OBJECT", properties: { level: { type: "STRING", enum: ["high", "medium", "low", "none"] }, reason: S }, required: ["level", "reason"] },
      insufficientEvidence: { type: "BOOLEAN" },
    },
    required: ["itemId", "docType", "tldr", "keyPoints", "relevance"],
  };
}

export const GLANCE_INSTRUCTION = `MỤC TIÊU: biến tài liệu dài thành bản "At a Glance" đọc trong 10–20 giây, phục vụ HÀNH ĐỘNG (KNOW · CHANGE · IMPACT · DO · WHEN).
1. docType: cong_van (công văn, thông báo) | van_ban_phap_quy (nghị định, thông tư, quy định) | nghi_quyet_de_an (nghị quyết, chiến lược, đề án) | quyet_dinh | tin_tuc | bai_bao_khoa_hoc | khac.
   status: official | draft (dự thảo) | proposal (đề xuất, chưa thông qua) | unknown. Không khẳng định hiệu lực hiện tại nếu nguồn không ghi.
2. tldr: MỘT câu ≤ 40 từ. actionable: know/change/impact/do/when, mỗi mục ≤ 25 từ, null nếu không có.
3. Trọng tâm theo loại:
   - cong_van: ai phải làm gì, hạn nào, nộp gì, nộp ở đâu → actions (required=true kèm quote), keyDates kind=deadline.
   - van_ban_phap_quy: phạm vi, đối tượng, ngày hiệu lực, điểm mới, quyền/nghĩa vụ, ngoại lệ, chuyển tiếp → beforeAfter, rights, exceptions, keyDates (locator = Điều/Khoản/Điểm).
   - nghi_quyet_de_an: tầm nhìn, mục tiêu, chỉ tiêu (keyFigures), giải pháp, lộ trình (keyDates kind=phase) → mindMap 2–4 nhóm (vd. Mục tiêu, Chỉ tiêu, Giải pháp, Lộ trình).
   - tin_tuc: sự kiện chính, bối cảnh, số liệu, các bên liên quan, hệ quả, xu hướng, whatsNext. Gắn nature cho mỗi ý: fact | opinion | proposal | forecast.
   - bai_bao_khoa_hoc: research (problem, gap, method, participants, findings, limitations, applications).
   - Thủ tục/quy trình nhiều bước → process (theo thứ tự).
4. keyPoints 3–5 ý; whatsNew chỉ khi nguồn nói rõ thay đổi; beforeAfter chỉ khi nguồn có CẢ cũ và mới.
5. keyDates: phân biệt issued (ban hành) / published (công bố) / effective (hiệu lực) / deadline (hạn thực hiện). Ngày YYYY-MM-DD và phải xuất hiện trong quote.
6. keyFigures: con số phải có trong quote. value ngắn (vd "300 tiết", "90%", "2030").
7. actions: required=true CHỈ khi văn bản yêu cầu (kèm quote); việc AI gợi ý thì required=false, không quote.
8. roleImpact: chấm 0–4 (0 không liên quan, 1 thấp, 2 trung bình, 3 cao, 4 rất cao) cho các vai trò có liên quan: truong_dai_hoc, khoa_ngoai_ngu, su_pham_tieng_anh, to_truong, giang_vien, sinh_vien, kiem_dinh, nghien_cuu, cong_nghe_ai; reason ≤ 15 từ.
9. keywords 5–8 từ khoá. opportunities/risks/whatsNext tối đa 3, mỗi ý ≤ 20 từ.
10. TRÌNH BÀY: cụm từ ngắn, không viết đoạn dài. Bọc **…** quanh từ khoá, số liệu, thời hạn quan trọng (trong tldr, actionable, text). Bỏ trống ([] hoặc null) mọi mục không phù hợp — không bịa cho đủ.`;

// ───────────── Lenient coercion ─────────────

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const plain = (v: unknown, max: number): string | null => str(typeof v === "string" ? v.replace(/\*\*/g, "") : v, max);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v && typeof v === "object" ? [v] : []);
const dateOnly = (v: unknown): string | null => {
  const s = str(v, 10);
  return s && isDateOnly(s) ? s : null;
};
const oneOf = <T extends string>(v: unknown, xs: readonly T[], d: T | null): T | null => (xs.includes(v as T) ? (v as T) : d);

export function coerceEvidence(v: unknown, sid: string): GEv | null {
  const e = (v ?? {}) as Record<string, unknown>;
  const quote = str(e.quote, 600);
  if (!quote || quote.length < 4) return null;
  return { sourceId: str(e.sourceId, 80) ?? sid, quote, locator: str(e.locator, 120) };
}

export function coerceClaim(v: unknown, sid: string): GClaim | null {
  if (!v || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  const text = str(c.text, 600);
  const evidence = arr(c.evidence).map((e) => coerceEvidence(e, sid)).filter((e): e is GEv => !!e).slice(0, 3);
  return text && evidence.length ? { text, nature: oneOf(c.nature, NATURES, null), evidence } : null;
}

const claims = (v: unknown, sid: string, max: number) => arr(v).map((c) => coerceClaim(c, sid)).filter((c): c is GClaim => !!c).slice(0, max);
const strings = (v: unknown, max: number, len: number) => arr(v).map((s) => plain(s, len)).filter((s): s is string => !!s).slice(0, max);

/** Returns null when the reply has no glance block (e.g. an older prompt shape). */
export function coerceGlance(a: Record<string, unknown>, sid: string): GlanceOutput | null {
  const tldr = str(a.tldr, 320);
  const docType = oneOf(a.docType, DOC_TYPES, null);
  if (!tldr || !docType) return null;
  const act = (a.actionable ?? {}) as Record<string, unknown>;
  const r = (a.research ?? null) as Record<string, unknown> | null;
  const parsed = GlanceOutput.safeParse({
    docType,
    status: oneOf(a.status, DOC_STATUS, "unknown"),
    tldr,
    actionable: { know: str(act.know, 240), change: str(act.change, 240), impact: str(act.impact, 240), do: str(act.do, 240), when: str(act.when, 240) },
    purpose: str(a.purpose, 300),
    keyFigures: arr(a.keyFigures)
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const ev = coerceEvidence(o.evidence, sid);
        const value = plain(o.value, 40);
        const label = plain(o.label, 90);
        return ev && value && label ? { value, label, evidence: ev } : null;
      })
      .filter(Boolean)
      .slice(0, 6),
    keyDates: arr(a.keyDates)
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const ev = coerceEvidence(o.evidence, sid);
        const date = dateOnly(o.date);
        const kind = oneOf(o.kind, DATE_KINDS, "event");
        return ev && date ? { date, kind, label: plain(o.label, 90) ?? DATE_KIND_LABEL[kind!], provision: plain(o.provision, 120), evidence: ev } : null;
      })
      .filter(Boolean)
      .slice(0, 8),
    beforeAfter: arr(a.beforeAfter)
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const ev = coerceEvidence(o.evidence, sid);
        const aspect = plain(o.aspect, 90);
        const before = plain(o.before, 160);
        const after = plain(o.after, 160);
        return ev && aspect && before && after ? { aspect, before, after, evidence: ev } : null;
      })
      .filter(Boolean)
      .slice(0, 6),
    rights: claims(a.rights, sid, 5),
    exceptions: claims(a.exceptions, sid, 4),
    process: claims(a.process, sid, 8),
    mindMap: arr(a.mindMap)
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const group = plain(o.group, 40);
        const items = strings(o.items, 4, 90);
        return group && items.length ? { group, items } : null;
      })
      .filter(Boolean)
      .slice(0, 4),
    actions: arr(a.actions)
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const task = plain(o.task, 200);
        return task ? { task, owner: plain(o.owner, 100), deadline: dateOnly(o.deadline), required: o.required === true, evidence: coerceEvidence(o.evidence, sid) } : null;
      })
      .filter(Boolean)
      .slice(0, 6),
    roleImpact: arr(a.roleImpact)
      .map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const role = oneOf(o.role, ROLES, null);
        const level = Math.round(Number(o.level));
        return role && Number.isFinite(level) ? { role, level: Math.min(4, Math.max(0, level)), reason: plain(o.reason, 200) ?? "" } : null;
      })
      .filter(Boolean)
      .filter((x, i, xs) => xs.findIndex((y) => y!.role === x!.role) === i)
      .slice(0, 9),
    opportunities: strings(a.opportunities, 3, 200),
    risks: strings(a.risks, 3, 200),
    whatsNext: strings(a.whatsNext, 3, 200),
    keywords: strings(a.keywords, 8, 40),
    research: r
      ? {
          problem: str(r.problem, 300),
          gap: str(r.gap, 300),
          method: str(r.method, 300),
          participants: str(r.participants, 200),
          findings: strings(r.findings, 5, 300),
          limitations: str(r.limitations, 300),
          applications: str(r.applications, 300),
        }
      : null,
  });
  return parsed.success ? parsed.data : null;
}

// ───────────── Verification ─────────────

/** Date forms that may appear in Vietnamese text. */
export function dateForms(iso: string): string[] {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const p = (n: number) => String(n).padStart(2, "0");
  return [`${d}/${m}/${y}`, `${p(d)}/${p(m)}/${y}`, `${d}-${m}-${y}`, `${p(d)}-${p(m)}-${y}`, `ngày ${d} tháng ${m} năm ${y}`, `ngày ${p(d)} tháng ${p(m)} năm ${y}`, `${d}.${m}.${y}`, iso];
}

const digitsIn = (s: string) => s.match(/\d+(?:[.,]\d+)?/g) ?? [];

/**
 * Keep only what the evidence check accepts. `ok(e)` says whether a quote is verified for this
 * document (verbatim text match for HTML; same-document for PDFs, which cannot be text-checked).
 * Dates/figures must also appear inside their own quote. Required actions without a valid quote
 * are downgraded to AI suggestions (never presented as a document requirement).
 */
export function verifyGlance(g: GlanceOutput, ok: (e: GEv) => boolean, normalize: (s: string) => string): { glance: GlanceOutput; dropped: number } {
  let dropped = 0;
  const keep = <T>(xs: T[], test: (x: T) => boolean) =>
    xs.filter((x) => {
      const pass = test(x);
      if (!pass) dropped++;
      return pass;
    });
  const claimOk = (c: GClaim) => c.evidence.every(ok);
  const glance: GlanceOutput = {
    ...g,
    keyFigures: keep(g.keyFigures, (f) => ok(f.evidence) && digitsIn(f.value).every((n) => normalize(f.evidence.quote).includes(n))),
    keyDates: keep(g.keyDates, (d) => ok(d.evidence) && dateForms(d.date).some((f) => normalize(d.evidence.quote).includes(f))),
    beforeAfter: keep(g.beforeAfter, (b) => ok(b.evidence)),
    rights: keep(g.rights, claimOk),
    exceptions: keep(g.exceptions, claimOk),
    process: keep(g.process, claimOk),
    actions: g.actions.map((a) => {
      const evOk = !!a.evidence && ok(a.evidence);
      const required = a.required && evOk;
      if (a.required && !required) dropped++;
      // A deadline is only kept on a required action whose quote contains it.
      const deadline = a.deadline && required && dateForms(a.deadline).some((f) => normalize(a.evidence!.quote).includes(f)) ? a.deadline : required ? null : a.deadline ?? null;
      return { ...a, required, deadline, evidence: evOk ? a.evidence : null };
    }),
  };
  return { glance, dropped };
}

/** Split "**bold**" markup into segments for safe rendering (no HTML). */
export function boldSegments(s: string): { text: string; bold: boolean }[] {
  return s.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((t) => (t.startsWith("**") && t.endsWith("**") && t.length > 4 ? { text: t.slice(2, -2), bold: true } : { text: t.replace(/\*\*/g, ""), bold: false }));
}
export const stripBold = (s: string) => s.replace(/\*\*/g, "");
