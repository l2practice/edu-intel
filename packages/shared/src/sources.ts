import type { Source } from "./schemas";

/**
 * Seed registry of CANDIDATE sources. Every seed starts as "candidate"; the collector flips a
 * source to "verified" only after a successful live fetch + parse with ≥1 item, and to
 * "failing"/"blocked" on errors. See docs/SOURCES.md for the live probe log (2026-11-29).
 * University entries are candidates only: names/URLs/programs must be verified by the owner.
 */
const robots = { checkedAt: null, allowed: null, note: null };

type Seed = Omit<Source, "v" | "verification" | "robotsCheck" | "notes" | "relevanceFilter" | "programs" | "enabled" | "runner" | "listConfig"> &
  Partial<Pick<Source, "notes" | "relevanceFilter" | "programs" | "robotsCheck" | "enabled" | "runner" | "listConfig">>;

const seed = (s: Seed): Source => ({
  v: 1,
  verification: "candidate",
  robotsCheck: robots,
  notes: null,
  relevanceFilter: true,
  programs: [],
  enabled: true,
  runner: "worker",
  listConfig: null,
  ...s,
});

export const SEED_SOURCES: Source[] = [
  // ── Official national ──
  seed({
    id: "congbao_bgddt",
    name: "Công báo Chính phủ — văn bản Bộ GD&ĐT",
    url: "https://congbao.chinhphu.vn/van-ban-dang-cong-bao/bo-giao-duc-va-dao-tao-c4.htm",
    homepage: "https://congbao.chinhphu.vn/",
    trustTier: "official_gov",
    type: "legal_gazette",
    region: "national",
    adapter: "congbao_list",
    cadenceMinutes: 120,
    allowedHosts: ["congbao.chinhphu.vn"],
    relevanceFilter: false,
    notes: "home.rss trả 0 mục (29/11/2026) → dùng trang danh sách HTML. robots.txt: Allow /.",
  }),
  seed({
    id: "congbao_chinhphu",
    name: "Công báo Chính phủ — văn bản Chính phủ",
    url: "https://congbao.chinhphu.vn/van-ban-dang-cong-bao/chinh-phu-c1.htm",
    homepage: "https://congbao.chinhphu.vn/",
    trustTier: "official_gov",
    type: "legal_gazette",
    region: "national",
    adapter: "congbao_list",
    cadenceMinutes: 120,
    allowedHosts: ["congbao.chinhphu.vn"],
    notes: "Lọc theo từ khoá giáo dục.",
  }),
  seed({
    id: "congbao_bnv",
    name: "Công báo Chính phủ — văn bản Bộ Nội vụ",
    url: "https://congbao.chinhphu.vn/van-ban-dang-cong-bao/bo-noi-vu-c5.htm",
    homepage: "https://congbao.chinhphu.vn/",
    trustTier: "official_gov",
    type: "legal_gazette",
    region: "national",
    adapter: "congbao_list",
    cadenceMinutes: 240,
    allowedHosts: ["congbao.chinhphu.vn"],
    notes: "Lọc theo từ khoá viên chức/giảng viên.",
  }),
  seed({ id: "vanban_chinhphu", name: "Hệ thống văn bản Chính phủ", url: "https://vanban.chinhphu.vn/", homepage: "https://vanban.chinhphu.vn/", trustTier: "official_gov", type: "legal_gazette", region: "national", adapter: "html_list", cadenceMinutes: 120, allowedHosts: ["vanban.chinhphu.vn"], notes: "HTTP 200 (29/11/2026); chưa viết adapter." }),
  seed({ id: "vbpl", name: "Cơ sở dữ liệu quốc gia về VBPL (vbpl.vn)", url: "https://vbpl.vn/", homepage: "https://vbpl.vn/", trustTier: "official_gov", type: "legal_gazette", region: "national", adapter: "manual", cadenceMinutes: 1440, allowedHosts: ["vbpl.vn"], notes: "HTTP 403 với bot (29/11/2026). Không vượt chặn; dùng nhập URL thủ công." }),
  seed({ id: "moet", name: "Bộ Giáo dục và Đào tạo (moet.gov.vn)", url: "https://moet.gov.vn/", homepage: "https://moet.gov.vn/", trustTier: "official_gov", type: "ministry", region: "national", adapter: "html_list", cadenceMinutes: 120, allowedHosts: ["moet.gov.vn"], notes: "Hết thời gian kết nối từ máy chủ thử (29/11/2026)." }),
  seed({ id: "quochoi", name: "Quốc hội (quochoi.vn)", url: "https://quochoi.vn/", homepage: "https://quochoi.vn/", trustTier: "official_gov", type: "legal_gazette", region: "national", adapter: "html_list", cadenceMinutes: 360, allowedHosts: ["quochoi.vn"], notes: "Trang chủ trả 177 byte (có thể chuyển hướng bằng JS); cần kiểm tra." }),
  // ── Đồng Nai ──
  seed({ id: "dongnai_gov", name: "Cổng TTĐT tỉnh Đồng Nai", url: "https://dongnai.gov.vn/", homepage: "https://dongnai.gov.vn/", trustTier: "official_gov", type: "province", region: "dong_nai", adapter: "html_list", cadenceMinutes: 240, allowedHosts: ["dongnai.gov.vn"], notes: "Hết thời gian kết nối (29/11/2026). Sở GDĐT/Sở Nội vụ/HĐND: cần xác minh URL." }),
  seed({ id: "baodongnai", name: "Báo Đồng Nai", url: "https://baodongnai.com.vn/", homepage: "https://baodongnai.com.vn/", trustTier: "press", type: "news", region: "dong_nai", adapter: "html_list", cadenceMinutes: 120, allowedHosts: ["baodongnai.com.vn"], notes: "HTTP 200; cần tìm RSS chuyên mục giáo dục." }),
  // ── Press RSS ──
  seed({ id: "tuoitre_giaoduc", name: "Tuổi Trẻ — Giáo dục (RSS)", url: "https://tuoitre.vn/rss/giao-duc.rss", homepage: "https://tuoitre.vn/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["tuoitre.vn"], notes: "pubDate dạng 11/29/2026 8:30:00 AM, giờ VN không kèm múi giờ." }),
  seed({ id: "thanhnien_giaoduc", name: "Thanh Niên — Giáo dục (RSS)", url: "https://thanhnien.vn/rss/giao-duc.rss", homepage: "https://thanhnien.vn/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["thanhnien.vn"], notes: "Tiêu đề mã hoá entity hai lần; năm 2 chữ số." }),
  seed({ id: "gdtd_home", name: "Giáo dục & Thời đại (RSS trang chủ)", url: "https://giaoducthoidai.vn/rss/home.rss", homepage: "https://giaoducthoidai.vn/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["giaoducthoidai.vn"], notes: "Luôn gzip; feed trang chủ — cần tìm feed chuyên mục." }),
  seed({ id: "vnexpress_giaoduc", name: "VnExpress — Giáo dục (RSS)", url: "https://vnexpress.net/rss/giao-duc.rss", homepage: "https://vnexpress.net/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["vnexpress.net"], enabled: false, notes: "HTTP 404 với User-Agent của bot (29/11/2026). Tắt cho tới khi chủ sở hữu xác minh URL/điều khoản." }),
  // ── Universities ──
  // Probed live 29/11/2026. Adapters: RSS where the site has one, otherwise html_list with a
  // per-site link pattern. Names/programs still need owner verification; nothing private is read.
  ...(
    [
      // id, name, list URL, region, adapter, listConfig, enabled, note
      ["dnu", "Trường Đại học Đồng Nai — Tin tức", "https://dnpu.edu.vn/tin-tuc", "dong_nai", "html_list", { linkPattern: "^[a-z0-9-]+$", itemMarker: 'class="news-box' }, true, "Trang tin chung."],
      ["dnu_nn", "Trường ĐH Đồng Nai — Tin Khoa Ngoại ngữ (tin-tuc-nn)", "https://dnpu.edu.vn/tin-tuc-nn", "dong_nai", "html_list", { linkPattern: "^[a-z0-9-]+$", itemMarker: 'class="news-box' }, true, "Giả định “nn” = Khoa Ngoại ngữ — cần xác minh."],
      ["hcmue", "Trường ĐH Sư phạm TP.HCM", "https://hcmue.edu.vn/vi/", "south", "html_list", { linkPattern: "^/vi/(tin-tuc-su-kien|van-ban)/.+/\\d+-" }, true, "Trang chủ: tin tức + văn bản; không có ngày trên danh sách."],
      ["sgu", "Trường Đại học Sài Gòn (RSS)", "https://www.sgu.edu.vn/feed/", "south", "rss", null, true, "RSS WordPress."],
      ["ou", "Trường Đại học Mở TP.HCM (RSS)", "https://ou.edu.vn/feed/", "south", "rss", null, true, "RSS WordPress."],
      ["tdmu", "Trường Đại học Thủ Dầu Một", "https://tdmu.edu.vn/", "south", "html_list", { linkPattern: "^/(tin-tuc|thong-bao)/[^/]+/[^/]+$" }, true, "Tin tức + thông báo trên trang chủ."],
      ["lhu", "Trường Đại học Lạc Hồng", "https://lhu.edu.vn/", "dong_nai", "html_list", { linkPattern: "^/\\d+/\\d+/.+\\.html$" }, true, null],
      ["ctu", "Trường Đại học Cần Thơ", "https://www.ctu.edu.vn/", "mekong", "html_list", { linkPattern: "^/tin-tuc-su-kien/[a-z0-9-]+" }, true, null],
      ["dthu", "Trường Đại học Đồng Tháp", "https://dthu.edu.vn/News.aspx?idmn=1", "mekong", "html_list", { linkPattern: "eView\\.aspx\\?idp=\\d+", itemMarker: "probootstrap-animate fixsize" }, true, null],
      ["agu", "Trường ĐH An Giang, ĐHQG-HCM", "https://www.agu.edu.vn/vi/tin-tuc-su-kien/tin-moi-nhat", "mekong", "html_list", { linkPattern: "/vi/chi-tiet-thong-tin/[a-z0-9-]+" }, true, "Trang “Tin mới nhất”."],
      ["tvu", "Trường Đại học Trà Vinh", "https://www.tvu.edu.vn/", "mekong", "html_list", { linkPattern: "^/tin/[a-z0-9-]+" }, true, null],
      ["kgu", "Trường Đại học Kiên Giang", "https://vnkgu.edu.vn/trang-chu.html", "mekong", "html_list", { linkPattern: "-\\d{6,}\\.html$" }, true, null],
      ["blu", "Trường Đại học Bạc Liêu", "https://blu.edu.vn/", "mekong", "html_list", { linkPattern: "^https://blu\\.edu\\.vn/[a-z0-9-]+-\\d{3,}$" }, true, null],
      ["ussh", "Trường ĐH KHXH&NV, ĐHQG-HCM", "https://hcmussh.edu.vn/", "south", "html_list", null, false, "Trang dựng bằng JavaScript (không có tin trong HTML) — cần bộ thu thập có trình duyệt hoặc API riêng."],
    ] as const
  ).map(([id, name, url, region, adapter, listConfig, enabled, note]) =>
    seed({
      id: `uni_${id}`,
      name,
      url,
      homepage: new URL(url).origin + "/",
      trustTier: "official_university",
      type: "university",
      region,
      adapter,
      listConfig: listConfig ? { linkPattern: listConfig.linkPattern, itemMarker: "itemMarker" in listConfig ? listConfig.itemMarker : null } : null,
      cadenceMinutes: 720,
      allowedHosts: [new URL(url).hostname.replace(/^www\./, "")],
      enabled,
      relevanceFilter: false,
      programs: ["english_teacher_education", "english_language"],
      notes: note,
    }),
  ),
];
