import {
  type AiSourceDoc,
  bm25,
  buildOrientationPrompt,
  cloudAiDecision,
  type Goal,
  goalQuery,
  type Item,
  OrientationOutput,
  orientationResponseSchema,
  planWeek,
  type PrivateDocument,
  type Task,
  validateAssistant,
  vnDateOf,
  vnMidnightUtc,
} from "@eduintel/shared";
import { callGeminiJson, dnuSource, loadOwnerRecords } from "./assistant";
import type { Env } from "./env";
import { sourceDocFor } from "./gemini";
import { memo } from "./memo";
import { loadPrefs } from "./scheduler";
import { COL, type DocStore } from "./store/types";

const GOALS_DOC = "goals";
const orientationDoc = (month: string) => `orientation_${month}`;

export async function loadGoals(store: DocStore, uid: string): Promise<Goal[]> {
  return (await store.get<{ goals: Goal[] }>(COL.prefs(uid), GOALS_DOC))?.data.goals ?? [];
}
export async function saveGoals(store: DocStore, uid: string, goals: Goal[], now: Date): Promise<void> {
  await store.commit([{ type: "set", col: COL.prefs(uid), id: GOALS_DOC, data: { goals, updatedAt: now.toISOString() } }]);
}

export async function weekPlan(store: DocStore, env: Env, now: Date, capacity = 3, weekend = false) {
  const tasks = await store.query<Task>(COL.tasks(env.OWNER_UID), { limit: 400 });
  return planWeek({ today: vnDateOf(now), tasks, capacity, weekend, now });
}

/** Keep hits close to the best one, so a single common word does not drag in everything. */
function relevant<T>(hits: { doc: T; score: number }[], n: number): T[] {
  const top = hits[0]?.score ?? 0;
  return hits.filter((h) => h.score >= Math.max(1, top * 0.4)).slice(0, n).map((h) => h.doc);
}

const monthBounds = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { from: `${month}-01`, toExcl: `${next}-01` };
};

export interface GoalView {
  goal: Goal;
  items: { id: string; title: string; url: string; collectedAt: string }[];
  docs: { id: string; number: string | null; title: string; url: string | null; confidential: boolean; deadline: string | null }[];
  tasks: { open: { id: string; title: string; dueDate: string | null }[]; doneInMonth: number };
}

/** Per goal: related items (last 45 days), DNU documents and tasks — by search, no AI. */
export async function goalMatches(store: DocStore, env: Env, now: Date, month: string): Promise<GoalView[]> {
  const uid = env.OWNER_UID;
  const goals = (await loadGoals(store, uid)).filter((g) => g.active);
  if (!goals.length) return [];
  const since = new Date(now.getTime() - 45 * 86_400_000).toISOString();
  const [items, { docs, tasks }] = await Promise.all([
    memo(store, "plan:items", 3 * 60_000, () => store.query<Item>(COL.items, { where: [["collectedAt", ">=", since]], orderBy: [{ field: "collectedAt", dir: "desc" }], limit: 800 })),
    loadOwnerRecords(store, uid),
  ]);
  const live = docs.filter((d) => !d.archived);
  const { from, toExcl } = monthBounds(month);
  return goals.map((g) => {
    const q = goalQuery(g);
    const it = relevant(bm25(items, (i) => `${i.title} ${i.title} ${i.excerpt ?? ""} ${i.topics.join(" ")}`, q, 30), 6);
    const ds = relevant(bm25(live, (d) => `${d.subject ?? d.fileName} ${d.subject ?? ""} ${d.issuer ?? ""} ${d.category ?? ""} ${d.topic ?? ""} ${(d.extraction?.summary ?? []).join(" ")}`, q, 30), 6);
    const ts = bm25(tasks, (t) => `${t.title} ${t.notes ?? ""}`, q, 100).map((h) => h.doc);
    const open = ts.filter((t) => t.status === "todo" || t.status === "in_progress").sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
    return {
      goal: g,
      items: it.map((i) => ({ id: i.id, title: i.title, url: i.canonicalUrl, collectedAt: i.collectedAt })),
      docs: ds.map((d) => ({ id: d.id, number: d.number, title: d.subject ?? d.fileName, url: d.driveUrl, confidential: d.classification === "confidential", deadline: d.deadline })),
      tasks: { open: open.slice(0, 8).map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate })), doneInMonth: ts.filter((t) => t.status === "done" && t.updatedAt >= vnMidnightUtc(from) && t.updatedAt < vnMidnightUtc(toExcl)).length },
    };
  });
}

export interface StoredOrientation {
  month: string;
  generatedAt: string;
  model: string;
  goals: OrientationOutput["goals"];
  sources: { sourceId: string; title: string; url: string }[];
  dropped: number;
}

export async function loadOrientation(store: DocStore, uid: string, month: string): Promise<StoredOrientation | null> {
  return (await store.get<StoredOrientation>(COL.prefs(uid), orientationDoc(month)))?.data ?? null;
}

/**
 * AI step: one Gemini call for all goals. Sources: the related public items plus DNU documents
 * the privacy gate allows (never Mật). Steps whose quote is not in a source are dropped.
 */
export async function generateOrientation(store: DocStore, env: Env, now: Date, month: string, fetchImpl?: typeof fetch): Promise<{ ok: true; orientation: StoredOrientation } | { ok: false; reason: string }> {
  const uid = env.OWNER_UID;
  const views = await goalMatches(store, env, now, month);
  if (!views.length) return { ok: false, reason: "Chưa có mục tiêu nào đang theo đuổi" };
  const prefs = await loadPrefs(store, uid);
  const { docs } = await loadOwnerRecords(store, uid);
  const byDoc = new Map(docs.map((d) => [d.id, d]));
  const itemIds = [...new Set(views.flatMap((v) => v.items.slice(0, 3).map((i) => i.id)))].slice(0, 8);
  const items = [...(await store.getMany<Item>(COL.items, itemIds)).values()];
  const allowed = [...new Set(views.flatMap((v) => v.docs.slice(0, 2).map((d) => d.id)))]
    .map((id) => byDoc.get(id))
    .filter((d): d is PrivateDocument => !!d && cloudAiDecision(d, prefs).allowed)
    .slice(0, 6);
  const appUrl = env.APP_URL ?? env.ALLOWED_ORIGIN;
  const sources: AiSourceDoc[] = [...(await Promise.all(items.map((i) => sourceDocFor(store, i, fetchImpl)))), ...allowed.map((d) => dnuSource(d, appUrl))];
  if (!sources.length) return { ok: false, reason: "Chưa tìm thấy tin/văn bản nào liên quan tới các mục tiêu — thêm từ khoá cho mục tiêu rồi thử lại" };
  const g = await callGeminiJson(store, env, now, buildOrientationPrompt(views.map((v) => v.goal), sources, month), orientationResponseSchema(), fetchImpl);
  if (!g.ok) return g;
  const parsed = OrientationOutput.safeParse(g.json);
  if (!parsed.success) return { ok: false, reason: "Kết quả AI sai định dạng" };
  const known = new Set(views.map((v) => v.goal.id));
  let dropped = 0;
  const goals = parsed.data.goals
    .filter((x) => known.has(x.goalId))
    .map((x) => {
      const v = validateAssistant({ answer: x.steps, inference: x.inference, insufficientEvidence: false }, sources);
      dropped += v.dropped;
      return { goalId: x.goalId, steps: v.output.answer, inference: x.inference };
    });
  const orientation: StoredOrientation = { month, generatedAt: now.toISOString(), model: g.model, goals, sources: sources.map((s) => ({ sourceId: s.sourceId, title: s.title, url: s.url })), dropped };
  await store.commit([{ type: "set", col: COL.prefs(uid), id: orientationDoc(month), data: orientation as unknown as Record<string, unknown> }]);
  return { ok: true, orientation };
}
