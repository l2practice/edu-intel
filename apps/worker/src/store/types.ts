/**
 * Minimal document-store contract implemented by Firestore REST (production) and an in-memory
 * store (tests, local demo). Domain code only uses these bounded operations: every query has a
 * limit, and there are no listeners.
 */
export type Op = "==" | "<" | "<=" | ">" | ">=" | "array-contains" | "in";
export type Where = [field: string, op: Op, value: unknown];

export interface Query {
  where?: Where[];
  orderBy?: { field: string; dir?: "asc" | "desc" }[];
  limit: number;
  /** Values of the orderBy fields of the last doc of the previous page. */
  startAfter?: unknown[];
}

export interface Versioned<T> {
  data: T;
  /** Opaque version token (Firestore updateTime). */
  version: string;
}

export type WriteOp =
  | { type: "set"; col: string; id: string; data: Record<string, unknown> }
  | { type: "create"; col: string; id: string; data: Record<string, unknown> }
  | { type: "merge"; col: string; id: string; data: Record<string, unknown> }
  | { type: "delete"; col: string; id: string };

export class PreconditionFailed extends Error {
  constructor(msg = "precondition failed") {
    super(msg);
    this.name = "PreconditionFailed";
  }
}

export interface DocStore {
  get<T>(col: string, id: string): Promise<Versioned<T> | null>;
  getMany<T>(col: string, ids: string[]): Promise<Map<string, T>>;
  query<T>(col: string, q: Query): Promise<T[]>;
  /** Atomic batch. A "create" on an existing doc throws PreconditionFailed for the whole batch. */
  commit(ops: WriteOp[]): Promise<void>;
  /** Create-if-absent; returns false if it already existed (idempotent writes). */
  createIfAbsent(col: string, id: string, data: Record<string, unknown>): Promise<boolean>;
  /** Compare-and-set on version (null = must not exist). Throws PreconditionFailed. */
  cas(col: string, id: string, expectVersion: string | null, data: Record<string, unknown>): Promise<void>;
}

/** Collection names (Firestore paths). Owner-scoped data lives under users/{uid}/… */
export const COL = {
  sources: "sources",
  sourceState: "sourceState",
  sourceChecks: "sourceChecks",
  items: "items",
  versions: "documentVersions",
  evidence: "evidence",
  legalEvents: "legalEvents",
  relations: "documentRelations",
  analyses: "analyses",
  aiJobs: "aiJobs",
  briefings: "briefings",
  usage: "usageCounters",
  leases: "leases",
  system: "system",
  audit: "auditLogs",
  user: (uid: string) => `users/${uid}`,
  prefs: (uid: string) => `users/${uid}/meta`,
  readStates: (uid: string) => `users/${uid}/readStates`,
  reminders: (uid: string) => `users/${uid}/reminders`,
  notifications: (uid: string) => `users/${uid}/notifications`,
  tasks: (uid: string) => `users/${uid}/tasks`,
  privateDocs: (uid: string) => `users/${uid}/privateDocs`,
  secrets: (uid: string) => `users/${uid}/secrets`,
} as const;
