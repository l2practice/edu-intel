import { describe, expect, it } from "vitest";
import { docQueryFrom, docQueryInto, docRegisterCsv, docState, docTimeliness, docTone, EMPTY_DOC_QUERY, matchesDocQuery } from "./docRegister";
import type { PrivateDocument } from "./schemas";
import { buildStats, periodOf } from "./stats";

const doc = (id: string, over: Partial<PrivateDocument> = {}): PrivateDocument => ({
  v: 1, id, uid: "u", driveFileId: "f", fileName: `${id}.pdf`, mimeType: "application/pdf", sizeBytes: 1, sha256: "a".repeat(64), classification: "internal", cloudAiAuthorized: false, category: "Đào tạo và Giảng dạy", topic: null, done: false, reference: false, doneAt: null, log: [], receivedDate: "2026-12-01", schoolYear: "2026-2027", textRead: null, year: null, unit: null, issuer: "Phòng Đào tạo", number: "2311/ĐHĐN-ĐT", signatory: "Nguyễn Văn A", issuedDate: "2026-11-28", subject: "Công văn V/v rà soát đề cương chi tiết học phần", deadline: null, notes: null, extraction: null, uploadState: "stored", ocrState: "not_needed", archived: false, source: "upload", driveUrl: null, sourceFileId: null, sharedBy: null, aiRequested: false, createdAt: "2026-12-01T02:00:00Z", updatedAt: "2026-12-01T02:00:00Z", ...over,
}) as PrivateDocument;
const TODAY = "2026-12-10";

describe("Sổ công văn", () => {
  it("state, timeliness and row tone", () => {
    expect(docState(doc("a"))).toBe("open");
    expect(docState(doc("a", { reference: true }))).toBe("reference");
    expect(docTimeliness(doc("a", { done: true, deadline: "2026-12-05", doneAt: "2026-12-05T17:30:00Z" }))).toEqual({ onTime: false, lateDays: 1 }); // 00:30 on 06/12 VN
    expect(docTimeliness(doc("a", { done: true, deadline: "2026-12-05", doneAt: "2026-12-04T02:00:00Z" }))).toEqual({ onTime: true, lateDays: 0 });
    expect(docTone(doc("a", { deadline: "2026-12-09" }), TODAY)).toBe("overdue");
    expect(docTone(doc("a", { deadline: "2026-12-13" }), TODAY)).toBe("soon");
    expect(docTone(doc("a", { deadline: "2026-12-09", reference: true }), TODAY)).toBe("closed");
  });
  it("field search: accent-insensitive words, number, kind, date range, state and deadline filters; URL round trip", () => {
    const q = (x: Partial<typeof EMPTY_DOC_QUERY>) => ({ ...EMPTY_DOC_QUERY, ...x });
    const d = doc("a", { deadline: "2026-12-08" });
    expect(matchesDocQuery(d, q({ text: "de cuong ra soat" }), TODAY)).toBe(true);
    expect(matchesDocQuery(d, q({ text: "tuyển sinh" }), TODAY)).toBe(false);
    expect(matchesDocQuery(d, q({ number: "2311" }), TODAY)).toBe(true);
    expect(matchesDocQuery(d, q({ kind: "Công văn" }), TODAY)).toBe(true);
    expect(matchesDocQuery(d, q({ kind: "Quyết định" }), TODAY)).toBe(false);
    expect(matchesDocQuery(d, q({ issuer: "dao tao", signatory: "nguyen van" }), TODAY)).toBe(true);
    expect(matchesDocQuery(d, q({ from: "2026-12-02" }), TODAY)).toBe(false);
    expect(matchesDocQuery(d, q({ dateField: "issued", from: "2026-11-01", to: "2026-11-30" }), TODAY)).toBe(true);
    expect(matchesDocQuery(d, q({ due: "overdue" }), TODAY)).toBe(true);
    expect(matchesDocQuery({ ...d, done: true }, q({ due: "overdue" }), TODAY)).toBe(false);
    expect(matchesDocQuery(d, q({ state: "reference" }), TODAY)).toBe(false);
    expect(matchesDocQuery(doc("b", { log: [{ id: "l", at: "2026-12-02T00:00:00Z", text: "Đã nộp bản mềm", url: null }] }), q({ text: "nop ban mem" }), TODAY)).toBe(true);
    const sp = docQueryInto(new URLSearchParams("nam=2026-2027"), q({ text: "đề cương", due: "overdue" }));
    expect(sp.toString()).toBe("nam=2026-2027&q=%C4%91%E1%BB%81+c%C6%B0%C6%A1ng&han=overdue");
    expect(docQueryFrom(sp)).toEqual(q({ text: "đề cương", due: "overdue" }));
  });
  it("CSV register: BOM, numbered oldest first, quoted cells, progress", () => {
    const csv = docRegisterCsv([doc("b", { receivedDate: "2026-12-03", subject: 'V/v "A", B', done: true, deadline: "2026-12-05", doneAt: "2026-12-07T02:00:00Z" }), doc("a")]);
    const lines = csv.slice(1).trim().split("\r\n");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(lines[0]).toMatch(/^STT,Ngày đến,Số ký hiệu,Loại/);
    expect(lines[1]).toMatch(/^1,01\/12\/2026,2311\/ĐHĐN-ĐT,Công văn,/);
    expect(lines[2]).toContain('"V/v ""A"", B"');
    expect(lines[2]).toContain("Đã xử lý,07/12/2026,Trễ 2 ngày");
  });
  it("stats: handled in the period by the day marked, on-time rate", () => {
    const handled = [
      doc("x", { done: true, deadline: "2026-12-05", doneAt: "2026-12-04T02:00:00Z" }),
      doc("y", { done: true, deadline: "2026-12-05", doneAt: "2026-12-08T02:00:00Z", receivedDate: "2026-10-01" }),
      doc("z", { done: true, deadline: null, doneAt: "2026-12-08T02:00:00Z" }),
    ];
    const s = buildStats({ today: TODAY, period: periodOf(TODAY, "month"), docs: [], handled, tasks: [], items: [], events: [], sourceName: (i) => i });
    expect(s.handling).toEqual({ handled: 3, onTime: 1, late: 1, avgLateDays: 3, onTimeRate: 50 });
  });
});
