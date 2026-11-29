import type { SyncState, SyncStatus } from "./schemas";

/**
 * Honest sync-state derivation. Key rules:
 * - "no new items" is NOT failure: a successful check with 0 new items is still fresh.
 * - lastSuccessAt (last successful check) ≠ lastNewContentAt (last time something new arrived).
 * - stale = last success older than 2× cadence (or never succeeded but attempted).
 */
export interface SyncInputs {
  now: Date;
  cadenceMinutes: number;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  inFlight?: boolean;
  offline?: boolean;
  aiPending?: number;
  /** Some sources of this scope failed but others succeeded. */
  partialFailures?: number;
}

export function deriveSyncState(i: SyncInputs): SyncState {
  if (i.offline) return "offline";
  if (i.inFlight) return "syncing";
  if (!i.lastAttemptAt && !i.lastSuccessAt) return "never_synced";
  const succ = i.lastSuccessAt ? Date.parse(i.lastSuccessAt) : null;
  const att = i.lastAttemptAt ? Date.parse(i.lastAttemptAt) : null;
  // The latest attempt failed (attempt newer than success and an error is recorded).
  if (i.lastError && att !== null && (succ === null || att > succ)) {
    if (succ === null) return "failed";
    return i.now.getTime() - succ > 2 * i.cadenceMinutes * 60_000 ? "failed" : "partial";
  }
  if (succ !== null && i.now.getTime() - succ > 2 * i.cadenceMinutes * 60_000) return "stale";
  if (i.partialFailures && i.partialFailures > 0) return "partial";
  if (i.aiPending && i.aiPending > 0) return "ai_pending";
  return "fresh";
}

export const SYNC_STATE_LABEL: Record<SyncState, string> = {
  fresh: "Mới cập nhật",
  partial: "Cập nhật một phần",
  stale: "Dữ liệu cũ",
  syncing: "Đang đồng bộ",
  ai_pending: "Chờ AI phân tích",
  failed: "Lỗi đồng bộ",
  offline: "Ngoại tuyến",
  never_synced: "Chưa đồng bộ lần nào",
};

/** Aggregate per-source statuses into a scope status. Worst meaningful state wins. */
export function aggregateSync(scope: SyncStatus["scope"], parts: Omit<SyncStatus, "scope">[]): SyncStatus {
  if (parts.length === 0) {
    return { scope, state: "never_synced", lastSuccessAt: null, lastAttemptAt: null, lastNewContentAt: null, nextScheduledAt: null, message: "Chưa có nguồn nào cho mục này", sourcesTotal: 0, sourcesFailing: 0 };
  }
  const maxIso = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;
  const minIso = (xs: (string | null)[]) => xs.filter((x): x is string => !!x).sort()[0] ?? null;
  const failing = parts.filter((p) => p.state === "failed").length;
  const order: SyncState[] = ["syncing", "never_synced", "failed", "stale", "partial", "ai_pending", "fresh"];
  let state: SyncState = "fresh";
  if (parts.some((p) => p.state === "syncing")) state = "syncing";
  else if (failing === parts.length) state = "failed";
  else if (parts.every((p) => p.state === "never_synced")) state = "never_synced";
  else {
    const states = parts.map((p) => p.state).filter((s) => s !== "never_synced");
    state = states.sort((a, b) => order.indexOf(a) - order.indexOf(b))[0] ?? "fresh";
    if (state === "failed") state = "partial"; // some, not all, failing
  }
  return {
    scope,
    state,
    lastSuccessAt: maxIso(parts.map((p) => p.lastSuccessAt)),
    lastAttemptAt: maxIso(parts.map((p) => p.lastAttemptAt)),
    lastNewContentAt: maxIso(parts.map((p) => p.lastNewContentAt)),
    nextScheduledAt: minIso(parts.map((p) => p.nextScheduledAt)),
    message: failing ? `${failing}/${parts.length} nguồn đang lỗi` : null,
    sourcesTotal: parts.length,
    sourcesFailing: failing,
  };
}
