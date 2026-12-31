# Deployment checklist (manual — nothing here was deployed)

> Do **not** enable billing on any project. Do not deploy until the owner approves.

## 0. Prerequisites
- Cloudflare account (Free), `npx wrangler login`.
- Google account for Firebase (Spark) — a **dedicated** project, billing **not** linked.
- Optional: a second Google Cloud project without billing for the Gemini API key (AI Studio).

## 1. Firebase
1. Create project → Authentication → enable **Google** provider. Add the Pages domain to *Authorized domains*.
2. Firestore → create database (Native mode, region near Vietnam, e.g. `asia-southeast1`).
3. Sign in once to the deployed web app (or Firebase console → Users) and copy the owner **UID**.
4. Rules/indexes: replace `REPLACE_WITH_OWNER_FIREBASE_UID` in `firebase/firestore.rules`, then
   `npx firebase-tools deploy --only firestore --project <id>` from `firebase/`.
5. IAM → create service account `eduintel-worker` with **only** `roles/datastore.user`; create a JSON key (store it only as a Worker secret, then delete the local file).

## 2. Worker (`apps/worker`)
1. Edit `wrangler.toml` `[vars]`: `FIREBASE_PROJECT_ID`, `OWNER_UID`, `ALLOWED_ORIGIN` (exact Pages origin), `DRIVE_REDIRECT_URI`.
2. Secrets (`npx wrangler secret put <NAME>`):

| Secret | Required | Value |
|---|---|---|
| `GCP_SERVICE_ACCOUNT_JSON` | yes | full JSON of the service-account key |
| `GEMINI_API_KEY` | for AI | AI Studio key from a project **without billing** |
| `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` | for Drive | Web OAuth client; redirect URI = `DRIVE_REDIRECT_URI`; scope `drive.file` |
| `TOKEN_ENC_KEY` | for Drive | `openssl rand -base64 32` |
| `COLLECTOR_SECRET` | for collector | `openssl rand -base64 32` (same value in GitHub secret) |
| `DIGEST_SECRET` | for daily email | `openssl rand -base64 32` (same value in the Apps Script properties) |
| `TELEGRAM_BOT_TOKEN` | for Telegram reminders | token from @BotFather; the webhook secret is derived from it (HMAC), nothing else to set |

`GEMINI_API_KEY` can instead be entered in the app (**AI & hạn mức**); it is then stored encrypted with `TOKEN_ENC_KEY`, so that secret is required for UI-entered keys. A Worker secret always wins over a UI-entered key.

3. `npx wrangler deploy --dry-run --outdir dist` (bundle check) → `npx wrangler deploy`.
4. Seed sources: in the app, **Quản lý nguồn → Nạp danh mục ứng viên**.
5. Watch `npx wrangler tail` for a few cron ticks; check for `exceededCpu`. If a source exceeds CPU, set its `runner` to `collector`.
6. AI: set `GEMINI_ENABLED="true"`, deploy, open **AI & hạn mức → Kiểm tra model khả dụng**; adjust `GEMINI_MODEL` if the default isn't listed.

## 3. Web (`apps/web`) on Cloudflare Pages
- Build command `npm ci && npm run build -w @eduintel/web`, output `apps/web/dist`, root directory = repository root.
- Env vars: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_API_BASE` (public identifiers only — never secrets).
- SPA fallback: add `apps/web/public/_redirects` with `/* /index.html 200` if deep links 404.

## 4. Google Drive OAuth
- OAuth consent screen: External, **Testing**, add the owner as test user. Refresh tokens expire after ~7 days in Testing → the app shows "Kết nối lại". Publishing the app removes that limit; `drive.file` is a non-sensitive scope (verify current policy).

## 5. Daily email digest (Google Apps Script)
1. `npx wrangler secret put DIGEST_SECRET`.
2. script.google.com → new project → paste `collectors/apps-script/DailyDigest.gs` and `appsscript.json`.
3. Script Properties: `EDUINTEL_API` (Worker URL, no trailing slash), `DIGEST_SECRET`.
4. Run `testDigest` once (grant permissions), then `installDailyTrigger` (≈ 06:30 Asia/Ho_Chi_Minh daily).
Preview anytime in the app: **Cài đặt → Xem trước bản tin hôm nay**.

## 5b. Telegram reminders and bot
1. Telegram → @BotFather → `/newbot` → copy the token.
2. `npx wrangler secret put TELEGRAM_BOT_TOKEN`.
3. App → **Cài đặt → Nhắc hạn qua Telegram → Kết nối Telegram**: registers the webhook (`/api/telegram/webhook`, verified by the `X-Telegram-Bot-Api-Secret-Token` header) and shows a one-time `/start` link valid 15 minutes. Only the chat that redeems it is answered.
4. The cron sends the morning agenda once a day after 07:00 VN and new reminders 07:00–21:00. Deadlines of Mật documents are sent as "🔒 hạn một công văn Mật" only.

## 6. Optional collector
- Copy `collectors/python/github-workflow.example.yml` to `.github/workflows/eduintel-collector.yml` in this private repo; set secrets `EDUINTEL_API`, `EDUINTEL_COLLECTOR_SECRET`.

## Acceptance smoke test (after deploy)
1. Sign in with the owner account → Glance loads; a different Google account sees "Không có quyền truy cập".
2. Sức khỏe nguồn → **Kiểm tra** Công báo and Tuổi Trẻ → both become *Đã xác minh*.
3. Open a Công báo document → effective date shows with the quoted `[Hiệu lực: …]` evidence.
4. Thông báo → reminders scheduled for future effective dates; run the cron twice → no duplicates.
5. Công văn DNU → connect Drive → upload a PDF → download it back; the file sits in "EduIntel (riêng tư)" with no sharing.
6. With AI enabled, analyse one news item → claims show quotes; AI & hạn mức counter increments.

## Rollback
- Worker: `npx wrangler deployments list` → `npx wrangler rollback <id>`; or set `GEMINI_ENABLED=false` / remove the cron trigger to stop background work immediately.
- Pages: promote the previous deployment in the dashboard.
- Data: Firestore has no free backups — export via Kho lưu trữ (JSON) before risky changes. Revoke Drive access at myaccount.google.com → Security → Third-party access.

## Gemini "User location is not supported" (Cloudflare egress)

Cloudflare runs the Worker in the data centre nearest the visitor. From Vietnam that is often
Hong Kong, which the Gemini API refuses. Fix, free and in the UI: **Hệ thống → AI & hạn mức →
Đường truyền qua Google Apps Script**:

1. "Tạo mã Apps Script" (the app generates a relay secret, stores it encrypted, shows the script once).
2. script.google.com → new project → paste → Save → Deploy → New deployment → Web app
   (Execute as: Me · Who has access: Anyone) → authorise.
3. Paste the Web app URL (`https://script.google.com/macros/s/…/exec`) → "Lưu link".
4. "Kiểm tra khoá & model".

The script (`packages/shared/src/relay.ts`) forwards only `models/<name>:generateContent` and
`models?pageSize=N`, only with the secret, and stores nothing. The API key stays encrypted in the
Worker and is sent per request Worker → Apps Script → Gemini (Google ↔ Google).
