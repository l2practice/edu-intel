/** SHA-256 hex via WebCrypto (Workers, Node ≥ 20, browsers). */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const buf = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Short, Firestore-safe document id derived from a key (no "/" ever). */
export async function docIdFor(prefix: string, key: string): Promise<string> {
  return `${prefix}_${(await sha256Hex(key)).slice(0, 32)}`;
}
