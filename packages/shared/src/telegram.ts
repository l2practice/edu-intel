import type { Task } from "./schemas";
import type { Stats } from "./stats";
import { addDays, type DateOnly, diffDays } from "./time";

/**
 * Telegram bot texts (parse_mode HTML). Pure functions: the Worker loads the data and sends.
 * A task that mirrors a Mật document is never named in a message (Telegram is a third party):
 * the line only says that such a deadline exists.
 */

export const TG_MAX = 4000; // Telegram limit is 4096 characters per message

export const tgEsc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

export interface TgMessage { chatId: string; chatType: string; text: string; fromName: string | null }

/** Only plain text messages are read; edits, photos, groups' service messages are ignored. */
export function parseTelegramUpdate(u: unknown): TgMessage | null {
  const m = (u as { message?: { chat?: { id?: number | string; type?: string }; text?: string; from?: { first_name?: string } } })?.message;
  if (!m?.chat?.id || typeof m.text !== "string") return null;
  return { chatId: String(m.chat.id), chatType: m.chat.type ?? "private", text: m.text.slice(0, 2000), fromName: m.from?.first_name ?? null };
}

/** "/start abc" or "/han@MyBot" → { cmd: "start", arg: "abc" }; plain text → cmd null. */
export function parseCommand(text: string): { cmd: string | null; arg: string } {
  const m = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return m ? { cmd: m[1]!.toLowerCase(), arg: (m[2] ?? "").trim() } : { cmd: null, arg: text.trim() };
}

const WEEKDAY = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
export const weekdayVi = (d: DateOnly) => WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()]!;
const dm = (d: DateOnly) => `${d.slice(8)}/${d.slice(5, 7)}`;

export interface AgendaEvent { date: DateOnly; label: string }
export interface AgendaInput {
  today: DateOnly;
  tasks: Task[];
  /** Task ids whose title must not leave the app (deadline of a Mật document). */
  masked: Set<string>;
  /** Legal milestones (effective / expiry / report deadline) already formatted. */
  events: AgendaEvent[];
  /** In-app notifications not yet sent to Telegram (reminder texts), already masked. */
  pending: string[];
  appUrl: string | null;
  /** Monday: last week's numbers. */
  weekly?: string | null;
}

const OPEN = new Set<Task["status"]>(["todo", "in_progress"]);
const PRIO: Record<Task["priority"], string> = { urgent: "‼️ ", high: "❗ ", normal: "", low: "" };

export const taskLine = (t: Task, masked: Set<string>) => (masked.has(t.id) ? "🔒 Hạn một công văn Mật (mở app để xem)" : `${PRIO[t.priority]}${tgEsc(t.title)}`);

function section(title: string, lines: string[], max = 8): string {
  if (!lines.length) return "";
  const shown = lines.slice(0, max).map((l) => `• ${l}`);
  if (lines.length > max) shown.push(`… và ${lines.length - max} mục nữa`);
  return `\n<b>${title}</b>\n${shown.join("\n")}\n`;
}

export function openTasks(tasks: Task[], now: Date): Task[] {
  return tasks.filter((t) => OPEN.has(t.status) && t.dueDate && !(t.snoozedUntil && Date.parse(t.snoozedUntil) > now.getTime()));
}

/** Morning message: overdue, today, tomorrow, next 7 days, pending reminders, (Monday) last week. */
export function agendaMessage(x: AgendaInput): string {
  const open = x.tasks.filter((t) => OPEN.has(t.status) && t.dueDate).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const overdue = open.filter((t) => t.dueDate! < x.today).map((t) => `${taskLine(t, x.masked)} <i>(hạn ${dm(t.dueDate!)}, trễ ${diffDays(t.dueDate!, x.today)} ngày)</i>`);
  const today = open.filter((t) => t.dueDate === x.today).map((t) => taskLine(t, x.masked));
  const tomorrow = open.filter((t) => t.dueDate === addDays(x.today, 1)).map((t) => taskLine(t, x.masked));
  const week = [
    ...open.filter((t) => t.dueDate! > addDays(x.today, 1) && t.dueDate! <= addDays(x.today, 7)).map((t) => ({ date: t.dueDate!, s: taskLine(t, x.masked) })),
    ...x.events.filter((e) => e.date > x.today && e.date <= addDays(x.today, 7)).map((e) => ({ date: e.date, s: tgEsc(e.label) })),
  ]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((w) => `${dm(w.date)} — ${w.s}`);
  const todayEvents = x.events.filter((e) => e.date === x.today).map((e) => tgEsc(e.label));
  let out = `☀️ <b>${weekdayVi(x.today)}, ${dm(x.today)}</b>\n`;
  const body =
    section("⛔ Quá hạn", overdue) +
    section("📌 Hôm nay đến hạn", [...today, ...todayEvents]) +
    section("⏭ Ngày mai", tomorrow) +
    section("🗓 7 ngày tới", week) +
    section("🔔 Nhắc mốc", x.pending.map(tgEsc));
  out += body || "\nHôm nay không có hạn nào cần lo. 🎉\n";
  if (x.weekly) out += `\n${x.weekly}\n`;
  if (x.appUrl) out += `\n<a href="${tgEsc(x.appUrl)}">Mở EduIntel</a>`;
  return out.slice(0, TG_MAX);
}

/** /han: every open deadline in the next `days` days plus overdue ones. */
export function deadlinesMessage(tasks: Task[], masked: Set<string>, today: DateOnly, days = 14): string {
  const open = tasks.filter((t) => OPEN.has(t.status) && t.dueDate && t.dueDate <= addDays(today, days)).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  if (!open.length) return `Không có hạn nào trong ${days} ngày tới. 🎉`;
  const lines = open.map((t) => {
    const left = diffDays(today, t.dueDate!);
    const when = left < 0 ? `trễ ${-left} ngày` : left === 0 ? "hôm nay" : left === 1 ? "ngày mai" : `còn ${left} ngày`;
    return `${dm(t.dueDate!)} (${when}) — ${taskLine(t, masked)}`;
  });
  return `<b>Hạn trong ${days} ngày tới</b>\n${lines.slice(0, 30).map((l) => `• ${l}`).join("\n")}${lines.length > 30 ? `\n… và ${lines.length - 30} mục nữa` : ""}`.slice(0, TG_MAX);
}

const delta = (n: number, prev: number) => (n === prev ? "bằng kỳ trước" : n > prev ? `+${n - prev} so với kỳ trước` : `−${prev - n} so với kỳ trước`);

/** /tuan, /thang and the Monday line: the "Tổng hợp" numbers as text. */
export function statsMessage(s: Stats, appUrl: string | null): string {
  const d = s.deadlines;
  const lines = [
    `📊 <b>${tgEsc(s.period.label)}</b>`,
    `• Công văn DNU: <b>${s.docs.total}</b> (${delta(s.docs.total, s.docs.prevTotal)}), đã xử lý ${s.docs.done}, có hạn ${s.docs.withDeadline}`,
    ...(s.handling?.onTimeRate != null ? [`• Xử lý đúng hạn: <b>${s.handling.onTimeRate}%</b> (${s.handling.onTime}/${s.handling.onTime + s.handling.late})`] : []),
    s.docs.byGroup.length ? `  Nhiều nhất: ${s.docs.byGroup.slice(0, 3).map((c) => `${tgEsc(c.key)} (${c.n})`).join(", ")}` : "",
    `• Hạn trong kỳ: hoàn thành ${d.doneInPeriod}/${d.dueInPeriod}${d.completionRate === null ? "" : ` (${d.completionRate}%)`}`,
    `• Hiện tại: quá hạn ${d.overdue}, hôm nay ${d.dueToday}, 7 ngày tới ${d.next7}`,
    `• Tin & văn bản thu thập: <b>${s.items.total}</b> (${delta(s.items.total, s.items.prevTotal)})`,
    s.items.topics.length ? `  Chủ đề nổi bật: ${s.items.topics.slice(0, 5).map((c) => tgEsc(c.key)).join(", ")}` : "",
    s.legal.effectiveNext30 || s.legal.endingNext30 ? `• 30 ngày tới: ${s.legal.effectiveNext30} văn bản có hiệu lực, ${s.legal.endingNext30} hết hiệu lực` : "",
  ].filter(Boolean);
  if (appUrl) lines.push(`\n<a href="${tgEsc(new URL("tong-hop", appUrl).toString())}">Xem chi tiết</a>`);
  return lines.join("\n").slice(0, TG_MAX);
}

export const HELP_MESSAGE = [
  "<b>EduIntel bot</b> — chỉ trả lời chủ tài khoản.",
  "/homnay — việc và mốc hôm nay, 7 ngày tới",
  "/han — mọi hạn trong 14 ngày tới",
  "/tuan — tổng hợp tuần này",
  "/thang — tổng hợp tháng này",
  "/plan — kế hoạch 7 ngày tới",
  "/muctieu — mục tiêu & định hướng tháng",
  "",
  "Hoặc hỏi tự nhiên, ví dụ: “tuần này có hạn gì?”, “công văn 123/TB-ĐHĐN về gì?”, “tháng này phòng Đào tạo gửi gì?”, “công văn nào chưa xử lý?”, “quy định mới về chuẩn giảng viên là gì?”.",
  "",
  "Mỗi sáng 07:00 bot gửi lịch trong ngày; nhắc hạn được gửi từ 07:00 đến 21:00.",
].join("\n");

/** Quiet hours: nothing is pushed before 07:00 or from 21:00 (Vietnam time). */
export const tgAwake = (vnHour: number) => vnHour >= 7 && vnHour < 21;
