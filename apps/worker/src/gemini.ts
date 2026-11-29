import {
  type AiSourceDoc,
  AnalysisOutput,
  analysisCacheKey,
  BatchOutput,
  backoffMs,
  batchByTokenBudget,
  buildUserPrompt,
  canSpend,
  DEFAULT_QUOTA,
  docIdFor,
  emptyCounter,
  estimateTokens,
  type Item,
  type LegalEvent,
  parseModelJson,
  PROMPT_VERSION,
  type QuotaPolicy,
  quotaWindow,
  SCHEMA_VERSION,
  SYSTEM_INSTRUCTION,
  type Task,
  type UsageCounter,
  geminiResponseSchema,
  validateCitations,
} from "@eduintel/shared";
import { type Env, intVar } from "./env";
import { COL, type DocStore, PreconditionFailed, type WriteOp } from "./store/types";

/**
 * Gemini Developer API client (server-side only). No tools, no search grounding, no secrets in
 * prompts. Quota is checked BEFORE every call and recorded atomically (CAS on the counter doc).
 * There is no paid fallback of any kind: when quota is exhausted, work waits for the next window.
 */
const API = "https://generativelanguage.googleapis.com/v1beta";
const MODEL_RE = /^[a-z0-9][a-z0-9.\-]{2,60}$/;

export function quotaPolicy(env: Env): QuotaPolicy {
  return {
    ...DEFAULT_QUOTA,
    maxCallsPerDay: intVar(env.QUOTA_MAX_CALLS_PER_DAY, DEFAULT_QUOTA.maxCallsPerDay, 1, 10_000),
    maxInputTokensPerDay: intVar(env.QUOTA_MAX_INPUT_TOKENS_PER_DAY, DEFAULT_QUOTA.maxInputTokensPerDay, 1000, 50_000_000),
  };
}

export function aiConfigured(env: Env): { ok: true; model: string } | { ok: false; reason: string } {
  if (env.GEMINI_ENABLED !== "true") return { ok: false, reason: "AI đang tắt (GEMINI_ENABLED=false)" };
  if (!env.GEMINI_API_KEY) return { ok: false, reason: "Chưa cấu hình GEMINI_API_KEY" };
  if (!MODEL_RE.test(env.GEMINI_MODEL ?? "")) return { ok: false, reason: "GEMINI_MODEL không hợp lệ" };
  return { ok: true, model: env.GEMINI_MODEL };
}

/** Validate that the configured model exists and supports generateContent for this key. */
export async function validateModel(env: Env, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; message: string; available?: string[] }> {
  const c = aiConfigured(env);
  if (!c.ok) return { ok: false, message: c.reason };
  const r = await fetchImpl(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": env.GEMINI_API_KEY! } });
  if (!r.ok) return { ok: false, message: `Không liệt kê được model: HTTP ${r.status}` };
  const j = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const available = (j.models ?? []).filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
  const ok = available.includes(c.model);
  return { ok, message: ok ? `Model ${c.model} khả dụng` : `Model ${c.model} không có trong danh sách khả dụng của khoá này`, available: available.filter((n) => /flash/.test(n)).slice(0, 20) };
}

async function loadCounter(store: DocStore, policy: QuotaPolicy, now: Date) {
  const id = emptyCounter(policy, now).id;
  const cur = await store.get<UsageCounter>(COL.usage, id);
  return { id, cur };
}

/** Record usage with optimistic concurrency (two invocations can't lose increments). */
async function recordUsage(store: DocStore, policy: QuotaPolicy, now: Date, delta: Partial<Pick<UsageCounter, "calls" | "estInputTokens" | "estOutputTokens" | "rateLimited">> & { blockedUntil?: string | null }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { id, cur } = await loadCounter(store, policy, now);
    const base = cur?.data ?? emptyCounter(policy, now);
    const next: UsageCounter = {
      ...base,
      calls: base.calls + (delta.calls ?? 0),
      estInputTokens: base.estInputTokens + (delta.estInputTokens ?? 0),
      estOutputTokens: base.estOutputTokens + (delta.estOutputTokens ?? 0),
      rateLimited: base.rateLimited + (delta.rateLimited ?? 0),
      blockedUntil: delta.blockedUntil !== undefined ? delta.blockedUntil : base.blockedUntil,
    };
    try {
      await store.cas(COL.usage, id, cur?.version ?? null, next as unknown as Record<string, unknown>);
      return next;
    } catch (e) {
      if (!(e instanceof PreconditionFailed)) throw e;
    }
  }
  throw new Error("usage counter contention");
}

export interface AnalyzeReport {
  analyzed: string[];
  cached: string[];
  failed: { itemId: string; reason: string }[];
  skipped: { itemId: string; reason: string }[];
  stoppedReason: string | null;
}

/** Build the source text the model may see. Public items only; never private documents here. */
export async function sourceDocFor(store: DocStore, item: Item): Promise<AiSourceDoc> {
  let text = item.excerpt ?? "";
  if (item.kind === "legal" && item.legal) {
    const ev = await store.query<{ quote: string }>(COL.evidence, { where: [["itemId", "==", item.id]], limit: 10 });
    const l = item.legal;
    text = [
      `Số ký hiệu: ${l.identity.number ?? "không rõ"}`,
      `Loại: ${l.identity.docType ?? "không rõ"}; Cơ quan: ${l.identity.issuer ?? "không rõ"}`,
      ...ev.map((e) => e.quote),
    ].join("\n");
  }
  return { sourceId: item.id, itemId: item.id, title: item.title, url: item.canonicalUrl, text: text.slice(0, 12_000) };
}

export async function analyzeItems(store: DocStore, env: Env, items: Item[], opts: { now: Date; uid: string; fetchImpl?: typeof fetch; maxCalls?: number }): Promise<AnalyzeReport> {
  const report: AnalyzeReport = { analyzed: [], cached: [], failed: [], skipped: [], stoppedReason: null };
  const cfg = aiConfigured(env);
  if (!cfg.ok) {
    report.stoppedReason = cfg.reason;
    return report;
  }
  const f = opts.fetchImpl ?? fetch;
  const policy = quotaPolicy(env);
  const nowIso = opts.now.toISOString();

  // 1. Cache: unchanged content + same model + prompt version ⇒ reuse.
  const pending: { item: Item; key: string }[] = [];
  for (const item of items) {
    if (item.visibility !== "public") {
      report.skipped.push({ itemId: item.id, reason: "not public" });
      continue;
    }
    const key = await analysisCacheKey(item.contentHash, cfg.model);
    const hit = await store.get(COL.analyses, key);
    if (hit) {
      await store.commit([{ type: "merge", col: COL.items, id: item.id, data: { analysisId: key, aiAnalyzedAt: nowIso } }]);
      report.cached.push(item.id);
    } else pending.push({ item, key });
  }

  const docs = await Promise.all(pending.map(async (p) => ({ ...(await sourceDocFor(store, p.item)), key: p.key, item: p.item })));
  const batches = batchByTokenBudget(docs, 6000, 6);
  let calls = 0;
  for (const batch of batches) {
    if (calls >= (opts.maxCalls ?? 3)) {
      report.stoppedReason = "Đạt giới hạn số lần gọi cho lượt này";
      break;
    }
    const prompt = buildUserPrompt(batch);
    const est = estimateTokens(SYSTEM_INSTRUCTION + prompt);
    const { cur } = await loadCounter(store, policy, opts.now);
    const decision = canSpend(cur?.data ?? null, policy, est, opts.now);
    if (!decision.ok) {
      report.stoppedReason = `Dừng để giữ hạn mức (${decision.reason}); thử lại sau ${decision.retryAt ?? "khi bật lại"}`;
      break;
    }
    let output: { analyses: AnalysisOutput[] } | null = null;
    let lastErr = "";
    // Bounded retry for malformed output only (max 2 attempts). 429 is never retried inline.
    for (let attempt = 0; attempt < 2 && !output; attempt++) {
      calls++;
      await recordUsage(store, policy, opts.now, { calls: 1, estInputTokens: est });
      const r = await f(`${API}/models/${encodeURIComponent(cfg.model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": env.GEMINI_API_KEY!, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", responseSchema: geminiResponseSchema(), temperature: 0.2, maxOutputTokens: 4096 },
        }),
      });
      if (r.status === 429) {
        const info = await retryInfoFromBody(r);
        const retryAfter = r.headers.get("Retry-After") ?? info.retryAfter;
        // A per-day quota violation will not clear in minutes: block until the next window.
        const until = info.daily
          ? quotaWindow(policy, opts.now).end
          : new Date(opts.now.getTime() + backoffMs(1, retryAfter, opts.now)).toISOString();
        await recordUsage(store, policy, opts.now, { rateLimited: 1, blockedUntil: until });
        report.stoppedReason = `Gemini trả 429 (giới hạn tốc độ/hạn mức). Tạm dừng tới ${until}`;
        for (const d of batch) report.failed.push({ itemId: d.itemId, reason: "rate_limited" });
        return report;
      }
      if (!r.ok) {
        lastErr = `HTTP ${r.status}`;
        break;
      }
      const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } };
      if (j.usageMetadata?.candidatesTokenCount) await recordUsage(store, policy, opts.now, { estOutputTokens: j.usageMetadata.candidatesTokenCount });
      const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      const parsed = BatchOutput.safeParse(parseModelJson(text));
      if (parsed.success) output = parsed.data;
      else lastErr = "malformed model output";
    }
    if (!output) {
      for (const d of batch) report.failed.push({ itemId: d.itemId, reason: lastErr });
      continue;
    }
    const ops: WriteOp[] = [];
    for (const d of batch) {
      const raw = output.analyses.find((a) => a.itemId === d.itemId);
      if (!raw) {
        report.failed.push({ itemId: d.itemId, reason: "missing in output" });
        continue;
      }
      const { analysis, droppedClaims, droppedDates, empty } = validateCitations(AnalysisOutput.parse(raw), [d]);
      if (empty) {
        report.failed.push({ itemId: d.itemId, reason: "no verifiable claims" });
        continue;
      }
      ops.push({ type: "set", col: COL.analyses, id: d.key, data: { id: d.key, itemId: d.itemId, model: cfg.model, promptVersion: PROMPT_VERSION, contentHash: d.item.contentHash, output: analysis, droppedClaims, droppedDates, createdAt: nowIso } });
      ops.push({ type: "merge", col: COL.items, id: d.itemId, data: { analysisId: d.key, aiAnalyzedAt: nowIso } });
      // AI-proposed dates → events that need owner review (never trigger reminders on their own).
      for (const t of analysis.timeline) {
        const type: LegalEvent["type"] = t.kind === "deadline" ? "report_deadline" : t.kind;
        const id = await docIdFor("ev", `${d.itemId}|${type}|${t.provision ?? ""}|ai`);
        const evId = await docIdFor("evd", `${d.itemId}|ai|${t.evidence.quote}`);
        ops.push({ type: "set", col: COL.evidence, id: evId, data: { id: evId, itemId: d.itemId, sourceUrl: d.url, quote: t.evidence.quote, locator: t.evidence.locator ?? null, capturedAt: nowIso, contentHash: d.item.contentHash, confidence: "medium", producedBy: "ai" } });
        ops.push({ type: "set", col: COL.legalEvents, id, data: { v: SCHEMA_VERSION, id, itemId: d.itemId, type, date: t.date, provision: t.provision ?? null, label: `${type} (AI đề xuất)`, evidenceIds: [evId], verification: "ai_extracted", needsOwnerReview: true, createdAt: nowIso, updatedAt: nowIso } });
      }
      // AI-proposed actions → tasks in "proposed" state; owner must accept.
      for (const a of analysis.proposedActions) {
        const id = await docIdFor("task", `${d.itemId}|${a.title}`);
        const task: Task = { v: SCHEMA_VERSION, id, uid: opts.uid, title: a.title, notes: null, dueDate: a.dueDate ?? null, priority: "normal", status: "proposed", snoozedUntil: null, evidenceItemIds: [d.itemId], origin: "ai_suggested", createdAt: nowIso, updatedAt: nowIso };
        await store.createIfAbsent(COL.tasks(opts.uid), id, task as unknown as Record<string, unknown>);
      }
      report.analyzed.push(d.itemId);
    }
    if (ops.length) await store.commit(ops);
  }
  return report;
}

async function retryInfoFromBody(r: Response): Promise<{ retryAfter: string | null; daily: boolean }> {
  try {
    const text = await r.text();
    const j = JSON.parse(text) as { error?: { details?: { "@type"?: string; retryDelay?: string }[] } };
    const d = j.error?.details?.find((x) => x["@type"]?.includes("RetryInfo"))?.retryDelay;
    const m = d ? /^(\d+(?:\.\d+)?)s$/.exec(d) : null;
    return { retryAfter: m ? String(Math.ceil(Number(m[1]))) : null, daily: /PerDay/i.test(text) };
  } catch {
    return { retryAfter: null, daily: false };
  }
}
