import {
  type CongbaoEntry,
  canonicalizeUrl,
  deriveLegalStatus,
  desiredReminders,
  docIdFor,
  type Evidence,
  fnv1a64,
  foldVi,
  type Item,
  type LegalEvent,
  legalIdentityKey,
  parseCongbaoList,
  parseFeed,
  parseHtmlList,
  extractArticleDate,
  tooOld,
  planReminders,
  RELEVANCE_THRESHOLD,
  type Reminder,
  type ReminderRule,
  resolveSafeLink,
  SCHEMA_VERSION,
  scoreRelevance,
  sha256Hex,
  type Source,
  type SourceCheck,
  type SourceState,
  vnDateOf,
} from "@eduintel/shared";
import { FetchError, safeFetch } from "./fetcher";
import { COL, type DocStore, type WriteOp } from "./store/types";

/**
 * Pipeline: discover → normalise → relevance filter → canonical URL / legal-identity dedup →
 * provenance + versions → persist → legal events → reminders. AI runs later from a queue.
 * Bounded: ≤ MAX_ITEMS_PER_RUN per source, one batchGet for dedup, one commit per run.
 */
export const MAX_ITEMS_PER_RUN = 30;

export interface NormalizedEntry {
  item: Item;
  clusterKey: string;
  evidence: Evidence[];
  events: LegalEvent[];
}

export function emptyState(sourceId: string): SourceState {
  return {
    v: SCHEMA_VERSION, sourceId, etag: null, lastModified: null, cursor: null, lastAttemptAt: null, lastSuccessAt: null, lastNewContentAt: null,
    nextDueAt: null, consecutiveErrors: 0, totalErrors: 0, lastError: null, lastStatus: "never", lastItemCount: null, lastNewCount: null, lease: null,
  };
}

const regionOf = (s: Source): Item["region"] => s.region;

async function newsEntry(source: Source, it: { title: string; link: string; publishedAt: string | null; excerpt: string | null; author: string | null }, now: string, kind: "news" | "university_notice" = "news"): Promise<NormalizedEntry | null> {
  const url = resolveSafeLink(it.link, source.url, source.allowedHosts);
  if (!url) return null; // off-site or unsafe link: dropped, never fetched
  if (tooOld(it.publishedAt, new Date(now))) return null; // older than 1 year: not ingested
  const rel = scoreRelevance(it.title, it.excerpt);
  if (source.relevanceFilter && rel.score < RELEVANCE_THRESHOLD) return null;
  // Source-level topics (e.g. an admissions section). Admissions default to undergraduate unless
  // the item itself is about master/doctoral study only.
  for (const t of source.defaultTopics ?? []) if (!rel.topics.includes(t)) rel.topics.push(t);
  if (rel.topics.includes("adm") && !rel.topics.some((t) => t === "adm_master" || t === "adm_doctor" || t === "adm_bachelor")) rel.topics.push("adm_bachelor");
  // parseFeed already returns plain text ≤ 300 chars; don't re-run HTML stripping (CPU budget).
  const ex = it.excerpt ? it.excerpt.slice(0, 380) : null;
  const contentHash = await sha256Hex(`${it.title}\n${ex ?? ""}`);
  const id = await docIdFor("it", canonicalizeUrl(url));
  return {
    item: {
      v: SCHEMA_VERSION, id, kind, sourceId: source.id, alsoSeenIn: [], canonicalUrl: url, title: it.title.slice(0, 500), excerpt: ex, author: it.author?.slice(0, 200) ?? null,
      contentHash, visibility: "public", region: regionOf(source), topics: rel.topics, relevance: rel.score, publishedAt: it.publishedAt, collectedAt: now,
      lastCheckedAt: now, lastChangedAt: null, aiAnalyzedAt: null, legal: null, version: 1, analysisId: null,
    },
    clusterKey: fnv1a64(foldVi(it.title).replace(/[^a-z0-9]+/g, " ").trim()),
    evidence: [],
    events: [],
  };
}

async function legalEntry(source: Source, e: CongbaoEntry, now: string): Promise<NormalizedEntry | null> {
  const rel = scoreRelevance(e.title, e.docType, e.issuer);
  if (source.relevanceFilter && rel.score < RELEVANCE_THRESHOLD) return null;
  const identity = { issuer: e.issuer, issuerCode: e.issuerCode, number: e.number, docType: e.docType, docTypeCode: e.docTypeCode, issuedDate: e.issuedDate };
  const key = legalIdentityKey(identity) ?? canonicalizeUrl(e.url);
  const id = await docIdFor("it", key);
  const contentHash = await sha256Hex(JSON.stringify([e.title, e.number, e.issuedDate, e.effectiveDate, e.gazetteIssue]));
  const evidence: Evidence[] = [];
  for (const ev of e.evidence) {
    evidence.push({
      id: `evd_${id.slice(3)}_${ev.field}_${fnv1a64(ev.quote)}`,
      itemId: id,
      sourceUrl: source.url,
      quote: ev.quote,
      locator: `Danh sách Công báo — ${ev.field === "effectiveDate" ? "nhãn Hiệu lực" : ev.field === "issuedDate" ? "nhãn Ban hành" : ev.field === "gazette" ? "Được đăng trong" : "Ký hiệu"}`,
      capturedAt: now,
      contentHash,
      confidence: "high",
      producedBy: "parser",
    });
  }
  const evidenceFor = (f: string) => evidence.filter((x) => x.quote === e.evidence.find((q) => q.field === f)?.quote).map((x) => x.id);
  const today = vnDateOf(now);
  const effEvidence = evidenceFor("effectiveDate");
  // Ambiguity check: an effective date before the issued date is suspicious → owner review.
  const suspicious = !!(e.effectiveDate && e.issuedDate && e.effectiveDate < e.issuedDate);
  const status = suspicious ? "unknown" : deriveLegalStatus({ effectiveDate: e.effectiveDate, effectiveDateEvidenced: effEvidence.length > 0, today });

  const events: LegalEvent[] = [];
  const mk = (type: LegalEvent["type"], date: string | null, label: string, evIds: string[], review: boolean) => {
    if (!date) return;
    events.push({
      v: SCHEMA_VERSION, id: `ev_${id.slice(3)}_${type}`, itemId: id, type, date, provision: null, label, evidenceIds: evIds,
      verification: evIds.length ? "source_stated" : "unverified", needsOwnerReview: review || evIds.length === 0, createdAt: now, updatedAt: now,
    });
  };
  mk("issued", e.issuedDate, `Ban hành ${e.number ?? ""}`.trim(), evidenceFor("issuedDate"), false);
  mk("published", e.gazetteDate, `Đăng Công báo số ${e.gazetteIssue ?? "?"}`, evidenceFor("gazette"), false);
  mk("effective", e.effectiveDate, `Có hiệu lực: ${e.number ?? e.title.slice(0, 60)}`, effEvidence, suspicious);

  return {
    item: {
      v: SCHEMA_VERSION, id, kind: "legal", sourceId: source.id, alsoSeenIn: [], canonicalUrl: e.url, title: e.title.slice(0, 500), excerpt: null, author: null,
      contentHash, visibility: "public", region: regionOf(source), topics: rel.topics, relevance: Math.max(rel.score, 0.2), publishedAt: null, collectedAt: now,
      lastCheckedAt: now, lastChangedAt: null, aiAnalyzedAt: null,
      legal: {
        identity,
        gazette: e.gazetteIssue || e.gazetteDate ? { issue: e.gazetteIssue, date: e.gazetteDate } : null,
        effectiveDate: e.effectiveDate,
        effectiveDateStatus: effEvidence.length ? (suspicious ? "unverified" : "source_stated") : "unverified",
        status,
        statusVerification: status === "unknown" ? "unverified" : "source_stated",
        jurisdiction: source.region === "dong_nai" ? "dong_nai" : "national",
        attachments: e.attachments.slice(0, 5),
      },
      version: 1,
      analysisId: null,
    },
    clusterKey: key,
    evidence,
    events,
  };
}

export function parseBody(source: Source, body: string): { kind: "feed"; items: ReturnType<typeof parseFeed>["items"] } | { kind: "congbao"; items: CongbaoEntry[] } {
  if (source.adapter === "html_list") {
    if (!source.listConfig) throw new Error("html_list cần listConfig (linkPattern)");
    return { kind: "feed", items: parseHtmlList(body, source.url, source.allowedHosts, source.listConfig, MAX_ITEMS_PER_RUN).map((e) => ({ ...e, guid: null, rawDate: null, author: null })) };
  }
  if (source.adapter === "rss") return { kind: "feed", items: parseFeed(body, MAX_ITEMS_PER_RUN).items };
  if (source.adapter === "congbao_list") return { kind: "congbao", items: parseCongbaoList(body, source.url, MAX_ITEMS_PER_RUN) };
  throw new Error(`adapter ${source.adapter} chưa được hỗ trợ`);
}

export async function normalize(source: Source, body: string, now: string): Promise<{ entries: NormalizedEntry[]; parsed: number }> {
  const p = parseBody(source, body);
  const entries: NormalizedEntry[] = [];
  if (p.kind === "feed") {
    for (const it of p.items) {
      const n = await newsEntry(source, it, now, source.type === "university" ? "university_notice" : "news");
      if (n) entries.push(n);
    }
  } else {
    for (const e of p.items) {
      const n = await legalEntry(source, e, now);
      if (n) entries.push(n);
    }
  }
  // Dedup inside one page (same id twice).
  const seen = new Set<string>();
  return { entries: entries.filter((e) => (seen.has(e.item.id) ? false : (seen.add(e.item.id), true))), parsed: p.items.length };
}

export interface PersistResult {
  newIds: string[];
  changedIds: string[];
  unchanged: number;
  remindersCreated: number;
}

/**
 * Persist with idempotency: re-running on the same content writes only lastCheckedAt.
 * Changed content bumps version + stores a DocumentVersion; AI analysis is invalidated by
 * contentHash (cache key), never re-run on unchanged content.
 */
export async function persist(store: DocStore, source: Source, entries: NormalizedEntry[], now: string, rule: ReminderRule | null): Promise<PersistResult> {
  const existing = await store.getMany<Item>(COL.items, entries.map((e) => e.item.id));
  const ops: WriteOp[] = [];
  const res: PersistResult = { newIds: [], changedIds: [], unchanged: 0, remindersCreated: 0 };
  const eventsToPlan: LegalEvent[] = [];

  for (const e of entries) {
    const cur = existing.get(e.item.id);
    if (!cur) {
      // News clustering: same normalised title already stored from another source → link it.
      if (e.item.kind === "news") {
        const twin = (await store.query<Item & { clusterKey?: string }>(COL.items, { where: [["clusterKey", "==", e.clusterKey]], limit: 1 }))[0];
        if (twin && twin.sourceId !== source.id) {
          if (!twin.alsoSeenIn.some((a) => a.url === e.item.canonicalUrl)) {
            ops.push({ type: "merge", col: COL.items, id: twin.id, data: { alsoSeenIn: [...twin.alsoSeenIn, { sourceId: source.id, url: e.item.canonicalUrl, seenAt: now }].slice(-10) } });
          }
          res.unchanged++;
          continue;
        }
      }
      ops.push({ type: "set", col: COL.items, id: e.item.id, data: { ...e.item, clusterKey: e.clusterKey } });
      ops.push({ type: "set", col: COL.versions, id: `${e.item.id}_v1`, data: { id: `${e.item.id}_v1`, itemId: e.item.id, version: 1, contentHash: e.item.contentHash, capturedAt: now, title: e.item.title, diffSummary: null } });
      res.newIds.push(e.item.id);
    } else if (cur.contentHash !== e.item.contentHash) {
      const version = (cur.version ?? 1) + 1;
      const diff = describeChange(cur, e.item);
      ops.push({
        type: "set", col: COL.items, id: e.item.id,
        data: { ...e.item, clusterKey: e.clusterKey, collectedAt: cur.collectedAt, alsoSeenIn: cur.alsoSeenIn ?? [], version, lastChangedAt: now, aiAnalyzedAt: null, analysisId: null },
      });
      ops.push({ type: "set", col: COL.versions, id: `${e.item.id}_v${version}`, data: { id: `${e.item.id}_v${version}`, itemId: e.item.id, version, contentHash: e.item.contentHash, capturedAt: now, title: e.item.title, diffSummary: diff } });
      res.changedIds.push(e.item.id);
    } else {
      // Classification rules evolve: refresh topics/relevance on re-check (same write as lastCheckedAt).
      ops.push({ type: "merge", col: COL.items, id: e.item.id, data: { lastCheckedAt: now, topics: e.item.topics, relevance: e.item.relevance } });
      res.unchanged++;
      continue;
    }
    for (const ev of e.evidence) ops.push({ type: "set", col: COL.evidence, id: ev.id, data: ev as unknown as Record<string, unknown> });
    for (const ev of e.events) {
      ops.push({ type: "set", col: COL.legalEvents, id: ev.id, data: ev as unknown as Record<string, unknown> });
      eventsToPlan.push(ev);
    }
  }

  if (rule) {
    for (const ev of eventsToPlan) {
      const existingRem = await store.query<Reminder>(COL.reminders(rule.uid), { where: [["eventId", "==", ev.id]], limit: 50 });
      const plan = planReminders(desiredReminders(ev, rule), existingRem, new Date(now));
      for (const r of [...plan.create, ...plan.update]) ops.push({ type: "set", col: COL.reminders(rule.uid), id: r.id, data: r as unknown as Record<string, unknown> });
      for (const id of plan.cancel) ops.push({ type: "merge", col: COL.reminders(rule.uid), id, data: { status: "cancelled" } });
      res.remindersCreated += plan.create.length;
    }
  }
  if (ops.length) await store.commit(ops);
  return res;
}

function describeChange(a: Item, b: Item): string {
  const parts: string[] = [];
  if (a.title !== b.title) parts.push("Tiêu đề thay đổi");
  if (a.legal?.effectiveDate !== b.legal?.effectiveDate) parts.push(`Ngày hiệu lực: ${a.legal?.effectiveDate ?? "—"} → ${b.legal?.effectiveDate ?? "—"}`);
  if (a.excerpt !== b.excerpt) parts.push("Trích đoạn thay đổi");
  return parts.join("; ") || "Nội dung thay đổi";
}

export interface RunOutcome {
  check: SourceCheck;
  state: SourceState;
  result: PersistResult | null;
}

/** Fetch + process one source. Never throws: failures are recorded honestly on the state. */
/**
 * List pages without dates: read the date from a few article pages per run (bounded), so the app
 * shows the real publication date instead of the collection time. Items older than a year are
 * removed once their date is known.
 */
export async function probeDates(store: DocStore, source: Source, now: Date, limit: number, fetchImpl?: typeof fetch): Promise<number> {
  if (limit <= 0) return 0;
  // Only undated items (equality filters merge single-field indexes; no composite index needed).
  const rows = await store.query<Item>(COL.items, { where: [["sourceId", "==", source.id], ["publishedAt", "==", null]], limit: 25 });
  const todo = rows.filter((i) => !i.publishedAt && !i.dateProbedAt).slice(0, limit);
  const ops: WriteOp[] = [];
  for (const it of todo) {
    let publishedAt: string | null = null;
    try {
      const r = await safeFetch(it.canonicalUrl, { allowedHosts: source.allowedHosts, maxBytes: 600_000, timeoutMs: 10_000, fetchImpl });
      publishedAt = r.body ? extractArticleDate(r.body, it.title) : null;
    } catch {
      /* leave unknown; never guessed */
    }
    if (publishedAt && Date.parse(publishedAt) > now.getTime() + 86_400_000) publishedAt = null; // future = misparse
    if (tooOld(publishedAt, now)) ops.push({ type: "delete", col: COL.items, id: it.id });
    else ops.push({ type: "merge", col: COL.items, id: it.id, data: { publishedAt, dateProbedAt: now.toISOString() } });
  }
  if (ops.length) await store.commit(ops);
  return todo.length;
}

export async function runSource(store: DocStore, source: Source, state: SourceState, opts: { now: Date; runner: SourceCheck["runner"]; rule: ReminderRule | null; fetchImpl?: typeof fetch; body?: string; dateProbeLimit?: number }): Promise<RunOutcome> {
  const now = opts.now.toISOString();
  const started = Date.now();
  const check: SourceCheck = { id: `${source.id}_${now}`, sourceId: source.id, startedAt: now, finishedAt: null, runner: opts.runner, outcome: "error", httpStatus: null, itemsSeen: 0, itemsNew: 0, itemsChanged: 0, error: null, durationMs: null };
  const next = new Date(opts.now.getTime() + source.cadenceMinutes * 60_000).toISOString();
  const st: SourceState = { ...state, lastAttemptAt: now, nextDueAt: next };
  let result: PersistResult | null = null;
  try {
    let body = opts.body ?? null;
    if (body === null) {
      const r = await safeFetch(source.url, { allowedHosts: source.allowedHosts, etag: state.etag, lastModified: state.lastModified, fetchImpl: opts.fetchImpl });
      check.httpStatus = r.status;
      st.etag = r.etag;
      st.lastModified = r.lastModified;
      if (r.status === 304 || r.body === null) {
        check.outcome = "not_modified";
        Object.assign(st, { lastSuccessAt: now, lastStatus: "not_modified", consecutiveErrors: 0, lastError: null, lastNewCount: 0 });
        return finish();
      }
      body = r.body;
      if (r.truncated) check.error = "response truncated at size limit";
    }
    const { entries, parsed } = await normalize(source, body, now);
    check.itemsSeen = parsed;
    if (parsed === 0) {
      // A page that parses to nothing is a layout change or block page — not "no news".
      throw new Error("parser found 0 items (layout changed or blocked?)");
    }
    result = await persist(store, source, entries, now, opts.rule);
    if (source.adapter === "html_list") await probeDates(store, source, opts.now, opts.dateProbeLimit ?? (opts.body !== undefined ? 0 : 3), opts.fetchImpl);
    check.itemsNew = result.newIds.length;
    check.itemsChanged = result.changedIds.length;
    check.outcome = check.error ? "partial" : "ok";
    Object.assign(st, {
      lastSuccessAt: now,
      lastStatus: check.outcome,
      consecutiveErrors: 0,
      lastError: null,
      lastItemCount: parsed,
      lastNewCount: result.newIds.length + result.changedIds.length,
      lastNewContentAt: result.newIds.length + result.changedIds.length > 0 ? now : state.lastNewContentAt,
    });
  } catch (e) {
    check.outcome = "error";
    check.error = e instanceof FetchError ? `${e.kind}: ${e.message}` : e instanceof Error ? e.message.slice(0, 300) : "unknown error";
    const errs = state.consecutiveErrors + 1;
    // Backoff on repeated failure: cadence × 2^errors, capped at 24h.
    const backoff = Math.min(source.cadenceMinutes * 2 ** Math.min(errs, 5), 24 * 60);
    Object.assign(st, { lastStatus: "error", lastError: check.error, consecutiveErrors: errs, totalErrors: state.totalErrors + 1, nextDueAt: new Date(opts.now.getTime() + backoff * 60_000).toISOString() });
  }
  return finish();

  function finish(): RunOutcome {
    check.finishedAt = new Date().toISOString();
    check.durationMs = Date.now() - started;
    return { check, state: st, result };
  }
}
