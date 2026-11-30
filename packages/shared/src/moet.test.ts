import { describe, expect, it } from "vitest";
import { parseHtmlList } from "./adapters/htmlList";
import { SEED_SOURCES } from "./sources";

// Anchors exactly as served by moet.gov.vn (captured from the owner's Mac, 30/11/2026).
const HTML = `
<a href="/chuyen-de-giao-duc-va-dao-tao" title="Chuyên đề giáo dục và đào tạo">Chuyên đề giáo dục và đào tạo</a>
<a href="/tin-tuc/huong-dan-trien-khai-chuong-trinh-suc-khoe-hoc-duong-gop-y-bo-chi-so-cham-soc-mat-hoc-duong.html" title="x">Hướng dẫn triển khai Chương trình Sức khoẻ học đường</a>
<a href="/tin-tuc/tin-tong-hop2/khai-mac-hoi-thi-giao-vien-day-gioi-mon-gdqpan-toan-quoc-nam-2026.html" title="x">Khai mạc Hội thi Giáo viên dạy giỏi môn Giáo dục Quốc phòng và An ninh năm 2026</a>
<a href="/tin-tuc/gan-130.000-nha-giao-tham-du-hoi-thi-chuyen-mon-nghiep-vu-giao-duc-phong-chong-ma-tuy-nam-2026.html" title="x">Gần 130.000 nhà giáo tham dự hội thi chuyên môn, nghiệp vụ giáo dục phòng, chống ma tuý năm 2026</a>
<a href="/chuyen-de-giao-duc-va-dao-tao/to-chuc-can-bo-quan-ly-giao-duc?categoryId=15165278" title="x">Nhà giáo và cán bộ quản lý giáo dục</a>
<a href="/api/Content/Decl/click?id=68f1a868ef835c5ff1030444&amp;index=2&amp;site=2007219" class="title-cate">Cục Khoa học, Công nghệ và Thông tin</a>`;

describe("moet.gov.vn sources", () => {
  const src = (id: string) => SEED_SOURCES.find((s) => s.id === id)!;
  it("homepage pattern keeps articles (incl. dotted slugs) and drops menus/banners", () => {
    const s = src("moet_tin");
    const out = parseHtmlList(HTML, s.url, s.allowedHosts, s.listConfig!);
    expect(out.map((o) => o.link)).toEqual([
      "https://moet.gov.vn/tin-tuc/huong-dan-trien-khai-chuong-trinh-suc-khoe-hoc-duong-gop-y-bo-chi-so-cham-soc-mat-hoc-duong.html",
      "https://moet.gov.vn/tin-tuc/tin-tong-hop2/khai-mac-hoi-thi-giao-vien-day-gioi-mon-gdqpan-toan-quoc-nam-2026.html",
      "https://moet.gov.vn/tin-tuc/gan-130.000-nha-giao-tham-du-hoi-thi-chuyen-mon-nghiep-vu-giao-duc-phong-chong-ma-tuy-nam-2026.html",
    ]);
  });
  it("topic pages accept article links, not the category link itself", () => {
    const s = src("moet_nhagiao");
    const out = parseHtmlList(HTML, s.url, s.allowedHosts, s.listConfig!);
    expect(out).toHaveLength(3);
    expect(out.every((o) => o.link.endsWith(".html"))).toBe(true);
  });
});
