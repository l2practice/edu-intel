import type { QueryClient } from "@tanstack/react-query";

/**
 * Mark one item read/unread in every cached query (lists on all tabs, Glance sections, detail),
 * so the unread dot updates everywhere at once without refetching every list.
 */
export function setReadEverywhere(qc: QueryClient, id: string, read: boolean): void {
  const patch = (v: unknown, depth: number): unknown => {
    if (depth > 5 || v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) {
      let changed = false;
      const out = v.map((x) => {
        const y = patch(x, depth + 1);
        if (y !== x) changed = true;
        return y;
      });
      return changed ? out : v;
    }
    const o = v as Record<string, unknown>;
    if (o.id === id && typeof o.title === "string" && typeof o.sourceId === "string") return o.read === read ? o : { ...o, read };
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      const y = patch(x, depth + 1);
      if (y !== x) changed = true;
      out[k] = y;
    }
    return changed ? out : o;
  };
  for (const q of qc.getQueryCache().getAll()) {
    const d = q.state.data;
    if (d === undefined) continue;
    const next = patch(d, 0);
    if (next !== d) qc.setQueryData(q.queryKey, next);
  }
}
