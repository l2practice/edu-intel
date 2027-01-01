import { z } from "zod";
import { isDateOnly } from "./time";

/**
 * Typed data model. SCHEMA_VERSION is stored on every document (`v`) so migrations can
 * be applied lazily on read (see docs/DATA_MODEL.md §Migrations).
 * Unknown values are `null`, never invented.
 */
export const SCHEMA_VERSION = 1;

const instant = z.string().datetime({ offset: true });
const dateOnly = z.string().refine(isDateOnly, "expected YYYY-MM-DD");
const nInstant = instant.nullable();
const nDate = dateOnly.nullable();

// ───────────────────────── Sources ─────────────────────────

export const TrustTier = z.enum(["official_gov", "official_university", "press", "other"]);
export const SourceType = z.enum(["legal_gazette", "ministry", "province", "university", "news", "other"]);
export const AdapterKind = z.enum(["rss", "congbao_list", "html_list", "sitemap", "manual"]);
export const Region = z.enum(["national", "dong_nai", "south", "mekong", "other"]);
/** Live verification state. "verified" only after a successful live fetch+parse. */
export const SourceVerification = z.enum(["candidate", "verified", "failing", "blocked", "disabled"]);

export const Source = z.object({
  v: z.number().int().default(SCHEMA_VERSION),
  id: z.string().min(1).max(64).regex(/^[a-z0-9_-]+$/),
  name: z.string().min(1).max(160),
  url: z.string().url(),
  homepage: z.string().url().nullable(),
  trustTier: TrustTier,
  type: SourceType,
  region: Region,
  programs: z.array(z.enum(["english_teacher_education", "english_language"])).default([]),
  adapter: AdapterKind,
  cadenceMinutes: z.number().int().min(30).max(7 * 24 * 60),
  allowedHosts: z.array(z.string().min(3)).min(1),
  enabled: z.boolean(),
  verification: SourceVerification,
  /** Robots/terms check outcome and when; free text note, never auto-asserted. */
  robotsCheck: z.object({ checkedAt: nInstant, allowed: z.boolean().nullable(), note: z.string().max(500).nullable() }),
  relevanceFilter: z.boolean().default(true),
  /** Who fetches it: the Worker cron, or the optional Python collector (CPU-heavy/slow hosts). */
  runner: z.enum(["worker", "collector"]).default("worker"),
  /** Topics every item of this source gets (e.g. an admissions section → "adm"). */
  defaultTopics: z.array(z.string().max(40)).max(10).default([]),
  /** html_list adapter config: article link regex + optional item-card marker. */
  listConfig: z.object({ linkPattern: z.string().min(1).max(300), itemMarker: z.string().max(200).nullable().optional() }).nullable().default(null),
  notes: z.string().max(1000).nullable().default(null),
});
export type Source = z.infer<typeof Source>;

/** Mutable crawl state kept separately from the registry (written by the collector). */
export const SourceState = z.object({
  v: z.number().int().default(SCHEMA_VERSION),
  sourceId: z.string(),
  etag: z.string().nullable(),
  lastModified: z.string().nullable(),
  cursor: z.string().nullable(),
  lastAttemptAt: nInstant,
  lastSuccessAt: nInstant,
  /** Last time a check actually found new or changed items. Distinct from lastSuccessAt. */
  lastNewContentAt: nInstant,
  nextDueAt: nInstant,
  consecutiveErrors: z.number().int().min(0),
  totalErrors: z.number().int().min(0),
  lastError: z.string().max(500).nullable(),
  lastStatus: z.enum(["ok", "not_modified", "partial", "error", "never"]),
  lastItemCount: z.number().int().min(0).nullable(),
  lastNewCount: z.number().int().min(0).nullable(),
  lease: z.object({ holder: z.string(), until: instant }).nullable(),
});
export type SourceState = z.infer<typeof SourceState>;

export const SourceCheck = z.object({
  id: z.string(),
  sourceId: z.string(),
  startedAt: instant,
  finishedAt: nInstant,
  runner: z.enum(["worker_cron", "worker_manual", "python_collector", "local_cli"]),
  outcome: z.enum(["ok", "not_modified", "partial", "error"]),
  httpStatus: z.number().int().nullable(),
  itemsSeen: z.number().int().min(0),
  itemsNew: z.number().int().min(0),
  itemsChanged: z.number().int().min(0),
  error: z.string().max(500).nullable(),
  durationMs: z.number().int().min(0).nullable(),
});
export type SourceCheck = z.infer<typeof SourceCheck>;

// ───────────────────────── Documents / items ─────────────────────────

export const Visibility = z.enum(["public", "internal", "confidential"]);
export const ItemKind = z.enum(["news", "legal", "university_notice", "dnu_document"]);
export const VerificationStatus = z.enum([
  "unverified", // collected, nothing checked
  "source_stated", // value stated verbatim on an official source page (quoted in evidence)
  "ai_extracted", // proposed by AI with a validated quote, not yet reviewed
  "owner_confirmed", // owner reviewed the evidence
  "rejected",
]);

export const LegalStatus = z.enum([
  "draft",
  "future_effective",
  "active",
  "partially_active",
  "expired",
  "repealed",
  "replaced",
  "unknown",
]);

export const LegalIdentity = z.object({
  issuer: z.string().nullable(),
  issuerCode: z.string().nullable(),
  number: z.string().nullable(), // "83/2026/TT-BGDĐT"
  docType: z.string().nullable(), // "Thông tư"
  docTypeCode: z.string().nullable(), // "TT"
  issuedDate: nDate,
});
export type LegalIdentity = z.infer<typeof LegalIdentity>;

export const Item = z.object({
  v: z.number().int().default(SCHEMA_VERSION),
  id: z.string(),
  kind: ItemKind,
  sourceId: z.string(),
  /** Other sources that published the same story/document (clustered, links preserved). */
  alsoSeenIn: z.array(z.object({ sourceId: z.string(), url: z.string().url(), seenAt: instant })).default([]),
  canonicalUrl: z.string().url(),
  title: z.string().min(1).max(500),
  /** Permitted short excerpt only (≤ 400 chars). Never full article text for news. */
  excerpt: z.string().max(400).nullable(),
  author: z.string().max(200).nullable(),
  contentHash: z.string(),
  visibility: Visibility,
  region: Region,
  topics: z.array(z.string()).default([]),
  relevance: z.number().min(0).max(1),
  publishedAt: nInstant,
  collectedAt: instant,
  lastCheckedAt: nInstant,
  lastChangedAt: nInstant,
  aiAnalyzedAt: nInstant,
  /** When we tried to read the publication date from the article page (html_list sources). */
  dateProbedAt: nInstant.optional(),
  legal: z
    .object({
      identity: LegalIdentity,
      gazette: z.object({ issue: z.string().nullable(), date: nDate }).nullable(),
      effectiveDate: nDate,
      effectiveDateStatus: VerificationStatus,
      status: LegalStatus,
      statusVerification: VerificationStatus,
      jurisdiction: z.enum(["national", "dong_nai", "university", "other"]),
      attachments: z.array(z.object({ label: z.string(), url: z.string().url() })).default([]),
    })
    .nullable(),
  version: z.number().int().min(1),
  analysisId: z.string().nullable(),
  /** Short copy of the AI "At a Glance" (TL;DR / DO / WHEN) for list views. */
  aiBrief: z
    .object({
      tldr: z.string(),
      docType: z.string(),
      status: z.string(),
      do: z.string().nullable(),
      when: z.string().nullable(),
      topRole: z.string().nullable(),
      topLevel: z.number().nullable(),
    })
    .nullable()
    .optional(),
});
export type Item = z.infer<typeof Item>;

export const DocumentVersion = z.object({
  id: z.string(),
  itemId: z.string(),
  version: z.number().int().min(1),
  contentHash: z.string(),
  capturedAt: instant,
  title: z.string(),
  diffSummary: z.string().max(2000).nullable(),
});

export const Evidence = z.object({
  id: z.string(),
  itemId: z.string(),
  sourceUrl: z.string().url(),
  /** Exact text copied from the source; must be found verbatim (normalised) in the fetched text. */
  quote: z.string().min(1).max(1000),
  locator: z.string().max(200).nullable(), // "Điều 12, khoản 2" / "trang 3" / "danh sách Công báo"
  capturedAt: instant,
  contentHash: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  producedBy: z.enum(["parser", "ai", "owner"]),
});
export type Evidence = z.infer<typeof Evidence>;

export const LegalEventType = z.enum([
  "issued",
  "published",
  "effective",
  "provision_effective",
  "transitional_deadline",
  "report_deadline",
  "expiry",
  "repeal",
  "replacement",
]);

export const LegalEvent = z.object({
  v: z.number().int().default(SCHEMA_VERSION),
  id: z.string(),
  itemId: z.string(),
  type: LegalEventType,
  date: dateOnly,
  /** e.g. "Điều 5" for provision-level dates; null for the whole document. */
  provision: z.string().max(200).nullable(),
  label: z.string().max(300),
  evidenceIds: z.array(z.string()),
  verification: VerificationStatus,
  /** Reminders are only scheduled for events that are not ambiguous. */
  needsOwnerReview: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
});
export type LegalEvent = z.infer<typeof LegalEvent>;

export const DocumentRelation = z.object({
  id: z.string(),
  fromItemId: z.string(),
  toItemId: z.string().nullable(),
  toReference: z.string().max(300), // e.g. "Thông tư 08/2021/TT-BGDĐT"
  relation: z.enum(["cites", "amends", "replaces", "implements", "repeals", "guides"]),
  evidenceIds: z.array(z.string()),
  verification: VerificationStatus,
});

// ───────────────────────── Owner data ─────────────────────────

export const ReminderOffsets = [30, 14, 7, 3, 1, 0] as const;
export const ReminderRule = z.object({
  uid: z.string(),
  eventTypes: z.array(LegalEventType),
  offsetsDays: z.array(z.number().int().min(0).max(365)),
  channels: z.array(z.enum(["in_app", "push"])),
  enabled: z.boolean(),
});
export type ReminderRule = z.infer<typeof ReminderRule>;

export const Reminder = z.object({
  id: z.string(), // = reminderKey
  uid: z.string(),
  eventId: z.string(),
  itemId: z.string(),
  offsetDays: z.number().int(),
  channel: z.enum(["in_app", "push"]),
  fireAt: instant,
  eventDate: dateOnly,
  status: z.enum(["pending", "delivered", "cancelled"]),
  deliveredAt: nInstant,
  late: z.boolean().default(false),
});
export type Reminder = z.infer<typeof Reminder>;

export const Notification = z.object({
  id: z.string(),
  uid: z.string(),
  createdAt: instant,
  title: z.string().max(200),
  body: z.string().max(1000),
  itemId: z.string().nullable(),
  reminderId: z.string().nullable(),
  readAt: nInstant,
  /** Telegram outbox: "pending" only when a chat is linked; "digest" = sent inside the morning message. */
  tg: z.enum(["pending", "sent", "digest", "skipped", "failed"]).optional(),
  tgAttempts: z.number().int().optional(),
  /** Mirrors a Mật document: the title is never sent outside the app. */
  private: z.boolean().optional(),
});
export type Notification = z.infer<typeof Notification>;

export const TaskStatus = z.enum(["proposed", "todo", "in_progress", "done", "dismissed"]);
export const Task = z.object({
  v: z.number().int().default(SCHEMA_VERSION),
  id: z.string(),
  uid: z.string(),
  title: z.string().min(1).max(300),
  notes: z.string().max(4000).nullable(),
  dueDate: nDate,
  priority: z.enum(["low", "normal", "high", "urgent"]),
  status: TaskStatus,
  snoozedUntil: nInstant,
  evidenceItemIds: z.array(z.string()).default([]),
  /** AI-proposed tasks stay "proposed" until the owner accepts. */
  origin: z.enum(["owner", "ai_suggested"]),
  createdAt: instant,
  updatedAt: instant,
});
export type Task = z.infer<typeof Task>;
export const TaskInput = Task.pick({ title: true, notes: true, dueDate: true, priority: true, status: true, evidenceItemIds: true }).partial({
  notes: true,
  dueDate: true,
  priority: true,
  status: true,
  evidenceItemIds: true,
});

export const ReadState = z.object({
  uid: z.string(),
  itemId: z.string(),
  readAt: nInstant,
  saved: z.boolean(),
  pinned: z.boolean(),
  snoozedUntil: nInstant,
});
export type ReadState = z.infer<typeof ReadState>;

export const Preferences = z.object({
  uid: z.string(),
  /** Snapshot of the last *successful* Glance visit; "new since" is computed against it. */
  lastGlanceVisitAt: nInstant,
  reminderOffsets: z.array(z.number().int()).default([30, 14, 7, 3, 1, 0]),
  allowCloudAiForInternal: z.boolean().default(false),
  aiPrivacyAcknowledgedAt: nInstant,
  theme: z.enum(["light", "dark", "system"]).default("system"),
});
export type Preferences = z.infer<typeof Preferences>;

// ───────────────────────── Private DNU documents ─────────────────────────

export const PrivateDocument = z.object({
  v: z.number().int().default(SCHEMA_VERSION),
  id: z.string(),
  uid: z.string(),
  driveFileId: z.string().nullable(),
  fileName: z.string().max(300),
  mimeType: z.enum([
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "image/png",
    "image/jpeg",
  ]),
  sizeBytes: z.number().int().min(1),
  sha256: z.string().length(64),
  classification: Visibility,
  /** Owner explicitly confirmed cloud-AI processing is authorised for this file. */
  cloudAiAuthorized: z.boolean(),
  category: z.string().max(100).nullable(),
  /** Topic (chủ đề) within the group, from the owner's taxonomy; the tree view's branch. */
  topic: z.string().max(120).nullable().default(null),
  /** Owner ticked "Đã xử lý". */
  done: z.boolean().default(false),
  /** "Chỉ lưu tham khảo": kept for reference, nothing to do — no reminders, not counted as pending. */
  reference: z.boolean().default(false),
  /** When it was marked "Đã xử lý" (đúng hạn / trễ hạn). Null for older marks. */
  doneAt: instant.nullable().default(null),
  /** Nhật ký xử lý: what the owner did, when; optional link (e.g. the file submitted). */
  log: z.array(z.object({ id: z.string().max(40), at: instant, text: z.string().min(1).max(500), url: z.string().url().max(1000).nullable() })).max(50).default([]),
  /** Ngày nhận (from "VB ĐẾN dd.mm.yyyy", else the day it was added) and its năm học ("2026-2027"). */
  receivedDate: nDate.default(null),
  schoolYear: z.string().regex(/^\d{4}-\d{4}$/).nullable().default(null),
  /** Fields read from the file's text by Google Drive OCR + the NĐ 30 rules (no AI); suggestions. */
  textRead: z
    .object({
      at: instant,
      method: z.literal("drive_ocr"),
      chars: z.number().int(),
      kind: z.string().nullable(),
      fields: z.object({ number: z.string().nullable(), issuer: z.string().nullable(), signatory: z.string().nullable(), issuedDate: nDate, subject: z.string().nullable() }),
      deadlines: z.array(z.object({ date: dateOnly, quote: z.string() })),
    })
    .nullable()
    .default(null),
  year: z.number().int().min(1990).max(2100).nullable(),
  unit: z.string().max(200).nullable(),
  issuer: z.string().max(200).nullable(),
  number: z.string().max(100).nullable(),
  signatory: z.string().max(200).nullable(),
  issuedDate: nDate,
  /** Trích yếu / subject line. */
  subject: z.string().max(500).nullable().default(null),
  /** Main deadline the document imposes (date-only, VN). Creates an owner task + reminders. */
  deadline: nDate.default(null),
  notes: z.string().max(4000).nullable().default(null),
  /** Last AI extraction (suggestions; the owner applies them). */
  extraction: z
    .object({
      model: z.string(),
      createdAt: instant,
      quoteCheck: z.literal("not_verifiable_file"),
      fields: z.object({ number: z.string().nullable(), issuer: z.string().nullable(), signatory: z.string().nullable(), issuedDate: nDate, subject: z.string().nullable() }),
      summary: z.array(z.string()),
      /** Loại văn bản (công văn, thông báo, kế hoạch…) as read by AI. */
      kind: z.string().nullable().optional(),
      /** Owner's DNU taxonomy group and topic (dnuGroups.ts). */
      group: z.string().nullable().optional(),
      topic: z.string().nullable().optional(),
      deadlines: z.array(z.object({ date: dateOnly, task: z.string(), quote: z.string().nullable() })),
      recipients: z.array(z.string()),
    })
    .nullable()
    .default(null),
  uploadState: z.enum(["pending", "uploading", "stored", "failed"]),
  ocrState: z.enum(["not_needed", "unavailable", "pending", "done", "failed"]),
  archived: z.boolean(),
  /** "upload" (owner uploaded in the app) or "drive_import" (owner's Apps Script copied a file shared with them). */
  source: z.enum(["upload", "drive_import"]).default("upload"),
  /** Drive link of the owner's copy (imports are opened on Drive, not proxied by the Worker). */
  driveUrl: z.string().url().nullable().default(null),
  /** Original shared file and who shared it (imports only). */
  sourceFileId: z.string().max(200).nullable().default(null),
  sharedBy: z.string().max(200).nullable().default(null),
  /** Owner asked for AI on an import whose content the Worker does not hold; the script resends it. */
  aiRequested: z.boolean().default(false),
  createdAt: instant,
  updatedAt: instant,
});
export type PrivateDocument = z.infer<typeof PrivateDocument>;

// ───────────────────────── Sync status & usage ─────────────────────────

export const SyncState = z.enum(["fresh", "partial", "stale", "syncing", "ai_pending", "failed", "offline", "never_synced"]);
export type SyncState = z.infer<typeof SyncState>;

export const SyncScope = z.enum([
  "glance",
  "news",
  "national_policy",
  "dong_nai",
  "legal",
  "dnu",
  "universities",
  "benchmark",
  "ai",
  "sources",
  "tasks",
  "settings",
]);
export type SyncScope = z.infer<typeof SyncScope>;

export const SyncStatus = z.object({
  scope: SyncScope,
  state: SyncState,
  lastSuccessAt: nInstant,
  lastAttemptAt: nInstant,
  lastNewContentAt: nInstant,
  nextScheduledAt: nInstant,
  message: z.string().max(300).nullable(),
  sourcesTotal: z.number().int().min(0).nullable(),
  sourcesFailing: z.number().int().min(0).nullable(),
});
export type SyncStatus = z.infer<typeof SyncStatus>;

export const UsageCounter = z.object({
  id: z.string(), // "gemini_<YYYY-MM-DD in quota tz>"
  provider: z.literal("gemini"),
  windowStart: instant,
  windowEnd: instant,
  calls: z.number().int().min(0),
  estInputTokens: z.number().int().min(0),
  estOutputTokens: z.number().int().min(0),
  rateLimited: z.number().int().min(0),
  blockedUntil: nInstant,
});
export type UsageCounter = z.infer<typeof UsageCounter>;

export const AuditLog = z.object({
  id: z.string(),
  at: instant,
  actor: z.enum(["owner", "system", "collector"]),
  action: z.string().max(100),
  target: z.string().max(200).nullable(),
  /** Never contains document text, tokens, or file contents. */
  detail: z.string().max(500).nullable(),
});
export type AuditLog = z.infer<typeof AuditLog>;
