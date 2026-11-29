import { expect, type Page, test } from "@playwright/test";

const ROUTES: [string, string][] = [
  ["/", "Glance"], ["/dashboard", "Dashboard"], ["/tin-giao-duc", "Tin giáo dục"], ["/chinh-sach", "Chính sách quốc gia"],
  ["/dong-nai", "Đồng Nai"], ["/ma-tran", "Ma trận hiệu lực"], ["/thay-doi", "Thay đổi văn bản"], ["/cong-van-dnu", "Công văn DNU"],
  ["/dai-hoc", "Theo dõi đại học"], ["/doi-sanh", "Đối sánh CTĐT"], ["/tro-ly", "Trợ lý AI"], ["/viec-can-lam", "Việc cần làm"],
  ["/da-luu", "Đã lưu"], ["/thong-bao", "Thông báo"], ["/kho-luu-tru", "Kho lưu trữ"], ["/nguon", "Quản lý nguồn"],
  ["/suc-khoe-nguon", "Sức khỏe nguồn"], ["/nhat-ky", "Nhật ký"], ["/ai-han-muc", "AI & hạn mức"], ["/cai-dat", "Cài đặt"],
];

async function enterDemo(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "EduIntel chưa được cấu hình" })).toBeVisible();
  await page.getByRole("button", { name: "Mở chế độ DEMO" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Glance" })).toBeVisible();
}

/** Below lg the full sync metadata is behind a disclosure; open it when present. */
async function openSync(page: Page) {
  const t = page.getByText("Chi tiết đồng bộ").first();
  if (await t.isVisible()) await t.click();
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
  await openSync(page);
  await expect(page.getByText("Cập nhật thành công gần nhất").locator("visible=true").first()).toBeVisible();
  await expect(page.getByText(/29\/11\/2026 12:00:00 \(UTC\+7\)/).locator("visible=true").first()).toBeVisible();
  await page.getByRole("tab", { name: "30 ngày" }).click();
  await expect(page.getByRole("button", { name: /Thông tư số 90\/2026\/TT-BGDĐT/ }).first()).toBeVisible();
  await noHorizontalOverflow(page);
});

test("every page renders a title and sync metadata without horizontal overflow", async ({ page }) => {
  await enterDemo(page);
  for (const [path, title] of ROUTES) {
    await page.evaluate((p) => { history.pushState({}, "", p); dispatchEvent(new PopStateEvent("popstate")); }, path);
    await expect(page.getByRole("heading", { level: 1, name: title }), path).toBeVisible();
    await openSync(page);
    await expect(page.getByText(/Cập nhật thành công gần nhất|Tải thành công trên thiết bị này/).locator("visible=true").first(), `${path} sync metadata`).toBeVisible();
    await noHorizontalOverflow(page);
  }
});

test("legal detail shows evidence quote and verification; read state is explicit", async ({ page }) => {
  await enterDemo(page);
  await page.getByRole("tab", { name: "30 ngày" }).click();
  await page.getByRole("button", { name: /Thông tư số 90\/2026\/TT-BGDĐT/ }).first().click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("“[Hiệu lực: 07/12/2026]”")).toBeVisible();
  await expect(dlg.getByText("Theo nguồn chính thức").first()).toBeVisible();
  await expect(dlg.getByText(/07\/12\/2026 \(Theo nguồn chính thức\)/)).toBeVisible();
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
  await page.getByRole("dialog", { name: "Tất cả mục" }).getByRole("link", { name: "Cài đặt" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Cài đặt" })).toBeVisible();
});

test("refresh and live-only actions are disabled in demo (no fake success)", async ({ page }) => {
  await enterDemo(page);
  await openSync(page);
  await expect(page.getByRole("button", { name: "Làm mới dữ liệu" }).locator("visible=true").first()).toBeDisabled();
});
