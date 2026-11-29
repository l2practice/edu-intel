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

## Implemented but NOT verified live (needs owner credentials)
- Firestore persistence (REST client written; tests use the in-memory store with identical semantics).
- Firebase Auth sign-in in the browser; ID-token verification is tested with locally signed tokens.
- Gemini calls (only mocked). No API key was supplied → **no claim that AI analysis works in production**.
- Google Drive OAuth/upload/download (mocked endpoints only).
- Cloudflare cron/CPU behaviour (CPU measured in Node only).
- Firestore rules (no emulator run).

## Not built yet (honest gaps)
- Adapters: generic `html_list` (vanban.chinhphu.vn, provinces, universities), sitemap, browser runner, manual URL/file import.
- University Watch data, CLO/PLO version tracking and benchmarking values (pages show explicit "missing data" states and CSV skeleton).
- AI extraction for private DNU documents, OCR (states shown as unavailable), document relations extractor, version text diff beyond metadata.
- FCM push, Google Calendar opt-in (ICS export works).
- ESLint config (lint = TypeScript strict typecheck for now).

## Blockers encountered
- Official limit pages unreachable from the build network → budget numbers marked unverified.
- `moet.gov.vn`, `dongnai.gov.vn` timed out; `vbpl.vn` 403; Công báo RSS empty.
- No visual mockups were attached to the prompt (only the text spec) — UI follows the written design tokens.
