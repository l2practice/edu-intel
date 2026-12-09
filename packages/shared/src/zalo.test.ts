import { describe, expect, it } from "vitest";
import { classifyByKeywords, DEFAULT_TAXONOMY, DnuTaxonomy, normVi } from "./dnuGroups";
import { classifyTitleByKeywords, groupWithAttachments, matchesRow, parseZaloMessage, receivedDateFrom, splitDocKind } from "./zaloMessage";

// The Khoa's message as the owner pasted it (01/12/2026).
const MSG = `Truong Hoat
Kính gửi quý thầy cô:
1. Quyết định số 2311 V/v ban hành Quy chế đánh giá, xếp loại chất lượng các đơn vị thuộc, trực thuộc và viên chức Trường Đại học Đồng Nai. (mới).
2. Công văn số 2319 V/v triển khai thực hiện đánh giá, xếp loại chất lượng các đơn vị và đánh giá, xếp loại viên chức năm 2026.
3. Quyết định số 2266 V/v quyết định ban hành quy chế tổ chức và hoạt động của Tạp chí Khoa học trường Đại học Đồng Nai.
4. Quyết định số 2267 V/v quyết định ban hành chiến lược phát triển Tạp chí Khoa học Trường Đại học Đồng Nai giai đoạn 2026-2030, tầm nhìn đến năm 2035.
5. Công văn số 2269 V/v dời lịch thi kết thúc học phần Học kỳ 1 (2026-2027) Đại học khóa 13,14,15 và Cao đẳng khóa 46.47 tại cơ sở 1.
6. Kế hoạch số 2270 V/v kế hoạch thi kết thúc học phần học kỳ 1 (2026-2027) đại học sư phạm khóa 13, cao đẳng khóa 46.
7. Công văn số 2279 V/v triển khai thực hiện lập hồ sơ và nộp lưu hồ sơ điện tử trên Hệ thống quản lý hồ sơ lưu trữ điện tử.
8. Kế hoạch số 2281 V/v kế hoạch lịch thi kết thúc học phần học kỳ 1, năm học 2026-2027.
9. Kế hoạch số 2271 V/v kế hoạch thi kết thúc học phần học kỳ 1 (2026-2027) đại học sư phạm khóa 15.
10. Kế hoạch số 2272 V/v kế hoạch thi kết thúc học phần học kỳ 1 (2026-2027) đại học sư phạm khóa 14, cao đẳng khóa 47.
11. Công văn số 2306 V/v hướng dẫn chế độ hỗ trợ và thủ tục thanh toán đối với giảng viên giảng dạy tại Cơ sở 2 - phường Bình Phước năm học 2026-2027.
Quý thầy cô xem văn bản tại link: https://drive.google.com/drive/folders/1cn4xQXSpz9EdyOLMsklBMyQUS0tjLx_L?usp=sharing
VB ĐẾN 01.12.2026 - Google Drive
drive.google.com
11:08`;

describe("Zalo message → register rows", () => {
  const p = parseZaloMessage(MSG, "2026-12-01");
  it("extracts the Drive folder, 11 rows with kind/number/subject and the received date", () => {
    expect(p.links).toEqual([{ url: "https://drive.google.com/drive/folders/1cn4xQXSpz9EdyOLMsklBMyQUS0tjLx_L?usp=sharing", kind: "folder", id: "1cn4xQXSpz9EdyOLMsklBMyQUS0tjLx_L" }]);
    expect(p.receivedDate).toBe("2026-12-01");
    expect(p.rows).toHaveLength(11);
    expect(p.rows[0]).toMatchObject({ stt: 1, kind: "Quyết định", number: "2311", subject: expect.stringMatching(/^V\/v ban hành Quy chế đánh giá/) });
    expect(p.rows.map((r) => r.kind)).toEqual(["Quyết định", "Công văn", "Quyết định", "Quyết định", "Công văn", "Kế hoạch", "Công văn", "Kế hoạch", "Kế hoạch", "Kế hoạch", "Công văn"]);
    expect(p.rows[10]!.subject).toMatch(/Bình Phước năm học 2026-2027\.$/);
  });
  it("wrapped lines (as Zalo shows them) are joined into one row", () => {
    const wrapped = parseZaloMessage("1. Công văn số 2319 V/v triển khai thực hiện đánh giá,\nxếp loại chất lượng năm 2026.\n2. Kế hoạch số 2270 V/v thi kết thúc học phần", "2026-12-01");
    expect(wrapped.rows.map((r) => r.subject)).toEqual(["V/v triển khai thực hiện đánh giá, xếp loại chất lượng năm 2026.", "V/v thi kết thúc học phần"]);
    expect(wrapped.receivedDate).toBe("2026-12-01");
  });
  it("keyword fallback puts the Khoa's documents in sensible groups", () => {
    const g = p.rows.map((r) => classifyTitleByKeywords(r.subject).group);
    expect(g[0]).toBe("Tổ chức – Hành chính và Nhân sự");
    expect(g[4]).toBe("Khảo thí và Đảm bảo chất lượng");
    expect(g[6]).toBe("Tổ chức – Hành chính và Nhân sự");
    expect(g[10]).toBe("Tài chính, Phúc lợi và Công tác Sinh viên – Đoàn thể");
    expect(g[2]).toBe("Nghiên cứu khoa học và Chuyên môn");
  });
  it("matches a row to its file by number", () => {
    expect(matchesRow(p.rows[0]!, { fileName: "QD 2311 quy che danh gia.pdf", number: null })).toBe(true);
    expect(matchesRow(p.rows[0]!, { fileName: "QD 23110.pdf", number: null })).toBe(false);
    expect(matchesRow(p.rows[0]!, { fileName: "x.pdf", number: "2311/QĐ-ĐHĐN" })).toBe(true);
  });
});

describe("keyword groups for the 02/12 message", () => {
  it("classifies signature notices, internal spending rules and contests", () => {
    expect(classifyTitleByKeywords("Thông báo V/v thông báo giới thiệu chức danh, chữ ký của Hiệu trưởng").group).toBe("Tổ chức – Hành chính và Nhân sự");
    expect(classifyTitleByKeywords("Công văn V/v góp ý bổ sung quy chế chi tiêu nội bộ năm 2026").group).toBe("Tài chính, Phúc lợi và Công tác Sinh viên – Đoàn thể");
    expect(classifyTitleByKeywords("Kế hoạch V/v tham gia Hội thi Tìm hiểu pháp luật về phòng, chống ma túy cho HSSV").group).toBe("Tài chính, Phúc lợi và Công tác Sinh viên – Đoàn thể");
  });
  it("classifies training regulations, schedule changes and Party resolutions (26/11 message)", () => {
    expect(classifyTitleByKeywords("Quyết định V/v Quyết định ban hành Quy chế đào tạo trình độ đại học của Trường Đại học Đồng Nai").group).toBe("Đào tạo và Giảng dạy");
    expect(classifyTitleByKeywords("Thông báo V/v thay đổi lịch học của các lớp hình thức đào tạo thường xuyên").topic).toBe("Điều chỉnh kế hoạch học tập (nghỉ lễ, dạy bù, đổi phòng)");
    expect(classifyTitleByKeywords("Công văn V/v triển khai thực hiện Nghị quyết số 51-NQ/ĐU ngày 06/8/2026 của Ban chấp hành Đảng bộ Trường").topic).toBe("Sinh hoạt Đảng và phong trào");
    expect(classifyTitleByKeywords("Kế hoạch V/v kế hoạch lịch thi kết thúc học phần học kỳ 1").topic).toBe("Lịch thi và phân công coi thi");
  });
  it("received date comes only from 'VB ĐẾN', never from a deadline inside a subject", () => {
    const m = parseZaloMessage("1. Công văn số 2332 V/v góp ý … gửi về khoa trước 16h00 ngày 03/12/2026.\nlink https://drive.google.com/drive/folders/1usGfnqSMC8tY4USUb0Pia1tvElu1ekjm", "2026-12-06");
    expect(m.receivedDate).toBe("2026-12-06");
    expect(receivedDateFrom("VB ĐẾN 26.11.2026")).toBe("2026-11-26");
    expect(splitDocKind("Công văn V/v triển khai")).toEqual({ kind: "Công văn", rest: "V/v triển khai" });
    expect(splitDocKind("2241 P.pdf")).toEqual({ kind: null, rest: "2241 P.pdf" });
  });
  it("groups a document's 'kèm' files under it (one row per document)", () => {
    const d = (fileName: string, number: string | null, subject: string | null) => ({ fileName, number, subject });
    const g = groupWithAttachments([d("2210 - Kèm quy che.pdf", "2210", "Quyết định V/v Quy chế"), d("2210.pdf", "2210", "Quyết định V/v Quy chế"), d("2242.pdf", "2242", "Thông báo V/v lịch học"), d("x.pdf", null, null), d("y.pdf", null, null)]);
    expect(g.map((x) => [x.main.fileName, x.attachments.map((a) => a.fileName)])).toEqual([["2210.pdf", ["2210 - Kèm quy che.pdf"]], ["2242.pdf", []], ["x.pdf", []], ["y.pdf", []]]);
  });
});

describe("owner's taxonomy: keywords, specificity, custom groups", () => {
  it("the most specific keyword wins; tone marks and * wildcards are understood", () => {
    expect(classifyByKeywords(DEFAULT_TAXONOMY, "Thông báo nâng lương thường xuyên").topic).toBe("Chế độ nhân sự (lương, cử đi học, chức danh)");
    expect(classifyByKeywords(DEFAULT_TAXONOMY, "Kế hoạch thưởng cho bài báo quốc tế").topic).toBe("Thưởng công bố khoa học và sở hữu trí tuệ");
    expect(classifyByKeywords(DEFAULT_TAXONOMY, "Hướng dẫn KHOÁ LUẬN tốt nghiệp").topic).toBe("Thực tập và khóa luận tốt nghiệp");
    expect(normVi("Thuỷ  KHOÁ")).toBe(normVi("thủy khóa"));
  });
  it("a group the owner adds classifies with its own keywords; onlyGroup limits the search", () => {
    const t = DnuTaxonomy.parse({ groups: [...DEFAULT_TAXONOMY.groups, { id: "bo_mon", short: "Bộ môn", label: "Bộ môn SP Anh", topics: [{ id: "hop_bm", name: "Họp bộ môn", keywords: ["họp bộ môn", "biên bản*bộ môn"] }] }] });
    expect(classifyByKeywords(t, "Giấy mời họp bộ môn tháng 12")).toEqual({ group: "Bộ môn SP Anh", topic: "Họp bộ môn" });
    expect(classifyByKeywords(t, "Biên bản sinh hoạt bộ môn").topic).toBe("Họp bộ môn");
    expect(classifyByKeywords(t, "Lịch thi kết thúc học phần", "Bộ môn SP Anh").topic).toBeNull();
  });
  it("rejects duplicate group or topic names", () => {
    const g = DEFAULT_TAXONOMY.groups[0]!;
    expect(DnuTaxonomy.safeParse({ groups: [g, { ...g, id: "khac" }] }).success).toBe(false);
    expect(DnuTaxonomy.safeParse({ groups: [g, { id: "x", short: "X", label: "X", topics: [{ ...g.topics[0]!, id: "x1" }] }] }).success).toBe(false);
  });
});

describe("parseShortMessage: one file sent with a short Zalo message", () => {
  it("takes the number, the V/v subject and the stated deadline", async () => {
    const { parseShortMessage } = await import("./zaloMessage");
    expect(parseShortMessage("Kính gửi quý thầy cô văn bản số 2360 V/v khảo sát định mức lao động (gửi các Trường Đại học). Quý thầy cô thực hiện khảo sát đến ngày 11/12/2026 ạ!", "2026-12-09")).toEqual({
      number: "2360",
      subject: "V/v khảo sát định mức lao động (gửi các Trường Đại học)",
      deadline: { date: "2026-12-11", quote: "Quý thầy cô thực hiện khảo sát đến ngày 11/12/2026 ạ!" },
    });
    const m = parseShortMessage("Gửi thầy cô CV 1234/ĐHĐN-ĐT v/v nộp đề thi, hạn 05/01", "2026-12-09");
    expect(m).toMatchObject({ number: "1234/ĐHĐN-ĐT", subject: "V/v nộp đề thi", deadline: { date: "2027-01-05" } });
    expect(parseShortMessage("Thầy cô xem file đính kèm ạ", "2026-12-09")).toEqual({ number: null, subject: null, deadline: null });
  });
});
