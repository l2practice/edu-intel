/**
 * In-memory file store used ONLY when ENVIRONMENT=local and Google Drive is not configured
 * (DEMO in the browser, or `wrangler dev`). Files vanish when the page/process reloads.
 * Never used in production: Drive is the only persistent store for private originals.
 */
const files = new Map<string, { chunks: Uint8Array[]; size: number; total: number }>();

export const isLocalSession = (s: string) => s.startsWith("local://");
export const isLocalFile = (id: string | null | undefined) => !!id && id.startsWith("local:");

export function localStart(docId: string, total: number): string {
  files.set(docId, { chunks: [], size: 0, total });
  return `local://${docId}`;
}

export function localPut(session: string, body: ArrayBuffer, start: number): { done: true; fileId: string } | { done: false; nextOffset: number } {
  const id = session.slice("local://".length);
  const f = files.get(id);
  if (!f) throw new Error("upload session expired");
  if (start !== f.size) return { done: false, nextOffset: f.size };
  f.chunks.push(new Uint8Array(body));
  f.size += body.byteLength;
  return f.size >= f.total ? { done: true, fileId: `local:${id}` } : { done: false, nextOffset: f.size };
}

export function localGet(fileId: string): Uint8Array | null {
  const f = files.get(fileId.slice("local:".length));
  if (!f) return null;
  const out = new Uint8Array(f.size);
  let off = 0;
  for (const c of f.chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export function localDelete(fileId: string) {
  files.delete(fileId.slice("local:".length));
}
