import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import type { Query } from "@tanstack/react-query";
import { removeOldestQuery } from "@tanstack/react-query-persist-client";

/**
 * Keep loaded public data on this device (localStorage) so reopening or reloading the app shows it
 * instantly without reading Firestore again; it refetches only when older than staleTime (1 hour)
 * or when the owner presses ↻. Private document data (Công văn DNU), settings and logs are never
 * persisted. Cleared on sign-out (key starts with "eduintel:").
 */
export const PERSIST_KEY = "eduintel:query-cache";
export const PERSIST_MAX_AGE = 24 * 3_600_000;
const PERSISTED = new Set(["glance", "items", "item", "status", "legal", "changes", "saved", "sources", "tasks", "notifications"]);

export const persister =
  typeof window !== "undefined"
    ? createSyncStoragePersister({ storage: safeStorage(), key: PERSIST_KEY, throttleTime: 2_000, retry: removeOldestQuery })
    : undefined;

export const shouldPersist = (q: Query) => q.state.status === "success" && PERSISTED.has(String(q.queryKey[0]));

function safeStorage(): Storage | undefined {
  try {
    const t = "__eduintel_probe";
    localStorage.setItem(t, "1");
    localStorage.removeItem(t);
    return localStorage;
  } catch {
    return undefined; // private window / blocked storage: just don't persist
  }
}
