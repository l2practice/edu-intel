import { describe, expect, it } from "vitest";
import type { Item, PrivateDocument, Task } from "./schemas";
import { anchorFor, buildStats, periodOf, tally } from "./stats";
import { agendaMessage, deadlinesMessage, parseCommand, parseTelegramUpdate, statsMessage, tgAwake } from "./telegram";

const task = (id: string, dueDate: string | null, status: Task["status"] = "todo", title = `Việc ${id}`): Task => ({
  v: 1, id, uid: "u", title, notes: null, dueDate, priority: "normal", status, snoozedUntil: null, evidenceItemIds: [], origin: "owner", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z",
});
const doc = (id: string, receivedDate: string, over: Partial<PrivateDocument> = {}) =>
  ({ id, receivedDate, createdAt: `${receivedDate}T03:00:00Z`, archived: false, done: false, deadline: null, category: "Đào tạo", issuer: "Phòng ĐT", textRead: null, extraction: null, unit: null, ...over }) as PrivateDocument;
const item = (id: string, collectedAt: string, over: Partial<Item> = {}) => ({ id, collectedAt, publishedAt: null, kind: "news", region: "national", sourceId: "s1", topics: ["tuyển sinh"], ...over }) as Item;

describe("Tổng hợp: periods", () => {
  it("week starts Monday, month is calendar, school year starts 1 Aug", () => {
    expect(periodOf("2026-12-31", "week")).toMatchObject({ from: "2026-12-28", to: "2027-01-03", prevFrom: "2026-12-21", prevTo: "2026-12-27" });
    expect(periodOf("2027-01-03", "week").from).toBe("2026-12-28"); // Sunday belongs to the week before
    expect(periodOf("2026-03-15", "month")).toMatchObject({ from: "2026-03-01", to: "2026-03-31", prevFrom: "2026-02-01", prevTo: "2026-02-28", label: "Tháng 3/2026" });
    expect(periodOf("2026-01-10", "month")).toMatchObject({ prevFrom: "2025-12-01", prevTo: "2025-12-31" });
    expect(periodOf("2026-07-31", "school_year")).toMatchObject({ from: "2025-08-01", to: "2026-07-31", label: "Năm học 2025-2026" });
    expect(periodOf("2026-08-01", "school_year").from).toBe("2026-08-01");
    expect(anchorFor("2026-01-20", "month", -1)).toBe("2025-12-01");
    expect(anchorFor("2026-12-31", "week", -1)).toBe("2026-12-24");
  });
  it("tally keeps the top keys and folds the rest", () => {
    expect(tally(["a", "b", "a", null, "c", "d"], 3, "Khác")).toEqual([{ key: "a", n: 2 }, { key: "b", n: 1 }, { key: "Khác (3 mục)", n: 3 }]);
  });
});

describe("Tổng hợp: numbers are counts of stored records", () => {
  it("counts this period vs the previous one, deadlines kept and missed, per-day series", () => {
    const today = "2026-12-31"; // Thursday
    const s = buildStats({
      today,
      period: periodOf(today, "week"),
      docs: [doc("a", "2026-12-28", { done: true, deadline: "2027-01-05" }), doc("b", "2026-12-30", { category: null }), doc("c", "2026-12-22"), doc("x", "2026-12-29", { archived: true })],
      tasks: [task("t1", "2026-12-29", "done"), task("t2", "2026-12-30"), task("t3", "2026-12-31"), task("t4", "2027-01-02"), task("t5", "2027-01-30"), task("t6", "2026-12-29", "dismissed")],
      items: [item("i1", "2026-12-28T02:00:00Z"), item("i2", "2026-12-31T01:00:00Z", { kind: "legal" }), item("i3", "2026-12-23T01:00:00Z")],
      events: [],
      sourceName: (id) => (id === "s1" ? "Báo A" : id),
    });
    expect(s.docs).toMatchObject({ total: 2, prevTotal: 1, done: 1, withDeadline: 1 });
    expect(s.docs.byGroup).toEqual([{ key: "Chưa phân loại", n: 1 }, { key: "Đào tạo", n: 1 }]);
    // Due so far this week: t1 (done), t2 (open, overdue), t3 (today) → 1/3.
    expect(s.deadlines).toMatchObject({ overdue: 1, dueToday: 1, next7: 1, doneInPeriod: 1, dueInPeriod: 3, completionRate: 33 });
    expect(s.deadlines.upcoming.map((u) => u.id)).toEqual(["t3", "t4"]);
    expect(s.items).toMatchObject({ total: 2, prevTotal: 1 });
    expect(s.items.bySource).toEqual([{ key: "Báo A", n: 2 }]);
    expect(s.series.map((x) => x.label)).toEqual(["T2", "T3", "T4", "T5"]); // up to today only
    expect(s.series.map((x) => x.docs)).toEqual([1, 0, 1, 0]);
    expect(statsMessage(s, "https://x.example/app/")).toContain("Công văn DNU: <b>2</b> (+1 so với kỳ trước)");
    expect(statsMessage(s, "https://x.example/app/")).toContain('href="https://x.example/app/tong-hop"');
  });
});

describe("Telegram texts", () => {
  it("reads only text messages and commands", () => {
    expect(parseTelegramUpdate({ message: { chat: { id: 42, type: "private" }, text: "/start abc" } })).toMatchObject({ chatId: "42", text: "/start abc" });
    expect(parseTelegramUpdate({ edited_message: {} })).toBeNull();
    expect(parseCommand("/han@EduBot")).toEqual({ cmd: "han", arg: "" });
    expect(parseCommand("/start  code1")).toEqual({ cmd: "start", arg: "code1" });
    expect(parseCommand("hạn nộp báo cáo?")).toEqual({ cmd: null, arg: "hạn nộp báo cáo?" });
  });
  it("morning agenda groups deadlines, escapes HTML and never names a Mật document", () => {
    const tasks = [task("a", "2026-12-29", "todo", "Nộp <minh chứng>"), task("task_doc_m", "2026-12-31", "todo", "Hạn công văn: BÍ MẬT X"), task("c", "2027-01-01"), task("d", "2027-01-05"), task("e", "2027-01-05", "done")];
    const m = agendaMessage({ today: "2026-12-31", tasks, masked: new Set(["task_doc_m"]), events: [{ date: "2027-01-03", label: "TT 08/2026 có hiệu lực" }], pending: ["CV 12: mốc 30/01 (còn 30 ngày)"], appUrl: null });
    expect(m).toContain("Thứ Năm, 31/12");
    expect(m).toContain("Nộp &lt;minh chứng&gt; <i>(hạn 29/12, trễ 2 ngày)</i>");
    expect(m).not.toContain("BÍ MẬT");
    expect(m).toContain("🔒 Hạn một công văn Mật");
    expect(m).toMatch(/Ngày mai<\/b>\n• Việc c/);
    expect(m).toMatch(/03\/01 — TT 08\/2026 có hiệu lực\n• 05\/01 — Việc d/);
    expect(m).not.toContain("Việc e");
    expect(m).toContain("CV 12: mốc 30/01");
    expect(agendaMessage({ today: "2026-12-31", tasks: [], masked: new Set(), events: [], pending: [], appUrl: null })).toContain("không có hạn nào");
  });
  it("/han lists overdue and the next 14 days; quiet hours 21:00–07:00", () => {
    const m = deadlinesMessage([task("a", "2026-12-30"), task("b", "2027-01-14"), task("c", "2027-01-20")], new Set(), "2026-12-31");
    expect(m).toContain("30/12 (trễ 1 ngày)");
    expect(m).toContain("14/01 (còn 14 ngày)");
    expect(m).not.toContain("Việc c");
    expect([6, 7, 20, 21].map(tgAwake)).toEqual([false, true, true, false]);
  });
});
