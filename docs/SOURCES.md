# Source feasibility matrix

Live probes from the build environment on **29/11/2026** with User-Agent `EduIntelBot/0.1`.
"Verified" in the app is set automatically only after a successful live fetch + parse (≥ 1 item).

| Source | URL | Probe result | Adapter | Status |
|---|---|---|---|---|
| Công báo — Bộ GD&ĐT | congbao.chinhphu.vn/van-ban-dang-cong-bao/bo-giao-duc-va-dao-tao-c4.htm | 200, 760 KB; list states number, gazette issue/date, `[Ban hành]`, `[Hiệu lực]` per document. robots.txt `Allow: /`. | `congbao_list` | **Ingested end-to-end** (10 docs, evidence, events, reminders) |
| Công báo RSS | congbao.chinhphu.vn/home.rss | 200 but **0 items** | — | Not usable now |
| Công báo — Chính phủ / Bộ Nội vụ | …/chinh-phu-c1.htm, …/bo-noi-vu-c5.htm | Same layout (not individually probed) | `congbao_list` | Candidate |
| vanban.chinhphu.vn | / | 200, robots `Allow: /` | — | Candidate (no adapter) |
| vbpl.vn | / | **403** to bot | manual | Blocked — manual URL import only |
| moet.gov.vn | / | **Timeout** | — | Candidate (try collector) |
| quochoi.vn | / | 200, 177 bytes (JS redirect?) | — | Candidate |
| dongnai.gov.vn | / | **Timeout** | — | Candidate |
| Báo Đồng Nai | baodongnai.com.vn | 200 | — | Candidate (find education RSS) |
| Tuổi Trẻ — Giáo dục | tuoitre.vn/rss/giao-duc.rss | 200, 50 items; `pubDate` "11/29/2026 8:30:00 AM" (VN local, no zone) | `rss` | **Ingested end-to-end** |
| Thanh Niên — Giáo dục | thanhnien.vn/rss/giao-duc.rss | 200, 50 items; 2-digit years; double-encoded entities | `rss` | **Ingested end-to-end** |
| Giáo dục & Thời đại | giaoducthoidai.vn/rss/home.rss | 200, always gzip; homepage feed | `rss` | Ingested (relevance-filtered) |
| VnExpress — Giáo dục | vnexpress.net/rss/giao-duc.rss | **404** to bot UA | `rss` | Disabled until owner verifies URL/terms |
| *(universities: see below)* | | | | |


### Universities (live-ingested 29/11/2026)

| Trường | List URL | Adapter | Result |
|---|---|---|---|
| ĐH Đồng Nai — tin tức | dnpu.edu.vn/tin-tuc | `html_list` (cards + dates) | OK, 9 items (page currently lists older 2025 items) |
| ĐH Đồng Nai — tin-tuc-nn | dnpu.edu.vn/tin-tuc-nn | `html_list` (cards + dates) | OK, 9 items — "nn" assumed = Khoa Ngoại ngữ (**verify**) |
| ĐHSP TP.HCM | hcmue.edu.vn/vi/ | `html_list` | OK, 30 (no dates on list) |
| ĐH Sài Gòn | www.sgu.edu.vn/feed/ | `rss` | OK, 10 |
| ĐH Mở TP.HCM | ou.edu.vn/feed/ | `rss` | OK, 10 |
| ĐH Thủ Dầu Một | tdmu.edu.vn | `html_list` | OK, 30 |
| ĐH Lạc Hồng | lhu.edu.vn | `html_list` | OK, 17 |
| ĐH Cần Thơ | www.ctu.edu.vn | `html_list` | OK, 6 |
| ĐH Đồng Tháp | dthu.edu.vn/News.aspx?idmn=1 | `html_list` (cards + dates) | OK, 12 |
| ĐH An Giang | www.agu.edu.vn/vi/tin-tuc-su-kien/tin-moi-nhat | `html_list` | OK, 12 |
| ĐH Trà Vinh | www.tvu.edu.vn | `html_list` | OK, 30 |
| ĐH Kiên Giang | vnkgu.edu.vn/trang-chu.html | `html_list` | OK, 30 |
| ĐH Bạc Liêu | blu.edu.vn | `html_list` | OK, 30 (slow: ~10 s) |
| ĐH KHXH&NV | hcmussh.edu.vn | — | Disabled: JavaScript-rendered, no items in HTML |
| HUTECH | www.hutech.edu.vn | `html_list` | OK, 28 |
| ĐH Công nghệ Đồng Nai (DNTU) | dntu.edu.vn | `html_list` | OK, 7 |
| ĐH Tôn Đức Thắng | tdtu.edu.vn | `html_list` | OK, 11 |
| UEF | www.uef.edu.vn | `html_list` | OK, 18 |
| HUFLIT | huflit.edu.vn/vi/feed/ | `rss` | OK, 3 |
| ĐH Hoa Sen | www.hoasen.edu.vn/feed/ | `rss` | OK, 10 |
| ĐH Nguyễn Tất Thành | ntt.edu.vn/feed/ | `rss` | OK, 10 |
| ĐH Quốc tế Miền Đông | eiu.edu.vn/feed/ | `rss` | OK, 10 |
| ĐH Bà Rịa – Vũng Tàu | bvu.edu.vn/feed/ | `rss` | OK, 10 |
| ĐH Tiền Giang | tgu.edu.vn | `html_list` | OK, 30 (includes some static pages) |
| HCMUTE, Văn Lang, Tây Đô, Cửu Long, Nam Cần Thơ, IU | — | — | Disabled: no list in HTML / timeout / HTTP 403 (not bypassed) / JS redirect |

### Đồng Nai (29/11/2026)
| Source | URL | Adapter | Result |
|---|---|---|---|
| Báo Đồng Nai — Giáo dục | baodongnai.com.vn/rss/news/giao-duc.rss | `rss` | OK, 15 (pubDate "YYYY-MM-DD HH:mm:ss", VN time) |
| Sở GD&ĐT — Tin tức sự kiện | sgddt.dongnai.gov.vn (homepage links) | `html_list` | OK, 20 — list pages are JS-rendered; Sở RSS only aggregates school units |
| Sở GD&ĐT — Hệ thống văn bản | sgddt.dongnai.gov.vn (homepage links) | `html_list` | OK, 9 công văn/dự thảo |

Items without a date on the list page keep `publishedAt = null` (shown as "Thu thập …"), never guessed.
Program-level tracking (CTĐT, CLO/PLO) is still not built.

### Official PDF downloads (Công báo)
Each document's PDF/DOCX link (`g7.cdnchinhphu.vn/api/download/stream?...`) is stored and shown as
"Tải PDF / Tải DOCX". On 29/11/2026 that CDN served an **incomplete TLS chain** (leaf only, missing
the GlobalSign RSA OV SSL CA 2018 intermediate): browsers open it fine, but server-side clients
(curl, Node, likely Workers) reject it. We never disable TLS verification; the app asks the owner to
upload the PDF for AI summarisation when the server-side fetch fails.

## Added 30/11/2026 (live-probed, all parsed with ≥ 5 items)

| Id | Source | Adapter | Live result |
|---|---|---|---|
| dantri_giaoduc | Dân trí — Giáo dục | RSS | 30 seen / 23 new |
| nld_giaoduc, nld_tuyensinh | Người Lao Động (now served at tuoitre.vn/nld/) | RSS | 30/15, 30/8 |
| sggp_giaoduc | Sài Gòn Giải Phóng | RSS | 30/6 |
| baochinhphu_giaoduc | Báo Điện tử Chính phủ | RSS | 30/27 |
| tienphong_giaoduc | Tiền Phong | RSS | 30/27 (tuyen-sinh-212 feed is a different section → not added) |
| nhandan_giaoduc | Nhân Dân | RSS | 30/24 |
| vietnamplus_giaoduc | VietnamPlus | RSS | 30/4 |
| giaoducvn_home | Tạp chí Giáo dục Việt Nam | RSS | 30/22 |
| vtv_giaoduc, vtv_tuyensinh | VTV | RSS | 30/22, 30/15 |
| znews_giaoduc | Znews (links on *.zingnews.vn) | RSS | 15/11 |
| thanhnien_duhoc, tuoitre_tuyensinh | Thanh Niên Du học, Tuổi Trẻ Tuyển sinh | RSS | 30/27, 30/27 |
| uni_ulis | ĐH Ngoại ngữ – ĐHQGHN | RSS | 9/9 |
| uni_hnue | ĐH Sư phạm Hà Nội | html_list | 24/24 |
| uni_ued, uni_ufl, uni_ufl_notices | ĐH Sư phạm / ĐH Ngoại ngữ – ĐH Đà Nẵng | RSS | 10/10 each |
| uni_ueh | ĐH Kinh tế TP.HCM | html_list | 5/5 |

Not added (disabled with reason): ĐH Sư phạm Huế (no article links in HTML), ĐH Vinh (403 to bots), ĐH Quy Nhơn (no list pattern), Lao Động / Báo Pháp luật / Báo Tin tức / VOV (no working RSS or 403).

## Rules applied

* RSS/API first, list pages next; no browser automation in this build.
* Respect robots/terms; no login/paywall/CAPTCHA bypass; honest User-Agent; bounded rate (cadence + backoff).
* News: store title, ≤ 380-char excerpt from the feed, author, links. No full-text republication.
* Government documents: metadata + links + verbatim label quotes as evidence.
* Universities: only official public pages; no private documents.

## Next adapters (in order)

1. `html_list` generic adapter with per-source CSS-like markers (indexOf-based) for vanban.chinhphu.vn and university news pages.
2. MOET via the Python collector (timeouts from Cloudflare are likely too).
3. Manual URL/file import for vbpl.vn and anything blocked.
