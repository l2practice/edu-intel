import {
  addDays,
  agendaMessage,
  type AgendaEvent,
  anchorFor,
  buildStats,
  dataAnswerTelegram,
  deadlinesMessage,
  HELP_MESSAGE,
  type Item,
  type LegalEvent,
  type Notification,
  parseCommand,
  parseTelegramUpdate,
  periodOf,
  planTelegram,
  planWeek,
  GOAL_AREA_LABEL,
  type PrivateDocument,
  type StatsRange,
  statsMessage,
  type Task,
  tgAwake,
  tgEsc,
  vnDateOf,
  vnMidnightUtc,
  vnParts,
} from "@eduintel/shared";
import { aiAnswerTelegram, ask } from "./assistant";
import { hmacSign } from "./crypto";
import { goalMatches, type GoalView, loadOrientation, type StoredOrientation } from "./plan";
import type { Env } from "./env";
import { loadSources } from "./scheduler";
import { COL, type DocStore } from "./store/types";

/**
 * Telegram bot: one owner chat, linked with a one-time code. The bot token is a Worker secret
 * (TELEGRAM_BOT_TOKEN); the webhook secret is derived from it, so there is only one secret to set.
 * The token is part of the Bot API URL, so request URLs are never logged.
 */
export interface TelegramLink {
  chatId: string | null;
  linkedAt: string | null;
  botUsername: string | null;
  pendingCode: string | null;
  codeExpiresAt: string | null;
  lastDailyDate: string | null;
  /** Monday of the last weekly digest pushed. */
  lastWeeklyFrom?: string | null;
  lastError: string | null;
  /**
   * "webhook": Telegram calls the Worker. "polling": Telegram could not reach the Worker's host
   * (e.g. "Failed to resolve host"), so the Worker fetches updates itself (getUpdates) on each
   * cron tick and when the owner presses "Kiểm tra lại".
   */
  mode: "webhook" | "polling" | null;
  updateOffset: number | null;
}
const DOC = "telegram";
const empty: TelegramLink = { chatId: null, linkedAt: null, botUsername: null, pendingCode: null, codeExpiresAt: null, lastDailyDate: null, lastError: null, mode: null, updateOffset: null };

export const telegramConfigured = (env: Env) => !!env.TELEGRAM_BOT_TOKEN;
export async function loadLink(store: DocStore, env: Env): Promise<TelegramLink> {
  return { ...empty, ...((await store.get<TelegramLink>(COL.secrets(env.OWNER_UID), DOC))?.data ?? {}) };
}
export async function saveLink(store: DocStore, env: Env, patch: Partial<TelegramLink>): Promise<void> {
  await store.commit([{ type: "merge", col: COL.secrets(env.OWNER_UID), id: DOC, data: patch as Record<string, unknown> }]);
}

/** Webhook secret_token (Telegram allows A-Z a-z 0-9 _ -): HMAC of the bot token, base64url. */
export async function webhookSecret(env: Env): Promise<string> {
  return (await hmacSign(env.TELEGRAM_BOT_TOKEN!, "eduintel-telegram-webhook")).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
}

export async function tgApi<T = unknown>(env: Env, method: string, body: unknown, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; result?: T; description?: string }> {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false, description: "Chưa đặt TELEGRAM_BOT_TOKEN" };
  try {
    const r = await fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    return { ok: !!j.ok, result: j.result, description: j.description ?? (r.ok ? undefined : `HTTP ${r.status}`) };
  } catch (e) {
    return { ok: false, description: e instanceof Error && e.name === "TimeoutError" ? "Hết thời gian chờ Telegram" : "Không gọi được Telegram" };
  }
}

export function sendText(env: Env, chatId: string, text: string, fetchImpl?: typeof fetch) {
  return tgApi(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } }, fetchImpl);
}

// ───────────────────────── Data for messages ─────────────────────────

/** Ids of tasks that mirror a Mật document (task_doc_<docId>). */
export async function maskedTaskIds(store: DocStore, uid: string, tasks: Task[]): Promise<Set<string>> {
  const docIds = tasks.filter((t) => t.id.startsWith("task_doc_")).map((t) => t.id.slice("task_doc_".length));
  if (!docIds.length) return new Set();
  const docs = await store.getMany<PrivateDocument>(COL.privateDocs(uid), docIds);
  return new Set(docIds.filter((id) => docs.get(id)?.classification === "confidential").map((id) => `task_doc_${id}`));
}

const EVENT_WORD: Partial<Record<LegalEvent["type"], string>> = {
  effective: "có hiệu lực", provision_effective: "điều khoản có hiệu lực", expiry: "hết hiệu lực", repeal: "bị bãi bỏ", replacement: "bị thay thế",
  transitional_deadline: "hạn chuyển tiếp", report_deadline: "hạn báo cáo",
};

async function agendaEvents(store: DocStore, today: string): Promise<AgendaEvent[]> {
  const evs = await store.query<LegalEvent>(COL.legalEvents, { where: [["date", ">=", today], ["date", "<=", addDays(today, 7)]], orderBy: [{ field: "date" }], limit: 60 });
  const live = evs.filter((e) => e.verification !== "rejected" && EVENT_WORD[e.type]);
  const items = await store.getMany<Item>(COL.items, live.map((e) => e.itemId));
  return live.map((e) => {
    const it = items.get(e.itemId);
    return { date: e.date, label: `${it?.legal?.identity.number ?? it?.title?.slice(0, 80) ?? "Văn bản"} ${EVENT_WORD[e.type]}` };
  });
}

async function openTasksOf(store: DocStore, uid: string): Promise<Task[]> {
  return store.query<Task>(COL.tasks(uid), { limit: 400 });
}

export async function statsFor(store: DocStore, env: Env, now: Date, range: StatsRange, offset = 0) {
  const uid = env.OWNER_UID;
  const today = vnDateOf(now);
  const period = periodOf(anchorFor(today, range, offset), range);
  const since = vnMidnightUtc(period.prevFrom);
  const [docs, handled, tasks, items, events, { sources }] = await Promise.all([
    store.query<PrivateDocument>(COL.privateDocs(uid), { where: [["createdAt", ">=", since]], orderBy: [{ field: "createdAt", dir: "desc" }], limit: 2000 }),
    store.query<PrivateDocument>(COL.privateDocs(uid), { where: [["doneAt", ">=", since]], limit: 2000 }),
    openTasksOf(store, uid),
    store.query<Item>(COL.items, { where: [["collectedAt", ">=", since]], orderBy: [{ field: "collectedAt", dir: "desc" }], limit: 4000 }),
    store.query<LegalEvent>(COL.legalEvents, { where: [["date", ">=", today], ["date", "<=", addDays(today, 30)]], orderBy: [{ field: "date" }], limit: 200 }),
    loadSources(store, now),
  ]);
  const names = new Map(sources.map((s) => [s.id, s.name]));
  const stats = buildStats({ today, period, docs, handled, tasks, items, events, sourceName: (id) => names.get(id) ?? id });
  return { ...stats, truncated: { docs: docs.length >= 2000, items: items.length >= 4000 } };
}

// ───────────────────────── Webhook (bot commands) ─────────────────────────

/** Handle one update. Returns the reply that was sent (for tests), or null. */
export async function handleUpdate(store: DocStore, env: Env, update: unknown, now: Date, fetchImpl?: typeof fetch): Promise<string | null> {
  const msg = parseTelegramUpdate(update);
  if (!msg) return null;
  const link = await loadLink(store, env);
  const { cmd, arg } = parseCommand(msg.text);
  const reply = async (text: string) => ((await sendText(env, msg.chatId, text, fetchImpl)), text);

  if (link.chatId !== msg.chatId) {
    // Not the owner's chat: the only thing it can do is redeem a fresh one-time code.
    const valid = cmd === "start" && !!arg && arg === link.pendingCode && !!link.codeExpiresAt && Date.parse(link.codeExpiresAt) > now.getTime();
    if (!valid) return reply("Bot này là bot riêng của chủ EduIntel. Nếu bạn là chủ: vào EduIntel → Cài đặt → Telegram → “Kết nối”.");
    if (msg.chatType !== "private") return reply("Hãy kết nối trong khung chat riêng với bot (không dùng nhóm).");
    await saveLink(store, env, { chatId: msg.chatId, linkedAt: now.toISOString(), pendingCode: null, codeExpiresAt: null, lastError: null });
    return reply(`✅ Đã kết nối EduIntel${msg.fromName ? ` với ${msg.fromName}` : ""}.\n\n${HELP_MESSAGE}`);
  }

  const uid = env.OWNER_UID;
  const today = vnDateOf(now);
  switch (cmd) {
    case "homnay":
    case "today": {
      const tasks = await openTasksOf(store, uid);
      return reply(agendaMessage({ today, tasks, masked: await maskedTaskIds(store, uid, tasks), events: await agendaEvents(store, today), pending: [], appUrl: env.APP_URL ?? null }));
    }
    case "han":
    case "deadline": {
      const tasks = await openTasksOf(store, uid);
      return reply(deadlinesMessage(tasks, await maskedTaskIds(store, uid, tasks), today));
    }
    case "tuan":
    case "thang":
      return reply(statsMessage(await statsFor(store, env, now, cmd === "tuan" ? "week" : "month"), env.APP_URL ?? null));
    case "plan":
    case "kehoach": {
      const tasks = await openTasksOf(store, uid);
      return reply(planTelegram(planWeek({ today, tasks, now }), await maskedTaskIds(store, uid, tasks)));
    }
    case "muctieu": {
      const month = today.slice(0, 7);
      const [views, ai] = await Promise.all([goalMatches(store, env, now, month), loadOrientation(store, uid, month)]);
      return reply(goalsTelegram(views, ai, env.APP_URL ?? null));
    }
    case "start":
    case "help":
    case "trogiup":
      return reply(HELP_MESSAGE);
    default: {
      if (cmd !== null) return reply(`Không có lệnh /${cmd}.\n\n${HELP_MESSAGE}`);
      if (arg.length < 3) return reply(HELP_MESSAGE);
      const r = await ask(store, env, now, arg, fetchImpl);
      return reply(r.mode === "data" ? dataAnswerTelegram(r.data, today, env.APP_URL ?? null) : aiAnswerTelegram(r));
    }
  }
}

/** /muctieu: each goal with this month's AI steps (if generated) and what was found for it. */
function goalsTelegram(views: GoalView[], ai: StoredOrientation | null, appUrl: string | null): string {
  if (!views.length) return `Chưa có mục tiêu nào. Thêm mục tiêu trong EduIntel → Công việc → Kế hoạch & định hướng.${appUrl ? `\n<a href="${tgEsc(new URL("ke-hoach", appUrl).toString())}">Mở trang</a>` : ""}`;
  const lines = ["🎯 <b>Mục tiêu & định hướng tháng này</b>"];
  for (const v of views) {
    lines.push(`\n<b>${tgEsc(v.goal.title)}</b> <i>(${GOAL_AREA_LABEL[v.goal.area]})</i>`);
    const steps = ai?.goals.find((g) => g.goalId === v.goal.id)?.steps ?? [];
    for (const s of steps) lines.push(`• ${tgEsc(s.text)}`);
    lines.push(`<i>${v.items.length} tin/văn bản liên quan · ${v.docs.length} công văn · ${v.tasks.open.length} việc đang mở · ${v.tasks.doneInMonth} việc đã xong tháng này</i>`);
  }
  if (!ai) lines.push("\n<i>Chưa tạo định hướng AI cho tháng này — bấm “Tạo định hướng tháng” trong app.</i>");
  return lines.join("\n").slice(0, 4000);
}

// ───────────────────────── Polling fallback ─────────────────────────

/** Register the webhook; if Telegram cannot reach this host, fall back to polling. */
export async function setupDelivery(store: DocStore, env: Env, origin: string, fetchImpl?: typeof fetch): Promise<{ mode: "webhook" | "polling"; reason: string | null }> {
  const body = { url: `${origin}/api/telegram/webhook`, secret_token: await webhookSecret(env), allowed_updates: ["message"] };
  let hook = await tgApi(env, "setWebhook", body, fetchImpl);
  if (!hook.ok) hook = await tgApi(env, "setWebhook", body, fetchImpl);
  if (hook.ok) {
    await saveLink(store, env, { mode: "webhook" });
    return { mode: "webhook", reason: null };
  }
  // getUpdates only works while no webhook is set.
  await tgApi(env, "deleteWebhook", {}, fetchImpl);
  await saveLink(store, env, { mode: "polling" });
  return { mode: "polling", reason: hook.description ?? "Telegram không gọi được tới Worker" };
}

/** Fetch and handle pending updates (polling mode only). Returns how many were handled. */
export async function pollUpdates(store: DocStore, env: Env, now: Date, fetchImpl?: typeof fetch): Promise<number> {
  const link = await loadLink(store, env);
  if (link.mode !== "polling") return 0;
  const r = await tgApi<{ update_id: number }[]>(env, "getUpdates", { offset: link.updateOffset ?? undefined, timeout: 0, limit: 20, allowed_updates: ["message"] }, fetchImpl);
  if (!r.ok || !r.result?.length) return 0;
  let n = 0;
  for (const u of r.result) {
    // Advance the offset first: a failing update must not block every later one.
    await saveLink(store, env, { updateOffset: u.update_id + 1 });
    try {
      await handleUpdate(store, env, u, now, fetchImpl);
      n++;
    } catch (e) {
      console.error("telegram update failed", e instanceof Error ? e.name : "unknown");
    }
  }
  return n;
}

// ───────────────────────── Cron: morning message + outbox ─────────────────────────

const OUTBOX_MAX_AGE_MS = 48 * 3_600_000;

/**
 * Once a day after 07:00 VN: the morning message (which also carries every reminder still in the
 * outbox). Later in the day, new reminders go out one by one. Nothing is pushed 21:00–07:00.
 */
export async function telegramTick(store: DocStore, env: Env, now: Date, fetchImpl?: typeof fetch): Promise<string | null> {
  if (!telegramConfigured(env)) return null;
  const polled = await pollUpdates(store, env, now, fetchImpl);
  const link = await loadLink(store, env);
  if (!link.chatId) return polled ? `polled ${polled}` : null;
  if (!tgAwake(vnParts(now).hour)) return "quiet";
  const uid = env.OWNER_UID;
  const today = vnDateOf(now);
  const pending = await store.query<Notification>(COL.notifications(uid), { where: [["tg", "==", "pending"]], limit: 30 });
  const fresh = pending.filter((n) => now.getTime() - Date.parse(n.createdAt) <= OUTBOX_MAX_AGE_MS);
  const stale = pending.filter((n) => !fresh.includes(n));
  const mark = (ns: Notification[], tg: Notification["tg"]) =>
    ns.length ? store.commit(ns.map((n) => ({ type: "merge" as const, col: COL.notifications(uid), id: n.id, data: { tg } }))) : Promise.resolve();
  await mark(stale, "skipped");
  const textOf = (n: Notification) => (n.private ? "🔒 Có hạn một công văn Mật — mở EduIntel để xem" : n.title);

  if (link.lastDailyDate !== today) {
    const tasks = await openTasksOf(store, uid);
    // Task reminders (due today/tomorrow/overdue) are already listed in the agenda sections.
    const extra = fresh.filter((n) => !n.id.startsWith("task_")).map(textOf);
    const weekly = new Date(`${today}T00:00:00Z`).getUTCDay() === 1 ? statsMessage(await statsFor(store, env, now, "week", -1), null) : null;
    const text = agendaMessage({ today, tasks, masked: await maskedTaskIds(store, uid, tasks), events: await agendaEvents(store, today), pending: extra, appUrl: env.APP_URL ?? null, weekly });
    const r = await sendText(env, link.chatId, text, fetchImpl);
    if (!r.ok) {
      await saveLink(store, env, { lastError: r.description ?? "Gửi thất bại" });
      return `daily failed: ${r.description ?? ""}`;
    }
    await saveLink(store, env, { lastDailyDate: today, lastError: null });
    await mark(fresh, "digest");
    return `daily sent (${fresh.length} reminders)`;
  }

  let sent = 0;
  for (const n of fresh.slice(0, 5)) {
    const r = await sendText(env, link.chatId, `🔔 ${n.private ? textOf(n) : `<b>${tgEsc(n.title)}</b>`}`, fetchImpl);
    const attempts = (n.tgAttempts ?? 0) + 1;
    await store.commit([{ type: "merge", col: COL.notifications(uid), id: n.id, data: r.ok ? { tg: "sent" } : { tgAttempts: attempts, ...(attempts >= 5 ? { tg: "failed" } : {}) } }]);
    if (r.ok) sent++;
    else await saveLink(store, env, { lastError: r.description ?? "Gửi thất bại" });
  }
  return sent ? `sent ${sent}` : null;
}
