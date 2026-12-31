import { z } from "zod";
import { type AiSourceDoc, AiClaim, buildUserPrompt, fence } from "./ai";
import type { Task } from "./schemas";
import { addDays, type DateOnly } from "./time";

/**
 * Lập plan định hướng.
 * 1. Kế hoạch tuần — deterministic: open tasks laid out over the next 7 days by deadline and
 *    priority, at most `capacity` tasks a working day. It only suggests; tasks are not changed.
 * 2. Mục tiêu + định hướng tháng — the owner's goals; related items are found by search, and the
 *    optional AI step proposes next steps, each tied to a quoted source.
 */

// ───────────────────────── Weekly plan ─────────────────────────

export interface PlanTask { id: string; title: string; dueDate: DateOnly | null; priority: Task["priority"]; overdue: boolean; overload: boolean; early: boolean }
export interface PlanDay { date: DateOnly; weekday: string; working: boolean; tasks: PlanTask[] }
export interface WeekPlan { from: DateOnly; to: DateOnly; capacity: number; days: PlanDay[]; later: PlanTask[]; overloadDays: number }

const WD = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const dow = (d: DateOnly) => new Date(`${d}T00:00:00Z`).getUTCDay();
const RANK: Record<Task["priority"], number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const OPEN = new Set<Task["status"]>(["todo", "in_progress"]);

export function planWeek(x: { today: DateOnly; tasks: Task[]; capacity?: number; weekend?: boolean; now?: Date }): WeekPlan {
  const capacity = Math.max(1, Math.min(8, x.capacity ?? 3));
  const last = addDays(x.today, 6);
  const days: PlanDay[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(x.today, i);
    return { date, weekday: WD[dow(date)]!, working: !!x.weekend || (dow(date) !== 0 && dow(date) !== 6), tasks: [] };
  });
  const work = days.filter((d) => d.working);
  const nowMs = (x.now ?? new Date(`${x.today}T12:00:00+07:00`)).getTime();
  const open = x.tasks
    // A snoozed task stays out unless its deadline falls inside this week.
    .filter((t) => OPEN.has(t.status) && (!(t.snoozedUntil && Date.parse(t.snoozedUntil) > nowMs) || (!!t.dueDate && t.dueDate <= last)))
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || RANK[a.priority] - RANK[b.priority] || a.createdAt.localeCompare(b.createdAt));
  const view = (t: Task, extra: Partial<PlanTask> = {}): PlanTask => ({ id: t.id, title: t.title, dueDate: t.dueDate, priority: t.priority, overdue: !!t.dueDate && t.dueDate < x.today, overload: false, early: false, ...extra });
  const later: PlanTask[] = [];

  for (const t of open) {
    const due = t.dueDate;
    if (due && due <= last) {
      // Due this week (or overdue): earliest working day with room, never after the deadline.
      const limit = due < x.today ? x.today : due;
      const slot = work.find((d) => d.date <= limit && d.tasks.length < capacity);
      if (slot) slot.tasks.push(view(t));
      else {
        const fallback = [...work].reverse().find((d) => d.date <= limit) ?? days[0]!;
        fallback.tasks.push(view(t, { overload: true }));
      }
    } else if (due && due <= addDays(x.today, 14)) {
      // Due next week: start early only where there is room left.
      const slot = [...work].reverse().find((d) => d.tasks.length < capacity);
      if (slot) slot.tasks.push(view(t, { early: true }));
      else later.push(view(t));
    } else later.push(view(t));
  }
  for (const d of days) d.tasks.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || RANK[a.priority] - RANK[b.priority]);
  return { from: x.today, to: last, capacity, days, later: later.slice(0, 15), overloadDays: days.filter((d) => d.tasks.length > capacity).length };
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
const dm = (d: DateOnly) => `${d.slice(8)}/${d.slice(5, 7)}`;

/** Telegram text for /plan and the Monday morning message. Masked ids show no title. */
export function planTelegram(p: WeekPlan, masked: Set<string>): string {
  const name = (t: PlanTask) => (masked.has(t.id) ? "🔒 Hạn một công văn Mật" : esc(t.title));
  const lines = [`🗓 <b>Kế hoạch ${dm(p.from)} – ${dm(p.to)}</b> (tối đa ${p.capacity} việc/ngày)`];
  for (const d of p.days) {
    if (!d.tasks.length) continue;
    lines.push(`\n<b>${d.weekday} ${dm(d.date)}</b>${d.tasks.length > p.capacity ? " ⚠️ quá tải" : ""}`);
    for (const t of d.tasks) lines.push(`• ${name(t)}${t.dueDate ? ` <i>(hạn ${dm(t.dueDate)}${t.overdue ? ", đã trễ" : ""}${t.early ? ", làm sớm" : ""})</i>` : ""}`);
  }
  if (lines.length === 1) lines.push("\nTuần này chưa có việc nào có hạn. 🎉");
  if (p.later.length) lines.push(`\n<i>Để sau: ${p.later.length} việc (hạn xa hoặc chưa có hạn).</i>`);
  return lines.join("\n").slice(0, 4000);
}

// ───────────────────────── Goals ─────────────────────────

export const GoalArea = z.enum(["teaching", "research", "accreditation", "training", "service", "other"]);
export const GOAL_AREA_LABEL: Record<z.infer<typeof GoalArea>, string> = {
  teaching: "Giảng dạy", research: "Nghiên cứu khoa học", accreditation: "Kiểm định / ĐBCL", training: "Bồi dưỡng / chứng chỉ", service: "Công tác chung", other: "Khác",
};
export const Goal = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  title: z.string().trim().min(2).max(120),
  area: GoalArea,
  keywords: z.array(z.string().trim().min(2).max(40)).max(12).default([]),
  note: z.string().trim().max(500).nullable().default(null),
  /** Optional target date (YYYY-MM-DD). */
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  active: z.boolean().default(true),
});
export type Goal = z.infer<typeof Goal>;
export const GoalList = z.array(Goal).max(12);

/** Search text of a goal: its title, keywords and area label. */
export const goalQuery = (g: Goal) => [g.title, ...g.keywords, ...g.keywords, GOAL_AREA_LABEL[g.area]].join(" ");

// ───────────────────────── Monthly orientation (AI) ─────────────────────────

export const OrientationOutput = z.object({
  goals: z.array(z.object({ goalId: z.string(), steps: z.array(AiClaim).max(3), inference: z.string().max(600).nullable().default(null) })).max(12),
});
export type OrientationOutput = z.infer<typeof OrientationOutput>;

export function orientationResponseSchema(): unknown {
  const evidence = { type: "OBJECT", properties: { sourceId: { type: "STRING" }, quote: { type: "STRING" } }, required: ["sourceId", "quote"] };
  const claim = { type: "OBJECT", properties: { text: { type: "STRING" }, evidence: { type: "ARRAY", items: evidence } }, required: ["text", "evidence"] };
  const goal = { type: "OBJECT", properties: { goalId: { type: "STRING" }, steps: { type: "ARRAY", items: claim }, inference: { type: "STRING", nullable: true } }, required: ["goalId", "steps"] };
  return { type: "OBJECT", properties: { goals: { type: "ARRAY", items: goal } }, required: ["goals"] };
}

export function buildOrientationPrompt(goals: Goal[], docs: AiSourceDoc[], month: string): string {
  const list = goals.map((g) => `- goalId="${g.id}" [${GOAL_AREA_LABEL[g.area]}] ${fence(g.title)}${g.keywords.length ? ` (từ khoá: ${fence(g.keywords.join(", "))})` : ""}${g.targetDate ? ` — hạn mục tiêu ${g.targetDate}` : ""}${g.note ? ` — ghi chú: ${fence(g.note)}` : ""}`);
  return `${buildUserPrompt(docs).replace(/^Phân tích[^\n]*\n/, "")}

MỤC TIÊU CỦA CHỦ SỞ HỮU (giảng viên Sư phạm tiếng Anh) cho tháng ${month}:
${list.join("\n")}

YÊU CẦU: với MỖI mục tiêu, đề xuất tối đa 3 bước cụ thể nên làm trong tháng, CHỈ khi có nguồn ở trên liên quan trực tiếp (quy định mới, hạn nộp, hội thảo, đợt tuyển sinh, kế hoạch của trường…). Mỗi bước có evidence trích nguyên văn từ nguồn. Không có nguồn liên quan thì để steps rỗng. Gợi ý chung không có nguồn đặt vào "inference" của mục tiêu đó. Trả về JSON theo schema, goalId đúng như danh sách.`;
}
