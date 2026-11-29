# EduIntel — Architecture decisions

Status: MVP (milestones 1–3 implemented, 4–5 partially). See `STATUS.md` for what is real vs. blocked.

## 1. Shape

```
Browser (React PWA, Cloudflare Pages)            ──►  Worker API (Cloudflare Workers, free)
  • Firebase Auth (Google) → ID token                 • verifies Firebase ID token + OWNER_UID on every route
  • never talks to Firestore/Gemini/Drive directly    • Firestore REST via service account (least privilege)
  • service worker caches app shell only              • Gemini Developer API (server-side key)
                                                      • Google Drive (drive.file, encrypted refresh token)
                                                      • cron */15 → bounded ingestion, reminders, AI queue
Optional Python collector (GitHub Actions/Mac) ──HMAC──►  /api/collector/ingest (same pipeline)
```

| Decision | Why |
|---|---|
| All data access through the Worker | One place to enforce owner auth, quotas, privacy gate. Client Firestore rules are deny-all (service creds bypass rules anyway). |
| Firestore REST, not the Admin SDK | Admin SDK doesn't run in Workers; REST + a signed JWT does, with no extra dependency beyond `jose`. |
| `DocStore` interface with Firestore + in-memory implementations | Same domain code runs in tests, the live-ingest CLI, and the in-browser DEMO. |
| Parsers are regex/indexOf, not DOM | Workers have no `DOMParser`; inputs are small and bounded. Parsers return `[]`/`null` instead of guessing; 0 items is reported as a failure (layout change), never as "no news". |
| Collector sends raw bodies; Worker parses | No duplicated parsing logic; service account never leaves Cloudflare. |
| DEMO = real Worker router in the browser | No hand-written mock data. Fixtures were captured live on 29/11/2026; the clock is frozen; network is disabled; the UI is always labelled DEMO. |

## 2. Pipeline

`discover (RSS / Công báo list) → normalise (plain text, canonical URL, UTC instants, date-only legal dates) → relevance filter (deterministic keywords) → dedup (SHA-256 of canonical URL, or legal identity issuer+number+type+issued date) → provenance (evidence quotes) + versions → persist (one batch commit) → legal events → reminders → AI queue (cron, quota-gated) → Glance`

* **Idempotency**: re-running the same content writes only `lastCheckedAt`. Changed content bumps `version` and writes a `documentVersions` record with a diff summary; the AI cache key (`contentHash + model + promptVersion`) changes automatically.
* **Amendments are not duplicates**: an amending document has its own number → its own legal identity.
* **News clustering**: same normalised headline from another source is linked via `alsoSeenIn` (all source links preserved).
* **Leases**: a CAS'd lease document prevents overlapping cron runs; notifications use `create`-if-absent with id = reminder key, so concurrent deliveries can't double-notify.
* **Backoff**: failed sources back off `cadence × 2^errors` (≤ 24 h); 3 consecutive errors → `failing`; HTTP 401/403 → `blocked` (we never try to get around a block).

## 3. Time

* Instants: UTC ISO strings (`toISOString()`), lexicographically sortable.
* Legal dates: `YYYY-MM-DD` date-only, Vietnamese calendar days, never passed through local-time `Date` objects.
* Display: `DD/MM/YYYY HH:mm:ss (UTC+7)` + Vietnamese relative time.
* Reminders fire at 07:00 Vietnam time on the target day. Reminders whose time had already passed when a document first arrived are not created; reminders missed by an **outage** are caught up once (latest only, flagged late) while the event has not passed.
* Gemini quota window: assumed to reset at midnight America/Los_Angeles (DST-aware). **Unverified** — see FREE_TIER_BUDGET.md; configurable.

## 4. Legal correctness rules (enforced in code + tests)

* Effective date is never inferred from the issued date. Without an evidenced effective date, status is `unknown`.
* `source_stated`: value printed on the official page (quoted verbatim in `evidence`). `ai_extracted`: proposed by AI with a quote verified to exist in the source — always `needsOwnerReview`, never triggers reminders until the owner confirms.
* Effective-before-issued is flagged as ambiguous (owner review).
* No automatic expiry/repeal conclusions.

## 5. AI

* Server-side only; no tools, no grounding, no secrets in prompts; source text is fenced as untrusted data and any `<source>` tags inside it are neutralised.
* Output: Gemini `responseSchema` + Zod validation; malformed → 1 retry, then fail. Every claim must cite a supplied `sourceId` and a quote that occurs verbatim (normalised) in that source; otherwise it's dropped and `insufficientEvidence` is set. Dates must appear inside their quote.
* Quota checked before every call; usage recorded atomically; 429 → `blockedUntil` (per-day quota → next window); never retried inline; no paid fallback exists in the code.
* Briefing on Glance is assembled deterministically from validated AI claims (no extra call).
* Assistant: deterministic keyword retrieval over public items; private DNU files are never in the retrieval pool.

## 6. Private documents (DNU)

* Upload: client hashes (SHA-256) and sends the first bytes; Worker validates MIME by magic bytes and size (≤ 25 MB), dedups by hash, opens a Drive resumable session in an app-created private folder and proxies 4 MiB chunks; the session URI never reaches the browser.
* Classification gate (`cloudAiDecision`): confidential → never; internal → owner privacy acknowledgement + per-file authorisation; public → allowed. Cloud-AI extraction for private files is **not enabled** in this build.
* Revoked/expired refresh token (`invalid_grant`, incl. OAuth Testing-mode 7-day expiry) → `reconnect_required` state + reconnect UI.
