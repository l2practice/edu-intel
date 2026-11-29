# Status — what is done, verified, and blocked (29/11/2026)

## Verified in this build environment
| Area | Evidence |
|---|---|
| Live ingestion, official source | `npm run ingest:live`: Công báo (Bộ GD&ĐT) → 10 Thông tư with number, issued date, gazette issue, effective date, verbatim evidence, legal events, reminders. Second run: 0 new, 0 duplicate reminders. |
| Live ingestion, news | Tuổi Trẻ (28/30 relevant), Thanh Niên (20/30), GD&TĐ (10/30). VnExpress: honest 404 failure recorded. |
| Unit + integration tests | 83 Vitest tests: time/midnight, parsers on live-captured fixtures, SSRF, legal identity, reminders (idempotent, amendment recompute, outage catch-up, provision dates), AI validation & prompt injection, quota/429/daily 429, malformed retry, confidential never sent, revoked OAuth, OAuth state, upload MIME spoofing, HMAC, lease races, Glance never auto-reads. |
| Viewport tests | Playwright 1440/768/390 in DEMO: all 20 pages render with sync metadata and no horizontal overflow; matrix calendar vs agenda; bottom nav targets ≥ 44 px. |
| Worker bundle | `wrangler deploy --dry-run`: 1.0 MB raw / 185 KB gzip. |
| Python collector | Live dry-run of 4 sources; HMAC cross-verified against the Worker. |

## Added 29/11/2026 (round 2)
- One-line sync indicator ("● Updated DD/MM/YYYY HH:mm", details in tooltip) on every page.
- Direct "Tải PDF / Tải DOCX" links from Công báo; "AI tóm tắt PDF" (server fetch, or owner upload when the gazette CDN's broken TLS chain blocks server-side fetch). PDF summaries are flagged "trích dẫn chưa đối chiếu"; dates need owner confirmation.
- Gemini API key entry in the UI (encrypted with TOKEN_ENC_KEY; DEMO keeps it in tab memory and calls Gemini from the browser).
- Generic `html_list` adapter; 13 university sources live-verified (see SOURCES.md).
- Daily email digest: `/api/digest/daily` + Google Apps Script sender; preview in Settings.
- Tests: 96 Vitest, 28 Playwright (3 viewports).

## Added 29/11/2026 (round 3)
- Navigation grouped into 9 sections; sub-pages are tabs (Tin & chính sách, Đại học, Công việc, Hệ thống).
- Đồng Nai tab: Báo Đồng Nai RSS + Sở GD&ĐT (news + văn bản) + national stories mentioning Đồng Nai.
- News ranking "Ưu tiên văn bản & chính sách" (policy signal: document numbers, nghị định/thông tư/công văn…).
- 10 more universities live (HUTECH, DNTU, TDTU, UEF, HUFLIT, Hoa Sen, NTT, EIU, BVU, Tiền Giang).
- Gemini: default model alias `gemini-flash-lite-latest` (2.5 Flash-Lite retired); model picker from the key's models.list; key format no longer restricted to "AIza…".
- Tests: 100 Vitest, 31 Playwright.

## Added 29/11/2026 (round 4)
- DEMO now loads a snapshot captured live from all 32 runnable sources (508 items; `apps/worker/scripts/capture-demo.ts`).
- Dashboard moved under Hệ thống; verification labels in Vietnamese, sources without adapters labelled as such.
- In-app PDF viewer: Worker fetches the official PDF; falls back to embedding the official URL (browser handles the gazette CDN's TLS issue). Sở GD&ĐT Đồng Nai blocks direct download (403) and framing (X-Frame-Options) → link to their viewer only.
- DNU documents: in-memory storage in local/DEMO mode; metadata form; AI extraction (PDF/images, behind the privacy gate) → summary, fields, deadlines → proposed tasks; document deadline → owner task; task reminders (day before, on the day, overdue) as in-app notifications; stats.
- Fixed: upload chunk offset was never sent by the web client (uploads from the UI would have failed); search only scanned the first page; 15 px mobile overflow from a long badge.
- Tests: 105 Vitest, 37 Playwright.

## Added 29/11/2026 (round 5)
- Glance redesigned after the owner's mockup (icon stats, horizontal AI briefing, urgent band, region cards with their own queries, highlighted timeline).
- New sources: VietNamNet Giáo dục (RSS) + Tuyển sinh, 24h Giáo dục (RSS) + Tuyển sinh ĐH-CĐ, Bộ GD&ĐT cổng tuyển sinh, Thanh Niên Tuyển sinh. 38 sources live in the DEMO snapshot (533 items).
- Tuyển sinh section: SP Anh & Ngôn ngữ Anh / Cử nhân / Thạc sĩ / Tiến sĩ (keyword classification + admissions-section sources).
- Publication dates read from article pages for list-page sources (meta tags, else first date after the title); unknown dates shown as "Ngày đăng: chưa rõ" — never the collection time.
- News/notices older than 1 year are not ingested or listed (legal documents exempt).
- Relevance: a legal instrument or "Đồng Nai" alone no longer makes a story "education"; education-sector instruments rank above other ministries'.
- AI output: lenient normalisation, 8192 output tokens (newer models think before answering), explicit failure reasons (e.g. MAX_TOKENS).
- Thin, light scrollbars. Tests: 110 Vitest, 43 Playwright.

## Implemented but NOT verified live (needs owner credentials)
- Firestore persistence (REST client written; tests use the in-memory store with identical semantics).
- Firebase Auth sign-in in the browser; ID-token verification is tested with locally signed tokens.
- Gemini calls (only mocked), including PDF input. No API key was supplied → **no claim that AI analysis works in production**.
- Apps Script email sending (script written; not run).
- Google Drive OAuth/upload/download (mocked endpoints only).
- Cloudflare cron/CPU behaviour (CPU measured in Node only).
- Firestore rules (no emulator run).

## Not built yet (honest gaps)
- Adapters for vanban.chinhphu.vn, Đồng Nai provincial sites, sitemap, browser runner, manual URL import.
- CLO/PLO program-version tracking and benchmarking values (Benchmark page shows explicit "missing data").
- AI extraction for private DNU documents, OCR (states shown as unavailable), document relations extractor, version text diff beyond metadata.
- FCM push, Google Calendar opt-in (ICS export works).
- ESLint config (lint = TypeScript strict typecheck for now).

## Blockers encountered
- Official limit pages unreachable from the build network → budget numbers marked unverified.
- `moet.gov.vn`, `dongnai.gov.vn` timed out; `vbpl.vn` 403; Công báo RSS empty.
- No visual mockups were attached to the prompt (only the text spec) — UI follows the written design tokens.
