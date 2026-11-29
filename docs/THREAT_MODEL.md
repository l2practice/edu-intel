# Threat model (STRIDE-lite)

Assets: owner's private DNU documents (Drive), encrypted Drive refresh token, Gemini API key, service-account key, owner task/notes data, integrity of legal dates shown to the owner.

| Threat | Mitigation | Tested |
|---|---|---|
| Someone else signs in with Google | Worker verifies Firebase ID token (RS256, issuer, audience, expiry) **and** `sub == OWNER_UID` on every route; UI shows "Không có quyền". | `worker.test.ts › auth` |
| Dev auth bypass shipped to prod | `DEV_AUTH_BYPASS` refused unless `ENVIRONMENT=local` **and** host is localhost. | yes |
| Service-account key misuse | Secret only in Worker secrets; role `roles/datastore.user` on a dedicated project; never in `VITE_*`, repo, or logs. Rules bypass is acknowledged → auth enforced in Worker. | config review |
| Client reads Firestore directly | Rules: default deny; owner read-only on a few non-secret subcollections; `secrets`, `privateDocs` never readable. | **not emulator-tested** (no Java/emulator here) |
| SSRF via source URLs / redirects / feed links | HTTPS only, port 443, no credentials, no IP literals (incl. decimal/hex), no internal suffixes, host allowlist per source, every redirect hop re-validated, off-site feed links dropped. Collector additionally refuses hosts resolving to private IPs. Limitation: Workers can't pin DNS → allowlist of public hostnames is the control. | `shared.test.ts › url`, `worker.test.ts › SSRF` |
| Resource exhaustion from hostile pages | 15 s timeout, 1.5 MB cap (truncation flagged), content-type check, item caps per run, per-source backoff. | yes |
| Prompt injection in source text | Source fenced as untrusted, `</source>` neutralised, model has no tools/write access, every claim must quote the source verbatim, AI dates need owner confirmation before any reminder. | yes |
| Fabricated citations / legal status | Quote-in-source verification; dates must be inside the quote; status only from evidenced dates; no auto-repeal. | yes |
| Confidential doc sent to cloud AI | `cloudAiDecision` gate; `analyzeItems` refuses non-public items; assistant retrieval excludes private docs; confidential cannot carry an AI authorisation. | yes |
| Drive token theft | AES-GCM (random IV, AAD) with `TOKEN_ENC_KEY` Worker secret; stored under `users/{uid}/secrets` (rules deny). `drive.file` scope only. No share links. | encryption + revocation tested |
| OAuth CSRF | `state` = uid.expiry.nonce + HMAC, 10-minute expiry, uid must equal owner. | yes |
| Upload of executable / spoofed type | Magic-byte check vs declared MIME, allow-list, size cap; downloads served with `Content-Disposition: attachment`, `nosniff`, `CSP: sandbox`. Files are never executed or parsed server-side. | yes |
| Collector impersonation / replay | HMAC over `timestamp.sha256(body)`, ±5 min window, constant-time verify. | yes (incl. Python↔Worker cross-check) |
| Private data in shared caches | API responses `Cache-Control: no-store, private`; SW caches same-origin shell only; logout deletes caches and app storage. | manual review |
| Secrets/data in logs | Error responses are generic; cron logs only source ids/outcomes; audit log has no content/tokens. | review |
| Cost escalation | No billing-enabled fallback in code; quota stop at 80 %; AI off by default (`GEMINI_ENABLED=false`); grounding off. | yes |
