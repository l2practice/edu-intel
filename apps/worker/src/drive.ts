import type { PrivateDocument } from "@eduintel/shared";
import { b64url, decryptSecret, encryptSecret, hmacSign, hmacVerify } from "./crypto";
import type { Env } from "./env";
import { HttpError } from "./http";
import { COL, type DocStore } from "./store/types";

/**
 * Google Drive integration with the narrow `drive.file` scope: the app sees only files it
 * created. Originals live in a private app folder; we never create share links.
 * The refresh token is AES-GCM encrypted (TOKEN_ENC_KEY) before it is stored in Firestore.
 * NOTE: while the OAuth consent screen is in "Testing", Google expires refresh tokens after
 * ~7 days → the UI surfaces `reconnect_required` honestly.
 * STATUS: implemented and unit-tested with mocked Google endpoints; NOT tested live (no OAuth
 * client credentials in this environment).
 */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const FOLDER_NAME = "EduIntel (riêng tư)";
const AAD = "drive-refresh-token";

interface TokenDoc {
  enc: string;
  folderId: string | null;
  connectedAt: string;
  lastRefreshAt: string | null;
  status: "connected" | "reconnect_required";
}

export type DriveStatus = { state: "not_configured" | "not_connected" | "connected" | "reconnect_required" | "local_memory"; connectedAt: string | null; message: string };

export function driveConfigured(env: Env): boolean {
  return !!(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET && env.TOKEN_ENC_KEY && env.DRIVE_REDIRECT_URI);
}

export async function driveStatus(store: DocStore, env: Env, uid: string): Promise<DriveStatus> {
  if (!driveConfigured(env)) {
    if (env.ENVIRONMENT === "local") return { state: "local_memory", connectedAt: null, message: "Cục bộ/DEMO: tệp lưu tạm trong bộ nhớ, mất khi tải lại trang" };
    return { state: "not_configured", connectedAt: null, message: "Chưa cấu hình OAuth client / khoá mã hoá trên Worker" };
  }
  const t = await store.get<TokenDoc>(COL.secrets(uid), "drive");
  if (!t) return { state: "not_connected", connectedAt: null, message: "Chưa kết nối Google Drive" };
  return t.data.status === "connected"
    ? { state: "connected", connectedAt: t.data.connectedAt, message: "Đã kết nối" }
    : { state: "reconnect_required", connectedAt: t.data.connectedAt, message: "Token đã bị thu hồi hoặc hết hạn — cần kết nối lại" };
}

/** OAuth state = uid.exp.nonce signed with HMAC (TOKEN_ENC_KEY as HMAC key). 10-minute validity. */
export async function buildAuthUrl(env: Env, uid: string, now = Date.now()): Promise<string> {
  if (!driveConfigured(env)) throw new HttpError(503, "drive_not_configured");
  const payload = `${uid}.${now + 10 * 60_000}.${b64url.enc(crypto.getRandomValues(new Uint8Array(12)))}`;
  const state = `${payload}.${await hmacSign(env.TOKEN_ENC_KEY!, payload)}`;
  const p = new URLSearchParams({
    client_id: env.GOOGLE_OAUTH_CLIENT_ID!,
    redirect_uri: env.DRIVE_REDIRECT_URI!,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export async function verifyState(env: Env, state: string, now = Date.now()): Promise<string> {
  const parts = state.split(".");
  if (parts.length !== 4) throw new HttpError(400, "bad_state");
  const [uid, exp, nonce, sig] = parts as [string, string, string, string];
  if (!(await hmacVerify(env.TOKEN_ENC_KEY!, `${uid}.${exp}.${nonce}`, sig))) throw new HttpError(400, "bad_state");
  if (Number(exp) < now) throw new HttpError(400, "state_expired");
  if (uid !== env.OWNER_UID) throw new HttpError(403, "not_owner");
  return uid;
}

export async function handleCallback(store: DocStore, env: Env, code: string, state: string, f: typeof fetch = fetch): Promise<void> {
  const uid = await verifyState(env, state);
  const r = await f("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!, redirect_uri: env.DRIVE_REDIRECT_URI!, grant_type: "authorization_code" }),
  });
  if (!r.ok) throw new HttpError(502, "oauth_exchange_failed");
  const j = (await r.json()) as { refresh_token?: string; access_token: string; scope?: string };
  if (!j.refresh_token) throw new HttpError(502, "no_refresh_token", "Google không trả refresh token — hãy thu hồi quyền cũ và kết nối lại");
  if (j.scope && !j.scope.split(" ").includes(DRIVE_SCOPE)) throw new HttpError(400, "scope_not_granted");
  const doc: TokenDoc = { enc: await encryptSecret(j.refresh_token, env.TOKEN_ENC_KEY!, AAD), folderId: null, connectedAt: new Date().toISOString(), lastRefreshAt: null, status: "connected" };
  await store.commit([{ type: "set", col: COL.secrets(uid), id: "drive", data: doc as unknown as Record<string, unknown> }]);
}

/** Access token from the stored refresh token. invalid_grant ⇒ mark reconnect_required. */
export async function accessToken(store: DocStore, env: Env, uid: string, f: typeof fetch = fetch): Promise<{ token: string; folderId: string | null }> {
  const t = await store.get<TokenDoc>(COL.secrets(uid), "drive");
  if (!t) throw new HttpError(409, "drive_not_connected", "Chưa kết nối Google Drive");
  if (t.data.status !== "connected") throw new HttpError(409, "drive_reconnect_required", "Cần kết nối lại Google Drive");
  const refresh = await decryptSecret(t.data.enc, env.TOKEN_ENC_KEY!, AAD);
  const r = await f("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: refresh, client_id: env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!, grant_type: "refresh_token" }),
  });
  if (r.status === 400 || r.status === 401) {
    const body = await r.text();
    if (/invalid_grant|unauthorized_client/.test(body)) {
      await store.commit([{ type: "merge", col: COL.secrets(uid), id: "drive", data: { status: "reconnect_required" } }]);
      throw new HttpError(409, "drive_reconnect_required", "Token Google Drive đã bị thu hồi hoặc hết hạn — hãy kết nối lại");
    }
  }
  if (!r.ok) throw new HttpError(502, "drive_token_failed");
  const j = (await r.json()) as { access_token: string };
  return { token: j.access_token, folderId: t.data.folderId };
}

async function ensureFolder(store: DocStore, uid: string, token: string, folderId: string | null, f: typeof fetch): Promise<string> {
  if (folderId) {
    const chk = await f(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,trashed`, { headers: { Authorization: `Bearer ${token}` } });
    if (chk.ok && !((await chk.json()) as { trashed?: boolean }).trashed) return folderId;
  }
  const r = await f("https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }),
  });
  if (!r.ok) throw new HttpError(502, "drive_folder_failed");
  const id = ((await r.json()) as { id: string }).id;
  await store.commit([{ type: "merge", col: COL.secrets(uid), id: "drive", data: { folderId: id } }]);
  return id;
}

/** Start a resumable upload. The session URI stays server-side (stored on the doc record). */
export async function startResumable(store: DocStore, env: Env, uid: string, doc: PrivateDocument, f: typeof fetch = fetch): Promise<string> {
  const { token, folderId } = await accessToken(store, env, uid, f);
  const folder = await ensureFolder(store, uid, token, folderId, f);
  const r = await f("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size,md5Checksum", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": doc.mimeType, "X-Upload-Content-Length": String(doc.sizeBytes) },
    body: JSON.stringify({ name: doc.fileName, parents: [folder], appProperties: { eduintelId: doc.id, sha256: doc.sha256, classification: doc.classification } }),
  });
  if (r.status === 403) {
    const t = await r.text();
    if (/storageQuotaExceeded/.test(t)) throw new HttpError(507, "drive_full", "Google Drive đã đầy");
    throw new HttpError(403, "drive_forbidden");
  }
  if (!r.ok) throw new HttpError(502, "drive_upload_init_failed");
  const loc = r.headers.get("Location");
  if (!loc?.startsWith("https://www.googleapis.com/upload/drive/")) throw new HttpError(502, "drive_bad_session");
  return loc;
}

/**
 * Forward one chunk (multiple of 256 KiB except the last) to the session URI.
 * Returns {done, fileId} or the next offset reported by Drive (for resume after errors).
 */
export async function putChunk(store: DocStore, env: Env, uid: string, sessionUri: string, body: ArrayBuffer, start: number, total: number, f: typeof fetch = fetch): Promise<{ done: true; fileId: string } | { done: false; nextOffset: number }> {
  if (!sessionUri.startsWith("https://www.googleapis.com/upload/drive/")) throw new HttpError(400, "bad_session");
  const end = start + body.byteLength - 1;
  const r = await f(sessionUri, { method: "PUT", headers: { "Content-Range": `bytes ${start}-${end}/${total}` }, body });
  if (r.status === 200 || r.status === 201) return { done: true, fileId: ((await r.json()) as { id: string }).id };
  if (r.status === 308) {
    const range = r.headers.get("Range");
    return { done: false, nextOffset: range ? Number(range.split("-")[1]) + 1 : 0 };
  }
  if (r.status === 404 || r.status === 410) throw new HttpError(410, "upload_session_expired", "Phiên tải lên đã hết hạn — hãy tải lại");
  throw new HttpError(502, "drive_chunk_failed");
}

export async function downloadFile(store: DocStore, env: Env, uid: string, fileId: string, f: typeof fetch = fetch): Promise<Response> {
  const { token } = await accessToken(store, env, uid, f);
  const r = await f(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 404) throw new HttpError(404, "drive_file_missing", "Không tìm thấy tệp trên Drive (có thể đã bị xoá)");
  if (!r.ok) throw new HttpError(502, "drive_download_failed");
  return r;
}

export async function trashFile(store: DocStore, env: Env, uid: string, fileId: string, f: typeof fetch = fetch): Promise<void> {
  const { token } = await accessToken(store, env, uid, f);
  const r = await f(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  });
  if (!r.ok && r.status !== 404) throw new HttpError(502, "drive_trash_failed");
}
