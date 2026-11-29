import { type DocStore, PreconditionFailed, type Query, type Versioned, type WriteOp } from "./types";

/** In-memory DocStore with the same semantics as the Firestore implementation. */
export class MemoryStore implements DocStore {
  private cols = new Map<string, Map<string, { data: Record<string, unknown>; version: number }>>();
  private clock = 0;
  /** Counters to assert bounded reads/writes in tests. */
  stats = { reads: 0, writes: 0, queries: 0 };

  private col(c: string) {
    let m = this.cols.get(c);
    if (!m) this.cols.set(c, (m = new Map()));
    return m;
  }

  dump(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [c, m] of this.cols) out[c] = Object.fromEntries([...m].map(([k, v]) => [k, v.data]));
    return out;
  }

  load(snapshot: Record<string, Record<string, unknown>>) {
    for (const [c, docs] of Object.entries(snapshot)) for (const [id, d] of Object.entries(docs)) this.col(c).set(id, { data: d as Record<string, unknown>, version: ++this.clock });
  }

  async get<T>(col: string, id: string): Promise<Versioned<T> | null> {
    this.stats.reads++;
    const d = this.col(col).get(id);
    return d ? { data: structuredClone(d.data) as T, version: String(d.version) } : null;
  }

  async getMany<T>(col: string, ids: string[]): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    for (const id of new Set(ids)) {
      this.stats.reads++;
      const d = this.col(col).get(id);
      if (d) out.set(id, structuredClone(d.data) as T);
    }
    return out;
  }

  async query<T>(col: string, q: Query): Promise<T[]> {
    this.stats.queries++;
    const get = (o: Record<string, unknown>, path: string) => path.split(".").reduce<unknown>((a, k) => (a == null ? a : (a as Record<string, unknown>)[k]), o);
    let rows = [...this.col(col).values()].map((v) => v.data);
    for (const [f, op, val] of q.where ?? []) {
      rows = rows.filter((r) => {
        const x = get(r, f) as never;
        switch (op) {
          case "==": return x === val;
          case "<": return x != null && x < (val as never);
          case "<=": return x != null && x <= (val as never);
          case ">": return x != null && x > (val as never);
          case ">=": return x != null && x >= (val as never);
          case "array-contains": return Array.isArray(x) && (x as unknown[]).includes(val);
          case "in": return (val as unknown[]).includes(x);
        }
      });
    }
    const order = q.orderBy ?? [];
    if (order.length) {
      rows.sort((a, b) => {
        for (const o of order) {
          const x = get(a, o.field) as never;
          const y = get(b, o.field) as never;
          if (x === y) continue;
          const c = x == null ? -1 : y == null ? 1 : x < y ? -1 : 1;
          return o.dir === "desc" ? -c : c;
        }
        return 0;
      });
      if (q.startAfter) {
        const idx = rows.findIndex((r) => {
          for (let i = 0; i < order.length; i++) {
            const o = order[i]!;
            const x = get(r, o.field) as never;
            const s = q.startAfter![i] as never;
            if (x === s) continue;
            return o.dir === "desc" ? x < s : x > s;
          }
          return false;
        });
        rows = idx === -1 ? [] : rows.slice(idx);
      }
    }
    this.stats.reads += Math.min(rows.length, q.limit);
    return structuredClone(rows.slice(0, q.limit)) as T[];
  }

  async commit(ops: WriteOp[]): Promise<void> {
    for (const op of ops) if (op.type === "create" && this.col(op.col).has(op.id)) throw new PreconditionFailed(`exists: ${op.col}/${op.id}`);
    for (const op of ops) {
      this.stats.writes++;
      const c = this.col(op.col);
      if (op.type === "delete") c.delete(op.id);
      else if (op.type === "merge") c.set(op.id, { data: deepMerge(c.get(op.id)?.data ?? {}, structuredClone(op.data)), version: ++this.clock });
      else c.set(op.id, { data: structuredClone(op.data), version: ++this.clock });
    }
  }

  async createIfAbsent(col: string, id: string, data: Record<string, unknown>): Promise<boolean> {
    if (this.col(col).has(id)) return false;
    this.stats.writes++;
    this.col(col).set(id, { data: structuredClone(data), version: ++this.clock });
    return true;
  }

  async cas(col: string, id: string, expectVersion: string | null, data: Record<string, unknown>): Promise<void> {
    const cur = this.col(col).get(id);
    if (expectVersion === null ? cur : !cur || String(cur.version) !== expectVersion) throw new PreconditionFailed();
    this.stats.writes++;
    this.col(col).set(id, { data: structuredClone(data), version: ++this.clock });
  }
}

function deepMerge(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? deepMerge(a[k] as Record<string, unknown>, v as Record<string, unknown>) : v;
  }
  return out;
}
