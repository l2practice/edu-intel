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

/**
 * FNV-1a 64-bit (as two 32-bit lanes), hex. NOT cryptographic: used only for IDs that are
 * namespaced under an already-SHA-256-derived item id (evidence/event ids, cluster keys), where
 * stability matters and collisions are confined to one item. Saves Worker CPU vs. WebCrypto.
 */
export function fnv1a64(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
