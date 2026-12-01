import type { DocStore } from "./store/types";

/**
 * Short-lived in-isolate cache for shared, stale-tolerant reads (Glance region lists, upcoming
 * legal events, sync status, the search corpus). A warm Worker isolate serves repeat page views
 * without touching Firestore (free tier: 50k reads/day). Keyed per store so tests stay isolated.
 * Nothing user-private or security-relevant is cached here.
 */
const caches = new WeakMap<DocStore, Map<string, { exp: number; v: Promise<unknown> }>>();

export function memo<T>(store: DocStore, key: string, ttlMs: number, f: () => Promise<T>): Promise<T> {
  let m = caches.get(store);
  if (!m) caches.set(store, (m = new Map()));
  const now = Date.now();
  const hit = m.get(key);
  if (hit && hit.exp > now) return hit.v as Promise<T>;
  const v = f();
  m.set(key, { exp: now + ttlMs, v });
  v.catch(() => m!.delete(key)); // never cache a failure
  if (m.size > 50) for (const [k, e] of m) if (e.exp <= now) m.delete(k);
  return v;
}

export function memoClear(store: DocStore): void {
  caches.delete(store);
}
