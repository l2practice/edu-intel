# EduIntel

Ứng dụng PWA riêng tư (một chủ sở hữu) theo dõi chính sách và tin tức giáo dục Việt Nam: văn bản Công báo, ma trận hiệu lực, nhắc hạn, tin giáo dục, công văn DNU (lưu trên Google Drive riêng), việc cần làm, và phân tích AI có trích dẫn.

> **Trạng thái:** MVP chạy được cục bộ, **chưa triển khai**. Đã thu thập thật từ Công báo (Bộ GD&ĐT), Tuổi Trẻ, Thanh Niên. Firestore, Gemini và Google Drive đã được lập trình và kiểm thử với dữ liệu giả lập, nhưng **chưa chạy với tài khoản thật** vì chưa có khoá. Xem [`docs/STATUS.md`](docs/STATUS.md).

## Cấu trúc

```
edu-intel/
├─ apps/web          React + Vite + Tailwind (PWA, Cloudflare Pages)
├─ apps/worker       Cloudflare Worker: API, cron, Firestore REST, Gemini, Drive
├─ packages/shared   Schema (Zod), thời gian UTC+7, parser RSS/Công báo, nhắc hạn, kiểm tra trích dẫn AI
├─ collectors/python Bộ thu thập tuỳ chọn (GitHub Actions / máy Mac)
├─ firebase          Firestore rules + indexes
├─ tests             Fixture thu thật ngày 29/11/2026 + Playwright
└─ docs              Kiến trúc, mô hình đe doạ, ngân sách miễn phí, nguồn, triển khai
```

## Chạy thử nhanh (không cần khoá nào)

```bash
git clone https://github.com/l2practice/edu-intel && cd edu-intel
npm install
npm run dev:web          # mở http://localhost:5173 → “Mở chế độ DEMO”
```

Chế độ **DEMO** chạy chính mã API của Worker ngay trong trình duyệt, trên dữ liệu thu thật ngày 29/11/2026. Không kết nối mạng, không lưu, AI tắt. Giao diện luôn hiện nhãn DEMO.

Thu thập thật từ nguồn (cần mạng):

```bash
npm run ingest:live                          # Công báo, Tuổi Trẻ, Thanh Niên, GD&TĐ, VnExpress
npm run ingest:live -- congbao_bgddt         # một nguồn
```

Worker cục bộ (bộ nhớ trong, bỏ qua đăng nhập chỉ khi chạy localhost):

```bash
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
npm run dev:worker
```

## Kiểm thử

```bash
npm run typecheck        # TypeScript strict cho shared, worker, web
npm test                 # 83 test Vitest (đơn vị + tích hợp)
npm run build && npx playwright test --trace off   # 1440 / 768 / 390 px
python3 -I collectors/python/test_collector.py
```

## Tính năng mới

- **Bản tin email mỗi sáng** (~06:30): văn bản có/hết hiệu lực trong ngày, tin mới, thông báo các trường, mốc 7 ngày tới. Gửi bằng Google Apps Script qua Gmail của bạn; xem `collectors/apps-script/` và trang **Cài đặt**.
- **Nhập API key Gemini** ngay trên trang **AI & hạn mức**.
- **Tải PDF/DOCX trực tiếp** từ Công báo và nút **AI tóm tắt PDF**.
- **Theo dõi 13 trường** (Đồng Nai, TP.HCM, ĐBSCL) qua RSS hoặc trang tin.

## Nguyên tắc chính

- **Không phát sinh chi phí:** không bật billing, không có phương án trả phí dự phòng; AI mặc định tắt, tự dừng ở 80% hạn mức.
- **Trung thực về trạng thái:** “không có tin mới” khác “lỗi”; mỗi trang ghi thời điểm cập nhật thành công, lần thử gần nhất, lượt kế tiếp.
- **Ngày pháp lý có bằng chứng:** ngày hiệu lực lấy đúng nhãn `[Hiệu lực: …]` trên Công báo, kèm trích dẫn. Không suy ra từ ngày ban hành. Ngày do AI đề xuất cần bạn xác nhận trước khi nhắc hạn.
- **Riêng tư:** tài liệu *Mật* không bao giờ gửi tới AI đám mây; *Nội bộ* chỉ khi bạn cho phép từng tệp. Bản gốc lưu trong thư mục riêng trên Drive (quyền `drive.file`), không tạo liên kết chia sẻ.
- **Bảo mật:** mọi API kiểm tra Firebase ID token và đúng UID chủ sở hữu; chống SSRF; khoá bí mật chỉ nằm trong Worker secrets.

## Triển khai

Làm theo [`docs/DEPLOY.md`](docs/DEPLOY.md): Firebase (Spark) → service account chỉ có quyền Firestore → Worker + secrets → Cloudflare Pages → (tuỳ chọn) Gemini, Google Drive, bộ thu thập Python. **Chưa triển khai gì; cần chủ sở hữu đồng ý.**

Tài liệu khác: [Kiến trúc](docs/ARCHITECTURE.md) · [Mô hình đe doạ](docs/THREAT_MODEL.md) · [Ngân sách gói miễn phí](docs/FREE_TIER_BUDGET.md) · [Ma trận nguồn](docs/SOURCES.md) · [Mô hình dữ liệu](docs/DATA_MODEL.md)
