import { describe, expect, it } from "vitest";
import { answerData, bm25, dataAnswerTelegram, parseQuestion, qaTokens } from "./qa";
import type { PrivateDocument, Task } from "./schemas";

const TODAY = "2026-12-31"; // Thursday
const doc = (id: string, over: Partial<PrivateDocument>) =>
  ({ id, number: null, subject: null, fileName: `${id}.pdf`, issuer: null, unit: null, category: null, topic: null, textRead: null, extraction: null, receivedDate: "2026-12-29", createdAt: "2026-12-29T03:00:00Z", deadline: null, done: false, archived: false, driveUrl: `https://drive.example/${id}`, classification: "internal", ...over }) as PrivateDocument;
const task = (id: string, dueDate: string, title: string, status: Task["status"] = "todo"): Task => ({ v: 1, id, uid: "u", title, notes: null, dueDate, priority: "high", status, snoozedUntil: null, evidenceItemIds: [], origin: "owner", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" });

const docs = [
  doc("a", { number: "123/TB-ĐHĐN", subject: "Về việc tổ chức thi kết thúc học phần học kỳ I", issuer: "Phòng Đào tạo", deadline: "2027-01-05", extraction: { summary: ["Các khoa nộp đề thi trước 05/01."] } as never }),
  doc("b", { number: "45/KH-ĐHĐN", subject: "Kế hoạch tự đánh giá chương trình đào tạo", issuer: "Phòng Khảo thí và ĐBCL", receivedDate: "2026-11-20", done: true }),
  doc("c", { number: "7/CV-ĐHĐN", subject: "Đề thi tuyển sinh", issuer: "Ban Giám hiệu", classification: "confidential", deadline: "2027-01-02" }),
  doc("d", { number: "9/TB-ĐHĐN", subject: "Thông báo nghỉ Tết Dương lịch", issuer: "Phòng Hành chính", receivedDate: "2026-12-30" }),
];
const tasks = [task("task_doc_a", "2027-01-05", "Hạn công văn: tổ chức thi"), task("task_doc_c", "2027-01-02", "Hạn công văn: Đề thi tuyển sinh"), task("t1", "2026-12-30", "Nộp minh chứng kiểm định"), task("t2", "2027-03-01", "Viết bài báo"), task("t3", "2026-12-31", "Họp tổ", "done")];

describe("Hỏi đáp: understanding the question", () => {
  it("time words, intents and document numbers", () => {
    expect(parseQuestion("Tuần này có hạn gì?", TODAY)).toMatchObject({ intent: "deadlines", range: { from: "2026-12-28", to: "2027-01-03", label: "tuần này" }, terms: [] });
    expect(parseQuestion("tuần sau phải nộp gì", TODAY).range).toMatchObject({ from: "2027-01-04" });
    expect(parseQuestion("Tháng 11 phòng Đào tạo gửi công văn gì?", TODAY)).toMatchObject({ intent: "docs", range: { from: "2026-11-01", to: "2026-11-30" } });
    expect(parseQuestion("Công văn 123/TB-ĐHĐN về gì?", TODAY)).toMatchObject({ intent: "lookup", number: "123/TB-ĐHĐN" });
    expect(parseQuestion("hạn 5/1 là gì", TODAY)).toMatchObject({ number: null, range: { from: "2026-01-05" } });
    expect(parseQuestion("còn công văn nào chưa xử lý không", TODAY).intent).toBe("open_docs");
    expect(parseQuestion("Thông tư 20 quy định gì về chuẩn giảng viên?", TODAY)).toMatchObject({ wantsExplanation: true });
    expect(parseQuestion("chuẩn đầu ra tiếng Anh", TODAY).intent).toBe("free");
  });
  it("search matches without accents and as phrases", () => {
    expect(qaTokens("Đào tạo")).toEqual(["dao", "tao", "dao_tao"]);
    const hits = bm25(docs, (d) => `${d.subject} ${d.issuer}`, "dao tao", 5).map((h) => h.doc.id);
    expect(hits[0]).toBe("b"); // "chương trình đào tạo" + nothing else matches the phrase
  });
});

describe("Hỏi đáp: answers from stored records", () => {
  const run = (q: string) => answerData(parseQuestion(q, TODAY), { today: TODAY, docs, tasks })!;
  it("deadlines this week come from open tasks, linked to their document", () => {
    const a = run("Tuần này có hạn gì?");
    expect(a.rows.map((r) => r.id)).toEqual(["t1", "task_doc_c"]); // overdue t1 included; 05/01 is next week
    expect(run("Ngày mai có hạn gì").rows).toEqual([]);
    const all = run("còn hạn nào không");
    expect(all.rows.map((r) => r.id)).toEqual(["t1", "task_doc_c", "task_doc_a"]); // overdue + 14 days, done/far excluded
    expect(all.rows[2]).toMatchObject({ number: "123/TB-ĐHĐN", url: "https://drive.example/a" });
  });
  it("documents by month and issuer, by number, unprocessed, count", () => {
    expect(run("Tháng 11 phòng Khảo thí gửi công văn gì?").rows.map((r) => r.id)).toEqual(["b"]);
    expect(run("CV 123/TB-ĐHĐN nói về việc gì").rows.map((r) => r.id)).toEqual(["a"]);
    expect(run("số 9 là công văn gì").rows.map((r) => r.id)).toEqual(["d"]);
    expect(run("công văn nào chưa xử lý").rows.map((r) => r.id).sort()).toEqual(["a", "c", "d"]);
    expect(run("tháng này nhận bao nhiêu công văn").heading).toBe("Số công văn tháng này: 3");
  });
  it("Telegram text never names a Mật document and shows the summary of a looked-up one", () => {
    const t = dataAnswerTelegram(run("còn hạn nào không"), TODAY, "https://x.example/app/");
    expect(t).toContain("trễ 1 ngày");
    expect(t).toContain("🔒 Công văn Mật — hạn 02/01");
    expect(t).not.toContain("Đề thi tuyển sinh");
    expect(dataAnswerTelegram(run("CV 123/TB-ĐHĐN về gì"), TODAY, null)).toContain("– Các khoa nộp đề thi trước 05/01.");
    expect(dataAnswerTelegram(run("công văn số 999 về gì"), TODAY, null)).toContain("Không tìm thấy công văn số 999");
  });
});
