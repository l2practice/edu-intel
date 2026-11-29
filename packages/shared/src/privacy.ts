import type { PrivateDocument } from "./schemas";

/**
 * The single gate every cloud-AI call on a private document must pass.
 * - confidential → never (no override exists).
 * - internal     → only if the owner globally acknowledged the provider's privacy terms AND
 *                  confirmed authorisation for this specific file.
 * - public       → allowed.
 */
export type CloudAiDecision = { allowed: true } | { allowed: false; reason: "confidential" | "not_authorized" | "privacy_not_acknowledged" };

export function cloudAiDecision(
  doc: Pick<PrivateDocument, "classification" | "cloudAiAuthorized">,
  prefs: { allowCloudAiForInternal: boolean; aiPrivacyAcknowledgedAt: string | null },
): CloudAiDecision {
  if (doc.classification === "confidential") return { allowed: false, reason: "confidential" };
  if (doc.classification === "public") return { allowed: true };
  if (!prefs.aiPrivacyAcknowledgedAt || !prefs.allowCloudAiForInternal) return { allowed: false, reason: "privacy_not_acknowledged" };
  if (!doc.cloudAiAuthorized) return { allowed: false, reason: "not_authorized" };
  return { allowed: true };
}

export const ALLOWED_UPLOAD_MIME = {
  "application/pdf": [[0x25, 0x50, 0x44, 0x46]], // %PDF
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [[0x50, 0x4b, 0x03, 0x04]], // ZIP
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [[0x50, 0x4b, 0x03, 0x04]],
  "image/png": [[0x89, 0x50, 0x4e, 0x47]],
  "image/jpeg": [[0xff, 0xd8, 0xff]],
} as const satisfies Record<PrivateDocument["mimeType"], number[][]>;

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Validate declared MIME against magic bytes and size. Never trusts the extension. */
export function validateUpload(mime: string, size: number, head: Uint8Array): { ok: true } | { ok: false; reason: string } {
  if (!(mime in ALLOWED_UPLOAD_MIME)) return { ok: false, reason: "Định dạng không được hỗ trợ" };
  if (size <= 0) return { ok: false, reason: "Tệp rỗng" };
  if (size > MAX_UPLOAD_BYTES) return { ok: false, reason: "Tệp vượt quá 25 MB" };
  const sigs = ALLOWED_UPLOAD_MIME[mime as keyof typeof ALLOWED_UPLOAD_MIME];
  const match = sigs.some((sig) => sig.every((b, i) => head[i] === b));
  if (!match) return { ok: false, reason: "Nội dung tệp không khớp định dạng khai báo" };
  return { ok: true };
}
