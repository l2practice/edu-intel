# Prompt: thiết kế lại giao diện EduIntel (to, rõ, nút nổi bật)

Dán nguyên văn phần dưới cho AI lập trình (Claude Code, Cursor…) đang mở repo `l2practice/edu-intel`.

---

Bạn là UI engineer. Hãy **thiết kế lại phần trình bày** của web app EduIntel trong repo này cho **to hơn, rõ hơn, nút bấm nổi bật hơn**. Người dùng chính là một giảng viên đại học, dùng chủ yếu trên MacBook (Edge), đôi khi trên điện thoại. Giao diện tiếng Việt.

## Phạm vi — CHỈ phần trình bày
- Được sửa: `apps/web/src/index.css` (design tokens, `@theme`), `apps/web/src/components/ui.tsx` (Button, Badge, Card, DocumentCard, PageHeader, SyncLine, SubTabs…), `apps/web/src/components/Shell.tsx` (sidebar, thanh trên, thanh dưới trên mobile), `apps/web/src/components/ItemDetail.tsx`, `apps/web/src/components/GlanceAnalysis.tsx`, và className trong `apps/web/src/pages/*.tsx`.
- **Không** đổi logic, API, tên route, dữ liệu, query key, nội dung chữ (trừ khi để rút gọn nhãn nút), không thêm thư viện UI mới (đang dùng React + Tailwind v4 + lucide-react). Không động vào `apps/worker`, `packages/shared`.
- Giữ nguyên các nguyên tắc trung thực: nhãn trạng thái (Đang có hiệu lực / Sắp có hiệu lực / Dự thảo…), dòng “Cập nhật: …”, nhãn DEMO, chú thích “AI: …”.

## Mục tiêu cụ thể
1. **Chữ to và dễ đọc**: cỡ chữ nền 16px (hiện nhiều chỗ 12–14px); tiêu đề trang 28–32px; tiêu đề mục 18–20px; chữ phụ tối thiểu 13px; line-height 1.5; độ tương phản đạt WCAG AA (≥ 4.5:1 cho chữ thường) ở cả sáng và tối.
2. **Nút nổi bật**:
   - Phân cấp rõ: *Primary* (nền màu thương hiệu đậm, chữ trắng, bóng nhẹ) cho hành động chính mỗi khung (vd. “Phân tích ngay”, “AI tóm tắt PDF”, “Xem PDF”, “Lưu”); *Secondary* (viền rõ 1.5px, nền trắng); *Ghost* chỉ cho hành động phụ.
   - Chiều cao tối thiểu 44px, padding ngang ≥ 16px, icon 18–20px cạnh chữ, bo góc 10–12px; trạng thái hover / active / focus-visible (vòng focus 3px) / disabled rõ ràng; trạng thái đang chạy có spinner.
   - Nhóm nút hành động trong khung Chi tiết (Xem PDF / Tải PDF / Tải DOCX / AI tóm tắt PDF / Phân tích ngay) thành một thanh hành động cố định ở đầu khung, nút chính đứng đầu.
3. **Thẻ tin (DocumentCard)**: tiêu đề 17–18px đậm; khoảng cách giữa các thẻ 12–16px; badge nguồn/trạng thái cỡ 13px, dễ phân biệt màu; dòng TL;DR của AI nổi hơn đoạn trích; thẻ đang chọn có viền/nền rõ.
4. **Khung Chi tiết & At a Glance**: TL;DR trong hộp nổi bật; tiêu đề từng trường rõ ràng (18px, có đường kẻ hoặc icon nhỏ); gạch đầu dòng thoáng; bảng/timeline/checklist dễ đọc; nút “trích” dễ thấy hơn (dạng chip nhỏ).
5. **Glance (trang đầu)**: các ô số liệu to (số 32–40px), Bản tin AI đọc như một bản tin (chữ 16–17px, đánh số hoặc chấm rõ, liên kết nguồn tách dòng), khối “Mốc hiệu lực & hạn sắp tới” nổi bật mục gần nhất.
6. **Điều hướng**: sidebar mục 16px, icon 22px, mục đang chọn có nền tương phản rõ; tab con (SubTabs) to hơn (cao 44px, gạch chân dày 3px); ô tìm kiếm cao 44–48px.
7. **Khoảng trắng & bố cục**: lưới thoáng hơn (gap 16–24px), card bo 14–16px, bóng rất nhẹ; tránh chữ dính sát mép.

## Ràng buộc kỹ thuật
- Dùng và mở rộng **design tokens** sẵn có trong `index.css` (`--c-navy`, `--c-blue`, `--c-bg`, `--c-card`, `--c-text`, `--c-muted`, `--c-border`, các màu trạng thái…) và lớp Tailwind tương ứng (`text-navy`, `bg-brand`, `border-line`…). Không hard-code màu rải rác; nếu cần màu mới, thêm token cho cả chế độ sáng và tối (`[data-theme="dark"]` và `prefers-color-scheme`).
- Responsive 3 mốc: **1440 px**, **768 px**, **390 px**; không cuộn ngang ở bất kỳ mốc nào; vùng bấm ≥ 44×44 px trên mobile.
- Giữ `aria-*`, nhãn, thứ tự focus; không chỉ dùng màu để truyền đạt trạng thái.
- Thay đổi theo từng bước nhỏ, ưu tiên sửa component dùng chung trước (Button, Card, Badge, DocumentCard, PageHeader) để hiệu ứng lan ra toàn app.

## Kiểm tra trước khi xong
```bash
npm install
npm run typecheck
npm test
npm run build && npx playwright test --trace off     # 1440 / 768 / 390, đang có 46 test
npm run dev:web   # mở http://localhost:5173 → “Xem bản DEMO” để xem trực quan
```
- Chụp màn hình trước/sau ở 1440 và 390 px cho: Glance, Tin & chính sách (có mở khung Chi tiết), Tuyển sinh, Hệ thống → AI & hạn mức.
- Nếu test Playwright hỏng vì đổi chữ/cấu trúc, sửa **selector** của test cho đúng giao diện mới — không xoá hay bỏ qua test.
- Tạo branch riêng, commit theo từng nhóm thay đổi, mở Pull Request kèm ảnh trước/sau.
