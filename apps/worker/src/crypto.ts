/** AES-GCM and HMAC helpers (WebCrypto). */

const b64 = {
  enc: (u: Uint8Array) => btoa(String.fromCharCode(...u)),
  dec: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
};
export const b64url = {
  enc: (u: Uint8Array) => b64.enc(u).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  dec: (s: string) => b64.dec(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)),
};

async function aesKey(keyB64: string): Promise<CryptoKey> {
  const raw = b64.dec(keyB64);
  if (raw.length !== 32) throw new Error("TOKEN_ENC_KEY must be 32 bytes (base64)");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Encrypt with a random 96-bit IV; output "v1.<iv>.<ciphertext>" (base64url). AAD binds to purpose. */
export async function encryptSecret(plain: string, keyB64: string, aad: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, await aesKey(keyB64), new TextEncoder().encode(plain));
  return `v1.${b64url.enc(iv)}.${b64url.enc(new Uint8Array(ct))}`;
}

export async function decryptSecret(blob: string, keyB64: string, aad: string): Promise<string> {
  const [v, iv, ct] = blob.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("bad ciphertext format");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64url.dec(iv), additionalData: new TextEncoder().encode(aad) }, await aesKey(keyB64), b64url.dec(ct));
  return new TextDecoder().decode(pt);
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function hmacSign(secret: string, msg: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(msg));
  return b64url.enc(new Uint8Array(sig));
}

/** Constant-time verify via WebCrypto. */
export async function hmacVerify(secret: string, msg: string, sigB64url: string): Promise<boolean> {
  try {
    return await crypto.subtle.verify("HMAC", await hmacKey(secret), b64url.dec(sigB64url), new TextEncoder().encode(msg));
  } catch {
    return false;
  }
}
