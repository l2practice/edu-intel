import { describe, expect, it } from "vitest";
import { readAdminDoc } from "./adminDoc";
import { schoolYearOf, schoolYearsUntil } from "./schoolYear";

// What Google Drive OCR returns for a typical DNU notice: header columns glued into lines.
const NOTICE = `UBND TỈNH ĐỒNG NAI CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
TRƯỜNG ĐẠI HỌC ĐỒNG NAI Độc lập - Tự do - Hạnh phúc
Số: 2242 /TB-ĐHĐN Đồng Nai, ngày 05 tháng 12 năm 2026
THÔNG BÁO
Về việc thay đổi lịch học của các lớp
hình thức đào tạo thường xuyên
Căn cứ Kế hoạch đào tạo năm học 2026-2027;
Các khoa gửi danh sách về Phòng Đào tạo trước 16h00 ngày 12/12/2026 để tổng hợp.
Giảng viên hoàn thành nhập điểm chậm nhất ngày 05 tháng 01 năm 2027.`;
const FOOTER = `Trân trọng./.
Nơi nhận: KT. HIỆU TRƯỞNG
- Như trên; PHÓ HIỆU TRƯỞNG
- Lưu: VT, ĐT.
(đã ký)
TS. Nguyễn Văn Bình`;

describe("readAdminDoc: thể thức NĐ 30 from OCR text", () => {
  it("reads issuer, number, date, type, subject, signer and deadlines", () => {
    const r = readAdminDoc(NOTICE, FOOTER);
    expect(r.agencies).toEqual(["UBND TỈNH ĐỒNG NAI", "TRƯỜNG ĐẠI HỌC ĐỒNG NAI"]);
    expect(r.number).toBe("2242/TB-ĐHĐN");
    expect(r.issuedDate).toBe("2026-12-05");
    expect(r.kind).toBe("Thông báo");
    expect(r.subject).toBe("Về việc thay đổi lịch học của các lớp hình thức đào tạo thường xuyên");
    expect(r.signatory).toBe("TS. Nguyễn Văn Bình (Phó hiệu trưởng)");
    expect(r.deadlines.map((d) => d.date)).toEqual(["2026-12-12", "2027-01-05"]);
    expect(r.deadlines[0]!.quote).toMatch(/trước 16h00 ngày 12\/12\/2026/);
  });
  it("a công văn with V/v and no type line; a deadline without year rolls into next year", () => {
    const r = readAdminDoc("TRƯỜNG ĐẠI HỌC ĐỒNG NAI\nPHÒNG TỔ CHỨC - HÀNH CHÍNH\nSố: 512/ĐHĐN-TCHC\nV/v kê khai tài sản\nĐồng Nai, ngày 20 tháng 12 năm 2026\nKính gửi: Các đơn vị\nĐề nghị nộp bản kê khai trước ngày 10/01.", "HIỆU TRƯỞNG\n\nPGS.TS. Trần Thị Hoa");
    expect(r).toMatchObject({ number: "512/ĐHĐN-TCHC", issuedDate: "2026-12-20", kind: "Công văn", subject: "V/v kê khai tài sản", signatory: "PGS.TS. Trần Thị Hoa (Hiệu trưởng)" });
    expect(r.issuer).toBe("TRƯỜNG ĐẠI HỌC ĐỒNG NAI – PHÒNG TỔ CHỨC - HÀNH CHÍNH");
    expect(r.deadlines.map((d) => d.date)).toEqual(["2027-01-10"]);
  });
  it("returns nulls on text that is not an administrative document", () => {
    const r = readAdminDoc("Lorem ipsum dolor sit amet, consectetur adipiscing elit.");
    expect(r).toMatchObject({ number: null, issuedDate: null, kind: null, signatory: null, deadlines: [] });
  });
});

describe("năm học", () => {
  it("starts in August", () => {
    expect(schoolYearOf("2026-11-26")).toBe("2026-2027");
    expect(schoolYearOf("2027-07-31")).toBe("2026-2027");
    expect(schoolYearOf("2027-08-01")).toBe("2027-2028");
    expect(schoolYearsUntil("2027-09-02", 2025)).toEqual(["2027-2028", "2026-2027", "2025-2026"]);
  });
});
