/**
 * DEMO transport — explicit, isolated, labelled.
 * Runs the real Worker router (apps/worker/src/api.ts) in the browser over an in-memory store,
 * seeded by running the real ingestion pipeline on fixtures captured live on 29/11/2026.
 * No network calls are made; nothing is persisted; AI is off.
 */
import { SEED_SOURCES } from "@eduintel/shared";
import { dispatch } from "@worker/api";
import type { Env } from "@worker/env";
import { errorResponse } from "@worker/http";
import { MemoryStore } from "@worker/store/memory";
import { COL } from "@worker/store/types";
import snapshot from "./snapshot.json";
import type { Transport } from "../lib/api";

/** Snapshot captured live from all runnable sources (apps/worker/scripts/capture-demo.ts). */
export const DEMO_CAPTURED_AT: string = snapshot.capturedAt;
/** Frozen demo clock (2 h after capture) so relative times and windows stay meaningful later. */
export const DEMO_NOW = new Date(Date.parse(DEMO_CAPTURED_AT) + 2 * 3_600_000);

const env: Env = {
  ENVIRONMENT: "local",
  FIREBASE_PROJECT_ID: "demo",
  OWNER_UID: "demo-owner",
  ALLOWED_ORIGIN: "http://localhost",
  GEMINI_MODEL: "gemini-flash-lite-latest",
  GEMINI_ENABLED: "false",
  DEV_AUTH_BYPASS: "true",
};

let store: MemoryStore | null = null;

async function seed(): Promise<MemoryStore> {
  const s = new MemoryStore();
  s.load(snapshot.store as Record<string, Record<string, unknown>>);
  // Sources added after the snapshot still appear (as not yet run).
  for (const src of SEED_SOURCES) await s.createIfAbsent(COL.sources, src.id, src as never);
  return s;
}

/**
 * DEMO network policy: only the Gemini API (with the key you typed, kept in this tab's memory) and
 * the official gazette CDN are reachable; everything else fails honestly.
 */
const DEMO_HOSTS = ["generativelanguage.googleapis.com", "g7.cdnchinhphu.vn"];
const noNetwork = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (!DEMO_HOSTS.includes(url.hostname)) throw new Error("DEMO: không có kết nối mạng");
  return fetch(input, init);
}) as typeof fetch;

export function demoTransport(): Transport {
  return async (method, path, body) => {
    store ??= await seed();
    const url = new URL(`http://localhost${path}`);
    const raw = body instanceof ArrayBuffer || body instanceof Blob;
    const ctype = body instanceof Blob ? body.type || "application/octet-stream" : raw ? "application/octet-stream" : "application/json";
    const payload = body === undefined || method === "GET" ? undefined : raw ? await new Response(body as BodyInit).arrayBuffer() : JSON.stringify(body);
    const req = new Request(url, { method, headers: { "Content-Type": ctype, ...(payload instanceof ArrayBuffer ? { "Content-Length": String(payload.byteLength) } : {}) }, body: payload });
    try {
      return await dispatch({ req, env, store, url, now: DEMO_NOW, fetchImpl: noNetwork });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export function resetDemo() {
  store = null;
}
