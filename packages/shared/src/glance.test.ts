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
    text: "Công văn số 123/ĐHĐN-ĐT. Đề nghị các khoa rà soát đề cương chi tiết học phần và nộp về Phòng Đào tạo trước ngày 15/12/2026. Định mức giảng dạy tăng từ 270 tiết lên 300 tiết.",
  },
];

const reply = {
  analyses: [
    {
      itemId: "it1",
      docType: "cong_van",
      status: "official",
      tldr: "Các khoa **rà soát đề cương** và nộp trước **15/12/2026**.",
      sections: [
        { title: "Số hiệu & cơ quan ban hành", form: "bullets", items: [{ text: "123/ĐHĐN-ĐT", quote: "Công văn số 123/ĐHĐN-ĐT" }] },
        { title: "Nhiệm vụ cần thực hiện", form: "checklist", items: [{ text: "Rà soát đề cương chi tiết", label: "Các khoa", quote: "rà soát đề cương chi tiết học phần" }, { text: "Họp tổ", quote: "câu này không có trong nguồn" }] },
        { title: "Thời hạn hoàn thành", form: "timeline", items: [{ text: "Nộp Phòng Đào tạo", date: "2026-12-15", quote: "nộp về Phòng Đào tạo trước ngày 15/12/2026" }, { text: "Sai ngày", date: "2026-12-20", quote: "nộp về Phòng Đào tạo trước ngày 15/12/2026" }] },
        { title: "Số liệu", form: "metrics", items: [{ value: "300 tiết", text: "Định mức mới", quote: "tăng từ 270 tiết lên 300 tiết" }, { value: "320 tiết", text: "Bịa", quote: "tăng từ 270 tiết lên 300 tiết" }] },
        { title: "Tác động", form: "bullets", items: [{ text: "AI: Tổ trưởng cần phân công sớm" }] },
        { title: "Trống", form: "bullets", items: [] },
      ],
      relevance: { level: "high", reason: "Đào tạo" },
    },
  ],
};

describe("Brief (At a Glance) analysis", () => {
  const [a] = coerceAnalyses(reply);
  it("keeps the owner's fields, drops empty ones and derives legacy fields", () => {
    const g = a!.glance!;
    expect(g.sections.map((s) => s.title)).toEqual(["Số hiệu & cơ quan ban hành", "Nhiệm vụ cần thực hiện", "Thời hạn hoàn thành", "Số liệu", "Tác động"]);
    // Substance first: the Glance "Bản tin AI" uses summary[0].
    expect(a!.summary[0]!.text).toBe("Rà soát đề cương chi tiết");
    expect(a!.proposedActions.map((p) => p.title)).toContain("Rà soát đề cương chi tiết");
    expect(a!.timeline.map((t) => [t.kind, t.date])).toEqual([["deadline", "2026-12-15"], ["deadline", "2026-12-20"]]);
  });
  it("drops lines whose quote is fabricated or whose date/number is not inside the quote", () => {
    const { analysis, empty } = validateCitations(a!, SRC);
    const g = analysis.glance!;
    const texts = g.sections.flatMap((s) => s.items.map((i) => i.text));
    expect(texts).not.toContain("Họp tổ");
    expect(texts).not.toContain("Sai ngày");
    expect(texts).not.toContain("Bịa");
    expect(texts).toContain("AI: Tổ trưởng cần phân công sớm");
    expect(analysis.timeline.map((t) => t.date)).toEqual(["2026-12-15"]);
    expect(empty).toBe(false);
  });
  it("still reads analyses in the older prompt shape (no brief)", () => {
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

describe("DNU taxonomy in document extraction", () => {
  it("keeps known topics, derives the group from the topic, drops invented ones", async () => {
    const { coerceDocExtraction } = await import("./ai");
    const a = coerceDocExtraction({ kind: "Thông báo", topic: "Lịch thi và phân công coi thi", group: "Nhóm bịa", summary: [], deadlines: [] });
    expect(a).toMatchObject({ kind: "Thông báo", topic: "Lịch thi và phân công coi thi", group: "Khảo thí và Đảm bảo chất lượng" });
    const b = coerceDocExtraction({ topic: "Loại bịa", group: "Thi đua và Khen thưởng", summary: [], deadlines: [] });
    expect(b).toMatchObject({ topic: null, group: "Thi đua và Khen thưởng" });
  });
});

describe("Drive links pasted from Zalo", () => {
  it("recognises folder and file links in their common shapes", async () => {
    const { driveLinkFrom } = await import("./importer");
    expect(driveLinkFrom("https://drive.google.com/drive/u/0/folders/1cn4xQXSpz9EdyOLMsklBMyQUS0tjLx_L")).toEqual({ kind: "folder", id: "1cn4xQXSpz9EdyOLMsklBMyQUS0tjLx_L" });
    expect(driveLinkFrom("https://drive.google.com/drive/folders/1cn4xQXSpz9EdyOLMsklBMyQUS0tjLx_L?usp=sharing")).toEqual({ kind: "folder", id: "1cn4xQXSpz9EdyOLMsklBMyQUS0tjLx_L" });
    expect(driveLinkFrom("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrS/view?usp=drive_link")).toEqual({ kind: "file", id: "1AbCdEfGhIjKlMnOpQrS" });
    expect(driveLinkFrom("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrS/edit")).toEqual({ kind: "file", id: "1AbCdEfGhIjKlMnOpQrS" });
    expect(driveLinkFrom("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrS")).toEqual({ kind: "file", id: "1AbCdEfGhIjKlMnOpQrS" });
    expect(driveLinkFrom("https://evil.example/drive/folders/1cn4xQXSpz9EdyOLMsklBMyQUS0tjLx_L")).toBeNull();
  });
});

describe("legal references → Google search links", () => {
  it("finds numbered, party and named documents and links them", async () => {
    const { legalRefs } = await import("./relevance");
    const r = legalRefs(
      "An Giang ban hành Quy chế điều động nhà giáo",
      "Quy định căn cứ theo Nghị định số 93/2026/NĐ-CP hướng dẫn Luật Nhà giáo. Thông tư 77/2026/TT-BGDĐT có hiệu lực.",
      "Hơn một năm thực hiện Nghị quyết 71 và Nghị quyết 71-NQ/TW",
    );
    expect(r.map((x) => x.label)).toEqual(["93/2026/NĐ-CP", "77/2026/TT-BGDĐT", "71-NQ/TW", "Nghị quyết 71", "Luật Nhà giáo"]);
    expect(r[0]!.url).toBe("https://www.google.com/search?q=%2293%2F2026%2FN%C4%90-CP%22");
    expect(legalRefs("Điểm chuẩn Đại học Sư phạm Hà Nội cao nhất 29 điểm")).toEqual([]);
  });
});
