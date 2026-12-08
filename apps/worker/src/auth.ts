import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { Env } from "./env";
import { HttpError } from "./http";

/**
 * Firebase ID token verification (https://firebase.google.com/docs/auth/admin/verify-id-tokens):
 * RS256, kid from Google's securetoken JWKS, iss = https://securetoken.google.com/<project>,
 * aud = <project>, sub non-empty, auth_time in the past. Then: sub MUST equal OWNER_UID.
 */
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let jwks: JWTVerifyGetKey | null = null;

export interface AuthContext {
  uid: string;
}

export async function requireOwner(req: Request, env: Env, keyResolver?: JWTVerifyGetKey): Promise<AuthContext> {
  if (env.DEV_AUTH_BYPASS === "true") {
    if (env.ENVIRONMENT !== "local") throw new HttpError(500, "misconfigured", "DEV_AUTH_BYPASS chỉ dùng cục bộ");
    const host = new URL(req.url).hostname;
    if (host !== "localhost" && host !== "127.0.0.1") throw new HttpError(403, "forbidden");
    return { uid: env.OWNER_UID };
  }
  if (!env.FIREBASE_PROJECT_ID || !env.OWNER_UID) throw new HttpError(500, "misconfigured", "Thiếu FIREBASE_PROJECT_ID/OWNER_UID");
  const h = req.headers.get("Authorization") ?? "";
  const m = /^Bearer ([A-Za-z0-9._-]+)$/.exec(h);
  if (!m) throw new HttpError(401, "unauthenticated", "Chưa đăng nhập");
  const resolver = keyResolver ?? (jwks ??= createRemoteJWKSet(new URL(JWKS_URL)));
  let sub: string | undefined;
  try {
    const { payload } = await jwtVerify(m[1]!, resolver, {
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID,
      algorithms: ["RS256"],
      clockTolerance: 60,
    });
    if (typeof payload.auth_time === "number" && payload.auth_time * 1000 > Date.now() + 60_000) throw new Error("auth_time");
    sub = payload.sub;
  } catch {
    throw new HttpError(401, "invalid_token", "Phiên đăng nhập đã hết hạn: tải lại trang (hoặc Đăng xuất rồi đăng nhập lại)");
  }
  if (!sub || sub !== env.OWNER_UID) throw new HttpError(403, "not_owner", "Tài khoản này không có quyền truy cập");
  return { uid: sub };
}
