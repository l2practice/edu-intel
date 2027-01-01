import {
  deriveSyncState,
  diffDays,
  dueReminders,
  type Item,
  type Notification,
  type Preferences,
  type PrivateDocument,
  type Reminder,
  type ReminderRule,
  type Source,
  type SourceState,
  type Task,
  addDays,
  supersededReminders,
  vnDateOf,
} from "@eduintel/shared";
import { type Env, intVar } from "./env";
import { analyzeItems } from "./gemini";
import { emptyState, runSource } from "./ingest";
import { COL, type DocStore, PreconditionFailed, type WriteOp } from "./store/types";
import { maskedTaskIds, telegramTick } from "./telegram";
import { weeklyTick } from "./weekly";

export const SUPPORTED_ADAPTERS: Source["adapter"][] = ["rss", "congbao_list", "html_list"];
/** html_list is only runnable when the source carries a listConfig. */
export const adapterSupported = (s: Pick<Source, "adapter" | "listConfig">) => SUPPORTED_ADAPTERS.includes(s.adapter) && (s.adapter !== "html_list" || !!s.listConfig);

/**
 * Global lease so overlapping cron invocations (or a manual refresh during a cron) never process
 * the same work twice. CAS on the lease doc's version makes acquisition atomic.
 */
export async function acquireLease(store: DocStore, name: string, holder: string, ttlMs: number, now: Date): Promise<boolean> {
  const cur = await store.get<{ holder: string; until: string }>(COL.leases, name);
  if (cur && Date.parse(cur.data.until) > now.getTime() && cur.data.holder !== holder) return false;
  try {
    await store.cas(COL.leases, name, cur?.version ?? null, { holder, until: new Date(now.getTime() + ttlMs).toISOString() });
    return true;
  } catch (e) {
    if (e instanceof PreconditionFailed) return false;
    throw e;
  }
}

export async function releaseLease(store: DocStore, name: string, holder: string): Promise<void> {
  const cur = await store.get<{ holder: string; until: string }>(COL.leases, name);
  if (cur?.data.holder !== holder) return;
  try {
    await store.cas(COL.leases, name, cur.version, { holder, until: new Date(0).toISOString() });
  } catch {
    /* someone else took over; fine */
  }
}

export async function loadPrefs(store: DocStore, uid: string): Promise<Preferences> {
  const p = await store.get<Preferences>(COL.prefs(uid), "preferences");
  return p?.data ?? { uid, lastGlanceVisitAt: null, reminderOffsets: [30, 14, 7, 3, 1, 0], allowCloudAiForInternal: false, aiPrivacyAcknowledgedAt: null, theme: "system" };
}

export function ruleFromPrefs(uid: string, prefs: Preferences): ReminderRule {
  return {
    uid,
    eventTypes: ["effective", "provision_effective", "transitional_deadline", "report_deadline", "expiry"],
    offsetsDays: prefs.reminderOffsets,
    channels: ["in_app"],
    enabled: true,
  };
}

/**
 * Sources + their states, read from ONE snapshot document (system/sourcesSnapshot) instead of
 * ~2 reads per source. Every writer of a source or a state also writes its entry into the
 * snapshot (snapshotOps); entries are JSON strings so a merge replaces them wholesale. The
 * snapshot is rebuilt from the collections when missing or older than 6 h (self-healing if a
 * writer was missed). This keeps the free Firestore quota (50k reads/day) for real work.
 */
export const SNAPSHOT_ID = "sourcesSnapshot";
const SNAPSHOT_MAX_AGE_MS = 6 * 3_600_000;
const SNAP_KEY = /^[A-Za-z0-9_]{1,80}$/;

export function snapshotOps(sources: Source[] = [], states: SourceState[] = []): WriteOp[] {
  const data: Record<string, unknown> = {};
  for (const s of sources) if (SNAP_KEY.test(s.id)) data[`src_${s.id}`] = JSON.stringify(s);
  for (const st of states) if (SNAP_KEY.test(st.sourceId)) data[`st_${st.sourceId}`] = JSON.stringify(st);
  return Object.keys(data).length ? [{ type: "merge", col: COL.system, id: SNAPSHOT_ID, data }] : [];
}

/** Force a rebuild on the next read (e.g. after seeding many sources). */
export const snapshotInvalidateOp = (): WriteOp => ({ type: "delete", col: COL.system, id: SNAPSHOT_ID });

export async function loadSources(store: DocStore, now: Date = new Date()): Promise<{ sources: Source[]; states: Map<string, SourceState> }> {
  const snap = (await store.get<Record<string, unknown>>(COL.system, SNAPSHOT_ID))?.data;
  if (snap && typeof snap.builtAt === "string" && now.getTime() - Date.parse(snap.builtAt) < SNAPSHOT_MAX_AGE_MS) {
    const sources: Source[] = [];
    const states = new Map<string, SourceState>();
    for (const [k, v] of Object.entries(snap)) {
      if (typeof v !== "string") continue;
      try {
        if (k.startsWith("src_")) sources.push(JSON.parse(v) as Source);
        else if (k.startsWith("st_")) {
          const st = JSON.parse(v) as SourceState;
          states.set(st.sourceId, st);
        }
      } catch {
        /* a corrupt entry is skipped; the next rebuild fixes it */
      }
    }
    if (sources.length) return { sources, states };
  }
  const sources = await store.query<Source>(COL.sources, { limit: 200 });
  const states = await store.getMany<SourceState>(COL.sourceState, sources.map((s) => s.id));
  const data: Record<string, unknown> = { builtAt: now.toISOString() };
  for (const s of sources) if (SNAP_KEY.test(s.id)) data[`src_${s.id}`] = JSON.stringify(s);
  for (const st of states.values()) if (SNAP_KEY.test(st.sourceId)) data[`st_${st.sourceId}`] = JSON.stringify(st);
  await store.commit([{ type: "set", col: COL.system, id: SNAPSHOT_ID, data }]);
  return { sources, states };
}

/** Fair selection: enabled + supported + due, oldest nextDueAt first, bounded batch. */
export function pickDue(sources: Source[], states: Map<string, SourceState>, now: Date, batch: number): Source[] {
  return sources
    .filter((s) => s.enabled && (s.runner ?? "worker") === "worker" && adapterSupported(s) && s.verification !== "blocked" && s.verification !== "disabled")
    .filter((s) => {
      const st = states.get(s.id);
      return !st?.nextDueAt || Date.parse(st.nextDueAt) <= now.getTime();
    })
    .sort((a, b) => (states.get(a.id)?.nextDueAt ?? "").localeCompare(states.get(b.id)?.nextDueAt ?? ""))
    .slice(0, batch);
}

/** Verification transitions: verified only after a real successful fetch with items. */
export function nextVerification(s: Source, st: SourceState, outcome: { ok: boolean; itemsSeen: number; httpStatus: number | null }): Source["verification"] {
  if (outcome.ok && outcome.itemsSeen > 0) return "verified";
  if (outcome.httpStatus === 403 || outcome.httpStatus === 401) return "blocked";
  if (st.consecutiveErrors >= 3) return "failing";
  return s.verification;
}

export async function processSource(store: DocStore, env: Env, source: Source, state: SourceState | undefined, now: Date, runner: "worker_cron" | "worker_manual" | "python_collector" | "local_cli", body?: string, fetchImpl?: typeof fetch, dateProbeLimit?: number) {
  const prefs = await loadPrefs(store, env.OWNER_UID);
  // Pre-fetched bodies (collector, tests) skip date probing unless asked: it needs the network.
  const out = await runSource(store, source, state ?? emptyState(source.id), { now, runner, rule: ruleFromPrefs(env.OWNER_UID, prefs), body, fetchImpl, dateProbeLimit: dateProbeLimit ?? (body !== undefined ? 0 : 2) });
  const verification = nextVerification(source, out.state, { ok: out.check.outcome === "ok" || out.check.outcome === "partial" || out.check.outcome === "not_modified", itemsSeen: out.check.itemsSeen || (out.check.outcome === "not_modified" ? 1 : 0), httpStatus: out.check.httpStatus });
  const ops: WriteOp[] = [
    { type: "set", col: COL.sourceState, id: source.id, data: { ...out.state, lease: null } as unknown as Record<string, unknown> },
    { type: "set", col: COL.sourceChecks, id: out.check.id.replace(/[^A-Za-z0-9_-]/g, "-"), data: out.check as unknown as Record<string, unknown> },
  ];
  if (verification !== source.verification) ops.push({ type: "merge", col: COL.sources, id: source.id, data: { verification } });
  ops.push(...snapshotOps(verification !== source.verification ? [{ ...source, verification }] : [], [{ ...out.state, lease: null }]));
  await store.commit(ops);
  return out;
}

/** Notifications enter the Telegram outbox only while a chat is linked (no backlog blast on linking). */
async function tgFields(store: DocStore, uid: string): Promise<Pick<Notification, "tg"> | Record<string, never>> {
  const link = (await store.get<{ chatId?: string | null }>(COL.secrets(uid), "telegram"))?.data;
  return link?.chatId ? { tg: "pending" } : {};
}

export async function deliverReminders(store: DocStore, uid: string, now: Date): Promise<number> {
  const pending = await store.query<Reminder>(COL.reminders(uid), { where: [["status", "==", "pending"], ["fireAt", "<=", now.toISOString()]], orderBy: [{ field: "fireAt" }], limit: 100 });
  const due = dueReminders(pending, now);
  const superseded = supersededReminders(pending, due, now);
  // Task deadlines are delivered whether or not any legal reminder is due (an early return here
  // used to skip them entirely on days without legal reminders).
  const tasks = await deliverTaskReminders(store, uid, now);
  if (!due.length && !superseded.length) return tasks;
  const items = await store.getMany<Item>(COL.items, due.map((r) => r.itemId));
  const tg = await tgFields(store, uid);
  const ops: WriteOp[] = [];
  for (const r of due) {
    const it = items.get(r.itemId);
    // Days left computed from today, not from the offset (a late reminder must not say "còn 14 ngày").
    const left = diffDays(vnDateOf(now), r.eventDate);
    const when = left <= 0 ? "hôm nay" : `còn ${left} ngày`;
    const n: Notification = {
      id: r.id, uid, createdAt: now.toISOString(),
      title: `${it?.legal?.identity.number ?? "Văn bản"}: mốc ${r.eventDate.split("-").reverse().join("/")} (${when})`,
      body: `${it?.title ?? r.itemId}${r.late ? " — nhắc trễ do hệ thống gián đoạn" : ""}`.slice(0, 1000),
      itemId: r.itemId, reminderId: r.id, readAt: null, ...tg,
    };
    // Notification id = reminder key ⇒ "create" fails if it already exists (no double notify).
    if (await store.createIfAbsent(COL.notifications(uid), n.id, n as unknown as Record<string, unknown>)) {
      ops.push({ type: "merge", col: COL.reminders(uid), id: r.id, data: { status: "delivered", deliveredAt: now.toISOString(), late: r.late } });
    }
  }
  for (const id of superseded) ops.push({ type: "merge", col: COL.reminders(uid), id, data: { status: "cancelled" } });
  if (ops.length) await store.commit(ops);
  return due.length + tasks;
}

/**
 * Task deadlines (incl. DNU document deadlines): one in-app notification 1 day before and one on
 * the day, keyed task+date+kind so each fires once. Overdue open tasks get a single overdue note.
 */
const isOpenTask = (t: Task) => t.status === "todo" || t.status === "in_progress" || t.status === "proposed";
const docIdsOf = (t: Task) => [...(t.id.startsWith("task_doc_") ? [t.id.slice("task_doc_".length)] : []), ...t.evidenceItemIds];

/** Open tasks that belong to a DNU document: its deadline mirror and tasks citing it. */
export async function tasksOfDoc(store: DocStore, uid: string, docId: string): Promise<Task[]> {
  const tasks = await store.query<Task>(COL.tasks(uid), { limit: 400 });
  return tasks.filter((t) => isOpenTask(t) && docIdsOf(t).includes(docId));
}

/**
 * Silence the reminders of closed tasks: unread in-app notifications are marked read and the
 * Telegram outbox entries still waiting are skipped. Reminder ids are task_<taskId>_<date>_<kind>.
 */
export async function silenceTaskReminderOps(store: DocStore, uid: string, taskIds: string[], now: Date): Promise<WriteOp[]> {
  if (!taskIds.length) return [];
  const prefixes = taskIds.map((id) => `task_${id}_`.replace(/[^A-Za-z0-9_-]/g, "-"));
  const mine = (n: Notification) => prefixes.some((p) => n.id.startsWith(p) && /^\d{4}-\d{2}-\d{2}_(today|tomorrow|overdue)$/.test(n.id.slice(p.length)));
  const [unread, pending] = await Promise.all([
    store.query<Notification>(COL.notifications(uid), { where: [["readAt", "==", null]], limit: 300 }),
    store.query<Notification>(COL.notifications(uid), { where: [["tg", "==", "pending"]], limit: 100 }),
  ]);
  const hit = new Map([...unread, ...pending].filter(mine).map((n) => [n.id, n]));
  return [...hit.values()].map((n) => ({ type: "merge" as const, col: COL.notifications(uid), id: n.id, data: { ...(n.readAt ? {} : { readAt: now.toISOString() }), ...(n.tg === "pending" ? { tg: "skipped" } : {}) } }));
}

/** Close tasks (proposed ones are dismissed) and silence their reminders. */
export async function closeTaskOps(store: DocStore, uid: string, tasks: Task[], now: Date): Promise<WriteOp[]> {
  if (!tasks.length) return [];
  const at = now.toISOString();
  return [
    ...tasks.map((t) => ({ type: "merge" as const, col: COL.tasks(uid), id: t.id, data: { status: t.status === "proposed" ? "dismissed" : "done", updatedAt: at } })),
    ...(await silenceTaskReminderOps(store, uid, tasks.map((t) => t.id), now)),
  ];
}

export async function deliverTaskReminders(store: DocStore, uid: string, now: Date): Promise<number> {
  const today = vnDateOf(now);
  const due = await store.query<Task>(COL.tasks(uid), { where: [["dueDate", "<=", addDays(today, 1)]], limit: 200 });
  // A document marked "đã xử lý" or "chỉ lưu tham khảo" closes its tasks (also repairs tasks left open by older versions).
  const linked = [...new Set(due.filter(isOpenTask).flatMap(docIdsOf))];
  const docs = linked.length ? await store.getMany<PrivateDocument>(COL.privateDocs(uid), linked) : new Map<string, PrivateDocument>();
  const stale = due.filter((t) => isOpenTask(t) && docIdsOf(t).some((id) => docs.get(id)?.done || docs.get(id)?.reference));
  if (stale.length) await store.commit(await closeTaskOps(store, uid, stale, now));
  const closed = new Set(stale.map((t) => t.id));
  const tasks = due.filter((t) => !closed.has(t.id));
  const tg = await tgFields(store, uid);
  const masked = await maskedTaskIds(store, uid, tasks);
  let n = 0;
  for (const t of tasks) {
    if ((t.status !== "todo" && t.status !== "in_progress") || !t.dueDate) continue;
    if (t.snoozedUntil && Date.parse(t.snoozedUntil) > now.getTime()) continue;
    const kind = t.dueDate === today ? "today" : t.dueDate > today ? "tomorrow" : "overdue";
    const id = `task_${t.id}_${t.dueDate}_${kind}`.replace(/[^A-Za-z0-9_-]/g, "-");
    const title = kind === "today" ? `Hôm nay đến hạn: ${t.title}` : kind === "tomorrow" ? `Ngày mai đến hạn: ${t.title}` : `Quá hạn (${t.dueDate.split("-").reverse().join("/")}): ${t.title}`;
    const note: Notification = { id, uid, createdAt: now.toISOString(), title: title.slice(0, 200), body: (t.notes ?? "").slice(0, 1000), itemId: null, reminderId: null, readAt: null, ...tg, ...(masked.has(t.id) ? { private: true } : {}) };
    if (await store.createIfAbsent(COL.notifications(uid), id, note as unknown as Record<string, unknown>)) n++;
  }
  return n;
}

export interface CronReport {
  leased: boolean;
  processed: { sourceId: string; outcome: string; itemsNew: number; error: string | null }[];
  reminders: number;
  ai: string | null;
  telegram?: string | null;
  weekly?: string | null;
}

/** One bounded cron tick. Safe to run concurrently (lease) and repeatedly (idempotent). */
export async function cronTick(store: DocStore, env: Env, now: Date, fetchImpl?: typeof fetch): Promise<CronReport> {
  const holder = `cron-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`;
  const report: CronReport = { leased: false, processed: [], reminders: 0, ai: null };
  if (!(await acquireLease(store, "scheduler", holder, 4 * 60_000, now))) return report;
  report.leased = true;
  try {
    const { sources, states } = await loadSources(store, now);
    const batch = intVar(env.SCHEDULER_BATCH, 1, 1, 6);
    for (const s of pickDue(sources, states, now, batch)) {
      const out = await processSource(store, env, s, states.get(s.id), now, "worker_cron", undefined, fetchImpl);
      report.processed.push({ sourceId: s.id, outcome: out.check.outcome, itemsNew: out.check.itemsNew, error: out.check.error });
    }
    report.reminders = await deliverReminders(store, env.OWNER_UID, now);
    try {
      report.telegram = await telegramTick(store, env, now, fetchImpl);
    } catch (e) {
      report.telegram = `error ${e instanceof Error ? e.name : "unknown"}`; // never block ingestion/AI
    }
    try {
      report.weekly = await weeklyTick(store, env, now, fetchImpl);
    } catch (e) {
      report.weekly = `error ${e instanceof Error ? e.name : "unknown"}`;
    }
    // AI queue: a few relevant, unanalysed public items per tick (quota-guarded inside).
    const candidates = await store.query<Item>(COL.items, { where: [["aiAnalyzedAt", "==", null]], orderBy: [{ field: "collectedAt", dir: "desc" }], limit: 12 });
    const relevant = candidates.filter((i) => i.relevance >= 0.3).slice(0, 6);
    if (relevant.length) {
      const r = await analyzeItems(store, env, relevant, { now, uid: env.OWNER_UID, fetchImpl, maxCalls: 1 });
      report.ai = r.stoppedReason ?? `analyzed ${r.analyzed.length}, cached ${r.cached.length}, failed ${r.failed.length}`;
    }
  } finally {
    await releaseLease(store, "scheduler", holder);
  }
  return report;
}

export function sourceSync(s: Source, st: SourceState | undefined, now: Date) {
  return {
    state: s.enabled
      ? deriveSyncState({ now, cadenceMinutes: s.cadenceMinutes, lastAttemptAt: st?.lastAttemptAt ?? null, lastSuccessAt: st?.lastSuccessAt ?? null, lastError: st?.lastError ?? null })
      : ("never_synced" as const),
    lastSuccessAt: st?.lastSuccessAt ?? null,
    lastAttemptAt: st?.lastAttemptAt ?? null,
    lastNewContentAt: st?.lastNewContentAt ?? null,
    nextScheduledAt: s.enabled ? (st?.nextDueAt ?? null) : null,
    message: st?.lastError ?? null,
    sourcesTotal: 1,
    sourcesFailing: st?.lastError ? 1 : 0,
  };
}
