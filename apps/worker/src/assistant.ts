import {
  type AiSourceDoc,
  AssistantOutput,
  answerData,
  assistantResponseSchema,
  bm25,
  buildAssistantPrompt,
  canSpend,
  cloudAiDecision,
  type DataAnswer,
  emptyCounter,
  estimateTokens,
  type Item,
  parseModelJson,
  parseQuestion,
  type PrivateDocument,
  SYSTEM_INSTRUCTION,
  type Task,
  type UsageCounter,
  validateAssistant,
  vnDateOf,
} from "@eduintel/shared";
import type { Env } from "./env";
import { geminiCall, geminiError, quotaPolicy, resolveAi, sourceDocFor } from "./gemini";
import { memo } from "./memo";
import { loadPrefs } from "./scheduler";
import { COL, type DocStore } from "./store/types";

export interface Retrieved { itemId: string; title: string; url: string; kind: "item" | "dnu" }
export type AskResult =
  | { mode: "data"; data: DataAnswer }
  | { mode: "ai" | "retrieval_only"; reason?: string; retrieved: Retrieved[]; answer: AssistantOutput | null; droppedUnverifiedClaims?: number };

const DNU_PREFIX = "dnu_";

/** Text an authorised DNU document contributes to the AI: only its stored fields, never the file. */
export function dnuSource(d: PrivateDocument, appUrl: string): AiSourceDoc {
  const text = [
    d.number && `Số: ${d.number}`,
    (d.issuer ?? d.unit) && `Nơi ban hành: ${d.issuer ?? d.unit}`,
    d.receivedDate && `Ngày nhận: ${d.receivedDate}`,
    d.subject && `Trích yếu: ${d.subject}`,
    d.deadline && `Hạn: ${d.deadline}`,
    ...(d.extraction?.summary ?? []),
    ...(d.extraction?.deadlines ?? []).map((x) => `Hạn ${x.date}: ${x.task}`),
  ].filter(Boolean).join("\n");
  return { sourceId: `${DNU_PREFIX}${d.id}`, itemId: `${DNU_PREFIX}${d.id}`, title: d.subject ?? d.fileName, url: d.driveUrl ?? appUrl, text };
}

export async function loadOwnerRecords(store: DocStore, uid: string) {
  const [docs, tasks] = await Promise.all([
    memo(store, "qa:docs", 60_000, () => store.query<PrivateDocument>(COL.privateDocs(uid), { orderBy: [{ field: "createdAt", dir: "desc" }], limit: 1500 })),
    store.query<Task>(COL.tasks(uid), { limit: 400 }),
  ]);
  return { docs, tasks };
}

/**
 * One question → a data answer from the owner's records when the question is about them
 * (deadlines, documents, counts, a document number); otherwise an evidenced AI answer over public
 * items and DNU documents the privacy gate allows (never Mật; Nội bộ only when authorised per file).
 */
export async function ask(store: DocStore, env: Env, now: Date, question: string, fetchImpl?: typeof fetch): Promise<AskResult> {
  const uid = env.OWNER_UID;
  const today = vnDateOf(now);
  const p = parseQuestion(question, today);
  const { docs, tasks } = await loadOwnerRecords(store, uid);
  const data = p.wantsExplanation ? null : answerData(p, { today, docs, tasks });
  // A records question gets the records answer, even when empty — unless it was only a keyword
  // search that found nothing, which the sources below may still answer.
  if (data && (data.rows.length || p.intent !== "docs" || !p.terms.length)) return { mode: "data", data };

  const appUrl = env.APP_URL ?? env.ALLOWED_ORIGIN;
  const prefs = await loadPrefs(store, uid);
  const allowedDocs = docs.filter((d) => !d.archived && cloudAiDecision(d, prefs).allowed);
  const pool = await memo(store, "qa:items", 3 * 60_000, () => store.query<Item>(COL.items, { orderBy: [{ field: "collectedAt", dir: "desc" }], limit: 300 }));
  const items = bm25(pool, (i) => `${i.title} ${i.title} ${i.excerpt ?? ""} ${i.legal?.identity.number ?? ""} ${i.topics.join(" ")}`, p.terms.length ? p.terms : question, 5).map((h) => h.doc);
  const dnu = bm25(allowedDocs, (d) => `${d.subject ?? ""} ${d.subject ?? ""} ${d.number ?? ""} ${d.issuer ?? ""} ${(d.extraction?.summary ?? []).join(" ")}`, p.terms.length ? p.terms : question, 3).map((h) => h.doc);
  const sources: AiSourceDoc[] = [...(await Promise.all(items.map((i) => sourceDocFor(store, i, fetchImpl)))), ...dnu.map((d) => dnuSource(d, appUrl))];
  const retrieved: Retrieved[] = [
    ...items.map((i) => ({ itemId: i.id, title: i.title, url: i.canonicalUrl, kind: "item" as const })),
    ...dnu.map((d) => ({ itemId: `${DNU_PREFIX}${d.id}`, title: d.subject ?? d.fileName, url: d.driveUrl ?? appUrl, kind: "dnu" as const })),
  ];
  const cfg = await resolveAi(store, env);
  if (!cfg.ok || !sources.length) return { mode: "retrieval_only", reason: !cfg.ok ? cfg.reason : "Không tìm thấy tài liệu liên quan", retrieved, answer: null };

  const g = await callGeminiJson(store, env, now, buildAssistantPrompt(question, sources), assistantResponseSchema(), fetchImpl);
  if (!g.ok) return { mode: "retrieval_only", reason: g.reason, retrieved, answer: null };
  const parsed = AssistantOutput.safeParse(g.json);
  if (!parsed.success) return { mode: "retrieval_only", reason: "Kết quả AI sai định dạng", retrieved, answer: null };
  const v = validateAssistant(parsed.data, sources);
  return { mode: "ai", retrieved, answer: v.output, droppedUnverifiedClaims: v.dropped };
}

/** One quota-guarded Gemini JSON call (structured output). The key never enters the prompt. */
export async function callGeminiJson(store: DocStore, env: Env, now: Date, prompt: string, schema: unknown, fetchImpl?: typeof fetch): Promise<{ ok: true; json: unknown; model: string } | { ok: false; reason: string }> {
  const cfg = await resolveAi(store, env);
  if (!cfg.ok) return { ok: false, reason: cfg.reason };
  const policy = quotaPolicy(env);
  const counter = (await store.get<UsageCounter>(COL.usage, emptyCounter(policy, now).id))?.data ?? null;
  const est = estimateTokens(SYSTEM_INSTRUCTION + prompt);
  const d = canSpend(counter, policy, est, now);
  if (!d.ok) return { ok: false, reason: `Đã dừng để giữ hạn mức (${d.reason})` };
  const next: UsageCounter = { ...(counter ?? emptyCounter(policy, now)), calls: (counter?.calls ?? 0) + 1, estInputTokens: (counter?.estInputTokens ?? 0) + est };
  await store.commit([{ type: "set", col: COL.usage, id: next.id, data: next as unknown as Record<string, unknown> }]);
  const r = await geminiCall(cfg, fetchImpl ?? fetch, `models/${encodeURIComponent(cfg.model)}:generateContent`, JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] }, contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.2, maxOutputTokens: 8192 } }));
  if (!r.ok) return { ok: false, reason: r.status === 429 ? "Gemini đang giới hạn tốc độ (429)" : await geminiError(r) };
  const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] };
  return { ok: true, json: parseModelJson(j.candidates?.[0]?.content?.parts?.filter((x) => !x.thought).map((x) => x.text ?? "").join("") ?? ""), model: cfg.model };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** AI / search-only result as a Telegram message (HTML). */
export function aiAnswerTelegram(r: Exclude<AskResult, { mode: "data" }>): string {
  const byId = new Map(r.retrieved.map((x) => [x.itemId, x]));
  const out: string[] = [];
  if (r.answer && r.answer.answer.length) {
    for (const c of r.answer.answer) {
      const src = byId.get(c.evidence[0]?.sourceId ?? "");
      out.push(`• ${esc(c.text)}${src ? ` — <a href="${esc(src.url)}">nguồn</a>` : ""}`);
    }
    if (r.answer.inference) out.push(`\n<i>Suy luận (ngoài nguồn, cần tự kiểm tra):</i> ${esc(r.answer.inference)}`);
  } else if (r.answer) {
    out.push("Không đủ căn cứ trong các nguồn đã thu thập để trả lời.");
  } else {
    out.push(`<i>Chỉ có kết quả tìm kiếm${r.reason ? `: ${esc(r.reason)}` : ""}.</i>`);
  }
  if (r.retrieved.length) out.push(`\n<b>Tài liệu liên quan</b>\n${r.retrieved.slice(0, 6).map((x) => `• <a href="${esc(x.url)}">${esc(x.title.slice(0, 120))}</a>`).join("\n")}`);
  return out.join("\n").slice(0, 4000);
}
