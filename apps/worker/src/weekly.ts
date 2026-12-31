import {
  buildWeeklyPrompt,
  type DateOnly,
  type Item,
  previousWeek,
  validateAssistant,
  vnDateOf,
  vnMidnightUtc,
  vnParts,
  type WeeklyDigest,
  WeeklyOutput,
  weeklyCandidates,
  weeklyResponseSchema,
  weeklySource,
  weeklyTelegram,
  selectWeekly,
  addDays,
  tgAwake,
} from "@eduintel/shared";
import { callGeminiJson } from "./assistant";
import type { Env } from "./env";
import { COL, type DocStore } from "./store/types";
import { loadLink, saveLink, sendText } from "./telegram";

/**
 * Bản tin tuần: one Gemini call scores last week's public items against the lecturer rubric;
 * the kept ones get a quoted summary, "vì sao liên quan" and "việc nên làm". Stored per week
 * (users/uid/meta doc weekly_<Monday>). Only public items are sent — never DNU documents.
 */

const docId = (from: DateOnly) => `weekly_${from}`;
interface Attempt { status: "failed"; from: DateOnly; reason: string; attempts: number; lastAttemptAt: string }
type Stored = (WeeklyDigest & { status: "ok" }) | Attempt;

export async function loadWeekly(store: DocStore, uid: string, from: DateOnly): Promise<Stored | null> {
  return (await store.get<Stored>(COL.prefs(uid), docId(from)))?.data ?? null;
}

export async function generateWeekly(store: DocStore, env: Env, now: Date, from: DateOnly, fetchImpl?: typeof fetch): Promise<{ ok: true; digest: WeeklyDigest } | { ok: false; reason: string }> {
  const uid = env.OWNER_UID;
  const to = addDays(from, 6);
  const items = await store.query<Item>(COL.items, { where: [["collectedAt", ">=", vnMidnightUtc(from)], ["collectedAt", "<", vnMidnightUtc(addDays(to, 1))]], limit: 3000 });
  const candidates = weeklyCandidates(items, from, to);
  const fail = async (reason: string) => {
    const prev = await loadWeekly(store, uid, from);
    const attempts = (prev?.status === "failed" ? prev.attempts : 0) + 1;
    const a: Attempt = { status: "failed", from, reason, attempts, lastAttemptAt: now.toISOString() };
    if (prev?.status !== "ok") await store.commit([{ type: "set", col: COL.prefs(uid), id: docId(from), data: a as unknown as Record<string, unknown> }]);
    return { ok: false as const, reason };
  };
  if (!candidates.length) return fail("Tuần này chưa có tin nào để chấm điểm");
  const sources = candidates.map(weeklySource);
  const g = await callGeminiJson(store, env, now, buildWeeklyPrompt(sources), weeklyResponseSchema(), fetchImpl);
  if (!g.ok) return fail(g.reason);
  const parsed = WeeklyOutput.safeParse(g.json);
  if (!parsed.success) return fail("Kết quả AI sai định dạng");
  let dropped = 0;
  // A summary must quote its own item; otherwise the summary is dropped (the score stays).
  const checked = parsed.data.items.map((x) => {
    if (!x.summary) return x;
    const own = x.summary.evidence.every((e) => e.sourceId === x.itemId);
    const v = own ? validateAssistant({ answer: [x.summary], inference: null, insufficientEvidence: false }, sources) : { output: { answer: [] }, dropped: 1 };
    if (!v.output.answer.length) dropped++;
    return { ...x, summary: v.output.answer[0] ?? null };
  });
  const scored = new Set(checked.map((x) => x.itemId).filter((id) => candidates.some((c) => c.id === id))).size;
  const digest: WeeklyDigest = { from, to, generatedAt: now.toISOString(), model: g.model, candidates: candidates.length, scored, entries: selectWeekly({ items: checked }, candidates), dropped };
  await store.commit([{ type: "set", col: COL.prefs(uid), id: docId(from), data: { ...digest, status: "ok" } as unknown as Record<string, unknown> }]);
  return { ok: true, digest };
}

export async function sendWeekly(store: DocStore, env: Env, digest: WeeklyDigest, fetchImpl?: typeof fetch): Promise<{ ok: boolean; description?: string }> {
  const link = await loadLink(store, env);
  if (!link.chatId) return { ok: false, description: "Chưa kết nối Telegram" };
  const r = await sendText(env, link.chatId, weeklyTelegram(digest, env.APP_URL ?? null), fetchImpl);
  if (r.ok) await saveLink(store, env, { lastWeeklyFrom: digest.from });
  return r;
}

/**
 * Cron: from Monday 07:00 (VN), build last week's digest once (up to 3 tries, an hour apart) and
 * push it to Telegram once. Needs AI to be enabled; otherwise it stays silent.
 */
export async function weeklyTick(store: DocStore, env: Env, now: Date, fetchImpl?: typeof fetch): Promise<string | null> {
  const today = vnDateOf(now);
  const p = vnParts(now);
  if (new Date(`${today}T00:00:00Z`).getUTCDay() !== 1 || !tgAwake(p.hour)) return null;
  const { from } = previousWeek(today);
  let stored = await loadWeekly(store, env.OWNER_UID, from);
  if (!stored || (stored.status === "failed" && stored.attempts < 3 && now.getTime() - Date.parse(stored.lastAttemptAt) >= 3_600_000)) {
    const r = await generateWeekly(store, env, now, from, fetchImpl);
    if (!r.ok) return `weekly failed: ${r.reason}`;
    stored = { ...r.digest, status: "ok" };
  }
  if (stored.status !== "ok") return null;
  const link = await loadLink(store, env);
  if (!link.chatId || link.lastWeeklyFrom === from) return null;
  const s = await sendWeekly(store, env, stored, fetchImpl);
  return s.ok ? `weekly sent (${stored.entries.length})` : `weekly send failed: ${s.description ?? ""}`;
}
