import { importPKCS8, SignJWT } from "jose";
import { type DocStore, PreconditionFailed, type Query, type Versioned, type WriteOp } from "./types";

/**
 * Firestore REST client authenticated as a service account (server-side only).
 * NOTE: service credentials bypass security rules, so every API route verifies the owner first
 * (auth.ts) and owner data is always addressed under users/{OWNER_UID}/….
 * Limits designed for (verify current values in docs/FREE_TIER_BUDGET.md): 1 MiB per document,
 * 500 writes per commit, batchGet ≤ 100 docs per call here.
 */

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}

type FsValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } }
  | { timestampValue: string };

export function encodeValue(v: unknown): FsValue {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeValue) } };
  if (typeof v === "object") return { mapValue: { fields: encodeFields(v as Record<string, unknown>) } };
  throw new Error(`unsupported value type ${typeof v}`);
}

export function encodeFields(o: Record<string, unknown>): Record<string, FsValue> {
  const out: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = encodeValue(v);
  return out;
}

export function decodeValue(v: FsValue): unknown {
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values ?? []).map(decodeValue);
  if ("mapValue" in v) return decodeFields(v.mapValue.fields ?? {});
  return null;
}

export function decodeFields(f: Record<string, FsValue>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, decodeValue(v)]));
}

/** Leaf field paths for a merge (nested objects are merged, arrays replaced). */
export function leafPaths(o: Record<string, unknown>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    const seg = /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : `\`${k.replace(/[`\\]/g, "\\$&")}\``;
    const p = prefix ? `${prefix}.${seg}` : seg;
    if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length) out.push(...leafPaths(v as Record<string, unknown>, p));
    else out.push(p);
  }
  return out;
}

const OPS: Record<string, string> = { "==": "EQUAL", "<": "LESS_THAN", "<=": "LESS_THAN_OR_EQUAL", ">": "GREATER_THAN", ">=": "GREATER_THAN_OR_EQUAL", "array-contains": "ARRAY_CONTAINS", in: "IN" };

let tokenCache: { token: string; exp: number; email: string } | null = null;

export class FirestoreStore implements DocStore {
  private sa: ServiceAccount;
  private base: string;

  constructor(serviceAccountJson: string, private projectId: string, private fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
    try {
      this.sa = JSON.parse(serviceAccountJson) as ServiceAccount;
    } catch {
      throw new Error("invalid service account json");
    }
    if (!this.sa.client_email || !this.sa.private_key) throw new Error("invalid service account json");
    this.base = `projects/${projectId}/databases/(default)/documents`;
  }

  private async token(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (tokenCache && tokenCache.email === this.sa.client_email && tokenCache.exp - 60 > now) return tokenCache.token;
    const key = await importPKCS8(this.sa.private_key, "RS256").catch(() => {
      throw new Error("invalid service account json");
    });
    const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/datastore" })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(this.sa.client_email)
      .setAudience("https://oauth2.googleapis.com/token")
      .setIssuedAt(now)
      .setExpirationTime(now + 3600)
      .sign(key);
    const r = await this.fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    });
    if (!r.ok) throw new Error(`service account token exchange failed: HTTP ${r.status}`);
    const j = (await r.json()) as { access_token: string; expires_in: number };
    tokenCache = { token: j.access_token, exp: now + j.expires_in, email: this.sa.client_email };
    return j.access_token;
  }

  private async call<T>(path: string, init: RequestInit & { allow404?: boolean } = {}): Promise<T | null> {
    const r = await this.fetchImpl(`https://firestore.googleapis.com/v1/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await this.token()}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
    if (r.status === 404 && init.allow404) return null;
    if (r.status === 409 || r.status === 412) throw new PreconditionFailed(`HTTP ${r.status}`);
    if (r.status === 400) {
      const t = await r.text();
      if (/FAILED_PRECONDITION|ALREADY_EXISTS/.test(t) && !/index/i.test(t)) throw new PreconditionFailed(t.slice(0, 200));
      throw new Error(`firestore 400: ${t.slice(0, 300)}`);
    }
    if (!r.ok) throw new Error(`firestore HTTP ${r.status}`);
    return (await r.json()) as T;
  }

  private name(col: string, id: string) {
    if (id.includes("/")) throw new Error("document id must not contain '/'");
    return `${this.base}/${col}/${id}`;
  }

  async get<T>(col: string, id: string): Promise<Versioned<T> | null> {
    const d = await this.call<{ fields?: Record<string, FsValue>; updateTime: string }>(this.name(col, id), { allow404: true });
    return d ? { data: decodeFields(d.fields ?? {}) as T, version: d.updateTime } : null;
  }

  async getMany<T>(col: string, ids: string[]): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    const uniq = [...new Set(ids)];
    for (let i = 0; i < uniq.length; i += 100) {
      const chunk = uniq.slice(i, i + 100).map((id) => this.name(col, id));
      const res = await this.call<{ found?: { name: string; fields?: Record<string, FsValue> } }[]>(`${this.base}:batchGet`, { method: "POST", body: JSON.stringify({ documents: chunk }) });
      for (const r of res ?? []) if (r.found) out.set(r.found.name.split("/").pop()!, decodeFields(r.found.fields ?? {}) as T);
    }
    return out;
  }

  async query<T>(col: string, q: Query): Promise<T[]> {
    const parts = col.split("/");
    const collectionId = parts.pop()!;
    const parent = parts.length ? `${this.base}/${parts.join("/")}` : this.base;
    const filters = (q.where ?? []).map(([field, op, value]) =>
      op === "==" && value === null
        ? { unaryFilter: { field: { fieldPath: field }, op: "IS_NULL" } }
        : { fieldFilter: { field: { fieldPath: field }, op: OPS[op], value: encodeValue(value) } },
    );
    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId }],
      limit: Math.min(q.limit, 500),
    };
    if (filters.length === 1) structuredQuery.where = filters[0];
    else if (filters.length > 1) structuredQuery.where = { compositeFilter: { op: "AND", filters } };
    if (q.orderBy?.length) structuredQuery.orderBy = q.orderBy.map((o) => ({ field: { fieldPath: o.field }, direction: o.dir === "desc" ? "DESCENDING" : "ASCENDING" }));
    if (q.startAfter) structuredQuery.startAt = { values: q.startAfter.map(encodeValue), before: false };
    const res = await this.call<{ document?: { fields?: Record<string, FsValue> } }[]>(`${parent}:runQuery`, { method: "POST", body: JSON.stringify({ structuredQuery }) });
    return (res ?? []).filter((r) => r.document).map((r) => decodeFields(r.document!.fields ?? {}) as T);
  }

  async commit(ops: WriteOp[]): Promise<void> {
    for (let i = 0; i < ops.length; i += 450) {
      const writes = ops.slice(i, i + 450).map((op) => {
        const name = this.name(op.col, op.id);
        if (op.type === "delete") return { delete: name };
        const w: Record<string, unknown> = { update: { name, fields: encodeFields(op.data) } };
        if (op.type === "create") w.currentDocument = { exists: false };
        if (op.type === "merge") w.updateMask = { fieldPaths: leafPaths(op.data) };
        return w;
      });
      await this.call(`${this.base}:commit`, { method: "POST", body: JSON.stringify({ writes }) });
    }
  }

  async createIfAbsent(col: string, id: string, data: Record<string, unknown>): Promise<boolean> {
    try {
      await this.commit([{ type: "create", col, id, data }]);
      return true;
    } catch (e) {
      if (e instanceof PreconditionFailed) return false;
      throw e;
    }
  }

  async cas(col: string, id: string, expectVersion: string | null, data: Record<string, unknown>): Promise<void> {
    const write = {
      update: { name: this.name(col, id), fields: encodeFields(data) },
      currentDocument: expectVersion === null ? { exists: false } : { updateTime: expectVersion },
    };
    await this.call(`${this.base}:commit`, { method: "POST", body: JSON.stringify({ writes: [write] }) });
  }
}
