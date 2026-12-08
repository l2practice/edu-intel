import { API_BASE } from "./config";

/**
 * Transport-agnostic API client. In production it calls the Worker with a Firebase ID token;
 * in DEMO mode it calls the same Worker router in-browser over an in-memory store.
 */
export type Transport = (method: string, path: string, body?: unknown, init?: { raw?: boolean }) => Promise<Response>;

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public data?: unknown) {
    super(message);
  }
}

let transport: Transport | null = null;
export let mode: "live" | "demo" | "unset" = "unset";

export function setTransport(t: Transport, m: "live" | "demo") {
  transport = t;
  mode = m;
}

export function clearTransport() {
  transport = null;
  mode = "unset";
}

/**
 * Firebase ID tokens live one hour. A token cached across sleep or a long-open tab can reach the
 * Worker expired (401 invalid_token): fetch a fresh one and retry the request once.
 */
export function httpTransport(getToken: (forceRefresh?: boolean) => Promise<string | null>): Transport {
  return async (method, path, body) => {
    const raw = body instanceof ArrayBuffer || body instanceof Blob;
    const ctype = body instanceof Blob ? body.type || "application/octet-stream" : body instanceof ArrayBuffer ? "application/octet-stream" : "application/json";
    const send = async (force: boolean) => {
      const token = await getToken(force);
      if (!token) throw new ApiError(401, "unauthenticated", "Chưa đăng nhập");
      return fetch(`${API_BASE}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": ctype } : {}) },
        body: body === undefined ? undefined : raw ? (body as BodyInit) : JSON.stringify(body),
        cache: "no-store",
        credentials: "omit",
      });
    };
    const res = await send(false);
    if (res.status !== 401) return res;
    const code = ((await res.clone().json().catch(() => null)) as { error?: string } | null)?.error;
    return code === "invalid_token" || code === "unauthenticated" ? send(true) : res;
  };
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!transport) throw new ApiError(0, "no_transport", "Ứng dụng chưa được khởi tạo");
  let res: Response;
  try {
    res = await transport(method, path, body);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, "offline", navigator.onLine ? "Không kết nối được máy chủ" : "Bạn đang ngoại tuyến");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const d = data as { error?: string; message?: string } | null;
    throw new ApiError(res.status, d?.error ?? `http_${res.status}`, d?.message ?? `Lỗi HTTP ${res.status}`, data);
  }
  return data as T;
}

export async function apiRaw(method: string, path: string, body?: unknown): Promise<Response> {
  if (!transport) throw new ApiError(0, "no_transport", "Ứng dụng chưa được khởi tạo");
  return transport(method, path, body, { raw: true });
}

export const get = <T,>(p: string) => api<T>("GET", p);
export const post = <T,>(p: string, b?: unknown) => api<T>("POST", p, b ?? {});
export const patch = <T,>(p: string, b: unknown) => api<T>("PATCH", p, b);
export const del = <T,>(p: string) => api<T>("DELETE", p);
