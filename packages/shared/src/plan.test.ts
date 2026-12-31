import { describe, expect, it } from "vitest";
import { Goal, planTelegram, planWeek } from "./plan";
import type { Task } from "./schemas";

const t = (id: string, dueDate: string | null, priority: Task["priority"] = "normal", status: Task["status"] = "todo"): Task => ({
  v: 1, id, uid: "u", title: `Việc ${id}`, notes: null, dueDate, priority, status, snoozedUntil: null, evidenceItemIds: [], origin: "owner", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
});
const TODAY = "2026-12-31"; // Thursday → days Thu..Wed; Sat 02/01 and Sun 03/01 off

describe("Kế hoạch tuần", () => {
  it("overdue first, never after the deadline, capacity per working day, weekends off", () => {
    const p = planWeek({ today: TODAY, capacity: 2, tasks: [t("late", "2026-12-28"), t("fri", "2027-01-01", "high"), t("thu", "2026-12-31"), t("mon", "2027-01-04"), t("sun", "2027-01-03"), t("next", "2027-01-10"), t("far", "2027-03-01"), t("none", null), t("done", "2027-01-01", "normal", "done")] });
    const on = (d: string) => p.days.find((x) => x.date === d)!.tasks.map((x) => x.id);
    expect(p.days.map((d) => d.working)).toEqual([true, true, false, false, true, true, true]);
    expect(on("2026-12-31")).toEqual(["late", "thu"]); // today full (capacity 2)
    expect(on("2027-01-01")).toEqual(["fri", "sun"]); // Sunday's deadline is done on the last working day before it
    expect(on("2027-01-04")).toEqual(["mon"]);
    expect(p.days.flatMap((d) => d.tasks).find((x) => x.id === "next")).toMatchObject({ early: true });
    expect(p.later.map((x) => x.id)).toEqual(["far", "none"]);
    expect(p.overloadDays).toBe(0);
  });
  it("flags overload when deadlines cannot fit", () => {
    const p = planWeek({ today: TODAY, capacity: 1, tasks: [t("a", "2026-12-31"), t("b", "2026-12-31"), t("c", "2026-12-31")] });
    expect(p.days[0]!.tasks.map((x) => [x.id, x.overload])).toEqual([["a", false], ["b", true], ["c", true]]);
    expect(p.overloadDays).toBe(1);
    expect(planTelegram(p, new Set(["b"]))).toContain("⚠️ quá tải");
    expect(planTelegram(p, new Set(["b"]))).toContain("🔒 Hạn một công văn Mật");
  });
  it("goals are validated", () => {
    expect(Goal.safeParse({ id: "g1", title: "Kiểm định CTĐT", area: "accreditation" }).success).toBe(true);
    expect(Goal.safeParse({ id: "bad id", title: "x", area: "teaching" }).success).toBe(false);
  });
});
