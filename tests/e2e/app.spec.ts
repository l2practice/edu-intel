import { expect, type Page, test } from "@playwright/test";

const ROUTES: [string, string][] = [
  ["/", "Glance"], ["/dashboard", "Dashboard"], ["/tin-giao-duc", "Tin giáo dục"], ["/chinh-sach", "Chính sách quốc gia"],
  ["/dong-nai", "Đồng Nai"], ["/ma-tran", "Ma trận hiệu lực"], ["/thay-doi", "Thay đổi văn bản"], ["/cong-van-dnu", "Công văn DNU"],
  ["/dai-hoc", "Theo dõi đại học"], ["/doi-sanh", "Đối sánh CTĐT"], ["/tro-ly", "Trợ lý AI"], ["/viec-can-lam", "Việc cần làm"],
  ["/da-luu", "Đã lưu"], ["/thong-bao", "Thông báo"], ["/kho-luu-tru", "Kho lưu trữ"], ["/nguon", "Quản lý nguồn"],
  ["/suc-khoe-nguon", "Sức khỏe nguồn"], ["/nhat-ky", "Nhật ký"], ["/ai-han-muc", "AI & hạn mức"], ["/cai-dat", "Cài đặt"], ["/tong-hop", "Tổng hợp"], ["/ke-hoach", "Kế hoạch & định hướng"],
];

async function enterDemo(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "EduIntel chưa được cấu hình" })).toBeVisible();
  await page.getByRole("button", { name: "Mở chế độ DEMO" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Glance" })).toBeVisible();
}


async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "body must not scroll horizontally").toBeLessThanOrEqual(1);
}

test("unconfigured build shows setup checklist, not fake data", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Chế độ DEMO chạy hoàn toàn trên trình duyệt")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Glance" })).toHaveCount(0);
});

test("demo is explicitly labelled and Glance shows real captured data", async ({ page }) => {
  await enterDemo(page);
  await expect(page.getByText(/DEMO · dữ liệu mẫu|CHẾ ĐỘ DEMO/).locator("visible=true").first()).toBeVisible();
  // One-line sync indicator; full details live in its tooltip.
  await expect(page.getByText(/^Cập nhật: 29\/11\/2026 /).first()).toBeVisible();
  await page.evaluate(() => { history.pushState({}, "", "/chinh-sach"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByText("Công báo · Bộ GD&ĐT").first()).toBeVisible();
  await noHorizontalOverflow(page);
});

test("every page renders a title and sync metadata without horizontal overflow", async ({ page }) => {
  await enterDemo(page);
  for (const [path, title] of ROUTES) {
    await page.evaluate((p) => { history.pushState({}, "", p); dispatchEvent(new PopStateEvent("popstate")); }, path);
    await expect(page.getByRole("heading", { level: 1, name: title }), path).toBeVisible();
    await expect(page.getByText(/^Cập nhật: /).first(), `${path} sync line`).toBeVisible();
    await noHorizontalOverflow(page);
  }
});

test("legal detail shows evidence quote and verification; read state is explicit", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/kho-luu-tru?q=90/2026/TT-BGDĐT"); dispatchEvent(new PopStateEvent("popstate")); });
  await page.getByRole("button", { name: /Thông tư số 90\/2026\/TT-BGDĐT/ }).first().click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("“[Hiệu lực: 07/12/2026]”")).toBeVisible();
  await expect(dlg.getByText("Theo nguồn chính thức").first()).toBeVisible();
  await expect(dlg.getByText(/07\/12\/2026 \(Theo nguồn chính thức\)/)).toBeVisible();
  // Direct official download links (no hunting through the gazette page).
  const pdf = dlg.getByRole("link", { name: "Tải PDF" });
  await expect(pdf).toHaveAttribute("href", /^https:\/\/g7\.cdnchinhphu\.vn\/api\/download\/stream\?/);
  await expect(dlg.getByRole("button", { name: /AI tóm tắt PDF/ })).toBeVisible();
  await dlg.getByRole("button", { name: /Đóng chi tiết/ }).click();
});

test("matrix: calendar on desktop, agenda on mobile", async ({ page }, info) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/ma-tran"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("heading", { level: 1, name: "Ma trận hiệu lực" })).toBeVisible();
  if (info.project.name === "mobile-390") {
    await expect(page.getByRole("region", { name: "07/12/2026" })).toBeVisible();
  } else {
    await expect(page.getByRole("img", { name: /90\/2026\/TT-BGDĐT/ })).toBeVisible();
  }
  await noHorizontalOverflow(page);
});

test("mobile bottom navigation and touch targets", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-390", "mobile only");
  await enterDemo(page);
  const nav = page.getByRole("navigation", { name: "Điều hướng nhanh" });
  await expect(nav).toBeVisible();
  for (const name of ["Glance", "Tin", "Ma trận", "DNU", "Thêm"]) {
    const box = await nav.getByText(name, { exact: true }).locator("xpath=ancestor-or-self::*[self::a or self::button][1]").boundingBox();
    expect(box!.height, `${name} touch target`).toBeGreaterThanOrEqual(44);
  }
  await nav.getByRole("button", { name: "Thêm" }).click();
  await page.getByRole("dialog", { name: "Tất cả mục" }).getByRole("link", { name: "Hệ thống" }).click();
  await page.getByRole("navigation", { name: "Hệ thống" }).getByRole("link", { name: "Cài đặt" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Cài đặt" })).toBeVisible();
});

test("refresh and live-only actions are disabled in demo (no fake success)", async ({ page }) => {
  await enterDemo(page);
  await expect(page.getByRole("button", { name: "Làm mới dữ liệu" }).first()).toBeDisabled();
  await page.evaluate(() => { history.pushState({}, "", `${location.pathname.replace(/\/[^/]*$/, "")}/nguon`); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("heading", { level: 1, name: "Quản lý nguồn" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm nguồn" })).toBeDisabled();
});

test("AI page has an API key field; key is a password input", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/ai-han-muc"); dispatchEvent(new PopStateEvent("popstate")); });
  const key = page.getByLabel("API key Gemini (Google AI Studio)");
  await expect(key).toBeVisible();
  await expect(key).toHaveAttribute("type", "password");
});

test("universities page shows real captured notices", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/dai-hoc"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect.poll(() => page.locator("article").count()).toBeGreaterThan(10);
  await expect(page.getByText("Đang chạy").first()).toBeVisible();
});

test("settings shows the daily email preview", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/cai-dat"); dispatchEvent(new PopStateEvent("popstate")); });
  await page.getByRole("button", { name: "Xem trước bản tin hôm nay" }).click();
  await expect(page.getByText(/Tiêu đề:/)).toBeVisible();
  await expect(page.frameLocator('iframe[title="Xem trước email"]').getByText("Mốc trong 7 ngày tới")).toBeVisible();
});

test("news, policy and Đồng Nai are sub-tabs of one section; Đồng Nai shows local sources", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/tin-giao-duc"); dispatchEvent(new PopStateEvent("popstate")); });
  const tabs = page.getByRole("navigation", { name: "Tin & chính sách" });
  for (const t of ["Tin giáo dục", "Chính sách quốc gia", "Đồng Nai", "Thay đổi văn bản"]) await expect(tabs.getByRole("link", { name: t })).toBeVisible();
  await tabs.getByRole("link", { name: "Đồng Nai" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Đồng Nai" })).toBeVisible();
  await expect(page.getByText("Báo Đồng Nai", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Sở GD&ĐT Đồng Nai · Văn bản").first()).toBeVisible();
});

test("DNU: upload a PDF in DEMO, set a deadline → task, open the in-app viewer", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/cong-van-dnu"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByText(/tệp chỉ lưu trong bộ nhớ của tab/)).toBeVisible();
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  await page.locator("#file-input").setInputFiles({ name: "cv-123.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByText("Đã lưu", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Chi tiết" }).first().click();
  await page.getByLabel("Trích yếu").fill("Nộp đề cương chi tiết học phần");
  await page.getByLabel("Hạn thực hiện (tạo việc + nhắc)").fill("2026-12-10");
  await page.getByRole("button", { name: "Lưu thông tin" }).click();
  // Register-style table: the deadline sits in the Hạn column, the subject in Trích yếu.
  const row = page.getByRole("row").filter({ hasText: "Nộp đề cương chi tiết học phần" });
  await expect(row.getByRole("cell", { name: "10/12/2026" })).toBeVisible();
  await row.getByRole("button", { name: "Xem tệp" }).click();
  await expect(page.getByRole("dialog", { name: /Xem cv-123.pdf/ })).toBeVisible();
  await page.getByRole("button", { name: "Đóng trình xem" }).click();
  await page.evaluate(() => { history.pushState({}, "", "/viec-can-lam"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByText("Hạn công văn: Nộp đề cương chi tiết học phần")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Hoàn thành: Hạn công văn: Nộp đề cương chi tiết học phần" })).not.toBeChecked();
  // "Đã xong" next to the deadline closes the deadline task too, so it stops reminding.
  await page.evaluate(() => { history.pushState({}, "", "/cong-van-dnu"); dispatchEvent(new PopStateEvent("popstate")); });
  await page.getByRole("button", { name: "Đã xong: Nộp đề cương chi tiết học phần" }).click();
  await expect(page.getByRole("row").filter({ hasText: "Nộp đề cương chi tiết học phần" }).getByText("✓ Đã xong")).toBeVisible();
  await page.evaluate(() => { history.pushState({}, "", "/viec-can-lam"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("checkbox", { name: "Hoàn thành: Hạn công văn: Nộp đề cương chi tiết học phần" })).toBeChecked();
});

test("DNU: group tab shows a topic tree; owner adds a group and marks a document handled", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/cong-van-dnu"); dispatchEvent(new PopStateEvent("popstate")); });
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  await page.locator("#file-input").setInputFiles({ name: "cv-456.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByText("Đã lưu", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Chi tiết" }).first().click();
  await page.getByLabel("Trích yếu").fill("Rà soát đề cương chi tiết học phần năm 2026");
  await page.getByLabel("Nhóm", { exact: true }).selectOption({ label: "Đào tạo và Giảng dạy" });
  await page.getByRole("button", { name: "Lưu thông tin" }).click();
  await page.getByRole("tab", { name: /Đào tạo/ }).click();
  // Tree: the topic comes from the keywords ("đề cương"); branches fold.
  const branch = page.getByRole("button", { name: /^Rà soát đề cương chi tiết học phần \d+$/ });
  await expect(branch).toHaveAttribute("aria-expanded", "true");
  const row = page.getByRole("row").filter({ hasText: "Rà soát đề cương chi tiết học phần năm 2026" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Đánh dấu đã xử lý" }).click();
  await expect(row.getByRole("button", { name: "Bỏ đánh dấu đã xử lý" })).toBeVisible();
  await branch.click();
  await expect(row).toBeHidden();
  await page.getByRole("button", { name: "Bảng" }).click();
  await expect(row).toBeVisible();
  // Manage groups: add one; it becomes a tab.
  await page.getByRole("button", { name: "Quản lý nhóm" }).click();
  await page.getByRole("button", { name: "Thêm nhóm" }).click();
  await page.getByLabel("Tên tab").last().fill("Bộ môn");
  await page.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(page.getByText("Đã lưu.")).toBeVisible();
  await expect(page.getByRole("tab", { name: /Bộ môn/ })).toBeVisible();
});

test("dashboard lives under Hệ thống; demo shows many universities", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/dashboard"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("navigation", { name: "Hệ thống" }).getByRole("link", { name: "Dashboard" })).toBeVisible();
  await page.evaluate(() => { history.pushState({}, "", "/dai-hoc"); dispatchEvent(new PopStateEvent("popstate")); });
  for (const n of ["HUTECH", "ĐH Cần Thơ", "ĐH Sài Gòn"]) await expect(page.getByText(n, { exact: true }).first()).toBeVisible();
});

test("Tuyển sinh section has 4 sub-tabs with admissions news", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/tuyen-sinh/cu-nhan"); dispatchEvent(new PopStateEvent("popstate")); });
  const tabs = page.getByRole("navigation", { name: "Tuyển sinh" });
  for (const t of ["SP Anh & Ngôn ngữ Anh", "Cử nhân", "Thạc sĩ", "Tiến sĩ"]) await expect(tabs.getByRole("link", { name: t })).toBeVisible();
  await expect.poll(() => page.locator("article").count()).toBeGreaterThan(10);
  await tabs.getByRole("link", { name: "Thạc sĩ" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Tuyển sinh thạc sĩ" })).toBeVisible();
});

test("Glance: icon stats, AI briefing card, region cards and timeline", async ({ page }) => {
  await enterDemo(page);
  await expect(page.getByText("Mới từ lần xem trước").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bản tin AI" })).toBeVisible();
  for (const t of ["Quốc gia", "Đồng Nai", "Đại học / DNU"]) await expect(page.getByRole("region", { name: t })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mốc hiệu lực & hạn sắp tới" })).toBeVisible();
});

test("Glance keeps 'new since last visit' when switching tabs inside the app", async ({ page }) => {
  await enterDemo(page);
  const stat = page.locator("div.text-xs", { hasText: /^Mới từ lần xem trước$/ }).locator("xpath=following-sibling::div").first();
  const before = await stat.textContent();
  expect(Number(before)).toBeGreaterThan(0);
  await page.evaluate(() => { history.pushState({}, "", "/tuyen-sinh/cu-nhan"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("heading", { level: 1, name: "Tuyển sinh cử nhân" })).toBeVisible();
  await page.evaluate(() => { history.pushState({}, "", "/"); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(stat).toHaveText(before!);
});

test("opening an item marks it read everywhere (unread dot disappears on other tabs too)", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/kho-luu-tru?q=90/2026/TT-BGDĐT"); dispatchEvent(new PopStateEvent("popstate")); });
  const card = page.locator("article", { has: page.getByRole("button", { name: /Thông tư số 90\/2026\/TT-BGDĐT/ }) }).first();
  await expect(card.getByRole("img", { name: "Chưa đọc" })).toBeVisible();
  await card.getByRole("button", { name: /Thông tư số 90\/2026\/TT-BGDĐT/ }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Đánh dấu chưa đọc" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: /Đóng chi tiết/ }).click();
  await expect(card.getByRole("img", { name: "Chưa đọc" })).toHaveCount(0);
  // Same item on another tab shows as read.
  await page.evaluate(() => { history.pushState({}, "", "/chinh-sach"); dispatchEvent(new PopStateEvent("popstate")); });
  const again = page.locator("article", { has: page.getByRole("button", { name: /Thông tư số 90\/2026\/TT-BGDĐT/ }) }).first();
  await expect(again).toBeVisible();
  await expect(again.getByRole("img", { name: "Chưa đọc" })).toHaveCount(0);
});

test("sources and source health: search without accents and sort A→Z / Z→A", async ({ page }) => {
  await enterDemo(page);
  for (const path of ["nguon", "suc-khoe-nguon"]) {
    await page.evaluate((p) => { history.pushState({}, "", `${location.pathname.replace(/\/[^/]*$/, "")}/${p}`); dispatchEvent(new PopStateEvent("popstate")); }, path);
    const search = page.getByRole("searchbox", { name: "Tìm nguồn" });
    await expect(search).toBeVisible();
    await search.fill("tuoi tre");
    await expect(page.getByText(/\d+\/\d+ nguồn/)).toBeVisible();
    const names = path === "nguon" ? page.locator("article h2") : page.locator("tbody tr td:first-child > div.font-medium");
    await expect(names.first()).toContainText("Tuổi Trẻ");
    await search.fill("");
    await page.getByRole("combobox", { name: "Sắp xếp nguồn" }).selectOption("name");
    const az = await names.allTextContents();
    expect(az).toEqual([...az].sort((a, b) => a.localeCompare(b, "vi")));
    await page.getByRole("combobox", { name: "Sắp xếp nguồn" }).selectOption("name_desc");
    const za = await names.allTextContents();
    expect(za).toEqual([...az].reverse());
  }
});

test("Tổng hợp counts the demo data; Telegram card explains setup instead of a fake connect", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", `${location.pathname.replace(/\/[^/]*$/, "")}/tong-hop`); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("heading", { level: 1, name: "Tổng hợp" })).toBeVisible();
  await expect(page.getByText("Tin & văn bản thu thập").first()).toBeVisible();
  await page.getByRole("button", { name: "Năm học" }).click();
  await expect(page.getByText(/^Năm học \d{4}-\d{4}$/)).toBeVisible();
  await page.evaluate(() => { history.pushState({}, "", `${location.pathname.replace(/\/[^/]*$/, "")}/cai-dat`); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("heading", { name: "Nhắc hạn qua Telegram" })).toBeVisible();
  await expect(page.getByText("TELEGRAM_BOT_TOKEN")).toBeVisible();
  await expect(page.getByRole("button", { name: "Kết nối Telegram" })).toHaveCount(0);
});

test("Trợ lý: records questions are answered without AI; open questions say AI is off in demo", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", `${location.pathname.replace(/\/[^/]*$/, "")}/tro-ly`); dispatchEvent(new PopStateEvent("popstate")); });
  await page.getByRole("button", { name: "Công văn nào chưa xử lý?" }).click();
  await expect(page.getByText("Từ dữ liệu đã lưu — không dùng AI")).toBeVisible();
  await page.getByLabel("Câu hỏi").fill("Chuẩn đầu ra ngoại ngữ cho sinh viên sư phạm là gì?");
  await page.getByLabel("Câu hỏi").press("Enter");
  await expect(page.getByText(/Chỉ trả kết quả tìm kiếm/)).toBeVisible();
  await expect(page.getByText("❓", { exact: false })).toHaveCount(2);
});

test("Kế hoạch: 7-day plan renders; a goal can be added and shows what was found for it", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", `${location.pathname.replace(/\/[^/]*$/, "")}/ke-hoach`); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("heading", { name: "Kế hoạch 7 ngày tới" })).toBeVisible();
  await expect(page.getByText(/· hôm nay/)).toBeVisible();
  await page.getByRole("button", { name: "Thêm mục tiêu" }).click();
  await page.getByLabel("Mục tiêu", { exact: true }).fill("Theo dõi tuyển sinh thạc sĩ ngôn ngữ Anh");
  await page.getByLabel(/Từ khoá/).fill("tuyển sinh, thạc sĩ");
  await page.getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByText("Theo dõi tuyển sinh thạc sĩ ngôn ngữ Anh")).toBeVisible();
  await expect(page.getByText("Tin & văn bản liên quan")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tạo định hướng tháng" })).toBeVisible();
});

test("Tổng hợp: weekly AI digest card explains itself and offers to generate", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", `${location.pathname.replace(/\/[^/]*$/, "")}/tong-hop`); dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByRole("heading", { name: "Bản tin tuần (AI chấm điểm)" })).toBeVisible();
  await expect(page.getByText("Chưa có bản tin cho tuần này")).toBeVisible();
  await expect(page.getByRole("button", { name: "Tạo bản tin tuần này" })).toBeVisible();
});

test("DNU sổ công văn: field search in the URL, 3 states, nhật ký xử lý, CSV register", async ({ page }) => {
  await enterDemo(page);
  await page.evaluate(() => { history.pushState({}, "", "/cong-van-dnu"); dispatchEvent(new PopStateEvent("popstate")); });
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  await page.locator("#file-input").setInputFiles([{ name: "cv-a.pdf", mimeType: "application/pdf", buffer: pdf }, { name: "cv-b.pdf", mimeType: "application/pdf", buffer: Buffer.concat([pdf, Buffer.from("b")]) }]);
  await expect(page.getByText("Đã lưu", { exact: true })).toHaveCount(2);
  const fill = async (file: string, subject: string, number: string, deadline: string) => {
    await page.getByRole("row").filter({ hasText: file }).getByRole("button", { name: "Chi tiết" }).click();
    await page.getByLabel("Trích yếu").fill(subject);
    await page.getByLabel("Số ký hiệu").fill(number);
    await page.getByLabel("Hạn thực hiện (tạo việc + nhắc)").fill(deadline);
    await page.getByRole("button", { name: "Lưu thông tin" }).click();
    await page.getByRole("button", { name: "Thu gọn chi tiết" }).click();
  };
  await fill("cv-a.pdf", "Công văn V/v rà soát đề cương học phần", "2311/ĐHĐN", "2026-11-20");
  await fill("cv-b.pdf", "Thông báo tuyển sinh thạc sĩ", "45/TB", "2026-12-20");

  // Accent-insensitive search, then the advanced panel; filters live in the URL.
  await page.getByPlaceholder(/Tìm trích yếu/).fill("de cuong");
  await expect(page.getByRole("row").filter({ hasText: "rà soát đề cương" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "tuyển sinh thạc sĩ" })).toHaveCount(0);
  await page.getByPlaceholder(/Tìm trích yếu/).fill("");
  await page.getByRole("button", { name: /Tìm nâng cao/ }).click();
  await page.getByRole("search").getByLabel("Hạn xử lý").selectOption("overdue");
  await expect(page).toHaveURL(/han=overdue/);
  const overdue = page.getByRole("row").filter({ hasText: "rà soát đề cương" });
  await expect(overdue).toBeVisible();
  await expect(overdue.getByText(/quá hạn \d+ ngày/)).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "tuyển sinh thạc sĩ" })).toHaveCount(0);
  await page.getByRole("search").getByRole("button", { name: "Xoá bộ lọc" }).click();

  // "Chỉ lưu tham khảo" on the other one; nhật ký on the first.
  const b = page.getByRole("row").filter({ hasText: "tuyển sinh thạc sĩ" });
  await b.getByRole("button", { name: "Chi tiết" }).click();
  await page.getByLabel("Trạng thái xử lý").selectOption("reference");
  await expect(b.getByText("Chỉ lưu")).toBeVisible();
  await page.getByRole("button", { name: "Thu gọn chi tiết" }).click();
  await overdue.getByRole("button", { name: "Chi tiết" }).click();
  await page.getByLabel("Ghi chép xử lý").fill("Đã nộp đề cương cho Phòng Đào tạo");
  await page.getByRole("button", { name: "Ghi", exact: true }).click();
  await expect(page.getByRole("region", { name: "Nhật ký xử lý" }).getByText("Đã nộp đề cương cho Phòng Đào tạo")).toBeVisible();

  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Xuất sổ" }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^so-cong-van-den-.*\.csv$/);
  const csv = (await (await import("node:fs/promises")).readFile((await file.path())!, "utf8"));
  expect(csv).toContain("2311/ĐHĐN");
  expect(csv).toContain("Chỉ lưu tham khảo");
  expect(csv).toContain("Đã nộp đề cương cho Phòng Đào tạo");
});
