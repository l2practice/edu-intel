import type { Source } from "./schemas";

/**
 * Seed registry of CANDIDATE sources. Every seed starts as "candidate"; the collector flips a
 * source to "verified" only after a successful live fetch + parse with ≥1 item, and to
 * "failing"/"blocked" on errors. See docs/SOURCES.md for the live probe log (2026-11-29).
 * University entries are candidates only: names/URLs/programs must be verified by the owner.
 */
const robots = { checkedAt: null, allowed: null, note: null };

type Seed = Omit<Source, "v" | "verification" | "robotsCheck" | "notes" | "relevanceFilter" | "programs" | "enabled" | "runner" | "listConfig" | "defaultTopics"> &
  Partial<Pick<Source, "notes" | "relevanceFilter" | "programs" | "robotsCheck" | "enabled" | "runner" | "listConfig" | "defaultTopics">>;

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
  defaultTopics: [],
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
  seed({ id: "moet", name: "Bộ Giáo dục và Đào tạo (moet.gov.vn) — mục cũ", url: "https://moet.gov.vn/", homepage: "https://moet.gov.vn/", trustTier: "official_gov", type: "ministry", region: "national", adapter: "html_list", cadenceMinutes: 120, allowedHosts: ["moet.gov.vn"], enabled: false, notes: "Thay bằng moet_tin / moet_nhagiao / moet_chatluong (30/11/2026)." }),
  // Bộ GD&ĐT: link shapes read from the owner's Mac (30/11/2026) — moet.gov.vn resets TLS from
  // foreign data centres, so these may need the Mac collector (runner "collector") if Cloudflare is refused too.
  seed({ id: "moet_tin", name: "Bộ GD&ĐT — Tin tức (trang chủ)", url: "https://moet.gov.vn/", homepage: "https://moet.gov.vn/", trustTier: "official_gov", type: "ministry", region: "national", adapter: "html_list", listConfig: { linkPattern: "^/tin-tuc/(?:[a-z0-9-]+/)?[a-z0-9.-]+\\.html$", itemMarker: null }, cadenceMinutes: 180, allowedHosts: ["moet.gov.vn"], relevanceFilter: false, notes: "Tin trên trang chủ Bộ." }),
  seed({ id: "moet_nhagiao", name: "Bộ GD&ĐT — Nhà giáo và cán bộ quản lý giáo dục", url: "https://moet.gov.vn/chuyen-de-giao-duc-va-dao-tao/to-chuc-can-bo-quan-ly-giao-duc?categoryId=15165278", homepage: "https://moet.gov.vn/gioi-thieu/co-cau-to-chuc/co-quan-bo/cuc-nha-giao-va-can-bo-quan-ly-giao-duc", trustTier: "official_gov", type: "ministry", region: "national", adapter: "html_list", listConfig: { linkPattern: "^/(?:tin-tuc|chuyen-de-giao-duc-va-dao-tao)/[^?#]+\\.html$", itemMarker: null }, cadenceMinutes: 360, allowedHosts: ["moet.gov.vn"], relevanceFilter: false, notes: "Chuyên đề của Cục Nhà giáo và CBQLGD (trang Cục chỉ là trang giới thiệu)." }),
  seed({ id: "moet_chatluong", name: "Bộ GD&ĐT — Quản lý chất lượng giáo dục", url: "https://moet.gov.vn/chuyen-de-giao-duc-va-dao-tao/quan-ly-chat-luong-giao-duc?categoryId=15165277", homepage: "https://moet.gov.vn/", trustTier: "official_gov", type: "ministry", region: "national", adapter: "html_list", listConfig: { linkPattern: "^/(?:tin-tuc|chuyen-de-giao-duc-va-dao-tao)/[^?#]+\\.html$", itemMarker: null }, cadenceMinutes: 360, allowedHosts: ["moet.gov.vn"], relevanceFilter: false, notes: "Kiểm định, chất lượng giáo dục." }),
  seed({ id: "quochoi", name: "Quốc hội (quochoi.vn)", url: "https://quochoi.vn/", homepage: "https://quochoi.vn/", trustTier: "official_gov", type: "legal_gazette", region: "national", adapter: "html_list", cadenceMinutes: 360, allowedHosts: ["quochoi.vn"], notes: "Trang chủ trả 177 byte (có thể chuyển hướng bằng JS); cần kiểm tra." }),
  // ── Đồng Nai ──
  seed({ id: "dongnai_gov", name: "Cổng TTĐT tỉnh Đồng Nai", url: "https://dongnai.gov.vn/", homepage: "https://dongnai.gov.vn/", trustTier: "official_gov", type: "province", region: "dong_nai", adapter: "html_list", cadenceMinutes: 240, allowedHosts: ["dongnai.gov.vn"], notes: "Hết thời gian kết nối (29/11/2026). Sở GDĐT/Sở Nội vụ/HĐND: cần xác minh URL." }),
  seed({ id: "baodongnai_giaoduc", name: "Báo Đồng Nai — Giáo dục (RSS)", url: "https://baodongnai.com.vn/rss/news/giao-duc.rss", homepage: "https://baodongnai.com.vn/", trustTier: "press", type: "news", region: "dong_nai", adapter: "rss", cadenceMinutes: 120, allowedHosts: ["baodongnai.com.vn"], relevanceFilter: false, notes: "Chuyên mục Giáo dục, 15 mục (29/11/2026)." }),
  seed({ id: "dongnai_sgddt_tin", name: "Sở GD&ĐT Đồng Nai — Tin tức sự kiện", url: "https://sgddt.dongnai.gov.vn/", homepage: "https://sgddt.dongnai.gov.vn/", trustTier: "official_gov", type: "province", region: "dong_nai", adapter: "html_list", listConfig: { linkPattern: "^/tin-tuc-su-kien/[a-z0-9-]+", itemMarker: null }, cadenceMinutes: 180, allowedHosts: ["sgddt.dongnai.gov.vn"], relevanceFilter: false, notes: "Trang danh sách dùng JavaScript → đọc liên kết trên trang chủ. RSS của Sở chỉ gộp tin các khối trường." }),
  seed({ id: "dongnai_sgddt_vb", name: "Sở GD&ĐT Đồng Nai — Hệ thống văn bản", url: "https://sgddt.dongnai.gov.vn/", homepage: "https://sgddt.dongnai.gov.vn/", trustTier: "official_gov", type: "province", region: "dong_nai", adapter: "html_list", listConfig: { linkPattern: "^/he-thong-van-ban/[a-z0-9-]+", itemMarker: null }, cadenceMinutes: 180, allowedHosts: ["sgddt.dongnai.gov.vn"], relevanceFilter: false, notes: "Công văn/văn bản của Sở trên trang chủ." }),
  // ── Press RSS ──
  seed({ id: "tuoitre_giaoduc", name: "Tuổi Trẻ — Giáo dục (RSS)", url: "https://tuoitre.vn/rss/giao-duc.rss", homepage: "https://tuoitre.vn/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["tuoitre.vn"], notes: "pubDate dạng 11/29/2026 8:30:00 AM, giờ VN không kèm múi giờ." }),
  seed({ id: "thanhnien_giaoduc", name: "Thanh Niên — Giáo dục (RSS)", url: "https://thanhnien.vn/rss/giao-duc.rss", homepage: "https://thanhnien.vn/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["thanhnien.vn"], notes: "Tiêu đề mã hoá entity hai lần; năm 2 chữ số." }),
  seed({ defaultTopics: ["adm"], id: "thanhnien_tuyensinh", name: "Thanh Niên — Tuyển sinh (RSS)", url: "https://thanhnien.vn/rss/giao-duc/tuyen-sinh.rss", homepage: "https://thanhnien.vn/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 120, allowedHosts: ["thanhnien.vn"], notes: "50 mục (29/11/2026). Dùng cho tab Tuyển sinh." }),
  seed({ id: "vietnamnet_giaoduc", name: "VietNamNet — Giáo dục (RSS)", url: "https://vietnamnet.vn/rss/giao-duc.rss", homepage: "https://vietnamnet.vn/giao-duc", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["vietnamnet.vn"], notes: "Theo yêu cầu của chủ sở hữu (29/11/2026)." }),
  seed({ defaultTopics: ["adm"], id: "vietnamnet_tuyensinh", name: "VietNamNet — Tuyển sinh", url: "https://vietnamnet.vn/giao-duc/tuyen-sinh", homepage: "https://vietnamnet.vn/giao-duc/tuyen-sinh", trustTier: "press", type: "news", region: "national", adapter: "html_list", listConfig: { linkPattern: "^/[a-z0-9-]+-\\d{6,}\\.html$", itemMarker: null }, cadenceMinutes: 120, allowedHosts: ["vietnamnet.vn"], relevanceFilter: false, notes: "Trang chuyên mục (không có RSS riêng)." }),
  seed({ id: "h24_giaoduc", name: "24h — Giáo dục (RSS)", url: "https://cdn.24h.com.vn/upload/rss/giaoduc.rss", homepage: "https://www.24h.com.vn/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 120, allowedHosts: ["24h.com.vn"], notes: "RSS trên cdn.24h.com.vn (www trả 403)." }),
  seed({ defaultTopics: ["adm"], id: "h24_tuyensinh", name: "24h — Tuyển sinh ĐH, CĐ", url: "https://www.24h.com.vn/tuyen-sinh-dh-cd-c365.html", homepage: "https://www.24h.com.vn/", trustTier: "press", type: "news", region: "national", adapter: "html_list", listConfig: { linkPattern: "^https://www\\.24h\\.com\\.vn/(giao-duc|tin-tuc-giao-duc)/[a-z0-9-]+-c\\d+a\\d+\\.html$", itemMarker: null }, cadenceMinutes: 180, allowedHosts: ["24h.com.vn"], relevanceFilter: true, notes: "Trang chuyên mục; có lẫn tin quảng cáo nên giữ bộ lọc liên quan." }),
  seed({ defaultTopics: ["adm"], id: "moet_tuyensinh", name: "Bộ GD&ĐT — Cổng tuyển sinh", url: "https://tuyensinh.moet.gov.vn/ts/", homepage: "https://tuyensinh.moet.gov.vn/ts/", trustTier: "official_gov", type: "ministry", region: "national", adapter: "html_list", listConfig: { linkPattern: "^/ts/(van-ban|tin-tuc)/[^?#]+", itemMarker: null }, cadenceMinutes: 360, allowedHosts: ["tuyensinh.moet.gov.vn"], relevanceFilter: false, notes: "Văn bản + tin tức tuyển sinh chính thức." }),
  seed({ id: "gdtd_home", name: "Giáo dục & Thời đại (RSS trang chủ)", url: "https://giaoducthoidai.vn/rss/home.rss", homepage: "https://giaoducthoidai.vn/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["giaoducthoidai.vn"], notes: "Luôn gzip; feed trang chủ — cần tìm feed chuyên mục." }),
  seed({ id: "vnexpress_giaoduc", name: "VnExpress — Giáo dục (RSS)", url: "https://vnexpress.net/rss/giao-duc.rss", homepage: "https://vnexpress.net/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 60, allowedHosts: ["vnexpress.net"], enabled: false, notes: "HTTP 404 với User-Agent của bot (29/11/2026). Tắt cho tới khi chủ sở hữu xác minh URL/điều khoản." }),
  // ── More press RSS (probed 30/11/2026; gzip; 15–100 items each) ──
  ...(
    [
      // id, name, RSS url, host, defaultTopics
      ["dantri_giaoduc", "Dân trí — Giáo dục (RSS)", "https://dantri.com.vn/rss/giao-duc.rss", "dantri.com.vn", []],
      ["nld_giaoduc", "Người Lao Động — Giáo dục (RSS)", "https://tuoitre.vn/nld/rss/giao-duc-khoa-hoc.rss", "tuoitre.vn", []],
      ["nld_tuyensinh", "Người Lao Động — Tuyển sinh (RSS)", "https://tuoitre.vn/nld/rss/giao-duc-khoa-hoc/tuyen-sinh.rss", "tuoitre.vn", ["adm"]],
      ["sggp_giaoduc", "Sài Gòn Giải Phóng — Giáo dục (RSS)", "https://www.sggp.org.vn/rss/giaoduc-74.rss", "sggp.org.vn", []],
      ["baochinhphu_giaoduc", "Báo Điện tử Chính phủ — Giáo dục (RSS)", "https://baochinhphu.vn/giao-duc.rss", "baochinhphu.vn", []],
      ["tienphong_giaoduc", "Tiền Phong — Giáo dục (RSS)", "https://tienphong.vn/rss/giao-duc-71.rss", "tienphong.vn", []],
      ["nhandan_giaoduc", "Nhân Dân — Giáo dục (RSS)", "https://nhandan.vn/rss/giaoduc.rss", "nhandan.vn", []],
      ["vietnamplus_giaoduc", "VietnamPlus — Giáo dục (RSS)", "https://www.vietnamplus.vn/rss/xahoi/giaoduc-150.rss", "vietnamplus.vn", []],
      ["giaoducvn_home", "Tạp chí Giáo dục Việt Nam (RSS)", "https://giaoduc.net.vn/rss/home.rss", "giaoduc.net.vn", []],
      ["vtv_giaoduc", "VTV — Giáo dục (RSS)", "https://vtv.vn/rss/giao-duc.rss", "vtv.vn", []],
      ["vtv_tuyensinh", "VTV — Tuyển sinh (RSS)", "https://vtv.vn/rss/giao-duc/tuyen-sinh.rss", "vtv.vn", ["adm"]],
      ["znews_giaoduc", "Znews — Giáo dục (RSS)", "https://znews.vn/rss/giao-duc.rss", "znews.vn", []],
      ["thanhnien_duhoc", "Thanh Niên — Du học (RSS)", "https://thanhnien.vn/rss/giao-duc/du-hoc.rss", "thanhnien.vn", []],
      ["tuoitre_tuyensinh", "Tuổi Trẻ — Tuyển sinh (RSS)", "https://tuoitre.vn/rss/tuyen-sinh.rss", "tuoitre.vn", ["adm"]],
    ] as const
  ).map(([id, name, url, host, topics]) =>
    // Znews items link to *.zingnews.vn; NLD now redirects to tuoitre.vn/nld/.
    seed({ id, name, url, homepage: new URL(url).origin + "/", trustTier: "press", type: "news", region: "national", adapter: "rss", cadenceMinutes: 120, allowedHosts: host === "znews.vn" ? [host, "zingnews.vn"] : [host], defaultTopics: [...topics], notes: "Thêm 30/11/2026 theo yêu cầu chủ sở hữu; bộ lọc liên quan giáo dục bật." }),
  ),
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
      ["hutech", "Trường ĐH Công nghệ TP.HCM (HUTECH)", "https://www.hutech.edu.vn/", "south", "html_list", { linkPattern: "^https://www\\.hutech\\.edu\\.vn/(homepage|tuyensinh)/[a-z0-9-]+/\\d+-" }, true, null],
      ["dntu", "Trường ĐH Công nghệ Đồng Nai (DNTU)", "https://dntu.edu.vn/", "dong_nai", "html_list", { linkPattern: "^https://dntu\\.edu\\.vn/(tin-tuc|thong-bao|su-kien|thong-tin-tuyen-sinh-dai-hoc)/[a-z0-9-]+" }, true, null],
      ["tdtu", "Trường ĐH Tôn Đức Thắng", "https://tdtu.edu.vn/", "south", "html_list", { linkPattern: "^/(tin-tuc|su-kien)/\\d{4}-\\d{2}/[a-z0-9-]+" }, true, null],
      ["uef", "Trường ĐH Kinh tế – Tài chính TP.HCM (UEF)", "https://www.uef.edu.vn/", "south", "html_list", { linkPattern: "^https://www\\.uef\\.edu\\.vn/(tin-tuc-su-kien|tin-tuyen-sinh|hoat-dong-quoc-te)/[a-z0-9-]+" }, true, null],
      ["huflit", "Trường ĐH Ngoại ngữ – Tin học TP.HCM (HUFLIT) (RSS)", "https://huflit.edu.vn/vi/feed/", "south", "rss", null, true, "RSS ít mục."],
      ["hoasen", "Trường Đại học Hoa Sen (RSS)", "https://www.hoasen.edu.vn/feed/", "south", "rss", null, true, null],
      ["ntt", "Trường ĐH Nguyễn Tất Thành (RSS)", "https://ntt.edu.vn/feed/", "south", "rss", null, true, null],
      ["eiu", "Trường ĐH Quốc tế Miền Đông (EIU) (RSS)", "https://eiu.edu.vn/feed/", "south", "rss", null, true, null],
      ["bvu", "Trường ĐH Bà Rịa – Vũng Tàu (RSS)", "https://bvu.edu.vn/feed/", "south", "rss", null, true, null],
      ["tgu", "Trường Đại học Tiền Giang", "https://tgu.edu.vn/", "mekong", "html_list", { linkPattern: "^/topic/\\?\\d+" }, true, null],
      // Teacher-training / foreign-language universities nationwide (probed 30/11/2026).
      ["ulis", "Trường ĐH Ngoại ngữ – ĐHQG Hà Nội (ULIS) (RSS)", "https://ulis.vnu.edu.vn/feed/", "other", "rss", null, true, "RSS WordPress."],
      ["hnue", "Trường Đại học Sư phạm Hà Nội", "https://hnue.edu.vn/", "other", "html_list", { linkPattern: "^/tin-tuc/\\d+/[a-z0-9-]+\\.html$" }, true, "Tin trên trang chủ."],
      ["ued", "Trường ĐH Sư phạm – ĐH Đà Nẵng (RSS)", "https://ued.udn.vn/feed/", "other", "rss", null, true, "RSS WordPress."],
      ["ufl", "Trường ĐH Ngoại ngữ – ĐH Đà Nẵng (RSS)", "https://ufl.udn.vn/feed/", "other", "rss", null, true, "RSS WordPress."],
      ["ufl_notices", "Trường ĐH Ngoại ngữ – ĐH Đà Nẵng — Thông báo (RSS)", "https://ufl.udn.vn/notices/feed/", "other", "rss", null, true, "Thông báo, tuyển sinh."],
      ["ueh", "Trường Đại học Kinh tế TP.HCM (UEH)", "https://ueh.edu.vn/", "south", "html_list", { linkPattern: "^/[a-z-]+(/[a-z-]+)?/[a-z0-9-]+-\\d{5,6}$" }, true, "Tin trên trang chủ."],
      ["dhsphue", "Trường ĐH Sư phạm – ĐH Huế", "https://dhsphue.edu.vn/", "other", "html_list", null, false, "Trang chủ không có liên kết bài viết trong HTML (30/11/2026)."],
      ["vinhuni", "Trường Đại học Vinh", "https://vinhuni.edu.vn/", "other", "html_list", null, false, "HTTP 403 với bot — không vượt chặn."],
      ["qnu", "Trường Đại học Quy Nhơn", "https://qnu.edu.vn/", "other", "html_list", null, false, "Chưa tìm được mẫu liên kết tin (30/11/2026)."],
      ["hcmute", "Trường ĐH Công nghệ Kỹ thuật TP.HCM", "https://hcmute.edu.vn/", "south", "html_list", null, false, "Trang chủ không có danh sách tin trong HTML — cần tìm trang tin/RSS."],
      ["vlu", "Trường Đại học Văn Lang", "https://www.vanlanguni.edu.vn/", "south", "html_list", null, false, "Hết thời gian kết nối (29/11/2026)."],
      ["tdu", "Trường Đại học Tây Đô", "https://www.tdu.edu.vn/", "mekong", "html_list", null, false, "Hết thời gian kết nối (29/11/2026)."],
      ["mku", "Trường Đại học Cửu Long", "https://www.mku.edu.vn/", "mekong", "html_list", null, false, "HTTP 403 với bot — không vượt chặn."],
      ["nctu", "Trường Đại học Nam Cần Thơ", "https://nctu.edu.vn/", "mekong", "html_list", null, false, "Trang chủ không có danh sách tin trong HTML."],
      ["iu", "Trường ĐH Quốc tế, ĐHQG-HCM", "https://hcmiu.edu.vn/", "south", "html_list", null, false, "Trang chuyển hướng bằng JavaScript."],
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
