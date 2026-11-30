# Free-tier budget

> **Verification status:** the official limit pages listed in the build prompt could **not** be fetched
> from the build environment (network policy blocked `developers.cloudflare.com`, `ai.google.dev`,
> `firebase.google.com`, `developers.google.com`). Numbers below are the builder's last-known values
> and are marked *unverified*. Check each link before deploying and adjust the Worker vars.
>
> * Workers limits — https://developers.cloudflare.com/workers/platform/limits/
> * Gemini pricing / free tier — https://ai.google.dev/gemini-api/docs/pricing
> * Gemini rate limits — https://ai.google.dev/gemini-api/docs/rate-limits
> * Firestore quotas — https://firebase.google.com/docs/firestore/quotas
> * Drive scopes — https://developers.google.com/drive/api/guides/api-specific-auth

## Cloudflare Workers (Free) — *unverified*

| Limit | Assumed | Design response |
|---|---|---|
| Requests/day | 100,000 | Single owner + cron (96/day) ≪ limit. |
| CPU per invocation | 10 ms | 1 source per cron tick; parsers optimised (measured in **Node**, warm: Công báo list ≈ 6–8 ms, Tuổi Trẻ RSS ≈ 6 ms incl. hashing). **Not measured on workerd** — watch `wrangler tail` for `exceededCpu`; set heavy sources to `runner: "collector"`. |
| Subrequests per invocation | 50 | One tick ≈ 1 fetch + ~6–12 Firestore calls + ≤ 1 Gemini call. |
| Cron triggers | a few per account | One trigger (`*/10`): ~144 ticks/day × ~150 reads ≈ 22k of 50k Firestore reads/day. |
| Script size | 3 MB compressed | Bundle 1.0 MB raw / 185 KB gzip (dry-run). |

## Firestore (Spark) — *unverified*

| Limit | Assumed | Estimated use |
|---|---|---|
| Reads/day | 50,000 | Cron: ~10–40 reads/tick × 96 ≈ 1–4k. UI: Glance ≈ 150–250 reads/load (items + read states + events + status). Comfortable for one user; status endpoint reads all sources (≈ 30). |
| Writes/day | 20,000 | Cron: 2–3 writes/tick when unchanged (state + check + lastCheckedAt merges ≈ 1 per item → ≤ 30). Worst case ≈ 96 × 35 ≈ 3.4k. **Note:** `lastCheckedAt` merges are 1 write per seen item; lower `MAX_ITEMS_PER_RUN` if write budget tightens. |
| Storage | 1 GiB | Items ≈ 1–2 KB each (no full text) → ~500k items fit. sourceChecks grow ~96/day → manual cleanup/export (no paid TTL). |
| Document size | 1 MiB | Largest doc: an analysis (≤ ~10 KB). Bodies are never stored. |
| Writes per commit | 500 | Commits chunked at 450. |

## Gemini Developer API (free tier) — *unverified*

* Model IDs are configuration (`GEMINI_MODEL`), validated at runtime via `models.list` (`/api/ai/models`). Default is the alias `gemini-flash-lite-latest` (`gemini-2.5-flash-lite` was retired in 10/2026); the AI page lists the models the key can actually use.
* Free-tier limits (RPM/RPD/TPM) change often. Defaults are deliberately conservative: `QUOTA_MAX_CALLS_PER_DAY=200`, `QUOTA_MAX_INPUT_TOKENS_PER_DAY=400000`, stop at 80 %, ≤ 1 call per cron tick, ≤ 2 per manual action.
* A Google AI Pro subscription does **not** imply API credits. Use a separate Google Cloud project **without billing** for the API key so nothing can be charged.
* Free-tier prompts may be used by Google to improve products → never send internal/confidential documents (enforced).
* Search grounding: **off** (not called anywhere).
* 429: honour `Retry-After`/`RetryInfo`; per-day violations block until the next window.

## GitHub Actions (optional collector)

Free minutes on private repos are limited and shared; schedules can be delayed or dropped. The collector run is ≈ 10–20 s → a 3-hourly schedule uses ≈ 8 × 30 × 1 min ≈ 240 min/month (billing rounds up per job).
