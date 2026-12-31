/**
 * Worker bindings. Secrets are set with `wrangler secret put` (never in wrangler.toml,
 * never as VITE_* variables). See docs/DEPLOY.md §Secrets.
 */
export interface Env {
  // ── vars (non-secret, wrangler.toml) ──
  ENVIRONMENT: "local" | "production";
  FIREBASE_PROJECT_ID: string;
  /** Firebase UID of the single owner. Every API call must carry an ID token for this UID. */
  OWNER_UID: string;
  /** Exact origin of the web app, e.g. https://eduintel.pages.dev */
  ALLOWED_ORIGIN: string;
  /** Full URL of the web app incl. base path, e.g. https://l2practice.github.io/edu-intel/ */
  APP_URL?: string;
  GEMINI_MODEL: string; // e.g. "gemini-flash-lite-latest" (alias) — validated at runtime via models.list
  GEMINI_ENABLED: string; // "true" | "false"
  QUOTA_MAX_CALLS_PER_DAY?: string;
  QUOTA_MAX_INPUT_TOKENS_PER_DAY?: string;
  /** Max sources processed per cron invocation (CPU budget). */
  SCHEDULER_BATCH?: string;
  DRIVE_REDIRECT_URI?: string;

  // ── secrets ──
  /** Service-account JSON (Firestore only, least privilege: roles/datastore.user). */
  GCP_SERVICE_ACCOUNT_JSON?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  /** 32-byte base64 key for AES-GCM encryption of the Drive refresh token. */
  TOKEN_ENC_KEY?: string;
  /** HMAC secret shared with the optional Python collector. */
  COLLECTOR_SECRET?: string;
  /** Bearer secret for /api/digest/daily (same value stored in the Apps Script properties). */
  DIGEST_SECRET?: string;
  /** Telegram bot token from @BotFather (reminders + bot commands). The webhook secret is derived from it. */
  TELEGRAM_BOT_TOKEN?: string;
  /** Local only: bypass Firebase auth. Refused unless ENVIRONMENT === "local". */
  DEV_AUTH_BYPASS?: string;
}

export function intVar(v: string | undefined, dflt: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.floor(n)));
}
