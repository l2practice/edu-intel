import { describe, expect, it } from "vitest";
import { coerceAnalyses, validateCitations } from "./ai";
import { boldSegments } from "./glance";
import { articleParagraphs } from "./html";

const SRC = [
  {
    sourceId: "it1",
    itemId: "it1",
    title: "Công văn rà soát đề cương",
    url: "https://dnu.edu.vn/x",
    text: "Đề nghị các khoa rà soát đề cương chi tiết học phần và nộp về Phòng Đào tạo trước ngày 15/12/2026. Định mức giảng dạy tăng từ 270 tiết lên 300 tiết.",
  },
];

const reply = {
  analyses: [
    {
      itemId: "it1",
      docType: "cong_van",
      status: "official",
      tldr: "Các khoa **rà soát đề cương** và nộp trước **15/12/2026**.",
      actionable: { know: "Rà soát đề cương", change: null, impact: "Tổ trưởng phân công", do: "Nộp đề cương", when: "**15/12/2026**" },
      keyPoints: [{ text: "Rà soát đề cương chi tiết", nature: "fact", evidence: [{ sourceId: "it1", quote: "rà soát đề cương chi tiết học phần" }] }],
      keyFigures: [
        { value: "300 tiết", label: "Định mức mới", evidence: { sourceId: "it1", quote: "tăng từ 270 tiết lên 300 tiết" } },
        { value: "320 tiết", label: "Bịa", evidence: { sourceId: "it1", quote: "tăng từ 270 tiết lên 300 tiết" } },
      ],
      keyDates: [
        { date: "2026-12-15", kind: "deadline", label: "Hạn nộp", evidence: { sourceId: "it1", quote: "nộp về Phòng Đào tạo trước ngày 15/12/2026" } },
        { date: "2026-12-20", kind: "deadline", label: "Sai ngày", evidence: { sourceId: "it1", quote: "nộp về Phòng Đào tạo trước ngày 15/12/2026" } },
      ],
      beforeAfter: [{ aspect: "Định mức giảng dạy", before: "270 tiết", after: "300 tiết", evidence: { sourceId: "it1", quote: "tăng từ 270 tiết lên 300 tiết" } }],
      actions: [
        { task: "Nộp đề cương", owner: "Các khoa", deadline: "2026-12-15", required: true, evidence: { sourceId: "it1", quote: "nộp về Phòng Đào tạo trước ngày 15/12/2026" } },
        { task: "Họp tổ", required: true, evidence: { sourceId: "it1", quote: "câu này không có trong nguồn" } },
        { task: "Chuẩn bị minh chứng", required: false },
      ],
      roleImpact: [
        { role: "to_truong", level: 4, reason: "Phân công rà soát" },
        { role: "to_truong", level: 1, reason: "trùng" },
        { role: "nghien_cuu", level: 9, reason: "ngoài thang" },
      ],
      keywords: ["đề cương", "CLO", "PLO"],
      relevance: { level: "high", reason: "Đào tạo" },
    },
  ],
};

describe("At a Glance analysis", () => {
  const [a] = coerceAnalyses(reply);
  it("maps glance fields onto the legacy shape used by reminders and tasks", () => {
    expect(a!.glance?.docType).toBe("cong_van");
    expect(a!.summary).toHaveLength(1);
    expect(a!.summary[0]!.nature).toBe("fact");
    expect(a!.timeline.map((t) => t.date)).toEqual(["2026-12-15", "2026-12-20"]);
    expect(a!.proposedActions.map((p) => p.title)).toContain("Nộp đề cương");
    expect(a!.glance!.roleImpact).toEqual([
      { role: "to_truong", level: 4, reason: "Phân công rà soát" },
      { role: "nghien_cuu", level: 4, reason: "ngoài thang" },
    ]);
  });
  it("drops figures and dates not inside their quote, and downgrades uncited 'required' actions", () => {
    const { analysis, droppedClaims, droppedDates } = validateCitations(a!, SRC);
    const g = analysis.glance!;
    expect(g.keyFigures.map((f) => f.value)).toEqual(["300 tiết"]);
    expect(g.keyDates.map((d) => d.date)).toEqual(["2026-12-15"]);
    expect(g.beforeAfter).toHaveLength(1);
    expect(g.actions.map((x) => [x.task, x.required, x.deadline ?? null])).toEqual([
      ["Nộp đề cương", true, "2026-12-15"],
      ["Họp tổ", false, null],
      ["Chuẩn bị minh chứng", false, null],
    ]);
    expect(droppedClaims).toBeGreaterThanOrEqual(3);
    expect(droppedDates).toBe(1);
  });
  it("still reads analyses in the older prompt shape (no glance block)", () => {
    const [old] = coerceAnalyses({ analyses: [{ itemId: "it1", summary: [{ text: "x", evidence: [{ sourceId: "it1", quote: "rà soát đề cương" }] }], relevance: { level: "low", reason: "" } }] });
    expect(old!.glance).toBeNull();
    expect(old!.summary).toHaveLength(1);
  });
  it("renders **bold** as segments without HTML", () => {
    expect(boldSegments("Nộp trước **15/12** <b>x</b>")).toEqual([
      { text: "Nộp trước ", bold: false },
      { text: "15/12", bold: true },
      { text: " <b>x</b>", bold: false },
    ]);
  });
  it("extracts article prose paragraphs, skipping short menu text", () => {
    const html = `<nav><p>Trang chủ</p></nav><article><p>Sáng 29-11, Bộ GD&amp;ĐT công bố dự thảo thông tư mới về chuẩn giảng viên đại học.</p><p>Chia sẻ</p><p>Dự thảo dự kiến áp dụng từ năm học 2027-2028 cho toàn bộ các cơ sở đào tạo.</p></article>`;
    const t = articleParagraphs(html);
    expect(t.split("\n")).toHaveLength(2);
    expect(t).toContain("Bộ GD&ĐT công bố dự thảo");
  });
});
