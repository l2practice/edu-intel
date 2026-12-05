import type { Env } from "./env";

export class HttpError extends Error {
  constructor(public readonly status: number, public readonly code: string, message?: string) {
    super(message ?? code);
  }
}

export function corsHeaders(env: Env, req: Request): Record<string, string> {
  const origin = req.headers.get("Origin");
  const allowed = env.ENVIRONMENT === "local" && origin?.startsWith("http://localhost:") ? origin : env.ALLOWED_ORIGIN;
  return {
    "Access-Control-Allow-Origin": origin && origin === allowed ? origin : env.ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type,Content-Range,X-Upload-Offset",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // Private API responses must never land in shared caches or the SW cache.
  "Cache-Control": "no-store, private",
};

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...SECURITY_HEADERS, ...extra } });
}

export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: e.code, message: e.message }, e.status);
  // Request validation (zod) is the caller's mistake: say which fields, never a bare 500.
  if (e instanceof Error && e.name === "ZodError" && Array.isArray((e as { issues?: unknown }).issues)) {
    const issues = (e as unknown as { issues: { path: (string | number)[]; message: string }[] }).issues;
    const what = issues.slice(0, 3).map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    return json({ error: "invalid_request", message: `Dữ liệu gửi lên không hợp lệ (${what})`.slice(0, 300) }, 400);
  }
  // Known setup failures get a fixed, actionable message (never the raw text, which could carry URLs).
  const msg = e instanceof Error ? e.message : "";
  const known = classifySetupError(msg);
  if (known) {
    console.error("setup", known.code);
    return json({ error: known.code, message: known.message }, 503);
  }
  // Log name + message with URLs and long opaque strings redacted, so `wrangler tail` can diagnose.
  console.error("unhandled", e instanceof Error ? `${e.name}: ${redact(e.message)}` : typeof e);
  return json({ error: "internal", message: "Lỗi máy chủ" }, 500);
}

export function redact(s: string): string {
  return s.replace(/https?:\/\/\S+/g, "<url>").replace(/[A-Za-z0-9_\-.]{40,}/g, "<redacted>").slice(0, 300);
}

export function classifySetupError(msg: string): { code: string; message: string } | null {
  if (/^firestore 400:/.test(msg) && /index/i.test(msg))
    return { code: "firestore_index_missing", message: "Firestore chưa có chỉ mục (index). Chạy: npx firebase-tools deploy --only firestore --project <dự án>, đợi vài phút rồi thử lại." };
  if (/^firestore HTTP 429/.test(msg))
    return { code: "firestore_quota", message: "Firestore đã dùng hết hạn mức miễn phí trong ngày. Hạn mức đặt lại lúc 15:00 (giờ Việt Nam); dữ liệu không mất." };
  if (/^firestore HTTP 403/.test(msg)) return { code: "firestore_forbidden", message: "Service account không có quyền Firestore (cần vai trò Cloud Datastore User)." };
  if (/^firestore HTTP 404/.test(msg)) return { code: "firestore_missing", message: "Chưa tạo cơ sở dữ liệu Firestore (Firebase console → Firestore Database → Create database)." };
  if (/service account token exchange failed|invalid service account json|GCP_SERVICE_ACCOUNT_JSON/.test(msg))
    return { code: "service_account_invalid", message: "Khoá service account (GCP_SERVICE_ACCOUNT_JSON) sai hoặc chưa đặt." };
  return null;
}

export async function readJson<T>(req: Request, maxBytes = 64 * 1024): Promise<T> {
  const len = Number(req.headers.get("Content-Length") ?? "0");
  if (len > maxBytes) throw new HttpError(413, "payload_too_large");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "payload_too_large");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}
