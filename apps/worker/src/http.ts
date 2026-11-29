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
  // Never echo internal errors (could contain URLs with tokens); log a generic line only.
  console.error("unhandled", e instanceof Error ? e.name : typeof e);
  return json({ error: "internal", message: "Lỗi máy chủ" }, 500);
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
