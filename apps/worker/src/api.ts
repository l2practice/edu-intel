import {
  parseShortMessage,
  GoalList,
  previousWeek,
  splitDocKind,
  hostAllowed,
  isOwnSource,
  ownSourceId,
  readAdminDoc,
  SCHOOL_YEAR_RE,
  schoolYearOf,
  DnuTaxonomy,
  groupOfTopic,
  aggregateSync,
  canSpend,
  desiredReminders,
  emptyCounter,
  type Evidence,
  type Item,
  keywordRank,
  policySignal,
  tooOld,
  type LegalEvent,
  type Notification,
  planReminders,
  type Preferences,
  PrivateDocument,
  quotaWindow,
  type ReadState,
  type Reminder,
  SCHEMA_VERSION,
  SEED_SOURCES,
  Source,
  type SourceState,
  type SyncStatus,
  sha256Hex,
  type Task,
  TaskInput,
  type UsageCounter,
  validateUpload,
  vnDateOf,
  addDays,
  cloudAiDecision,
  CONGBAO_ATTACHMENT_HOSTS,
  docIdFor,
  driveFolderIdFrom,
  driveLinkFrom,
  parseZaloMessage,
  receivedDateFrom,
  matchesRow,
  classifyTitleByKeywords,
  REGISTER_COLUMNS,
  RELAY_URL_RE,
  CONFIDENTIAL_NAME_RE,
} from "@eduintel/shared";
import { z } from "zod";
import { requireOwner } from "./auth";
import { decryptSecret, encryptSecret, hmacSign, hmacVerify } from "./crypto";
import { buildDigest } from "./digest";
import * as drive from "./drive";
import type { Env } from "./env";
import { analyzeItems, analyzePdf, classifyTitles, extractDocument, resolveRelay, quotaPolicy, resolveAi, saveAiSettings, validateModel } from "./gemini";
import { isLocalFile, isLocalSession, localDelete, localGet, localPut, localStart } from "./localFiles";
import { safeFetchPdf } from "./fetcher";
import { discoverSource } from "./discoverSource";
import { HttpError, json, readJson } from "./http";
import { emptyState } from "./ingest";
import { loadTaxonomy, TAXONOMY_DOC } from "./taxonomy";
import { adapterSupported, closeTaskOps, loadPrefs, loadSources, processSource, ruleFromPrefs, snapshotInvalidateOp, snapshotOps, silenceTaskReminderOps, sourceSync, tasksOfDoc } from "./scheduler";
import { memo } from "./memo";
import { ask } from "./assistant";
import * as tg from "./telegram";
import * as plan from "./plan";
import * as weekly from "./weekly";
import { COL, type DocStore, type WriteOp } from "./store/types";

/** Shared, stale-tolerant reads are reused for 3 minutes within a warm isolate (see memo.ts). */
const MEMO_MS = 3 * 60_000;

export interface Ctx {
  req: Request;
  env: Env;
  store: DocStore;
  url: URL;
  now: Date;
  fetchImpl?: typeof fetch;
}

type Handler = (c: Ctx, params: Record<string, string>, uid: string) => Promise<Response>;
interface Route {
  method: string;
  pattern: RegExp;
  keys: string[];
  handler: Handler;
  auth: "owner" | "none" | "collector";
}

const routes: Route[] = [];
function route(method: string, path: string, handler: Handler, auth: Route["auth"] = "owner") {
  const keys: string[] = [];
  const pattern = new RegExp(`^${path.replace(/:([a-zA-Z]+)/g, (_, k: string) => (keys.push(k), "([A-Za-z0-9_.-]+)"))}$`);
  routes.push({ method, pattern, keys, handler, auth });
}

export async function dispatch(c: Ctx): Promise<Response> {
  for (const r of routes) {
    if (r.method !== c.req.method) continue;
    const m = r.pattern.exec(c.url.pathname);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]!]));
    let uid = "";
    if (r.auth === "owner") uid = (await requireOwner(c.req, c.env)).uid;
    return r.handler(c, params, uid);
  }
  throw new HttpError(404, "not_found");
}

const audit = (actor: "owner" | "system" | "collector", action: string, target: string | null, detail: string | null, now: Date): WriteOp => {
  const id = `${now.toISOString()}_${Math.random().toString(36).slice(2, 8)}`.replace(/[^A-Za-z0-9_-]/g, "-");
  return { type: "set", col: COL.audit, id, data: { id, at: now.toISOString(), actor, action, target, detail } };
};

// ───────────────────────── Health & status ─────────────────────────

route("GET", "/api/health", async (c) => json({ ok: true, environment: c.env.ENVIRONMENT, time: c.now.toISOString() }), "none");

const SCOPE_FILTERS: Record<string, (s: Source) => boolean> = {
  glance: () => true,
  news: (s) => s.type === "news",
  national_policy: (s) => s.region === "national" && (s.type === "legal_gazette" || s.type === "ministry"),
  legal: (s) => s.type === "legal_gazette" || s.type === "ministry" || s.type === "province",
  dong_nai: (s) => s.region === "dong_nai",
  universities: (s) => s.type === "university",
  sources: () => true,
};

function scopeStatuses(c: Ctx): Promise<Record<string, SyncStatus>> {
  return memo(c.store, "status", MEMO_MS, () => scopeStatusesFresh(c));
}
async function scopeStatusesFresh(c: Ctx): Promise<Record<string, SyncStatus>> {
  const { sources, states } = await loadSources(c.store, c.now);
  const enabled = sources.filter((s) => s.enabled && adapterSupported(s));
  const out: Record<string, SyncStatus> = {};
  for (const [scope, f] of Object.entries(SCOPE_FILTERS)) {
    out[scope] = aggregateSync(scope as SyncStatus["scope"], enabled.filter(f).map((s) => sourceSync(s, states.get(s.id), c.now)));
  }
  const pendingAi = (await c.store.query<Item>(COL.items, { where: [["aiAnalyzedAt", "==", null]], limit: 50 })).filter((i) => i.relevance >= 0.3).length;
  const usage = await c.store.get<UsageCounter>(COL.usage, emptyCounter(quotaPolicy(c.env), c.now).id);
  const cfg = await resolveAi(c.store, c.env);
  out.ai = {
    scope: "ai",
    state: !cfg.ok ? "never_synced" : usage?.data.blockedUntil && Date.parse(usage.data.blockedUntil) > c.now.getTime() ? "failed" : pendingAi > 0 ? "ai_pending" : "fresh",
    lastSuccessAt: null,
    lastAttemptAt: null,
    lastNewContentAt: null,
    nextScheduledAt: null,
    message: !cfg.ok ? cfg.reason : pendingAi ? `${pendingAi} mục chờ phân tích` : null,
    sourcesTotal: null,
    sourcesFailing: null,
  };
  return out;
}

route("GET", "/api/status", async (c) => json({ asOf: c.now.toISOString(), scopes: await scopeStatuses(c) }));

// ───────────────────────── Glance ─────────────────────────

const WINDOWS: Record<string, number> = { "24h": 24, "7d": 168, "30d": 720 };

route("GET", "/api/glance", async (c, _p, uid) => {
  const win = c.url.searchParams.get("window") ?? "24h";
  const since = win === "today" ? new Date(Date.parse(`${vnDateOf(c.now)}T00:00:00+07:00`)).toISOString() : new Date(c.now.getTime() - (WINDOWS[win] ?? 24) * 3_600_000).toISOString();
  const prefs = await loadPrefs(c.store, uid);
  const recent = await memo(c.store, `recent:${win}`, MEMO_MS, () => c.store.query<Item>(COL.items, { where: [["collectedAt", ">=", since]], orderBy: [{ field: "collectedAt", dir: "desc" }], limit: 100 }));
  const reads = await loadReadIndex(c, uid);
  const nowMs = c.now.getTime();
  const visible = recent.filter((i) => {
    if (i.kind !== "legal" && tooOld(i.publishedAt, c.now)) return false;
    const s = reads.get(i.id)?.snoozedUntil;
    return !s || Date.parse(s) <= nowMs;
  });
  const newSince = prefs.lastGlanceVisitAt ? visible.filter((i) => i.collectedAt > prefs.lastGlanceVisitAt!) : visible;
  const unread = visible.filter((i) => !reads.get(i.id)?.readAt);
  const today = vnDateOf(c.now);
  const { upcoming, evItems } = await memo(c.store, `upcoming:${today}`, MEMO_MS, async () => {
    const upcoming = await c.store.query<LegalEvent>(COL.legalEvents, { where: [["date", ">=", today], ["date", "<=", addDays(today, 90)]], orderBy: [{ field: "date" }], limit: 40 });
    return { upcoming, evItems: await c.store.getMany<Item>(COL.items, upcoming.map((e) => e.itemId)) };
  });
  const upcomingOut = upcoming
    .filter((e) => e.type !== "issued" && e.type !== "published")
    .map((e) => ({ ...e, itemTitle: evItems.get(e.itemId)?.title ?? null, number: evItems.get(e.itemId)?.legal?.identity.number ?? null }));
  const urgent = upcomingOut.filter((e) => e.date <= addDays(today, 7));
  const briefing = await memo(c.store, `brief:${win}`, MEMO_MS, () => buildBriefing(c, visible.slice(0, 40)));
  return json({
    asOf: c.now.toISOString(),
    window: win,
    since,
    lastVisitAt: prefs.lastGlanceVisitAt,
    counts: { newSinceVisit: newSince.length, unread: unread.length, inWindow: visible.length, urgent: urgent.length },
    newSinceVisit: byPublished(newSince).slice(0, 30).map((i) => withRead(i, reads.get(i.id))),
    byRegion: await memo(c.store, `region:${win}`, MEMO_MS, () => regionLists(c, since)),
    urgent,
    upcoming: upcomingOut.slice(0, 20),
    briefing,
    sync: (await scopeStatuses(c)).glance,
  });
});

/** Newest publication first; items with an unknown date go after dated ones. */
function byPublished<T extends Item>(xs: T[]): T[] {
  return [...xs].sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "") || b.collectedAt.localeCompare(a.collectedAt));
}

/** Each Glance region card gets its own bounded query, so one busy feed can't crowd the others out. */
async function regionLists(c: Ctx, since: string) {
  const order = [{ field: "collectedAt", dir: "desc" as const }, { field: "id", dir: "desc" as const }];
  const [nat, dn, uni] = await Promise.all([
    c.store.query<Item>(COL.items, { where: [["region", "==", "national"]], orderBy: order, limit: 35 }),
    c.store.query<Item>(COL.items, { where: [["region", "==", "dong_nai"]], orderBy: order, limit: 30 }),
    c.store.query<Item>(COL.items, { where: [["kind", "==", "university_notice"]], orderBy: order, limit: 40 }),
  ]);
  const pick = (xs: Item[], f: (i: Item) => boolean) =>
    byPublished(xs.filter((i) => f(i) && !tooOld(i.publishedAt, c.now) && (i.publishedAt ?? i.collectedAt) >= since)).slice(0, 10);
  return {
    // Quốc gia: official documents first, then education news.
    national: [...pick(nat, (i) => i.kind === "legal"), ...pick(nat, (i) => i.kind === "news")].slice(0, 10),
    dong_nai: pick(dn, (i) => i.kind !== "university_notice"),
    university: pick(uni, () => true),
  };
}

/** Never auto-marks anything read. Stores the snapshot time the client actually rendered. */
route("POST", "/api/glance/visit", async (c, _p, uid) => {
  const b = z.object({ asOf: z.string().datetime() }).parse(await readJson(c.req));
  if (Date.parse(b.asOf) > c.now.getTime() + 60_000) throw new HttpError(400, "future_asof");
  const prefs = await loadPrefs(c.store, uid);
  if (prefs.lastGlanceVisitAt && prefs.lastGlanceVisitAt >= b.asOf) return json({ lastGlanceVisitAt: prefs.lastGlanceVisitAt });
  await c.store.commit([{ type: "set", col: COL.prefs(uid), id: "preferences", data: { ...prefs, lastGlanceVisitAt: b.asOf } }]);
  return json({ lastGlanceVisitAt: b.asOf });
});

/**
 * Read/saved/pinned/snoozed for ALL items in ONE document (users/<uid>/meta/readIndex) instead of
 * one read per item per list view. The readStates collection stays the source of truth (and
 * serves /api/saved); every writer also writes the index entry. Built once from the collection
 * when missing.
 */
const RI_KEY = /^[A-Za-z0-9_-]{1,120}$/;
const riField = (id: string) => `r_${id}`;
function readIndexOps(uid: string, states: ReadState[]): WriteOp[] {
  const data: Record<string, unknown> = {};
  for (const r of states) if (RI_KEY.test(r.itemId)) data[riField(r.itemId)] = JSON.stringify([r.readAt, r.saved, r.pinned, r.snoozedUntil]);
  return Object.keys(data).length ? [{ type: "merge", col: COL.prefs(uid), id: "readIndex", data }] : [];
}
async function loadReadIndex(c: Ctx, uid: string): Promise<{ get(id: string): ReadState | undefined }> {
  const doc = (await c.store.get<Record<string, unknown>>(COL.prefs(uid), "readIndex"))?.data;
  const map = new Map<string, ReadState>();
  if (doc && doc.builtAt) {
    for (const [k, v] of Object.entries(doc)) {
      if (!k.startsWith("r_") || typeof v !== "string") continue;
      try {
        const [readAt, saved, pinned, snoozedUntil] = JSON.parse(v) as [string | null, boolean, boolean, string | null];
        const itemId = k.slice(2);
        map.set(itemId, { uid, itemId, readAt, saved, pinned, snoozedUntil });
      } catch {
        /* skip a corrupt entry */
      }
    }
  } else {
    const all = await c.store.query<ReadState>(COL.readStates(uid), { limit: 5000 });
    for (const r of all) map.set(r.itemId, r);
    await c.store.commit([{ type: "set", col: COL.prefs(uid), id: "readIndex", data: { builtAt: c.now.toISOString() } }, ...readIndexOps(uid, all)]);
  }
  return map;
}

function withRead(i: Item, r: ReadState | undefined) {
  return { ...i, read: !!r?.readAt, saved: !!r?.saved, pinned: !!r?.pinned, snoozedUntil: r?.snoozedUntil ?? null };
}

/** Deterministic briefing from validated AI claims (no extra AI call, no unverified text). */
async function buildBriefing(c: Ctx, items: Item[]) {
  const analysed = items.filter((i) => i.analysisId).sort((a, b) => b.relevance - a.relevance).slice(0, 6);
  if (!analysed.length) return { generatedAt: c.now.toISOString(), points: [], note: (await resolveAi(c.store, c.env)).ok ? "Chưa có mục nào được AI phân tích trong khoảng thời gian này" : "AI chưa được cấu hình — chỉ hiển thị dữ liệu thu thập" };
  const analyses = await c.store.getMany<{ output: { summary: { text: string; evidence: { sourceId: string; quote: string }[] }[]; relevance: { level: string } } }>(COL.analyses, analysed.map((i) => i.analysisId!));
  const points = analysed.flatMap((i) => {
    const a = analyses.get(i.analysisId!);
    const first = a?.output.summary[0];
    if (!first || a.output.relevance.level === "none") return [];
    return [{ text: first.text, itemId: i.id, title: i.title, url: i.canonicalUrl, sourceId: i.sourceId, quote: first.evidence[0]?.quote ?? null, relevance: a.output.relevance.level }];
  });
  return { generatedAt: c.now.toISOString(), points, note: null };
}

// ───────────────────────── Items ─────────────────────────

route("GET", "/api/items", async (c, _p, uid) => {
  const sp = c.url.searchParams;
  const limit = Math.min(Number(sp.get("limit") ?? 30) || 30, 100);
  const cursor = sp.get("cursor");
  const startAfter = cursor ? cursor.split("|") : undefined;
  const order = [{ field: "collectedAt", dir: "desc" as const }, { field: "id", dir: "desc" as const }];
  let rows: Item[];
  if (sp.get("scope") === "dong_nai") {
    // Đồng Nai education news: local sources (press + Sở GD&ĐT) plus national stories that
    // mention Đồng Nai. University notices have their own tab. Two bounded queries, merged.
    const [local, mentioned] = await Promise.all([
      c.store.query<Item>(COL.items, { where: [["region", "==", "dong_nai"]], orderBy: order, limit: limit + 1, startAfter }),
      c.store.query<Item>(COL.items, { where: [["topics", "array-contains", "dong_nai"]], orderBy: order, limit: limit + 1, startAfter }),
    ]);
    const seen = new Set<string>();
    rows = [...local, ...mentioned]
      .filter((i) => i.kind !== "university_notice" && (seen.has(i.id) ? false : (seen.add(i.id), true)))
      .sort((a, b) => (b.collectedAt + b.id).localeCompare(a.collectedAt + a.id));
  } else {
    const where: [string, "==" | "array-contains", unknown][] = [];
    if (sp.get("topic")) where.push(["topics", "array-contains", sp.get("topic")]);
    const kind = sp.get("kind");
    if (kind) where.push(["kind", "==", kind]);
    const region = sp.get("region");
    if (region) where.push(["region", "==", region]);
    // A keyword search scans a bounded window of recent items (not just one page), then ranks.
    rows = sp.get("q")
      ? await memo(c.store, `corpus:${JSON.stringify(where)}`, 10 * 60_000, () => c.store.query<Item>(COL.items, { where, orderBy: order, limit: 500 }))
      : await c.store.query<Item>(COL.items, { where, orderBy: order, limit: limit + 1, startAfter });
  }
  const q = sp.get("q");
  // News/notices older than a year are hidden (legal documents stay: their effect may still run).
  const fresh = rows.filter((i) => i.kind === "legal" || !tooOld(i.publishedAt, c.now));
  const scoped = fresh;
  const page = q
    ? keywordRank(q, scoped.map((i) => ({ ...i, text: `${i.excerpt ?? ""} ${i.legal?.identity.number ?? ""}` })), limit)
    : scoped.slice(0, limit);
  const reads = await loadReadIndex(c, uid);
  // Policy signal computed on read so older items benefit from rule updates.
  let out = page.map((i) => ({ ...withRead(i, reads.get(i.id)), policy: policySignal(i.title, i.excerpt) }));
  if (sp.get("unread") === "1") out = out.filter((i) => !i.read);
  if (sp.get("saved") === "1") out = out.filter((i) => i.saved);
  const last = page.at(-1);
  return json({ items: out, nextCursor: !q && rows.length > limit && last ? `${last.collectedAt}|${last.id}` : null, asOf: c.now.toISOString() });
});

route("GET", "/api/items/:id", async (c, p, uid) => {
  const it = await c.store.get<Item>(COL.items, p.id!);
  if (!it) throw new HttpError(404, "not_found");
  const [evidence, events, versions, read] = await Promise.all([
    c.store.query<Evidence>(COL.evidence, { where: [["itemId", "==", p.id]], limit: 30 }),
    c.store.query<LegalEvent>(COL.legalEvents, { where: [["itemId", "==", p.id]], limit: 30 }),
    c.store.query(COL.versions, { where: [["itemId", "==", p.id]], limit: 20 }),
    c.store.get<ReadState>(COL.readStates(uid), p.id!),
  ]);
  const analysis = it.data.analysisId ? await c.store.get(COL.analyses, it.data.analysisId) : null;
  return json({ item: withRead(it.data, read?.data), evidence, events, versions, analysis: analysis?.data ?? null });
});

route("POST", "/api/items/:id/state", async (c, p, uid) => {
  const b = z.object({ read: z.boolean().optional(), saved: z.boolean().optional(), pinned: z.boolean().optional(), snoozedUntil: z.string().datetime().nullable().optional() }).parse(await readJson(c.req));
  const cur = (await c.store.get<ReadState>(COL.readStates(uid), p.id!))?.data ?? { uid, itemId: p.id!, readAt: null, saved: false, pinned: false, snoozedUntil: null };
  const next: ReadState = {
    ...cur,
    readAt: b.read === undefined ? cur.readAt : b.read ? cur.readAt ?? c.now.toISOString() : null,
    saved: b.saved ?? cur.saved,
    pinned: b.pinned ?? cur.pinned,
    snoozedUntil: b.snoozedUntil === undefined ? cur.snoozedUntil : b.snoozedUntil,
  };
  await c.store.commit([{ type: "set", col: COL.readStates(uid), id: p.id!, data: next as unknown as Record<string, unknown> }, ...readIndexOps(uid, [next])]);
  return json(next);
});

/** Explicit action only; bounded list of IDs the client is currently showing. */
route("POST", "/api/items/mark-read", async (c, _p, uid) => {
  const b = z.object({ ids: z.array(z.string().max(80)).min(1).max(200) }).parse(await readJson(c.req));
  const cur = await c.store.getMany<ReadState>(COL.readStates(uid), b.ids);
  const marked: ReadState[] = b.ids.filter((id) => !cur.get(id)?.readAt).map((id) => ({ uid, itemId: id, saved: false, pinned: false, snoozedUntil: null, ...cur.get(id), readAt: c.now.toISOString() }));
  const ops: WriteOp[] = marked.map((r) => ({ type: "set", col: COL.readStates(uid), id: r.itemId, data: r as unknown as Record<string, unknown> }));
  if (ops.length) await c.store.commit([...ops, ...readIndexOps(uid, marked)]);
  return json({ marked: ops.length });
});

route("GET", "/api/saved", async (c, _p, uid) => {
  const rs = await c.store.query<ReadState>(COL.readStates(uid), { where: [["saved", "==", true]], limit: 100 });
  const items = await c.store.getMany<Item>(COL.items, rs.map((r) => r.itemId));
  return json({ items: rs.flatMap((r) => (items.get(r.itemId) ? [withRead(items.get(r.itemId)!, r)] : [])), asOf: c.now.toISOString() });
});

/** Documents whose content changed after first capture (version ≥ 2), newest first. */
route("GET", "/api/changes", async (c) => {
  const versions = await c.store.query<{ id: string; itemId: string; version: number; capturedAt: string; diffSummary: string | null }>(COL.versions, { where: [["version", ">=", 2]], orderBy: [{ field: "version" }], limit: 100 });
  versions.sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const items = await c.store.getMany<Item>(COL.items, versions.map((v) => v.itemId));
  return json({ changes: versions.map((v) => ({ ...v, item: items.get(v.itemId) ?? null })), asOf: c.now.toISOString(), sync: (await scopeStatuses(c)).legal });
});

// ───────────────────────── Legal matrix ─────────────────────────

route("GET", "/api/legal/events", async (c) => {
  const today = vnDateOf(c.now);
  const from = c.url.searchParams.get("from") ?? addDays(today, -30);
  const to = c.url.searchParams.get("to") ?? addDays(today, 180);
  const events = await c.store.query<LegalEvent>(COL.legalEvents, { where: [["date", ">=", from], ["date", "<=", to]], orderBy: [{ field: "date" }], limit: 300 });
  const items = await c.store.getMany<Item>(COL.items, events.map((e) => e.itemId));
  return json({ from, to, events, items: Object.fromEntries(items), asOf: c.now.toISOString(), sync: (await scopeStatuses(c)).legal });
});

route("POST", "/api/legal/events/:id/confirm", async (c, p, uid) => {
  const b = z.object({ decision: z.enum(["confirm", "reject"]) }).parse(await readJson(c.req));
  const ev = await c.store.get<LegalEvent>(COL.legalEvents, p.id!);
  if (!ev) throw new HttpError(404, "not_found");
  if (b.decision === "confirm" && ev.data.evidenceIds.length === 0) throw new HttpError(400, "no_evidence", "Không thể xác nhận mốc không có bằng chứng");
  const next: LegalEvent = { ...ev.data, verification: b.decision === "confirm" ? "owner_confirmed" : "rejected", needsOwnerReview: false, updatedAt: c.now.toISOString() };
  const prefs = await loadPrefs(c.store, uid);
  const existing = await c.store.query<Reminder>(COL.reminders(uid), { where: [["eventId", "==", ev.data.id]], limit: 50 });
  const plan = planReminders(desiredReminders(next, ruleFromPrefs(uid, prefs)), existing, c.now);
  const ops: WriteOp[] = [{ type: "set", col: COL.legalEvents, id: next.id, data: next as unknown as Record<string, unknown> }];
  for (const r of [...plan.create, ...plan.update]) ops.push({ type: "set", col: COL.reminders(uid), id: r.id, data: r as unknown as Record<string, unknown> });
  for (const id of plan.cancel) ops.push({ type: "merge", col: COL.reminders(uid), id, data: { status: "cancelled" } });
  ops.push(audit("owner", `legal_event_${b.decision}`, next.id, null, c.now));
  await c.store.commit(ops);
  return json({ event: next, remindersCreated: plan.create.length, remindersCancelled: plan.cancel.length });
});

/** ICS export of evidenced events (date-only, all-day, Asia/Ho_Chi_Minh semantics). */
route("GET", "/api/legal/ics", async (c) => {
  const today = vnDateOf(c.now);
  const events = await c.store.query<LegalEvent>(COL.legalEvents, { where: [["date", ">=", addDays(today, -7)]], orderBy: [{ field: "date" }], limit: 300 });
  const items = await c.store.getMany<Item>(COL.items, events.map((e) => e.itemId));
  const esc = (s: string) => s.replace(/[\\;,]/g, (m) => `\\${m}`).replace(/\n/g, "\\n");
  const stamp = c.now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//EduIntel//VI", "CALSCALE:GREGORIAN", "X-WR-TIMEZONE:Asia/Ho_Chi_Minh"];
  for (const e of events.filter((x) => x.verification === "source_stated" || x.verification === "owner_confirmed")) {
    const it = items.get(e.itemId);
    const d = e.date.replace(/-/g, "");
    const nd = addDays(e.date, 1).replace(/-/g, "");
    lines.push("BEGIN:VEVENT", `UID:${e.id}@eduintel`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${nd}`, `SUMMARY:${esc(e.label)}`, `DESCRIPTION:${esc(`${it?.title ?? ""}\n${it?.canonicalUrl ?? ""}`)}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return new Response(lines.join("\r\n"), { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="eduintel.ics"', "Cache-Control": "no-store, private" } });
});

// ───────────────────────── Sources ─────────────────────────

route("GET", "/api/sources", async (c) => {
  const { sources, states } = await loadSources(c.store, c.now);
  return json({
    asOf: c.now.toISOString(),
    sources: sources.map((s) => ({ ...s, state: states.get(s.id) ?? null, sync: sourceSync(s, states.get(s.id), c.now), adapterSupported: adapterSupported(s) })),
  });
});

route("GET", "/api/sources/:id/checks", async (c, p) => {
  const checks = await c.store.query(COL.sourceChecks, { where: [["sourceId", "==", p.id]], orderBy: [{ field: "startedAt", dir: "desc" }], limit: 20 });
  return json({ checks });
});

/** Writes seed candidates that don't exist yet; never overwrites owner edits. */
route("POST", "/api/sources/seed", async (c) => {
  let created = 0;
  for (const s of SEED_SOURCES) if (await c.store.createIfAbsent(COL.sources, s.id, s as unknown as Record<string, unknown>)) created++;
  await c.store.commit([audit("owner", "sources_seed", null, `created ${created}`, c.now), ...(created ? [snapshotInvalidateOp()] : [])]);
  return json({ created, total: SEED_SOURCES.length });
});

/**
 * Parse a PATCH body and keep only the fields the client sent. Zod 4 applies .default() even inside
 * .partial(), so a bare parse would reset every omitted defaulted field (subject, deadline, notes…).
 */
async function readPatch<T extends z.ZodType>(req: Request, schema: T): Promise<Partial<z.infer<T>>> {
  const raw = (await readJson(req)) as Record<string, unknown>;
  const parsed = schema.parse(raw) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => raw !== null && typeof raw === "object" && k in raw)) as Partial<z.infer<T>>;
}

const SourcePatch = Source.pick({ name: true, url: true, cadenceMinutes: true, enabled: true, allowedHosts: true, notes: true, relevanceFilter: true, trustTier: true, region: true, runner: true, listConfig: true }).partial();

route("PATCH", "/api/sources/:id", async (c, p) => {
  const patch = await readPatch(c.req, SourcePatch);
  const cur = await c.store.get<Source>(COL.sources, p.id!);
  if (!cur) throw new HttpError(404, "not_found");
  const next = Source.parse({ ...cur.data, ...patch });
  // Changing the URL or hosts invalidates prior verification.
  if (patch.url && patch.url !== cur.data.url) next.verification = "candidate";
  if (!next.allowedHosts.some((h) => new URL(next.url).hostname.endsWith(h))) throw new HttpError(400, "url_not_in_allowed_hosts");
  await c.store.commit([{ type: "set", col: COL.sources, id: next.id, data: next as unknown as Record<string, unknown> }, ...snapshotOps([next]), audit("owner", "source_update", next.id, Object.keys(patch).join(","), c.now)]);
  return json(next);
});

/** "Thêm nguồn" step 1: work out how to read a pasted link and preview its first items. Saves nothing. */
route("POST", "/api/sources/discover", async (c) => {
  const b = z.object({ url: z.string().trim().min(3).max(500) }).parse(await readJson(c.req));
  const out = await discoverSource(b.url, c.fetchImpl);
  if (!out.ok) return json(out);
  const { sources } = await loadSources(c.store, c.now);
  const same = sources.find((s) => s.url.replace(/\/$/, "") === out.proposal.url.replace(/\/$/, ""));
  return json({ ...out, existing: same ? { id: same.id, name: same.name, enabled: same.enabled } : null });
});

const NewSource = Source.pick({ name: true, url: true, homepage: true, adapter: true, listConfig: true, allowedHosts: true, type: true, trustTier: true, region: true, cadenceMinutes: true, notes: true, relevanceFilter: true }).extend({
  adapter: z.enum(["rss", "html_list"]),
  robotsNote: z.string().max(300).nullable().default(null),
});

/** "Thêm nguồn" step 2: save the source the owner confirmed. It starts as a candidate until its first good run. */
route("POST", "/api/sources", async (c) => {
  const b = NewSource.parse(await readJson(c.req));
  if (!b.allowedHosts.some((h) => hostAllowed(new URL(b.url).hostname, [h]))) throw new HttpError(400, "url_not_in_allowed_hosts");
  if (b.adapter === "html_list" && !b.listConfig) throw new HttpError(400, "list_config_required", "Thiếu mẫu liên kết bài viết");
  const { sources } = await loadSources(c.store, c.now);
  const dup = sources.find((s) => s.url.replace(/\/$/, "") === b.url.replace(/\/$/, ""));
  if (dup) throw new HttpError(409, "duplicate_source", `Nguồn này đã có: ${dup.name}`);
  const { robotsNote, ...rest } = b;
  const s = Source.parse({
    ...rest,
    v: SCHEMA_VERSION,
    id: ownSourceId(b.url),
    enabled: true,
    verification: "candidate",
    robotsCheck: { checkedAt: c.now.toISOString(), allowed: true, note: robotsNote },
    runner: "worker",
    programs: b.type === "university" ? ["english_teacher_education", "english_language"] : [],
    defaultTopics: [],
  });
  await c.store.commit([{ type: "set", col: COL.sources, id: s.id, data: s as unknown as Record<string, unknown> }, ...snapshotOps([s]), audit("owner", "source_create", s.id, s.url, c.now)]);
  return json(s, 201);
});

/** Only sources the owner added can be deleted (a default one would come back on "Nạp danh mục"): turn those off instead. Items already read stay. */
route("DELETE", "/api/sources/:id", async (c, p) => {
  if (!isOwnSource(p.id!)) throw new HttpError(400, "seed_source", "Nguồn có sẵn chỉ tắt được, không xoá được");
  const cur = await c.store.get<Source>(COL.sources, p.id!);
  if (!cur) throw new HttpError(404, "not_found");
  await c.store.commit([{ type: "delete", col: COL.sources, id: p.id! }, { type: "delete", col: COL.sourceState, id: p.id! }, snapshotInvalidateOp(), audit("owner", "source_delete", p.id!, cur.data.url, c.now)]);
  return json({ ok: true });
});

/** Manual refresh: throttled per source; runs one source inline (bounded). */
route("POST", "/api/refresh", async (c) => {
  const b = z.object({ sourceId: z.string().max(64).optional() }).parse(await readJson(c.req));
  const { sources, states } = await loadSources(c.store, c.now);
  const targets = b.sourceId ? sources.filter((s) => s.id === b.sourceId) : sources.filter((s) => s.enabled && adapterSupported(s));
  if (!targets.length) throw new HttpError(404, "no_source");
  const THROTTLE_MS = 10 * 60_000;
  if (b.sourceId) {
    const s = targets[0]!;
    if (!adapterSupported(s)) throw new HttpError(400, "adapter_not_supported", `Adapter ${s.adapter} chưa được hỗ trợ`);
    const st = states.get(s.id);
    if (st?.lastAttemptAt && c.now.getTime() - Date.parse(st.lastAttemptAt) < THROTTLE_MS) {
      return json({ queued: false, throttled: true, nextAllowedAt: new Date(Date.parse(st.lastAttemptAt) + THROTTLE_MS).toISOString() }, 429);
    }
    const out = await processSource(c.store, c.env, s, st, c.now, "worker_manual", undefined, c.fetchImpl);
    return json({ ran: true, check: out.check });
  }
  // "Refresh all": mark due so the next cron ticks pick them up (fair, bounded). No unlimited calls.
  const ops: WriteOp[] = [];
  const touched: SourceState[] = [];
  for (const s of targets) {
    const st = states.get(s.id) ?? emptyState(s.id);
    if (st.lastAttemptAt && c.now.getTime() - Date.parse(st.lastAttemptAt) < THROTTLE_MS) continue;
    const next = { ...st, nextDueAt: c.now.toISOString() };
    touched.push(next);
    ops.push({ type: "set", col: COL.sourceState, id: s.id, data: next as unknown as Record<string, unknown> });
  }
  if (ops.length) await c.store.commit([...ops, ...snapshotOps([], touched)]);
  return json({ queued: ops.length, skippedThrottled: targets.length - ops.length, note: "Đã xếp hàng; lịch chạy (cron) sẽ xử lý theo lô nhỏ" });
});

/** Live test: fetch + parse only, nothing persisted except verification + check log. */
route("POST", "/api/sources/:id/test", async (c, p) => {
  const s = await c.store.get<Source>(COL.sources, p.id!);
  if (!s) throw new HttpError(404, "not_found");
  if (!adapterSupported(s.data)) return json({ ok: false, message: `Adapter ${s.data.adapter} chưa được hỗ trợ — chưa thể kiểm tra tự động` });
  const st = (await c.store.get<SourceState>(COL.sourceState, p.id!))?.data;
  const out = await processSource(c.store, c.env, s.data, st, c.now, "worker_manual", undefined, c.fetchImpl);
  return json({ ok: out.check.outcome !== "error", check: out.check });
});

// ───────────────────────── Notifications ─────────────────────────

route("GET", "/api/notifications", async (c, _p, uid) => {
  const rows = await c.store.query<Notification>(COL.notifications(uid), { orderBy: [{ field: "createdAt", dir: "desc" }], limit: 50 });
  return json({ notifications: rows, asOf: c.now.toISOString() });
});

route("POST", "/api/notifications/:id/read", async (c, p, uid) => {
  await c.store.commit([{ type: "merge", col: COL.notifications(uid), id: p.id!, data: { readAt: c.now.toISOString() } }]);
  return json({ ok: true });
});

route("GET", "/api/reminders", async (c, _p, uid) => {
  const rows = await c.store.query<Reminder>(COL.reminders(uid), { where: [["status", "==", "pending"]], orderBy: [{ field: "fireAt" }], limit: 100 });
  return json({ reminders: rows });
});

// ───────────────────────── Tasks ─────────────────────────

route("GET", "/api/tasks", async (c, _p, uid) => {
  const rows = await c.store.query<Task>(COL.tasks(uid), { orderBy: [{ field: "createdAt", dir: "desc" }], limit: 200 });
  return json({ tasks: rows, asOf: c.now.toISOString() });
});

route("POST", "/api/tasks", async (c, _p, uid) => {
  const b = TaskInput.parse(await readJson(c.req));
  const id = `task_${crypto.randomUUID()}`;
  const t: Task = { v: SCHEMA_VERSION, id, uid, title: b.title, notes: b.notes ?? null, dueDate: b.dueDate ?? null, priority: b.priority ?? "normal", status: b.status ?? "todo", snoozedUntil: null, evidenceItemIds: b.evidenceItemIds ?? [], origin: "owner", createdAt: c.now.toISOString(), updatedAt: c.now.toISOString() };
  await c.store.commit([{ type: "set", col: COL.tasks(uid), id, data: t as unknown as Record<string, unknown> }]);
  return json(t, 201);
});

route("PATCH", "/api/tasks/:id", async (c, p, uid) => {
  const b = await readPatch(c.req, TaskInput.partial().extend({ snoozedUntil: z.string().datetime().nullable().optional() }));
  const cur = await c.store.get<Task>(COL.tasks(uid), p.id!);
  if (!cur) throw new HttpError(404, "not_found");
  const next = { ...cur.data, ...b, updatedAt: c.now.toISOString() };
  const ops: WriteOp[] = [{ type: "set", col: COL.tasks(uid), id: p.id!, data: next as unknown as Record<string, unknown> }];
  const closing = (next.status === "done" || next.status === "dismissed") && cur.data.status !== next.status;
  if (closing) ops.push(...(await silenceTaskReminderOps(c.store, uid, [p.id!], c.now)));
  // The deadline task of a DNU document and the document's "đã xử lý" mark follow each other.
  if (p.id!.startsWith("task_doc_") && "status" in b && (next.status === "done") !== (cur.data.status === "done")) {
    const docId = p.id!.slice("task_doc_".length);
    if (await c.store.get(COL.privateDocs(uid), docId)) ops.push({ type: "merge", col: COL.privateDocs(uid), id: docId, data: { done: next.status === "done", doneAt: next.status === "done" ? c.now.toISOString() : null, ...(next.status === "done" ? { reference: false } : {}), updatedAt: c.now.toISOString() } });
  }
  await c.store.commit(ops);
  return json(next);
});

route("DELETE", "/api/tasks/:id", async (c, p, uid) => {
  await c.store.commit([{ type: "delete", col: COL.tasks(uid), id: p.id! }]);
  return json({ ok: true });
});

// ───────────────────────── AI ─────────────────────────

route("GET", "/api/ai/usage", async (c) => {
  const policy = quotaPolicy(c.env);
  const cur = (await c.store.get<UsageCounter>(COL.usage, emptyCounter(policy, c.now).id))?.data ?? emptyCounter(policy, c.now);
  const cfg = await resolveAi(c.store, c.env);
  return json({
    configured: cfg.ok,
    reason: cfg.ok ? null : cfg.reason,
    model: cfg.model,
    enabled: cfg.ok || cfg.enabled,
    keySource: cfg.keySource,
    keyLast4: cfg.keyLast4,
    relay: !!(await resolveRelay(c.store, c.env)),
    canStoreKey: !!c.env.TOKEN_ENC_KEY || c.env.ENVIRONMENT === "local",
    storageNote: c.env.TOKEN_ENC_KEY ? "Khoá được mã hoá AES-GCM trên Worker; không bao giờ gửi lại trình duyệt." : c.env.ENVIRONMENT === "local" ? "Chế độ cục bộ/DEMO: khoá chỉ nằm trong bộ nhớ, mất khi tải lại trang." : "Worker chưa có TOKEN_ENC_KEY — chưa thể lưu khoá từ giao diện.",
    policy,
    window: quotaWindow(policy, c.now),
    usage: cur,
    canSpendNow: canSpend(cur, policy, 1000, c.now, cfg.ok),
    note: "Số liệu là ước tính do ứng dụng tự đếm, không phải dữ liệu thanh toán của Google.",
    asOf: c.now.toISOString(),
  });
});

route("GET", "/api/ai/models", async (c) => json(await validateModel(c.store, c.env, c.fetchImpl)));

/**
 * AI summary of a legal item's official PDF. Body: empty → the Worker downloads the PDF from the
 * item's attachment link; or raw PDF bytes (Content-Type: application/pdf) uploaded by the owner
 * when the source server can't be reached server-side.
 */
route("POST", "/api/ai/analyze-pdf/:id", async (c, p, uid) => {
  const it = await c.store.get<Item>(COL.items, p.id!);
  if (!it) throw new HttpError(404, "not_found");
  let pdf: Uint8Array;
  if ((c.req.headers.get("Content-Type") ?? "").startsWith("application/pdf")) {
    const len = Number(c.req.headers.get("Content-Length") ?? "0");
    if (len > 15 * 1024 * 1024) throw new HttpError(413, "payload_too_large", "PDF lớn hơn 15 MB");
    pdf = new Uint8Array(await c.req.arrayBuffer());
  } else {
    const att = it.data.legal?.attachments.find((a) => /\.pdf$/i.test(a.label)) ?? it.data.legal?.attachments.find((a) => /pdf/i.test(a.url));
    if (!att) return json({ ok: false, needUpload: true, message: "Văn bản này chưa có link PDF — hãy chọn tệp PDF để tải lên" });
    try {
      pdf = await safeFetchPdf(att.url, { allowedHosts: CONGBAO_ATTACHMENT_HOSTS, fetchImpl: c.fetchImpl });
    } catch (e) {
      return json({ ok: false, needUpload: true, message: `Máy chủ không tải được PDF (${e instanceof Error ? e.message : "lỗi"}). Hãy bấm “Tải PDF”, rồi chọn tệp vừa tải để AI đọc.` });
    }
  }
  return json(await analyzePdf(c.store, c.env, it.data, pdf, { now: c.now, uid, fetchImpl: c.fetchImpl }));
});

/**
 * In-app PDF viewing for public legal items: the Worker fetches the official attachment (same SSRF
 * rules) and serves it inline. If the source can't be reached server-side (e.g. the gazette CDN's
 * broken TLS chain) the client falls back to embedding the official URL directly.
 */
route("GET", "/api/items/:id/file", async (c, p) => {
  const it = await c.store.get<Item>(COL.items, p.id!);
  const att = it?.data.legal?.attachments.filter((a) => /\.pdf$/i.test(a.label))[Number(c.url.searchParams.get("n") ?? 0)];
  if (!att) throw new HttpError(404, "no_pdf", "Văn bản này không có tệp PDF");
  try {
    const bytes = await safeFetchPdf(att.url, { allowedHosts: CONGBAO_ATTACHMENT_HOSTS, fetchImpl: c.fetchImpl });
    return new Response(bytes as unknown as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(att.label)}`, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    throw new HttpError(502, "pdf_unreachable", `Máy chủ không tải được PDF (${e instanceof Error ? e.message : "lỗi"})`);
  }
});

/** Owner sets the Gemini key/model/enabled from the UI. The key is write-only. */
route("PUT", "/api/ai/settings", async (c) => {
  const b = z
    .object({ apiKey: z.string().max(200).nullable().optional(), model: z.string().max(80).optional(), enabled: z.boolean().optional(), relayUrl: z.string().max(300).nullable().optional(), relaySecret: z.string().max(100).optional() })
    .parse(await readJson(c.req));
  await saveAiSettings(c.store, c.env, b, c.now);
  await c.store.commit([audit("owner", "ai_settings_update", null, Object.keys(b).map((k) => (k === "apiKey" ? (b.apiKey === null ? "apiKey:removed" : "apiKey:set") : k === "relaySecret" ? "relaySecret:set" : k)).join(","), c.now)]);
  const cfg = await resolveAi(c.store, c.env);
  return json({ configured: cfg.ok, reason: cfg.ok ? null : cfg.reason, keyLast4: cfg.keyLast4, keySource: cfg.keySource, model: cfg.model });
});

route("POST", "/api/ai/analyze", async (c, _p, uid) => {
  const b = z.object({ itemIds: z.array(z.string().max(80)).min(1).max(10) }).parse(await readJson(c.req));
  const items = [...(await c.store.getMany<Item>(COL.items, b.itemIds)).values()];
  const r = await analyzeItems(c.store, c.env, items, { now: c.now, uid, fetchImpl: c.fetchImpl, maxCalls: 2 });
  return json(r);
});

route("POST", "/api/assistant", async (c) => {
  const b = z.object({ question: z.string().min(3).max(1000) }).parse(await readJson(c.req));
  return json(await ask(c.store, c.env, c.now, b.question, c.fetchImpl));
});

// ───────────────────────── Preferences & audit ─────────────────────────

route("GET", "/api/prefs", async (c, _p, uid) => json({ prefs: await loadPrefs(c.store, uid), asOf: c.now.toISOString() }));

route("PATCH", "/api/prefs", async (c, _p, uid) => {
  const b = z
    .object({
      reminderOffsets: z.array(z.number().int().min(0).max(365)).max(8).optional(),
      allowCloudAiForInternal: z.boolean().optional(),
      acknowledgeAiPrivacy: z.boolean().optional(),
      theme: z.enum(["light", "dark", "system"]).optional(),
    })
    .parse(await readJson(c.req));
  const cur = await loadPrefs(c.store, uid);
  const next: Preferences = {
    ...cur,
    reminderOffsets: b.reminderOffsets ?? cur.reminderOffsets,
    allowCloudAiForInternal: b.allowCloudAiForInternal ?? cur.allowCloudAiForInternal,
    aiPrivacyAcknowledgedAt: b.acknowledgeAiPrivacy === true ? c.now.toISOString() : b.acknowledgeAiPrivacy === false ? null : cur.aiPrivacyAcknowledgedAt,
    theme: b.theme ?? cur.theme,
  };
  await c.store.commit([{ type: "set", col: COL.prefs(uid), id: "preferences", data: next as unknown as Record<string, unknown> }, audit("owner", "prefs_update", null, Object.keys(b).join(","), c.now)]);
  return json({ prefs: next });
});

route("GET", "/api/audit", async (c) => json({ logs: await c.store.query(COL.audit, { orderBy: [{ field: "at", dir: "desc" }], limit: 100 }) }));

// ───────────────────────── Drive / DNU documents ─────────────────────────

route("GET", "/api/drive/status", async (c, _p, uid) => json(await drive.driveStatus(c.store, c.env, uid)));
route("POST", "/api/drive/connect", async (c, _p, uid) => json({ url: await drive.buildAuthUrl(c.env, uid) }));
route(
  "GET",
  "/api/drive/callback",
  async (c) => {
    const code = c.url.searchParams.get("code");
    const state = c.url.searchParams.get("state");
    const back = new URL("cong-van-dnu", c.env.APP_URL ?? `${c.env.ALLOWED_ORIGIN}/`);
    if (!code || !state) {
      back.searchParams.set("drive", "denied");
      return Response.redirect(back.toString(), 302);
    }
    try {
      await drive.handleCallback(c.store, c.env, code, state, c.fetchImpl);
      back.searchParams.set("drive", "connected");
    } catch (e) {
      back.searchParams.set("drive", e instanceof HttpError ? e.code : "error");
    }
    return Response.redirect(back.toString(), 302);
  },
  "none",
);

const receivedNow = (c: Ctx) => ({ receivedDate: vnDateOf(c.now), schoolYear: schoolYearOf(vnDateOf(c.now)) });
const DOCS_MAX = 2000;

/**
 * Documents of one năm học (?year=2026-2027; default: the current one) or of every year (?year=all,
 * newest 2000). A year is fetched with an equality filter, so it is never cut off at a fixed count.
 */
route("GET", "/api/docs", async (c, _p, uid) => {
  await backfillSchoolYears(c, uid);
  const q = c.url.searchParams.get("year") ?? schoolYearOf(vnDateOf(c.now));
  const year = q === "all" || SCHOOL_YEAR_RE.test(q) ? q : schoolYearOf(vnDateOf(c.now));
  const rows = (year === "all" ? await docsByCreated(c, uid, DOCS_MAX) : await docsOfSchoolYear(c, uid, year)).sort(
    (a, b) => (b.receivedDate ?? "").localeCompare(a.receivedDate ?? "") || b.createdAt.localeCompare(a.createdAt),
  );
  return json({ docs: rows, year, truncated: rows.length >= DOCS_MAX, drive: await drive.driveStatus(c.store, c.env, uid), asOf: c.now.toISOString() });
});

/**
 * Newest documents by creation time, read in pages (one Firestore query returns at most 500). Each
 * page starts AT the last timestamp seen (inclusive) and skips ids already read, so documents that
 * share a timestamp across a page boundary are not lost.
 */
async function docsByCreated(c: Ctx, uid: string, max: number): Promise<PrivateDocument[]> {
  const out: PrivateDocument[] = [];
  const seen = new Set<string>();
  let atOrBefore: string | null = null;
  while (out.length < max) {
    const page: PrivateDocument[] = await c.store.query<PrivateDocument>(COL.privateDocs(uid), { ...(atOrBefore ? { where: [["createdAt", "<=", atOrBefore]] } : {}), orderBy: [{ field: "createdAt", dir: "desc" }], limit: 500 });
    const fresh = page.filter((d) => !seen.has(d.id));
    for (const d of fresh) { seen.add(d.id); out.push(d); }
    if (page.length < 500 || !fresh.length) break;
    atOrBefore = page[page.length - 1]!.createdAt;
  }
  return out.slice(0, max);
}

/** A năm học, month by month (Aug → Jul): a range on one field needs no composite index, and no month reaches 500. */
async function docsOfSchoolYear(c: Ctx, uid: string, year: string): Promise<PrivateDocument[]> {
  const start = Number(year.slice(0, 4));
  const months = Array.from({ length: 12 }, (_, i) => {
    const y = i < 5 ? start : start + 1;
    const m = ((7 + i) % 12) + 1; // 8..12, 1..7
    const from = `${y}-${String(m).padStart(2, "0")}-01`;
    const to = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    return c.store.query<PrivateDocument>(COL.privateDocs(uid), { where: [["receivedDate", ">=", from], ["receivedDate", "<", to]], limit: 500 });
  });
  return (await Promise.all(months)).flat();
}

/** One-time: documents saved before năm học existed get a received date (the day added) and their year. */
async function backfillSchoolYears(c: Ctx, uid: string) {
  const mark = await c.store.get<{ schoolYear?: boolean }>(COL.prefs(uid), "migrations");
  if (mark?.data.schoolYear) return;
  const all = await docsByCreated(c, uid, 10_000);
  const ops: WriteOp[] = all
    .filter((d) => !d.schoolYear)
    .map((d) => {
      const received = d.receivedDate ?? vnDateOf(new Date(d.createdAt));
      return { type: "merge" as const, col: COL.privateDocs(uid), id: d.id, data: { receivedDate: received, schoolYear: schoolYearOf(received) } };
    });
  ops.push({ type: "merge", col: COL.prefs(uid), id: "migrations", data: { schoolYear: true } });
  await c.store.commit(ops);
}

/** The owner's groups (tabs) → topics (tree branches) → keywords. */
route("GET", "/api/dnu/taxonomy", async (c, _p, uid) => {
  const saved = await c.store.get(COL.prefs(uid), TAXONOMY_DOC);
  return json({ taxonomy: await loadTaxonomy(c.store, uid), isDefault: !saved });
});

/**
 * Save the taxonomy. Documents follow by id: a renamed group/topic is renamed on every document; a
 * deleted group sends its documents to "Chưa phân nhóm" and a deleted topic to the group's "Khác".
 * Documents are never deleted.
 */
route("PUT", "/api/dnu/taxonomy", async (c, _p, uid) => {
  const b = z.object({ taxonomy: DnuTaxonomy }).parse(await readJson(c.req));
  const next = b.taxonomy;
  const prev = await loadTaxonomy(c.store, uid);
  const groupTo = new Map<string, string | null>();
  for (const g of prev.groups) {
    const n = next.groups.find((x) => x.id === g.id);
    if (!n || n.label !== g.label) groupTo.set(g.label, n?.label ?? null);
  }
  const topicTo = new Map<string, string | null>();
  const nextTopics = next.groups.flatMap((g) => g.topics);
  for (const t of prev.groups.flatMap((g) => g.topics)) {
    const n = nextTopics.find((x) => x.id === t.id);
    if (!n || n.name !== t.name) topicTo.set(t.name, n?.name ?? null);
  }
  const docs = await docsByCreated(c, uid, 10_000);
  const ops: WriteOp[] = [];
  let renamed = 0;
  let ungrouped = 0;
  for (const d of docs) {
    const cat = d.category && groupTo.has(d.category) ? groupTo.get(d.category)! : (d.category ?? null);
    const curTopic = d.topic ?? d.extraction?.topic ?? null;
    let topic = curTopic && topicTo.has(curTopic) ? topicTo.get(curTopic)! : curTopic;
    if (topic && groupOfTopic(next, topic) !== cat) topic = null;
    const fill: Record<string, unknown> = {};
    if (cat !== (d.category ?? null)) fill.category = cat;
    if (topic !== (d.topic ?? null) && (d.topic || topic !== curTopic)) fill.topic = topic;
    if (!Object.keys(fill).length) continue;
    if ("category" in fill) cat ? renamed++ : ungrouped++;
    ops.push({ type: "merge", col: COL.privateDocs(uid), id: d.id, data: { ...fill, updatedAt: c.now.toISOString() } });
  }
  ops.push({ type: "set", col: COL.prefs(uid), id: TAXONOMY_DOC, data: next as unknown as Record<string, unknown> });
  ops.push(audit("owner", "dnu_taxonomy", null, `${next.groups.length} groups; ${renamed} renamed, ${ungrouped} ungrouped`, c.now));
  await c.store.commit(ops);
  return json({ taxonomy: next, renamed, ungrouped, updated: ops.length - 2 });
});

const NewDoc = z.object({
  fileName: z.string().min(1).max(300),
  mimeType: PrivateDocument.shape.mimeType,
  sizeBytes: z.number().int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  headB64: z.string().max(64),
  classification: z.enum(["public", "internal", "confidential"]).default("internal"),
  category: z.string().max(100).nullable().optional(),
  year: z.number().int().min(1990).max(2100).nullable().optional(),
  unit: z.string().max(200).nullable().optional(),
});

route("POST", "/api/docs", async (c, _p, uid) => {
  const b = NewDoc.parse(await readJson(c.req));
  const head = Uint8Array.from(atob(b.headB64), (ch) => ch.charCodeAt(0));
  const v = validateUpload(b.mimeType, b.sizeBytes, head);
  if (!v.ok) throw new HttpError(400, "invalid_upload", v.reason);
  const dupe = await c.store.query<PrivateDocument>(COL.privateDocs(uid), { where: [["sha256", "==", b.sha256]], limit: 1 });
  if (dupe[0] && dupe[0].uploadState === "stored") return json({ duplicate: true, doc: dupe[0] }, 409);
  const id = `doc_${b.sha256.slice(0, 24)}`;
  const doc: PrivateDocument = {
    v: SCHEMA_VERSION, id, uid, driveFileId: null, fileName: b.fileName, mimeType: b.mimeType, sizeBytes: b.sizeBytes, sha256: b.sha256, classification: b.classification,
    cloudAiAuthorized: false, category: b.category ?? null, topic: null, done: false, reference: false, doneAt: null, log: [], ...receivedNow(c), textRead: null, year: b.year ?? null, unit: b.unit ?? null, issuer: null, number: null, signatory: null, issuedDate: null,
    subject: null, deadline: null, notes: null, extraction: null,
    uploadState: "uploading", ocrState: b.mimeType.startsWith("image/") ? "unavailable" : "not_needed", archived: false, source: "upload", driveUrl: null, sourceFileId: null, sharedBy: null, aiRequested: false, createdAt: c.now.toISOString(), updatedAt: c.now.toISOString(),
  };
  const local = (await drive.driveStatus(c.store, c.env, uid)).state === "local_memory";
  const session = local ? localStart(id, b.sizeBytes) : await drive.startResumable(c.store, c.env, uid, doc, c.fetchImpl);
  await c.store.commit([
    { type: "set", col: COL.privateDocs(uid), id, data: { ...doc, uploadSession: session } as unknown as Record<string, unknown> },
    audit("owner", "doc_upload_start", id, `${b.mimeType} ${b.sizeBytes}B ${b.classification}`, c.now),
  ]);
  return json({ doc, chunkSize: 4 * 1024 * 1024 }, 201);
});

route("PUT", "/api/docs/:id/chunk", async (c, p, uid) => {
  const rec = await c.store.get<PrivateDocument & { uploadSession?: string }>(COL.privateDocs(uid), p.id!);
  if (!rec?.data.uploadSession) throw new HttpError(404, "no_upload_session");
  // Offset from the header or ?offset= (browsers' fetch wrappers may not forward custom headers).
  const rawOffset = c.req.headers.get("X-Upload-Offset") ?? c.url.searchParams.get("offset");
  const start = rawOffset === null || rawOffset === "" ? Number.NaN : Number(rawOffset);
  if (!Number.isInteger(start) || start < 0 || start >= rec.data.sizeBytes) throw new HttpError(400, "bad_offset");
  const body = await c.req.arrayBuffer();
  if (body.byteLength === 0 || body.byteLength > 8 * 1024 * 1024) throw new HttpError(400, "bad_chunk");
  if (start + body.byteLength < rec.data.sizeBytes && body.byteLength % (256 * 1024) !== 0) throw new HttpError(400, "chunk_not_aligned");
  try {
    const r = isLocalSession(rec.data.uploadSession) ? localPut(rec.data.uploadSession, body, start) : await drive.putChunk(c.store, c.env, uid, rec.data.uploadSession, body, start, rec.data.sizeBytes, c.fetchImpl);
    if (r.done) {
      await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id: p.id!, data: { driveFileId: r.fileId, uploadState: "stored", uploadSession: null, updatedAt: c.now.toISOString() } }]);
      return json({ done: true });
    }
    return json({ done: false, nextOffset: r.nextOffset });
  } catch (e) {
    if (e instanceof HttpError && e.code === "upload_session_expired") await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id: p.id!, data: { uploadState: "failed", uploadSession: null } }]);
    throw e;
  }
});

route("PATCH", "/api/docs/:id", async (c, p, uid) => {
  const DocPatch = PrivateDocument.pick({ classification: true, cloudAiAuthorized: true, category: true, topic: true, done: true, reference: true, year: true, unit: true, issuer: true, number: true, signatory: true, issuedDate: true, archived: true, fileName: true, subject: true, deadline: true, notes: true, receivedDate: true }).partial();
  const b = await readPatch(c.req, DocPatch);
  const cur = await c.store.get<PrivateDocument>(COL.privateDocs(uid), p.id!);
  if (!cur) throw new HttpError(404, "not_found");
  const next = { ...cur.data, ...b, updatedAt: c.now.toISOString() };
  if ("receivedDate" in b) next.schoolYear = schoolYearOf(b.receivedDate ?? vnDateOf(new Date(cur.data.createdAt)));
  // Moving to another group drops a topic that belongs to the old one.
  if ("category" in b && !("topic" in b) && b.category !== cur.data.category) next.topic = null;
  // Confidential files can never carry a cloud-AI authorisation.
  if (next.classification === "confidential") next.cloudAiAuthorized = false;
  // One state at a time: Cần xử lý / Đã xử lý / Chỉ lưu tham khảo. doneAt dates the "đã xử lý" mark.
  if (b.done) next.reference = false;
  if (b.reference) next.done = false;
  next.reference = next.reference ?? false;
  next.doneAt = next.done ? (cur.data.done ? (cur.data.doneAt ?? null) : c.now.toISOString()) : null;
  next.log = next.log ?? [];
  const ops: WriteOp[] = [{ type: "set", col: COL.privateDocs(uid), id: p.id!, data: next as unknown as Record<string, unknown> }, audit("owner", "doc_update", p.id!, Object.keys(b).join(","), c.now)];
  if ("deadline" in b) ops.push(...(await deadlineTaskOps(c, uid, next)));
  const closed = (d: PrivateDocument) => !!d.done || !!d.reference;
  if (closed(next) !== closed(cur.data)) {
    if (closed(next)) ops.push(...(await closeTaskOps(c.store, uid, await tasksOfDoc(c.store, uid, p.id!), c.now)));
    else if (!("deadline" in b)) {
      // Reopening the document reopens its deadline task (only the one this app made).
      const t = (await c.store.get<Task>(COL.tasks(uid), `task_doc_${p.id}`))?.data;
      if (t?.status === "done" && next.deadline) ops.push({ type: "merge", col: COL.tasks(uid), id: t.id, data: { status: "todo", updatedAt: c.now.toISOString() } });
    }
  }
  await c.store.commit(ops);
  return json(next);
});

// Nhật ký xử lý: short notes of what was done, newest last (max 50).
route("POST", "/api/docs/:id/log", async (c, p, uid) => {
  const b = z.object({ text: z.string().trim().min(1).max(500), url: z.string().trim().url().max(1000).nullable().optional() }).parse(await readJson(c.req));
  const cur = await c.store.get<PrivateDocument>(COL.privateDocs(uid), p.id!);
  if (!cur) throw new HttpError(404, "not_found");
  const log = [...(cur.data.log ?? []), { id: `l${c.now.getTime().toString(36)}${crypto.randomUUID().slice(0, 4)}`, at: c.now.toISOString(), text: b.text, url: b.url ?? null }].slice(-50);
  await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id: p.id!, data: { log, updatedAt: c.now.toISOString() } }]);
  return json({ log }, 201);
});

route("DELETE", "/api/docs/:id/log/:entry", async (c, p, uid) => {
  const cur = await c.store.get<PrivateDocument>(COL.privateDocs(uid), p.id!);
  if (!cur) throw new HttpError(404, "not_found");
  const log = (cur.data.log ?? []).filter((l) => l.id !== p.entry);
  await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id: p.id!, data: { log, updatedAt: c.now.toISOString() } }]);
  return json({ log });
});

/** A document deadline is mirrored as one owner task (id task_doc_<docId>) so it gets reminders. */
async function deadlineTaskOps(c: Ctx, uid: string, d: PrivateDocument): Promise<WriteOp[]> {
  const id = `task_doc_${d.id}`;
  const cur = (await c.store.get<Task>(COL.tasks(uid), id))?.data;
  if (!d.deadline) return cur && cur.status !== "done" ? [{ type: "merge", col: COL.tasks(uid), id, data: { status: "dismissed", updatedAt: c.now.toISOString() } }] : [];
  const t: Task = {
    v: SCHEMA_VERSION, id, uid, title: `Hạn công văn: ${d.subject ?? d.number ?? d.fileName}`.slice(0, 300), notes: d.number ? `Số ${d.number}${d.issuer ? ` — ${d.issuer}` : ""}` : null,
    dueDate: d.deadline, priority: "high", status: d.done || d.reference ? "done" : !cur || cur.status === "dismissed" ? "todo" : cur.status, snoozedUntil: null, evidenceItemIds: [d.id], origin: "owner",
    createdAt: cur?.createdAt ?? c.now.toISOString(), updatedAt: c.now.toISOString(),
  };
  return [{ type: "set", col: COL.tasks(uid), id, data: t as unknown as Record<string, unknown> }];
}

const GATE_MESSAGE = {
  confidential: "Tài liệu Mật không bao giờ được gửi tới AI đám mây. Hãy nhập thông tin thủ công.",
  not_authorized: "Hãy tick “Tôi xác nhận được phép xử lý tệp này bằng AI” cho tệp này trước.",
  privacy_not_acknowledged: "Hãy bật quyền AI cho tài liệu Nội bộ trong Cài đặt (sau khi đọc chính sách dữ liệu).",
} as const;

/**
 * Privacy gate → AI extraction → store suggestions. Deadlines become PROPOSED tasks (the owner
 * accepts them in Việc cần làm). For Drive imports, empty fields are filled from the extraction
 * (the owner never typed them); fields the owner already set are never overwritten.
 */
async function runDocExtraction(c: Ctx, uid: string, d: PrivateDocument, content: Uint8Array | { b64: string; size: number }): Promise<{ ok: boolean; message: string; extraction?: unknown }> {
  const gate = cloudAiDecision(d, await loadPrefs(c.store, uid));
  if (!gate.allowed) return { ok: false, message: GATE_MESSAGE[gate.reason] };
  if (!(d.mimeType === "application/pdf" || d.mimeType.startsWith("image/"))) return { ok: false, message: "AI hiện đọc được PDF và ảnh; với DOCX/XLSX hãy lưu thành PDF rồi tải lên." };
  const r = await extractDocument(c.store, c.env, d, content, { now: c.now, fetchImpl: c.fetchImpl });
  if (!r.ok) return r;
  const x = r.extraction;
  const fill: Record<string, unknown> = { extraction: x, aiRequested: false, updatedAt: c.now.toISOString() };
  if (d.source === "drive_import") {
    if (!d.number && x.fields.number) fill.number = x.fields.number;
    if (!d.issuer && x.fields.issuer) fill.issuer = x.fields.issuer;
    if (!d.signatory && x.fields.signatory) fill.signatory = x.fields.signatory;
    if (!d.issuedDate && x.fields.issuedDate) fill.issuedDate = x.fields.issuedDate;
    if (!d.subject && x.fields.subject) fill.subject = x.fields.subject;
    if (!d.category && (x.group || x.kind)) fill.category = x.group ?? x.kind;
    if (!d.topic && x.topic) fill.topic = x.topic;
    if (!d.year && x.fields.issuedDate) fill.year = Number(x.fields.issuedDate.slice(0, 4));
  }
  const ops: WriteOp[] = [{ type: "merge", col: COL.privateDocs(uid), id: d.id, data: fill }, audit("owner", "doc_ai_extract", d.id, `${x.deadlines.length} deadlines`, c.now)];
  for (const dl of x.deadlines) {
    const id = await docIdFor("task", `${d.id}|${dl.date}|${dl.task}`);
    ops.push({ type: "set", col: COL.tasks(uid), id, data: { v: SCHEMA_VERSION, id, uid, title: dl.task.slice(0, 300), notes: `Từ ${x.kind ?? "công văn"} ${x.fields.number ?? d.number ?? d.fileName}${dl.quote ? ` — “${dl.quote}”` : ""}`.slice(0, 4000), dueDate: dl.date, priority: "high", status: "proposed", snoozedUntil: null, evidenceItemIds: [d.id], origin: "ai_suggested", createdAt: c.now.toISOString(), updatedAt: c.now.toISOString() } });
  }
  await c.store.commit(ops);
  return { ok: true, message: `Đã trích xuất${x.kind || x.topic ? ` (${[x.kind, x.topic].filter(Boolean).join(" · ")})` : ""}: ${x.summary.length} ý tóm tắt, ${x.deadlines.length} hạn (đã thêm vào Việc cần làm, chờ bạn chấp nhận).`, extraction: x };
}

/** AI extraction for an uploaded document, behind the privacy gate. Results are suggestions. */
route("POST", "/api/docs/:id/analyze", async (c, p, uid) => {
  const cur = await c.store.get<PrivateDocument>(COL.privateDocs(uid), p.id!);
  if (!cur?.data.driveFileId) throw new HttpError(404, "not_found");
  const d = cur.data;
  const gate = cloudAiDecision(d, await loadPrefs(c.store, uid));
  if (!gate.allowed) return json({ ok: false, message: GATE_MESSAGE[gate.reason] });
  // Imports: the Worker does not hold the content and may have no Drive permission for it — the
  // owner's Apps Script resends it on its next run (≤ 30 min).
  if (d.source === "drive_import") {
    await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id: d.id, data: { aiRequested: true, updatedAt: c.now.toISOString() } }]);
    // Ask the owner's script to resend the copy now; it calls /api/import/content, which runs the AI.
    const r = await callScript(c, { action: "resend", items: [{ id: d.id, driveFileId: d.driveFileId }] }).catch((e: Error) => ({ ok: false, message: e.message }));
    const after = (await c.store.get<PrivateDocument>(COL.privateDocs(uid), d.id))?.data;
    if (after?.extraction && !after.aiRequested) return json({ ok: true, message: `AI đã đọc${after.extraction.topic ? `: ${after.extraction.topic}` : ""}.` });
    return json({ ok: false, message: `Chưa đọc được: ${"message" in r && r.message ? r.message : "Apps Script không gửi lại tệp"}` });
  }
  let bytes: Uint8Array;
  if (isLocalFile(d.driveFileId)) {
    const b = localGet(d.driveFileId!);
    if (!b) return json({ ok: false, message: "Tệp tạm đã mất (trang đã tải lại) — hãy tải lên lại." });
    bytes = b;
  } else bytes = new Uint8Array(await (await drive.downloadFile(c.store, c.env, uid, d.driveFileId!, c.fetchImpl)).arrayBuffer());
  return json(await runDocExtraction(c, uid, d, bytes));
});

// ───────────────────────── Drive importer (owner's Apps Script) ─────────────────────────

interface ImporterDoc {
  secretEnc: string | null;
  destFolderId: string | null;
  /** Owner's Apps Script web-app URL (https://script.google.com/macros/s/…/exec). */
  scriptUrl?: string | null;
  /** The owner's "Sổ công văn" Google Sheet (created by the script). */
  sheetUrl?: string | null;
  domains: string[];
  /** Owner's explicit authorisation to send imported (Nội bộ) files to cloud AI. */
  aiForImported: boolean;
  /** "off" (default): scans classify from the message titles by keywords, with no AI call. "small": AI reads copies ≤ 8 MB. */
  scanAi?: "off" | "small";
  /** Read each new copy's text with Google Drive OCR (no AI) to fill số, ngày, nơi ban hành, người ký. Default on. */
  ocrScan?: boolean;
  lastSeenAt: string | null;
  imported: number;
  updatedAt: string;
}
const IMPORTER_AAD = "drive-importer-secret";
const importerDoc = async (c: Ctx) =>
  (await c.store.get<ImporterDoc>(COL.secrets(c.env.OWNER_UID), "importer"))?.data ?? { secretEnc: null, destFolderId: null, domains: ["dnpu.edu.vn"], aiForImported: false, lastSeenAt: null, imported: 0, updatedAt: c.now.toISOString() };

route("GET", "/api/import/settings", async (c) => {
  const d = await importerDoc(c);
  return json({ configured: !!d.secretEnc && !!d.destFolderId && !!d.scriptUrl, scriptUrl: d.scriptUrl ?? null, sheetUrl: d.sheetUrl ?? null, destFolderId: d.destFolderId, domains: d.domains, aiForImported: d.aiForImported, scanAi: d.scanAi ?? "off", ocrScan: d.ocrScan ?? true, lastSeenAt: d.lastSeenAt, imported: d.imported, apiBase: new URL(c.req.url).origin, canStore: !!c.env.TOKEN_ENC_KEY || c.env.ENVIRONMENT === "local" });
});

route("PUT", "/api/import/settings", async (c) => {
  const b = z.object({ secret: z.string().regex(/^[A-Za-z0-9_-]{24,100}$/).optional(), scriptUrl: z.string().max(300).nullable().optional(), destFolder: z.string().max(300).optional(), domains: z.array(z.string().regex(/^[a-z0-9.-]{3,100}$/i)).max(10).optional(), aiForImported: z.boolean().optional(), scanAi: z.enum(["off", "small"]).optional(), ocrScan: z.boolean().optional() }).parse(await readJson(c.req));
  const d = await importerDoc(c);
  const next: ImporterDoc = { ...d, updatedAt: c.now.toISOString() };
  if (b.secret) {
    if (c.env.TOKEN_ENC_KEY) next.secretEnc = await encryptSecret(b.secret, c.env.TOKEN_ENC_KEY, IMPORTER_AAD);
    else if (c.env.ENVIRONMENT === "local") next.secretEnc = `plain:${b.secret}`;
    else throw new HttpError(503, "no_enc_key", "Worker chưa có TOKEN_ENC_KEY");
  }
  if (b.destFolder !== undefined) {
    const id = driveFolderIdFrom(b.destFolder);
    if (!id) throw new HttpError(400, "bad_folder", "Dán link thư mục Google Drive (…/folders/…) hoặc mã thư mục");
    next.destFolderId = id;
  }
  if (b.domains) next.domains = b.domains.map((x) => x.toLowerCase());
  if (b.scriptUrl === null) next.scriptUrl = null;
  else if (b.scriptUrl !== undefined) {
    const u = b.scriptUrl.trim();
    if (!RELAY_URL_RE.test(u)) throw new HttpError(400, "bad_script_url", "Link phải có dạng https://script.google.com/macros/s/…/exec (Web app URL sau khi Deploy)");
    next.scriptUrl = u;
  }
  if (b.aiForImported !== undefined) next.aiForImported = b.aiForImported;
  if (b.scanAi !== undefined) next.scanAi = b.scanAi;
  if (b.ocrScan !== undefined) next.ocrScan = b.ocrScan;
  await c.store.commit([{ type: "set", col: COL.secrets(c.env.OWNER_UID), id: "importer", data: next as unknown as Record<string, unknown> }, audit("owner", "importer_settings", null, Object.keys(b).join(","), c.now)]);
  return json({ ok: true, destFolderId: next.destFolderId });
});

async function importerSecret(c: Ctx, d: ImporterDoc): Promise<string | null> {
  if (d.secretEnc?.startsWith("plain:")) return c.env.ENVIRONMENT === "local" ? d.secretEnc.slice(6) : null;
  if (d.secretEnc && c.env.TOKEN_ENC_KEY) return decryptSecret(d.secretEnc, c.env.TOKEN_ENC_KEY, IMPORTER_AAD).catch(() => null);
  return null;
}

/** Call the owner's Apps Script web app (it follows Google's 302 to googleusercontent.com). */
async function callScript(c: Ctx, body: Record<string, unknown>): Promise<Record<string, unknown> & { ok?: boolean; message?: string }> {
  const d = await importerDoc(c);
  const secret = await importerSecret(c, d);
  if (!d.scriptUrl || !secret) throw new HttpError(409, "importer_not_configured", "Chưa cài trình quét: làm các bước “Cài đặt lần đầu” trên trang Công văn DNU");
  let r: Response;
  try {
    r = await (c.fetchImpl ?? fetch)(d.scriptUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, secret }), redirect: "follow" });
  } catch {
    throw new HttpError(502, "script_unreachable", "Không gọi được Apps Script");
  }
  if (!r.ok) throw new HttpError(502, "script_http", `Apps Script trả HTTP ${r.status}`);
  const text = await r.text();
  let j: Record<string, unknown> & { ok?: boolean; message?: string };
  try {
    j = JSON.parse(text) as typeof j;
  } catch {
    throw new HttpError(502, "script_not_json", scriptHtmlReason(text, r.url));
  }
  if (j.message === "secret mismatch") throw new HttpError(502, "script_secret", "Sai mật khẩu — dán lại đúng mã vừa tạo và Deploy lại (Manage deployments → New version)");
  if (typeof j.message === "string" && /bad_importer_token/.test(j.message))
    throw new HttpError(502, "script_secret", "Mật khẩu trong Apps Script khác với EduIntel (thường do bấm “Tạo mã” nhiều lần). Bấm “Tạo mã Apps Script” một lần, dán mã đó thay toàn bộ mã cũ, Lưu, rồi Deploy → Manage deployments → ✏️ → Version: New version → Deploy.");
  return j;
}

/** Google answered an HTML page instead of the script's JSON: say which one and how to fix it. */
export function scriptHtmlReason(html: string, finalUrl: string): string {
  const title = /<title>([^<]{0,200})<\/title>/i.exec(html)?.[1]?.trim() ?? "";
  const text = `${title} ${html.slice(0, 4000)}`;
  if (/accounts\.google\.com|ServiceLogin|Sign in|Đăng nhập/i.test(text) || /accounts\.google\.com/.test(finalUrl))
    return "Google đòi đăng nhập: Web app chưa mở cho “Anyone”. Vào Deploy → Manage deployments → ✏️ → Who has access: Anyone (không phải “Anyone with Google account”) → Deploy.";
  if (/Script function not found: doPost/i.test(text)) return "Mã trong Apps Script là bản cũ (không có doPost). Dán lại mã mới nhất rồi Deploy → Manage deployments → ✏️ → Version: New version → Deploy.";
  if (/authoriz|cấp quyền|permission/i.test(text))
    return "Apps Script chưa được cấp quyền: trong trình soạn thảo chọn hàm setup → Run → Allow (mã mới cần thêm quyền Google Sheets), rồi Deploy → Manage deployments → ✏️ → New version → Deploy.";
  if (/not found|không tìm thấy|404/i.test(title)) return "Không tìm thấy Web app: link sai hoặc bản deploy đã bị xoá. Dán lại Web app URL mới nhất.";
  return `Apps Script trả trang HTML thay vì JSON${title ? ` (“${title.slice(0, 120)}”)` : ""}. Kiểm tra: đã chạy setup và cấp quyền, Deploy dạng Web app, Execute as Me, Who has access = Anyone, và dán đúng Web app URL (…/exec).`;
}

/** Owner's "Kiểm tra kết nối": the script answers, can open the folder, and can call the Worker back. */
route("POST", "/api/import/ping", async (c) => json(await callScript(c, { action: "ping" })));

route("POST", "/api/import/scan", async (c) => {
  const b = z.object({ url: z.string().min(10).max(500) }).parse(await readJson(c.req));
  const link = driveLinkFrom(b.url);
  if (!link) throw new HttpError(400, "bad_link", "Dán link Google Drive (thư mục …/folders/… hoặc tệp …/file/d/…)");
  const r = await callScript(c, { action: "scan", kind: link.kind, id: link.id });
  await c.store.commit([audit("owner", "import_scan", link.id, `${link.kind}: ${JSON.stringify({ found: r.found, imported: Array.isArray(r.imported) ? r.imported.length : 0 })}`, c.now)]);
  return json(r);
});

/** Build the register rows for a parsed message and append them to the owner's Sheet (no scanning). */
async function writeRegister(c: Ctx, uid: string, msg: ReturnType<typeof parseZaloMessage>, explicitDate = false) {
  // Match rows to imported files; group from the file's AI reading, else titles (AI if allowed), else keywords.
  const docs = await c.store.query<PrivateDocument>(COL.privateDocs(uid), { orderBy: [{ field: "createdAt", dir: "desc" }], limit: 300 });
  const matched = msg.rows.map((r) => docs.find((d) => matchesRow(r, d)) ?? null);
  const imp = await importerDoc(c);
  const prefs = await loadPrefs(c.store, uid);
  const tax = await loadTaxonomy(c.store, uid);
  const aiTitlesAllowed = (imp.scanAi ?? "off") !== "off" && imp.aiForImported && prefs.allowCloudAiForInternal && !!prefs.aiPrivacyAcknowledgedAt;
  const needAi = msg.rows.map((r, i) => (!matched[i]?.category && !CONFIDENTIAL_NAME_RE.test(r.subject.toUpperCase()) ? i : -1)).filter((i) => i >= 0);
  const aiTitles = aiTitlesAllowed && needAi.length ? await classifyTitles(c.store, c.env, needAi.map((i) => `${msg.rows[i]!.kind ?? ""} ${msg.rows[i]!.subject}`), { now: c.now, fetchImpl: c.fetchImpl }).catch(() => null) : null;
  const folderUrl = msg.links.find((l) => l.kind === "folder")?.url ?? msg.links[0]?.url ?? null;
  const fmt = (d: string | null) => (d ? d.split("-").reverse().join("/") : "");
  const rows = msg.rows.map((r, i) => {
    const d = matched[i];
    const byAi = aiTitles?.[needAi.indexOf(i)] ?? null;
    const byKw = classifyTitleByKeywords(`${r.kind ?? ""} ${r.subject}`, tax);
    const group = d?.category ?? byAi?.group ?? byKw.group;
    const topic = d?.topic ?? d?.extraction?.topic ?? byAi?.topic ?? byKw.topic;
    const deadline = d?.extraction?.deadlines.map((x) => x.date).sort()[0] ?? d?.deadline ?? null;
    return { stt: r.stt, kind: r.kind, number: r.number, subject: r.subject, group, topic, deadline, fileUrl: d?.driveUrl ?? null, docId: d?.id ?? null, classifiedBy: d?.category ? "file" : byAi?.group ? "ai_title" : byKw.group ? "keywords" : null };
  });
  // Every document that matches a row (main file and its "kèm" attachments) gets the group, number
  // and subject from the Khoa's message when it has none, so the group tabs and titles fill in
  // without AI. Newly grouped copies are returned so the browser can file them into Drive folders.
  const ops: WriteOp[] = [];
  const toFile: string[] = [];
  msg.rows.forEach((r, i) => {
    const row = rows[i]!;
    for (const d of docs.filter((x) => matchesRow(r, x))) {
      const fill: Record<string, unknown> = {};
      if (!d.category && row.group) fill.category = row.group;
      if (!d.topic && row.topic && (d.category ?? row.group) === row.group) fill.topic = row.topic;
      if (!d.subject) fill.subject = `${r.kind ? `${r.kind} ` : ""}${r.subject}`.slice(0, 500);
      if (!d.number && r.number) fill.number = r.number.slice(0, 100);
      // "VB ĐẾN dd.mm.yyyy" is the real received date (the copy may be made days later).
      if (explicitDate && msg.receivedDate && d.receivedDate !== msg.receivedDate) Object.assign(fill, { receivedDate: msg.receivedDate, schoolYear: schoolYearOf(msg.receivedDate) });
      if (!Object.keys(fill).length) continue;
      ops.push({ type: "merge", col: COL.privateDocs(uid), id: d.id, data: { ...fill, updatedAt: c.now.toISOString() } });
      if (fill.category && d.source === "drive_import" && d.driveFileId && !toFile.includes(d.id)) toFile.push(d.id);
    }
  });
  if (ops.length) await c.store.commit(ops);
  let sheet: Record<string, unknown> | null = null;
  if (rows.length) {
    sheet = await callScript(c, {
      action: "sheet",
      // One tab per năm học ("Sổ 2026-2027"); scripts before v7 ignore it and use the first tab.
      tab: `Sổ ${schoolYearOf(msg.receivedDate ?? vnDateOf(c.now))}`,
      columns: [...REGISTER_COLUMNS],
      rows: rows.map((r) => [fmt(msg.receivedDate), r.kind ?? "", r.number ?? "", r.subject, r.group ?? "", r.topic ?? "", fmt(r.deadline), r.fileUrl ? { url: r.fileUrl, label: "Mở tệp" } : "", folderUrl ? { url: folderUrl, label: "Thư mục" } : "", r.stt, r.classifiedBy === "keywords" ? "Phân loại theo từ khoá" : ""]),
    });
    if (typeof sheet.sheetUrl === "string") await c.store.commit([{ type: "merge", col: COL.secrets(uid), id: "importer", data: { sheetUrl: sheet.sheetUrl } }]);
  }
  return { rows, sheet, toFile };
}

const MessageBody = z.object({ text: z.string().min(10).max(20_000) });
function parseMessageOrThrow(c: Ctx, text: string) {
  const msg = parseZaloMessage(text, vnDateOf(c.now));
  if (!msg.links.length && !msg.rows.length) throw new HttpError(400, "nothing_found", "Không thấy link Google Drive hay danh sách văn bản đánh số (1. …, 2. …) trong nội dung đã dán");
  return msg;
}

/**
 * "Quét & ghi sổ" runs as short steps driven by the browser (each well under Cloudflare's 100 s
 * limit), so the owner sees progress and one slow file cannot fail the whole scan:
 *   plan → for each new file: copy → analyze → file → finish (register + Sheet).
 */
route("POST", "/api/import/plan", async (c) => {
  const msg = parseMessageOrThrow(c, MessageBody.parse(await readJson(c.req)).text);
  const files: { link: number; id: string; name: string; size: number; known: boolean }[] = [];
  const links: { url: string; title: string; ok: boolean; message?: string; skipped: string[] }[] = [];
  for (const [i, l] of msg.links.slice(0, 3).entries()) {
    const r = await callScript(c, { action: "list", kind: l.kind, id: l.id });
    if (r.ok === false && /bad request/.test(String(r.message))) throw new HttpError(409, "script_outdated", "Apps Script đang là bản cũ (chưa có quét từng bước). Bấm “Tạo mã Apps Script”, dán mã mới thay toàn bộ mã cũ, Lưu, rồi Deploy → Manage deployments → ✏️ → Version: New version → Deploy.");
    links.push({ url: l.url, title: String(r.title ?? ""), ok: r.ok !== false, ...(r.ok === false ? { message: String(r.message ?? "") } : {}), skipped: Array.isArray(r.skipped) ? (r.skipped as string[]).slice(0, 50) : [] });
    for (const f of Array.isArray(r.files) ? (r.files as { id: string; name: string; size: number; known: boolean }[]) : []) if (!files.some((x) => x.id === f.id)) files.push({ link: i, id: String(f.id), name: String(f.name), size: Number(f.size) || 0, known: !!f.known });
  }
  return json({ receivedDate: msg.receivedDate, rows: msg.rows.length, links, files });
});

/**
 * "Tải lên" of a file received on Zalo without a Drive link: the owner's Apps Script stores it in
 * their folder (same as a copied file), then the browser runs the usual steps (read, AI, file,
 * register). The message sent with it fills the number, subject and deadline the Khoa wrote.
 */
const MAX_MANUAL_BYTES = 10 * 1024 * 1024;
const ManualUpload = z.object({
  fileName: z.string().min(1).max(300),
  mimeType: PrivateDocument.shape.mimeType,
  contentB64: z.string().min(8).max(Math.ceil((MAX_MANUAL_BYTES * 4) / 3) + 8),
  classification: z.enum(["public", "internal", "confidential"]).default("internal"),
  note: z.string().max(5000).optional(),
});
route("POST", "/api/import/upload", async (c, _p, uid) => {
  const b = ManualUpload.parse(await readJson(c.req, 14_500_000));
  const size = Math.floor((b.contentB64.length * 3) / 4) - (b.contentB64.endsWith("==") ? 2 : b.contentB64.endsWith("=") ? 1 : 0);
  if (size > MAX_MANUAL_BYTES) throw new HttpError(413, "too_large", "Tệp lớn hơn 10 MB: hãy đưa lên Google Drive rồi dán link vào “Quét & ghi sổ”");
  if (!headOk(b.mimeType, b.contentB64, size)) throw new HttpError(400, "invalid_upload", "Nội dung tệp không khớp định dạng (chỉ nhận PDF, Word, Excel, ảnh PNG/JPG)");
  const r = await callScript(c, { action: "upload", name: b.fileName, mime: b.mimeType, b64: b.contentB64 });
  if (r.ok === false) {
    if (/bad request/.test(String(r.message))) throw new HttpError(409, "script_outdated", "Apps Script là bản cũ, chưa nhận tải lên: bấm “Tạo mã Apps Script”, dán thay mã cũ, Lưu, rồi Deploy → Manage deployments → ✏️ → New version → Deploy.");
    return json({ ok: false, message: String(r.message ?? "Apps Script không lưu được tệp") });
  }
  const docId = String(r.docId ?? "");
  if (r.duplicate) return json({ ok: true, duplicate: true, docId, message: "Đã có trong EduIntel (cùng nội dung)" });
  const d = (await c.store.get<PrivateDocument>(COL.privateDocs(uid), docId))?.data;
  if (!d) throw new HttpError(502, "import_missing", "Apps Script đã lưu tệp nhưng EduIntel chưa ghi nhận được");
  const fill: Partial<PrivateDocument> = { notes: "Tải lên thủ công (nhận qua Zalo)", sharedBy: null };
  if (b.classification === "confidential") Object.assign(fill, { classification: "confidential", cloudAiAuthorized: false });
  else if (d.classification !== "confidential") fill.classification = b.classification;
  const got: string[] = [];
  if (b.note?.trim()) {
    const m = parseShortMessage(b.note, vnDateOf(c.now));
    fill.notes = `Tin nhắn kèm theo: ${b.note.trim()}`.slice(0, 4000);
    if (m.number) { fill.number = m.number.slice(0, 100); got.push("số"); }
    if (m.subject) { fill.subject = m.subject; got.push("trích yếu"); }
    if (m.deadline) { fill.deadline = m.deadline.date; got.push(`hạn ${m.deadline.date.split("-").reverse().join("/")}`); }
    const rd = receivedDateFrom(b.note);
    if (rd) Object.assign(fill, { receivedDate: rd, schoolYear: schoolYearOf(rd) });
  }
  const next = { ...d, ...fill, updatedAt: c.now.toISOString() } as PrivateDocument;
  await c.store.commit([
    { type: "merge", col: COL.privateDocs(uid), id: d.id, data: { ...fill, updatedAt: next.updatedAt } },
    ...(fill.deadline ? await deadlineTaskOps(c, uid, next) : []),
    audit("owner", "doc_manual_upload", d.id, `${b.mimeType} ${size}B ${next.classification}`, c.now),
  ]);
  return json({ ok: true, duplicate: false, docId: d.id, message: got.length ? `Đã lưu vào Drive · từ tin nhắn: ${got.join(", ")}` : "Đã lưu vào Drive" });
});

const StepBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("copy"), fileId: z.string().regex(/^[A-Za-z0-9_-]{10,100}$/) }),
  z.object({ action: z.literal("analyze"), docId: z.string().regex(/^doc_[a-f0-9]{8,64}$/) }),
  z.object({ action: z.literal("read"), docId: z.string().regex(/^doc_[a-f0-9]{8,64}$/) }),
  // One Sổ row for a single uploaded file (a scanned message writes its rows in "finish").
  z.object({ action: z.literal("register"), docId: z.string().regex(/^doc_[a-f0-9]{8,64}$/) }),
  // text: the pasted message, so a file named only "2311.pdf" is classified from its row's subject.
  z.object({ action: z.literal("file"), docId: z.string().regex(/^doc_[a-f0-9]{8,64}$/), text: z.string().max(20_000).optional() }),
]);
route("POST", "/api/import/step", async (c, _p, uid) => {
  const b = StepBody.parse(await readJson(c.req));
  if (b.action === "copy") {
    const r = await callScript(c, { action: "copy", id: b.fileId });
    if (r.ok === false) return json({ ok: false, message: String(r.message ?? "Không chép được tệp") });
    return json({ ok: true, docId: r.docId ?? null, name: r.name ?? null, duplicate: !!r.duplicate, message: r.duplicate ? "Đã có trong EduIntel (cùng nội dung) — bỏ bản sao" : "Đã chép vào thư mục của bạn" });
  }
  const d = (await c.store.get<PrivateDocument>(COL.privateDocs(uid), b.docId))?.data;
  if (!d || d.source !== "drive_import") throw new HttpError(404, "not_found");
  if (b.action === "read") return json(await readDocText(c, uid, d));
  if (b.action === "register") {
    const fmt = (x: string | null) => (x ? x.split("-").reverse().join("/") : "");
    const received = d.receivedDate ?? vnDateOf(new Date(d.createdAt));
    const { kind, rest } = splitDocKind(d.subject ?? d.fileName);
    const deadline = d.deadline ?? d.extraction?.deadlines.map((x) => x.date).sort()[0] ?? d.textRead?.deadlines.map((x) => x.date).sort()[0] ?? null;
    const r = await callScript(c, {
      action: "sheet",
      tab: `Sổ ${d.schoolYear ?? schoolYearOf(received)}`,
      columns: [...REGISTER_COLUMNS],
      rows: [[fmt(received), kind ?? d.textRead?.kind ?? "", d.number ?? "", rest, d.category ?? "", d.topic ?? "", fmt(deadline), d.driveUrl ? { url: d.driveUrl, label: "Mở tệp" } : "", "", "", "Tải lên thủ công"]],
    });
    if (r.ok === false) return json({ ok: false, message: `Chưa ghi được Sổ: ${String(r.message ?? "").slice(0, 200)}` });
    if (typeof r.sheetUrl === "string") await c.store.commit([{ type: "merge", col: COL.secrets(uid), id: "importer", data: { sheetUrl: r.sheetUrl } }]);
    return json({ ok: true, message: "Đã ghi Sổ công văn" });
  }
  if (b.action === "analyze") {
    if (d.extraction) return json({ ok: true, group: d.category, topic: d.extraction.topic ?? null, message: "AI đã đọc trước đó" });
    if (((await importerDoc(c)).scanAi ?? "off") === "off") return json({ ok: true, skipped: true, group: null, message: "Không dùng AI khi quét" });
    const gate = cloudAiDecision(d, await loadPrefs(c.store, uid));
    if (!gate.allowed) return json({ ok: true, skipped: true, group: null, message: `Bỏ qua AI: ${GATE_MESSAGE[gate.reason]}` });
    if (d.sizeBytes > MAX_AI_IMPORT_BYTES) return json({ ok: true, skipped: true, group: null, message: `Bỏ qua AI: tệp lớn (${Math.round(d.sizeBytes / 1048576)} MB, AI chỉ đọc tệp ≤ 8 MB) — mở trên Drive để đọc` });
    await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id: d.id, data: { aiRequested: true, updatedAt: c.now.toISOString() } }]);
    const r = await callScript(c, { action: "resend", items: [{ id: d.id, driveFileId: d.driveFileId }] }).catch((e: Error) => ({ ok: false, message: e.message }) as Record<string, unknown>);
    const after = (await c.store.get<PrivateDocument>(COL.privateDocs(uid), d.id))?.data;
    if (after?.extraction) return json({ ok: true, group: after.category, topic: after.extraction.topic ?? null, message: `AI đã đọc${after.extraction.topic ? `: ${after.extraction.topic}` : ""}` });
    const why = Array.isArray(r.messages) && r.messages.length ? String(r.messages[0]) : typeof r.message === "string" ? r.message : "Apps Script không gửi lại tệp";
    return json({ ok: false, group: null, message: `AI chưa đọc được: ${why}` });
  }
  // file: the AI's group, else the matching message row's subject, else the file name (keywords).
  const row = b.text ? parseZaloMessage(b.text, vnDateOf(c.now)).rows.find((r) => matchesRow(r, d)) : undefined;
  const tax = await loadTaxonomy(c.store, uid);
  const byRow = row ? classifyTitleByKeywords(`${row.kind ?? ""} ${row.subject}`, tax) : null;
  const byName = classifyTitleByKeywords(d.fileName, tax);
  const guess = byRow?.group ? byRow : byName;
  const group = d.category ?? guess.group;
  // A file the AI did not read still gets the number and subject the Khoa wrote in the message.
  const fill: Record<string, unknown> = {};
  if (!d.category && group) fill.category = group;
  if (!d.topic && guess.topic && guess.group === group) fill.topic = guess.topic;
  if (row && !d.subject) fill.subject = row.subject.slice(0, 500);
  if (row?.number && !d.number) fill.number = row.number.slice(0, 100);
  if (Object.keys(fill).length) await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id: d.id, data: { ...fill, updatedAt: c.now.toISOString() } }]);
  if (!group) return json({ ok: true, moved: false, group: null, message: "Chưa rõ nhóm — để ở thư mục chính" });
  // Drive: <thư mục của bạn>/Năm học 2026-2027/<nhóm>/
  const r = await callScript(c, { action: "file", copyId: d.driveFileId, group, year: `Năm học ${d.schoolYear ?? schoolYearOf(d.receivedDate ?? vnDateOf(new Date(d.createdAt)))}` });
  if (r.ok === false) return json({ ok: false, group, message: String(r.message ?? "Không xếp được thư mục") });
  return json({ ok: true, moved: true, group, message: `Đã xếp vào “${group}”${!d.category && byRow?.group ? " (theo trích yếu trong tin nhắn)" : ""}` });
});

/**
 * "Đọc chữ": the owner's Apps Script asks Google Drive to OCR its copy (in the owner's Drive, no
 * AI), and the NĐ 30 rules pick out số, ngày, nơi ban hành, người ký and deadlines. Empty fields are
 * filled; deadlines become proposed tasks the owner accepts. Mật documents are not read.
 */
async function readDocText(c: Ctx, uid: string, d: PrivateDocument): Promise<{ ok: boolean; skipped?: boolean; message: string; group?: string | null }> {
  if (d.classification === "confidential") return { ok: true, skipped: true, message: "Tài liệu Mật: không đọc tự động" };
  if (!d.driveFileId) return { ok: false, message: "Chưa có bản sao trên Drive" };
  const r = await callScript(c, { action: "ocr", id: d.driveFileId });
  if (r.ok === false) {
    const why = String(r.message ?? "");
    if (/bad request/.test(why)) return { ok: false, message: "Apps Script là bản cũ, chưa có “Đọc chữ”: tạo mã mới (v7), dán thay mã cũ, bật dịch vụ Drive API, chạy setup, rồi Deploy bản mới." };
    return { ok: false, message: `Không đọc được chữ: ${why.slice(0, 200)}` };
  }
  const head = String(r.head ?? "");
  const tail = String(r.tail ?? "");
  if (head.trim().length < 20) return { ok: false, message: "Google Drive không nhận ra chữ trong tệp (ảnh mờ hoặc tệp quá lớn)" };
  const x = readAdminDoc(head, tail);
  const textRead = { at: c.now.toISOString(), method: "drive_ocr" as const, chars: Number(r.chars) || head.length + tail.length, kind: x.kind, fields: { number: x.number, issuer: x.issuer, signatory: x.signatory, issuedDate: x.issuedDate, subject: x.subject }, deadlines: x.deadlines };
  const fill: Record<string, unknown> = { textRead, updatedAt: c.now.toISOString() };
  const got: string[] = [];
  const set = (k: keyof PrivateDocument, v: unknown, label: string) => {
    if (v && !d[k]) { fill[k] = v; got.push(label); }
  };
  set("number", x.number, "số");
  set("issuedDate", x.issuedDate, "ngày ban hành");
  set("issuer", x.issuer, "nơi ban hành");
  set("signatory", x.signatory, "người ký");
  set("subject", x.subject ? `${x.kind && !x.subject.startsWith(x.kind) ? `${x.kind} ` : ""}${x.subject}`.slice(0, 500) : null, "trích yếu");
  if (!d.year && x.issuedDate) fill.year = Number(x.issuedDate.slice(0, 4));
  // No group yet (no message row): keywords on the document's own title.
  let group = d.category ?? null;
  if (!group && x.subject) {
    const k = classifyTitleByKeywords(`${x.kind ?? ""} ${x.subject}`, await loadTaxonomy(c.store, uid));
    if (k.group) { group = k.group; fill.category = k.group; if (k.topic) fill.topic = k.topic; got.push("nhóm"); }
  }
  const ops: WriteOp[] = [{ type: "merge", col: COL.privateDocs(uid), id: d.id, data: fill }, audit("owner", "doc_text_read", d.id, `${got.join(",")}; ${x.deadlines.length} deadlines`, c.now)];
  const what = (d.subject ?? x.subject ?? d.fileName).slice(0, 200);
  for (const dl of x.deadlines) {
    const id = await docIdFor("task", `${d.id}|${dl.date}|ocr`);
    ops.push({ type: "set", col: COL.tasks(uid), id, data: { v: SCHEMA_VERSION, id, uid, title: `Hạn theo ${x.kind?.toLowerCase() ?? "công văn"} ${x.number ?? d.number ?? ""}: ${what}`.replace(/\s+/g, " ").slice(0, 300), notes: `Đọc tự động từ văn bản — “${dl.quote}”`.slice(0, 4000), dueDate: dl.date, priority: "high", status: "proposed", snoozedUntil: null, evidenceItemIds: [d.id], origin: "ai_suggested", createdAt: c.now.toISOString(), updatedAt: c.now.toISOString() } });
  }
  await c.store.commit(ops);
  const msg = got.length ? `Đọc chữ: điền ${got.join(", ")}` : "Đọc chữ: không có ô trống nào cần điền";
  return { ok: true, group, message: `${msg}${x.deadlines.length ? ` · ${x.deadlines.length} hạn (chờ bạn chấp nhận trong Việc cần làm)` : ""}` };
}

route("POST", "/api/import/finish", async (c, _p, uid) => {
  const b = MessageBody.extend({ titles: z.array(z.string().max(300)).max(5).optional() }).parse(await readJson(c.req));
  const msg = parseMessageOrThrow(c, b.text);
  // The message often stops at the link; the Drive folder is named "VB ĐẾN dd.mm.yyyy".
  const explicit = receivedDateFrom(b.text) ?? receivedDateFrom((b.titles ?? []).join(" "));
  if (explicit) msg.receivedDate = explicit;
  const { rows, sheet, toFile } = await writeRegister(c, uid, msg, !!explicit);
  await c.store.commit([audit("owner", "import_message", null, `${msg.links.length} links, ${rows.length} rows`, c.now)]);
  return json({ receivedDate: msg.receivedDate, rows, sheet, toFile });
});

/** Bearer check for the Apps Script (constant-time via HMAC verify). Returns the importer settings. */
async function requireImporter(c: Ctx): Promise<ImporterDoc> {
  const d = await importerDoc(c);
  const m = /^Bearer (.+)$/.exec(c.req.headers.get("Authorization") ?? "");
  const secret = await importerSecret(c, d);
  if (!secret || !m || !(await hmacVerify(secret, "importer", await hmacSign(m[1]!, "importer")))) throw new HttpError(401, "bad_importer_token");
  return d;
}

route(
  "POST",
  "/api/import/check",
  async (c) => {
    await requireImporter(c);
    const b = z.object({ sourceFileIds: z.array(z.string().max(200)).max(200) }).parse(await readJson(c.req));
    const uid = c.env.OWNER_UID;
    const known: string[] = [];
    for (let i = 0; i < b.sourceFileIds.length; i += 30) {
      const chunk = b.sourceFileIds.slice(i, i + 30);
      const rows = await c.store.query<PrivateDocument>(COL.privateDocs(uid), { where: [["sourceFileId", "in", chunk]], limit: 30 });
      known.push(...rows.map((r) => r.sourceFileId!).filter(Boolean));
    }
    return json({ known });
  },
  "none",
);

const MAX_IMPORT_BYTES = 200 * 1024 * 1024;
/** Same as the Apps Script MAX_AI_BYTES: larger copies are never sent to AI. */
const MAX_AI_IMPORT_BYTES = 8 * 1024 * 1024;
const ImportFile = z.object({
  sourceFileId: z.string().min(5).max(200),
  driveFileId: z.string().min(5).max(200),
  driveUrl: z.string().url().max(500).refine((u) => /^https:\/\/(drive|docs)\.google\.com\//.test(u), "Drive URL"),
  fileName: z.string().min(1).max(300),
  mimeType: PrivateDocument.shape.mimeType,
  // The copy lives in the owner's Drive, not in EduIntel, so the upload cap does not apply; AI only
  // ever receives files up to the script's MAX_AI_BYTES.
  sizeBytes: z.number().int().min(1).max(MAX_IMPORT_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sharedBy: z.string().max(200).nullable().optional(),
  contentB64: z.string().max(12_000_000).nullable().optional(),
});

/** Magic-byte check on the first bytes of base64 content (no full decode). */
function headOk(mime: string, b64: string, size: number): boolean {
  const head = Uint8Array.from(atob(b64.slice(0, 12)), (ch) => ch.charCodeAt(0));
  return validateUpload(mime, size, head).ok;
}

route(
  "POST",
  "/api/import/file",
  async (c) => {
    const imp = await requireImporter(c);
    const b = ImportFile.parse(await readJson(c.req, 12_500_000));
    const uid = c.env.OWNER_UID;
    if (b.contentB64 && !headOk(b.mimeType, b.contentB64, b.sizeBytes)) throw new HttpError(400, "invalid_upload", "Nội dung tệp không khớp định dạng khai báo");
    const id = `doc_${b.sha256.slice(0, 24)}`;
    const existing = await c.store.get<PrivateDocument>(COL.privateDocs(uid), id);
    if (existing) {
      // Same content already in the library (e.g. shared twice): remember this source too.
      if (!existing.data.sourceFileId) await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id, data: { sourceFileId: b.sourceFileId } }]);
      return json({ ok: true, duplicate: true, id, group: existing.data.category ?? null });
    }
    const confidential = CONFIDENTIAL_NAME_RE.test(b.fileName.toUpperCase());
    const doc: PrivateDocument = {
      v: SCHEMA_VERSION, id, uid, driveFileId: b.driveFileId, fileName: b.fileName, mimeType: b.mimeType, sizeBytes: b.sizeBytes, sha256: b.sha256,
      classification: confidential ? "confidential" : "internal", cloudAiAuthorized: !confidential && imp.aiForImported,
      category: null, topic: null, done: false, reference: false, doneAt: null, log: [], ...receivedNow(c), textRead: null, year: null, unit: null, issuer: null, number: null, signatory: null, issuedDate: null, subject: null, deadline: null,
      notes: b.sharedBy ? `Được chia sẻ bởi ${b.sharedBy}` : null, extraction: null, uploadState: "stored", ocrState: b.mimeType.startsWith("image/") ? "unavailable" : "not_needed", archived: false,
      source: "drive_import", driveUrl: b.driveUrl, sourceFileId: b.sourceFileId, sharedBy: b.sharedBy ?? null, aiRequested: false, createdAt: c.now.toISOString(), updatedAt: c.now.toISOString(),
    };
    await c.store.commit([
      { type: "set", col: COL.privateDocs(uid), id, data: doc as unknown as Record<string, unknown> },
      { type: "merge", col: COL.secrets(uid), id: "importer", data: { lastSeenAt: c.now.toISOString(), imported: imp.imported + 1 } },
      audit("system", "doc_import", id, `${b.mimeType} ${b.sizeBytes}B ${doc.classification}`, c.now),
    ]);
    let ai: { ok: boolean; message: string; extraction?: unknown } = { ok: false, message: "Không gửi nội dung cho AI" };
    if (b.contentB64) ai = await runDocExtraction(c, uid, doc, { b64: b.contentB64, size: b.sizeBytes });
    const x = ai.extraction as { group?: string | null; topic?: string | null } | undefined;
    return json({ ok: true, id, classification: doc.classification, group: x?.group ?? null, topic: x?.topic ?? null, ai: { ok: ai.ok, message: ai.message } });
  },
  "none",
);

route(
  "POST",
  "/api/import/pending",
  async (c) => {
    await requireImporter(c);
    const rows = await c.store.query<PrivateDocument>(COL.privateDocs(c.env.OWNER_UID), { where: [["aiRequested", "==", true]], limit: 10 });
    await c.store.commit([{ type: "merge", col: COL.secrets(c.env.OWNER_UID), id: "importer", data: { lastSeenAt: c.now.toISOString() } }]);
    return json({ items: rows.filter((r) => r.source === "drive_import" && r.driveFileId).map((r) => ({ id: r.id, driveFileId: r.driveFileId })) });
  },
  "none",
);

route(
  "POST",
  "/api/import/content",
  async (c) => {
    await requireImporter(c);
    const b = z.object({ id: z.string().max(80), contentB64: z.string().min(8).max(12_000_000) }).parse(await readJson(c.req, 12_500_000));
    const uid = c.env.OWNER_UID;
    const cur = await c.store.get<PrivateDocument>(COL.privateDocs(uid), b.id);
    if (!cur || cur.data.source !== "drive_import") throw new HttpError(404, "not_found");
    if (!headOk(cur.data.mimeType, b.contentB64, cur.data.sizeBytes)) throw new HttpError(400, "invalid_upload");
    const r = await runDocExtraction(c, uid, cur.data, { b64: b.contentB64, size: cur.data.sizeBytes });
    if (!r.ok) await c.store.commit([{ type: "merge", col: COL.privateDocs(uid), id: b.id, data: { aiRequested: false, notes: `${cur.data.notes ? `${cur.data.notes}\n` : ""}AI: ${r.message}`.slice(0, 4000) } }]);
    return json({ ok: r.ok, message: r.message });
  },
  "none",
);

route("GET", "/api/docs/:id/download", async (c, p, uid) => {
  const cur = await c.store.get<PrivateDocument>(COL.privateDocs(uid), p.id!);
  if (!cur?.data.driveFileId) throw new HttpError(404, "not_found");
  let bodyOut: BodyInit | null;
  if (isLocalFile(cur.data.driveFileId)) {
    const bytes = localGet(cur.data.driveFileId);
    if (!bytes) throw new HttpError(410, "local_file_gone", "Tệp tạm đã mất (trang đã tải lại)");
    bodyOut = bytes as unknown as BodyInit;
  } else bodyOut = (await drive.downloadFile(c.store, c.env, uid, cur.data.driveFileId, c.fetchImpl)).body;
  const inline = c.url.searchParams.get("inline") === "1" && (cur.data.mimeType === "application/pdf" || cur.data.mimeType.startsWith("image/"));
  return new Response(bodyOut, {
    headers: {
      "Content-Type": cur.data.mimeType,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(cur.data.fileName)}`,
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
    },
  });
});

route("DELETE", "/api/docs/:id", async (c, p, uid) => {
  if (c.url.searchParams.get("confirm") !== p.id) throw new HttpError(400, "confirmation_required", "Cần xác nhận bằng mã tài liệu");
  const cur = await c.store.get<PrivateDocument>(COL.privateDocs(uid), p.id!);
  if (!cur) throw new HttpError(404, "not_found");
  if (isLocalFile(cur.data.driveFileId)) localDelete(cur.data.driveFileId!);
  else if (cur.data.driveFileId) await drive.trashFile(c.store, c.env, uid, cur.data.driveFileId, c.fetchImpl);
  // Linked deadline task goes too.
  await c.store.commit([{ type: "delete", col: COL.tasks(uid), id: `task_doc_${p.id}` }]);
  await c.store.commit([{ type: "delete", col: COL.privateDocs(uid), id: p.id! }, audit("owner", "doc_delete", p.id!, "moved to Drive trash", c.now)]);
  return json({ ok: true, note: "Tệp đã được chuyển vào Thùng rác của Google Drive" });
});

// ───────────────────────── Daily email digest ─────────────────────────

route("GET", "/api/digest/preview", async (c) => json(await buildDigest(c.store, c.env, c.now, c.env.APP_URL ?? c.env.ALLOWED_ORIGIN)));

/**
 * Called once a day by the owner's Google Apps Script, which emails the result with the owner's
 * own Gmail (MailApp). Auth: `Authorization: Bearer <DIGEST_SECRET>`, compared in constant time.
 */
route(
  "GET",
  "/api/digest/daily",
  async (c) => {
    if (!c.env.DIGEST_SECRET) throw new HttpError(503, "digest_disabled", "Chưa đặt DIGEST_SECRET trên Worker");
    const m = /^Bearer (.+)$/.exec(c.req.headers.get("Authorization") ?? "");
    // HMAC_secret("digest") verified against HMAC_token("digest"): equal only if token == secret;
    // WebCrypto verify compares in constant time, so the secret can't be probed byte by byte.
    const ok = !!m && (await hmacVerify(c.env.DIGEST_SECRET, "digest", await hmacSign(m[1]!, "digest")));
    if (!ok) throw new HttpError(401, "bad_digest_token");
    const d = await buildDigest(c.store, c.env, c.now, c.env.APP_URL ?? c.env.ALLOWED_ORIGIN);
    await c.store.commit([audit("system", "digest_built", d.date, JSON.stringify(d.counts).slice(0, 400), c.now)]);
    return json(d);
  },
  "none",
);

// ───────────────────────── Tổng hợp (statistics) ─────────────────────────

route("GET", "/api/stats", async (c) => {
  const range = z.enum(["week", "month", "school_year"]).catch("week").parse(c.url.searchParams.get("range"));
  const offset = z.coerce.number().int().min(-24).max(0).catch(0).parse(c.url.searchParams.get("offset") ?? 0);
  const stats = await memo(c.store, `stats:${range}:${offset}`, MEMO_MS, () => tg.statsFor(c.store, c.env, c.now, range, offset));
  return json({ ...stats, asOf: c.now.toISOString() });
});

// ───────────────────────── Kế hoạch & định hướng ─────────────────────────

route("GET", "/api/plan/week", async (c) => {
  const capacity = z.coerce.number().int().min(1).max(8).catch(3).parse(c.url.searchParams.get("capacity") ?? 3);
  const weekend = c.url.searchParams.get("weekend") === "1";
  return json({ plan: await plan.weekPlan(c.store, c.env, c.now, capacity, weekend), asOf: c.now.toISOString() });
});

route("GET", "/api/goals", async (c, _p, uid) => json({ goals: await plan.loadGoals(c.store, uid) }));

route("PUT", "/api/goals", async (c, _p, uid) => {
  const b = z.object({ goals: GoalList }).parse(await readJson(c.req));
  if (new Set(b.goals.map((g) => g.id)).size !== b.goals.length) throw new HttpError(400, "duplicate_goal", "Mục tiêu bị trùng mã");
  await plan.saveGoals(c.store, uid, b.goals, c.now);
  await c.store.commit([audit("owner", "goals_update", null, String(b.goals.length), c.now)]);
  return json({ goals: b.goals });
});

const MonthParam = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

route("GET", "/api/orientation", async (c, _p, uid) => {
  const month = MonthParam.catch(vnDateOf(c.now).slice(0, 7)).parse(c.url.searchParams.get("month"));
  const [goals, ai] = await Promise.all([plan.goalMatches(c.store, c.env, c.now, month), plan.loadOrientation(c.store, uid, month)]);
  return json({ month, goals, ai, asOf: c.now.toISOString() });
});

route("POST", "/api/orientation/generate", async (c) => {
  const b = z.object({ month: MonthParam }).parse(await readJson(c.req));
  const r = await plan.generateOrientation(c.store, c.env, c.now, b.month, c.fetchImpl);
  if (!r.ok) throw new HttpError(409, "orientation_unavailable", r.reason);
  return json(r.orientation);
});

// ───────────────────────── Bản tin tuần (AI) ─────────────────────────

const WeekParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

route("GET", "/api/weekly", async (c, _p, uid) => {
  const from = WeekParam.catch(previousWeek(vnDateOf(c.now)).from).parse(c.url.searchParams.get("from"));
  const stored = await weekly.loadWeekly(c.store, uid, from);
  return json({ from, to: addDays(from, 6), digest: stored?.status === "ok" ? stored : null, failure: stored?.status === "failed" ? stored : null, asOf: c.now.toISOString() });
});

route("POST", "/api/weekly/generate", async (c) => {
  const b = z.object({ from: WeekParam }).parse(await readJson(c.req));
  if (new Date(`${b.from}T00:00:00Z`).getUTCDay() !== 1) throw new HttpError(400, "not_monday", "Tuần phải bắt đầu từ thứ Hai");
  const r = await weekly.generateWeekly(c.store, c.env, c.now, b.from, c.fetchImpl);
  if (!r.ok) throw new HttpError(409, "weekly_unavailable", r.reason);
  return json(r.digest);
});

route("POST", "/api/weekly/send", async (c, _p, uid) => {
  const b = z.object({ from: WeekParam }).parse(await readJson(c.req));
  const stored = await weekly.loadWeekly(c.store, uid, b.from);
  if (stored?.status !== "ok") throw new HttpError(404, "weekly_missing", "Chưa có bản tin cho tuần này");
  const r = await weekly.sendWeekly(c.store, c.env, stored, c.fetchImpl);
  if (!r.ok) throw new HttpError(409, "telegram_failed", r.description ?? "Gửi thất bại");
  return json({ ok: true });
});

// ───────────────────────── Telegram bot ─────────────────────────

route("GET", "/api/telegram/status", async (c) => {
  const l = await tg.loadLink(c.store, c.env);
  return json({ configured: tg.telegramConfigured(c.env), linked: !!l.chatId, linkedAt: l.linkedAt, botUsername: l.botUsername, lastDailyDate: l.lastDailyDate, lastError: l.lastError, mode: l.mode });
});

/** "Kiểm tra lại": in polling mode, read the messages sent to the bot now instead of at the next cron tick. */
route("POST", "/api/telegram/poll", async (c) => {
  const handled = tg.telegramConfigured(c.env) ? await tg.pollUpdates(c.store, c.env, c.now, c.fetchImpl) : 0;
  const l = await tg.loadLink(c.store, c.env);
  return json({ handled, linked: !!l.chatId });
});

/** Sets up delivery (webhook, else polling) and issues a one-time code, valid 15 minutes, for /start. */
route("POST", "/api/telegram/link", async (c) => {
  if (!tg.telegramConfigured(c.env)) throw new HttpError(503, "telegram_disabled", "Chưa đặt secret TELEGRAM_BOT_TOKEN trên Worker");
  const me = await tg.tgApi<{ username?: string }>(c.env, "getMe", {}, c.fetchImpl);
  if (!me.ok || !me.result?.username) throw new HttpError(502, "telegram_token", `Telegram không nhận token: ${me.description ?? "lỗi"}`);
  const delivery = await tg.setupDelivery(c.store, c.env, c.url.origin, c.fetchImpl);
  const code = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, 16);
  const expiresAt = new Date(c.now.getTime() + 15 * 60_000).toISOString();
  await tg.saveLink(c.store, c.env, { botUsername: me.result.username, pendingCode: code, codeExpiresAt: expiresAt });
  await c.store.commit([audit("owner", "telegram_link_code", null, me.result.username, c.now)]);
  return json({ botUsername: me.result.username, code, expiresAt, deepLink: `https://t.me/${me.result.username}?start=${code}`, mode: delivery.mode, reason: delivery.reason });
});

route("DELETE", "/api/telegram/link", async (c) => {
  await tg.saveLink(c.store, c.env, { chatId: null, linkedAt: null, pendingCode: null, codeExpiresAt: null });
  await c.store.commit([audit("owner", "telegram_unlink", null, null, c.now)]);
  return json({ ok: true });
});

route("POST", "/api/telegram/test", async (c) => {
  const l = await tg.loadLink(c.store, c.env);
  if (!l.chatId) throw new HttpError(409, "telegram_not_linked", "Chưa kết nối Telegram");
  const r = await tg.sendText(c.env, l.chatId, "✅ Tin thử từ EduIntel. Nhắc hạn sẽ đến đây (07:00–21:00).", c.fetchImpl);
  if (!r.ok) throw new HttpError(502, "telegram_send", `Telegram từ chối: ${r.description ?? "lỗi"}`);
  return json({ ok: true });
});

/** Telegram → Worker. Auth: the secret_token header set by setWebhook, compared in constant time. */
route(
  "POST",
  "/api/telegram/webhook",
  async (c) => {
    if (!tg.telegramConfigured(c.env)) throw new HttpError(503, "telegram_disabled");
    const got = c.req.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
    const want = await tg.webhookSecret(c.env);
    if (!got || !(await hmacVerify(want, "tg", await hmacSign(got, "tg")))) throw new HttpError(401, "bad_webhook_secret");
    const raw = await c.req.text();
    if (raw.length > 100_000) return json({ ok: true });
    try {
      await tg.handleUpdate(c.store, c.env, JSON.parse(raw), c.now, c.fetchImpl);
    } catch (e) {
      // Answer 200 anyway: Telegram would otherwise resend the same update again and again.
      console.error("telegram update failed", e instanceof Error ? e.name : "unknown");
    }
    return json({ ok: true });
  },
  "none",
);

// ───────────────────────── Collector ingest (HMAC) ─────────────────────────

/**
 * The optional Python collector fetches sources the Worker can't (timeouts/CPU) and POSTs the
 * raw body. Auth: HMAC-SHA256 over "<timestamp>.<sha256(body)>" with COLLECTOR_SECRET, ±5 min.
 */
route(
  "POST",
  "/api/collector/ingest",
  async (c) => {
    if (!c.env.COLLECTOR_SECRET) throw new HttpError(503, "collector_disabled");
    const ts = c.req.headers.get("X-EduIntel-Timestamp") ?? "";
    const sig = c.req.headers.get("X-EduIntel-Signature") ?? "";
    const raw = await c.req.text();
    if (raw.length > 2_500_000) throw new HttpError(413, "payload_too_large");
    if (!/^\d{10}$/.test(ts) || Math.abs(Number(ts) * 1000 - c.now.getTime()) > 5 * 60_000) throw new HttpError(401, "stale_signature");
    if (!(await hmacVerify(c.env.COLLECTOR_SECRET, `${ts}.${await sha256Hex(raw)}`, sig))) throw new HttpError(401, "bad_signature");
    const b = z.object({ sourceId: z.string().max(64), fetchedAt: z.string().datetime(), httpStatus: z.number().int(), body: z.string().max(2_400_000) }).parse(JSON.parse(raw));
    const s = await c.store.get<Source>(COL.sources, b.sourceId);
    if (!s) throw new HttpError(404, "unknown_source");
    const st = (await c.store.get<SourceState>(COL.sourceState, b.sourceId))?.data;
    const out = await processSource(c.store, c.env, s.data, st, c.now, "python_collector", b.body);
    return json({ check: out.check });
  },
  "collector",
);

