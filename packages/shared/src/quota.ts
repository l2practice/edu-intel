import type { UsageCounter } from "./schemas";

/**
 * Conservative, owner-configurable AI quota. Defaults are deliberately BELOW published
 * free-tier limits (which change; verify at https://ai.google.dev/gemini-api/docs/rate-limits).
 * We track estimates, never claim billing telemetry.
 */
export interface QuotaPolicy {
  maxCallsPerDay: number;
  maxCallsPerMinute: number;
  maxInputTokensPerDay: number;
  /** Stop when this fraction of any daily limit is used (headroom for manual actions). */
  stopAtFraction: number;
  /** IANA zone whose midnight resets the provider's daily quota. Unverified default. */
  resetTimeZone: "America/Los_Angeles" | "UTC" | "Asia/Ho_Chi_Minh";
}

export const DEFAULT_QUOTA: QuotaPolicy = {
  maxCallsPerDay: 200,
  maxCallsPerMinute: 5,
  maxInputTokensPerDay: 400_000,
  stopAtFraction: 0.8,
  resetTimeZone: "America/Los_Angeles",
};

/** UTC offset (minutes) of a zone at an instant, using Intl (available in Workers). */
export function zoneOffsetMinutes(timeZone: string, at: Date): number {
  const dtf = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(dtf.formatToParts(at).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** [start, end) of the provider's current quota day. */
export function quotaWindow(policy: Pick<QuotaPolicy, "resetTimeZone">, now: Date): { start: string; end: string; dayKey: string } {
  const off = zoneOffsetMinutes(policy.resetTimeZone, now);
  const local = new Date(now.getTime() + off * 60_000);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  const startLocalMs = Date.UTC(y, m, d);
  // Midnight may have a different UTC offset than `now` (DST change that day), so resolve
  // the offset at each boundary: guess with the current offset, then correct once.
  const atLocalMidnight = (localMs: number) => {
    const guess = new Date(localMs - off * 60_000);
    return new Date(localMs - zoneOffsetMinutes(policy.resetTimeZone, guess) * 60_000);
  };
  const start = atLocalMidnight(startLocalMs);
  const end = atLocalMidnight(startLocalMs + 86_400_000);
  const dayKey = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { start: start.toISOString(), end: end.toISOString(), dayKey };
}

export type QuotaDecision = { ok: true } | { ok: false; reason: "daily_calls" | "daily_tokens" | "blocked_429" | "disabled"; retryAt: string | null };

export function canSpend(counter: UsageCounter | null, policy: QuotaPolicy, estInputTokens: number, now: Date, enabled = true): QuotaDecision {
  const win = quotaWindow(policy, now);
  if (!enabled) return { ok: false, reason: "disabled", retryAt: null };
  if (counter?.blockedUntil && Date.parse(counter.blockedUntil) > now.getTime()) return { ok: false, reason: "blocked_429", retryAt: counter.blockedUntil };
  const calls = counter && counter.windowStart === win.start ? counter.calls : 0;
  const tokens = counter && counter.windowStart === win.start ? counter.estInputTokens : 0;
  if (calls + 1 > Math.floor(policy.maxCallsPerDay * policy.stopAtFraction)) return { ok: false, reason: "daily_calls", retryAt: win.end };
  if (tokens + estInputTokens > Math.floor(policy.maxInputTokensPerDay * policy.stopAtFraction)) return { ok: false, reason: "daily_tokens", retryAt: win.end };
  return { ok: true };
}

/**
 * Exponential backoff with jitter for 429/5xx. Honours Retry-After (seconds or HTTP date).
 * Returns ms to wait, capped; the caller persists blockedUntil instead of sleeping long in a Worker.
 */
export function backoffMs(attempt: number, retryAfter: string | null, now: Date, rand: () => number = Math.random): number {
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 3_600_000);
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return Math.max(0, Math.min(at - now.getTime(), 3_600_000));
  }
  const base = Math.min(60_000 * 2 ** attempt, 3_600_000);
  return Math.round(base / 2 + rand() * (base / 2));
}

export function emptyCounter(policy: QuotaPolicy, now: Date): UsageCounter {
  const w = quotaWindow(policy, now);
  return { id: `gemini_${w.dayKey}`, provider: "gemini", windowStart: w.start, windowEnd: w.end, calls: 0, estInputTokens: 0, estOutputTokens: 0, rateLimited: 0, blockedUntil: null };
}
