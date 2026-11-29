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
| Trường ĐH Đồng Nai | dnpu.edu.vn | 200 | — | Candidate |
| ĐH Sư phạm TP.HCM | hcmue.edu.vn | 301 | — | Candidate |
| ĐH Sài Gòn | sgu.edu.vn | 302 | — | Candidate |
| USSH, OU, TDMU, Lạc Hồng, Cần Thơ, Đồng Tháp, An Giang, Trà Vinh, Kiên Giang, Bạc Liêu | see `packages/shared/src/sources.ts` | **Not probed** (host not in network allowlist) | — | Candidate; names/URLs/programs need owner verification (note 2025 provincial mergers may have changed some institutions' names/affiliation) |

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
