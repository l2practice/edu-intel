# Data model

Schemas: `packages/shared/src/schemas.ts` (Zod). Every document carries `v` (schema version).

## Collections

| Path | Contents | Notes |
|---|---|---|
| `sources/{id}` | Registry (URL, trust tier, adapter, cadence, allowed hosts, verification, runner) | Owner-editable via API |
| `sourceState/{sourceId}` | ETag/Last-Modified, cursor, last attempt/success/new-content, errors, nextDueAt | Written by cron/collector |
| `sourceChecks/{id}` | One record per check (outcome, HTTP, counts, duration) | Grows ~96/day → manual cleanup |
| `items/{id}` | Public news + legal docs. `id = "it_" + sha256(legalIdentity ‖ canonicalUrl)[0:32]` | No bodies, ≤ 380-char excerpt |
| `documentVersions/{itemId}_v{n}` | Content hash + diff summary per version | |
| `evidence/{id}` | Verbatim quote, locator, producedBy parser/ai/owner | |
| `legalEvents/{id}` | Date-only event + verification + needsOwnerReview | |
| `documentRelations/{id}` | cites/amends/replaces… with evidence | Schema only (no extractor yet) |
| `analyses/{cacheKey}` | Validated AI output; key = hash(contentHash, model, promptVersion) | |
| `usageCounters/gemini_{day}` | Calls, token estimates, 429s, blockedUntil | CAS updates |
| `leases/{name}` | Scheduler lease | CAS |
| `auditLogs/{id}` | Owner/system actions (no content) | |
| `users/{uid}/meta/preferences` | lastGlanceVisitAt, reminder offsets, AI consent, theme | |
| `users/{uid}/readStates/{itemId}` | read/saved/pinned/snoozed | |
| `users/{uid}/reminders/{reminderKey}` | key = owner+event+offset+channel | idempotent |
| `users/{uid}/notifications/{reminderKey}` | in-app notifications | create-if-absent |
| `users/{uid}/tasks/{id}` | Action Center | |
| `users/{uid}/privateDocs/{id}` | DNU doc metadata (+ server-only upload session) | rules: never client-readable |
| `users/{uid}/secrets/drive` | AES-GCM encrypted refresh token | rules: never client-readable |

Not yet implemented as collections: `aiJobs` (the queue is "items where aiAnalyzedAt == null"), `briefings` (built on the fly), `universities`, `programVersions`, `benchmarks` (no verified adapters yet), `syncStatus` (derived on read from `sourceState`).

## Indexes

`firebase/firestore.indexes.json` — composite indexes for: items by `collectedAt desc, id desc` (+ `kind`, `region`, `kind+region`), items `aiAnalyzedAt + collectedAt`, reminders `status + fireAt`, sourceChecks `sourceId + startedAt desc`. Single-field equality/range queries use automatic indexes.

## Limits & retention

* 1 MiB/doc: nothing large is stored; bodies are discarded after parsing.
* 1 GiB storage: estimate in FREE_TIER_BUDGET.md. Retention is manual: export (Kho lưu trữ → JSON) then delete old `sourceChecks`/`documentVersions` (no paid TTL/backups).
* All queries are bounded (`limit`), paginated by `(collectedAt, id)` cursors; no realtime listeners.

## Migrations

Readers tolerate older `v` values (Zod defaults fill new optional fields, e.g. `runner`). A breaking change bumps `SCHEMA_VERSION` and ships a one-off owner-triggered migration endpoint that rewrites documents in bounded batches with a cursor.
