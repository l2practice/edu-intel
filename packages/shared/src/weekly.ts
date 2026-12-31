import { z } from "zod";
import { type AiSourceDoc, AiClaim, buildUserPrompt } from "./ai";
type Claim = z.infer<typeof AiClaim>;
import type { Item } from "./schemas";
import { addDays, type DateOnly, vnDateOf } from "./time";

/**
 * Bản tin tuần (after Horizon's profiles): every candidate is scored 0–10 against a rubric written
 * for an English Teacher Education lecturer, filtered by a threshold, de-duplicated by topic and
 * balanced by quotas per kind; kept items get "tóm tắt" (quoted), "vì sao liên quan", "việc nên làm".
 * One Gemini call per week.
 */

export type WeeklyKind = "legal" | "news" | "university_notice";
export const WEEKLY_QUOTA: Record<WeeklyKind, number> = { legal: 5, news: 6, university_notice: 4 };
export const WEEKLY_CANDIDATES: Record<WeeklyKind, number> = { legal: 10, news: 14, university_notice: 10 };
export const WEEKLY_THRESHOLD = 6;
export const WEEKLY_MAX = 12;

/** Monday..Sunday of the week before `today` (the week the Monday digest reports on). */
export function previousWeek(today: DateOnly): { from: DateOnly; to: DateOnly } {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const thisMonday = addDays(today, -((dow + 6) % 7));
  return { from: addDays(thisMonday, -7), to: addDays(thisMonday, -1) };
}

/** Public items collected in the week, best keyword relevance first, capped per kind. */
export function weeklyCandidates(items: Item[], from: DateOnly, to: DateOnly): Item[] {
  const out: Item[] = [];
  for (const kind of Object.keys(WEEKLY_CANDIDATES) as WeeklyKind[]) {
    out.push(
      ...items
        .filter((i) => i.kind === kind && i.visibility === "public" && i.relevance >= 0.2)
        .filter((i) => { const d = vnDateOf(i.collectedAt); return d >= from && d <= to; })
        .sort((a, b) => b.relevance - a.relevance || b.collectedAt.localeCompare(a.collectedAt))
        .slice(0, WEEKLY_CANDIDATES[kind]),
    );
  }
  return out;
}

/** Source text without fetching pages: title, permitted excerpt and the legal identity. */
export function weeklySource(i: Item): AiSourceDoc {
  const l = i.legal;
  const text = [
    i.excerpt ?? "",
    l ? `Số ký hiệu: ${l.identity.number ?? "không rõ"}; Loại: ${l.identity.docType ?? "không rõ"}; Cơ quan: ${l.identity.issuer ?? "không rõ"}${l.effectiveDate ? `; Hiệu lực: ${l.effectiveDate}` : ""}` : "",
  ].filter(Boolean).join("\n");
  return { sourceId: i.id, itemId: i.id, title: i.title, url: i.canonicalUrl, text: `${i.title}\n${text}` };
}

export const WEEKLY_RUBRIC = `THANG ĐIỂM 0–10 (mức liên quan tới một GIẢNG VIÊN SƯ PHẠM TIẾNG ANH tại Trường Đại học Đồng Nai):
- 9–10: thay đổi bắt buộc tác động trực tiếp tới công việc: chuẩn chương trình/chuẩn đầu ra ngoại ngữ, kiểm định CTĐT, chế độ – chuẩn giảng viên, đào tạo giáo viên tiếng Anh; có hạn phải làm.
- 7–8: quan trọng, nên biết sớm: chính sách giáo dục đại học, đào tạo giáo viên, tuyển sinh ngành Sư phạm Anh / Ngôn ngữ Anh, cơ hội hội thảo – đề tài – học bổng phù hợp, quy định mới của tỉnh Đồng Nai về giáo dục.
- 5–6: đáng biết: tin giáo dục liên quan gián tiếp, hoạt động của trường khác đáng tham khảo.
- 3–4: ít liên quan, thông tin thường lệ.
- 0–2: không liên quan, quảng cáo, tin rác.
Không chấm cao vì tiêu đề giật gân; chấm theo nội dung có trong nguồn.`;

export const WeeklyOutput = z.object({
  items: z
    .array(
      z.object({
        itemId: z.string(),
        score: z.number().min(0).max(10),
        reason: z.string().max(300),
        /** Short topic key; items with the same key report the same story. */
        topic: z.string().max(80),
        summary: AiClaim.nullable().default(null),
        why: z.string().max(400).nullable().default(null),
        action: z.string().max(300).nullable().default(null),
      }),
    )
    .max(40),
});
export type WeeklyOutput = z.infer<typeof WeeklyOutput>;

export function weeklyResponseSchema(): unknown {
  const evidence = { type: "OBJECT", properties: { sourceId: { type: "STRING" }, quote: { type: "STRING" } }, required: ["sourceId", "quote"] };
  const claim = { type: "OBJECT", properties: { text: { type: "STRING" }, evidence: { type: "ARRAY", items: evidence } }, required: ["text", "evidence"], nullable: true };
  const item = {
    type: "OBJECT",
    properties: { itemId: { type: "STRING" }, score: { type: "NUMBER" }, reason: { type: "STRING" }, topic: { type: "STRING" }, summary: claim, why: { type: "STRING", nullable: true }, action: { type: "STRING", nullable: true } },
    required: ["itemId", "score", "reason", "topic"],
  };
  return { type: "OBJECT", properties: { items: { type: "ARRAY", items: item } }, required: ["items"] };
}

export function buildWeeklyPrompt(docs: AiSourceDoc[]): string {
  return `${buildUserPrompt(docs).replace(/^Phân tích[^\n]*\n/, "")}

${WEEKLY_RUBRIC}

YÊU CẦU: chấm điểm MỌI nguồn ở trên (mỗi itemId một phần tử). "topic": vài chữ nêu sự việc — các nguồn nói về CÙNG một sự việc phải có CÙNG topic.
Với nguồn đạt từ ${WEEKLY_THRESHOLD} điểm trở lên, thêm:
- "summary": 1–2 câu nêu điều đã thay đổi/xảy ra, evidence là đoạn TRÍCH NGUYÊN VĂN từ nguồn đó;
- "why": vì sao liên quan tới giảng viên Sư phạm tiếng Anh (1 câu, cụ thể);
- "action": một việc cụ thể nên làm nếu nguồn cho thấy (hạn nộp, đăng ký, rà soát…); không có thì null.
Dưới ${WEEKLY_THRESHOLD} điểm: summary, why, action để null.`;
}

export interface WeeklyEntry { itemId: string; kind: WeeklyKind; title: string; url: string; score: number; reason: string; topic: string; summary: Claim | null; why: string | null; action: string | null; alsoCovered: number }
export interface WeeklyDigest { from: DateOnly; to: DateOnly; generatedAt: string; model: string; candidates: number; scored: number; entries: WeeklyEntry[]; dropped: number }

const normTopic = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Threshold → topic de-duplication (best score per topic, the others counted as "cũng đưa tin") →
 * quotas per kind → total cap. Summaries whose quote is not in the source are dropped by the caller.
 */
export function selectWeekly(out: WeeklyOutput, candidates: Item[], threshold = WEEKLY_THRESHOLD): WeeklyEntry[] {
  const byId = new Map(candidates.map((i) => [i.id, i]));
  const scored = out.items.filter((x) => byId.has(x.itemId) && x.score >= threshold).sort((a, b) => b.score - a.score);
  const topics = new Map<string, WeeklyEntry>();
  for (const x of scored) {
    const key = normTopic(x.topic) || x.itemId;
    const hit = topics.get(key);
    if (hit) { hit.alsoCovered++; continue; }
    const i = byId.get(x.itemId)!;
    topics.set(key, { itemId: i.id, kind: i.kind as WeeklyKind, title: i.title, url: i.canonicalUrl, score: x.score, reason: x.reason, topic: x.topic, summary: x.summary, why: x.why, action: x.action, alsoCovered: 0 });
  }
  const used: Record<WeeklyKind, number> = { legal: 0, news: 0, university_notice: 0 };
  const picked: WeeklyEntry[] = [];
  for (const e of topics.values()) {
    if (used[e.kind] >= WEEKLY_QUOTA[e.kind] || picked.length >= WEEKLY_MAX) continue;
    used[e.kind]++;
    picked.push(e);
  }
  return picked;
}

const KIND_TITLE: Record<WeeklyKind, string> = { legal: "📜 Văn bản pháp luật", news: "📰 Tin giáo dục", university_notice: "🏫 Các trường" };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const dm = (d: DateOnly) => `${d.slice(8)}/${d.slice(5, 7)}`;

export function weeklyTelegram(d: WeeklyDigest, appUrl: string | null): string {
  const lines = [`📬 <b>Bản tin tuần ${dm(d.from)} – ${dm(d.to)}</b>`, `<i>AI chấm ${d.scored} tin theo mức liên quan tới giảng viên SP Anh; giữ ${d.entries.length} tin từ ${WEEKLY_THRESHOLD} điểm.</i>`];
  if (!d.entries.length) lines.push("\nTuần qua không có tin nào đạt ngưỡng liên quan.");
  for (const kind of Object.keys(KIND_TITLE) as WeeklyKind[]) {
    const es = d.entries.filter((e) => e.kind === kind);
    if (!es.length) continue;
    lines.push(`\n<b>${KIND_TITLE[kind]}</b>`);
    for (const e of es) {
      lines.push(`• <a href="${esc(e.url)}">${esc(e.title.slice(0, 140))}</a> <b>[${Math.round(e.score)}/10]</b>${e.alsoCovered ? ` <i>(+${e.alsoCovered} nguồn)</i>` : ""}`);
      if (e.summary) lines.push(`  ${esc(e.summary.text)}`);
      if (e.why) lines.push(`  <i>Vì sao: ${esc(e.why)}</i>`);
      if (e.action) lines.push(`  👉 ${esc(e.action)}`);
    }
  }
  if (appUrl) lines.push(`\n<a href="${esc(new URL("tong-hop", appUrl).toString())}">Xem trong EduIntel</a>`);
  let text = lines.join("\n");
  // Telegram caps a message at 4096 characters: drop whole lines from the end instead of cutting a tag.
  while (text.length > 4000 && lines.length > 3) { lines.splice(lines.length - 2, 1); text = lines.join("\n"); }
  return text;
}
