import { describe, expect, it } from "vitest";
import type { Item } from "./schemas";
import { previousWeek, selectWeekly, weeklyCandidates, weeklyTelegram } from "./weekly";

const item = (id: string, kind: Item["kind"], collectedAt: string, relevance = 0.5): Item => ({
  v: 1, id, kind, sourceId: "s", alsoSeenIn: [], canonicalUrl: `https://x.vn/${id}`, title: `Tin ${id}`, excerpt: null, author: null, contentHash: id, visibility: "public", region: "national", topics: [], relevance, publishedAt: null, collectedAt, lastCheckedAt: null, lastChangedAt: null, aiAnalyzedAt: null, legal: null, version: 1, analysisId: null,
} as Item);

describe("Bản tin tuần", () => {
  it("previous week is Monday..Sunday before today", () => {
    expect(previousWeek("2027-01-04")).toEqual({ from: "2026-12-28", to: "2027-01-03" }); // Monday
    expect(previousWeek("2026-12-31")).toEqual({ from: "2026-12-21", to: "2026-12-27" }); // Thursday
  });
  it("candidates: inside the week (VN dates), public, relevant", () => {
    const xs = [item("in", "news", "2026-12-28T02:00:00Z"), item("before", "news", "2026-12-27T17:30:00Z"), item("vnlate", "news", "2027-01-03T17:30:00Z"), item("low", "news", "2026-12-29T02:00:00Z", 0.1)];
    // 27/12 17:30 UTC is 28/12 00:30 VN → in; 03/01 17:30 UTC is 04/01 VN → out
    expect(weeklyCandidates(xs, "2026-12-28", "2027-01-03").map((i) => i.id).sort()).toEqual(["before", "in"]);
  });
  it("threshold, topic de-duplication, quotas", () => {
    const c = [...Array.from({ length: 8 }, (_, i) => item(`n${i}`, "news", "2026-12-28T02:00:00Z")), item("l1", "legal", "2026-12-28T02:00:00Z")];
    const out = { items: [
      ...c.slice(0, 8).map((x, i) => ({ itemId: x.id, score: 9 - i * 0.1, reason: "r", topic: `Sự việc ${i}`, summary: null, why: null, action: null })),
      { itemId: "n0", score: 0, reason: "", topic: "", summary: null, why: null, action: null }, // duplicate id ignored by quota logic later
      { itemId: "l1", score: 5, reason: "thấp", topic: "x", summary: null, why: null, action: null },
      { itemId: "ghost", score: 10, reason: "", topic: "ma", summary: null, why: null, action: null },
    ] };
    out.items[1]!.topic = "SỰ VIỆC 0"; // same story as n0 after normalising
    const e = selectWeekly(out, c);
    expect(e.length).toBe(6); // news quota
    expect(e[0]).toMatchObject({ itemId: "n0", alsoCovered: 1 });
    expect(e.some((x) => x.itemId === "l1" || x.itemId === "ghost")).toBe(false);
    const text = weeklyTelegram({ from: "2026-12-28", to: "2027-01-03", generatedAt: "", model: "m", candidates: 9, scored: 9, entries: e, dropped: 0 }, "https://app.example/");
    expect(text).toContain("Bản tin tuần 28/12 – 03/01");
    expect(text).toContain("[9/10]");
    expect(text).toContain("(+1 nguồn)");
  });
});
