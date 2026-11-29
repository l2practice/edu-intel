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
import { emptyState } from "@worker/ingest";
import { processSource } from "@worker/scheduler";
import { MemoryStore } from "@worker/store/memory";
import { COL } from "@worker/store/types";
import congbao from "../../../../tests/fixtures/congbao-bgddt.html?raw";
import thanhnien from "../../../../tests/fixtures/thanhnien.xml?raw";
import tuoitre from "../../../../tests/fixtures/tuoitre.xml?raw";
import type { Transport } from "../lib/api";

export const DEMO_CAPTURED_AT = "2026-11-29T05:00:00.000Z";
/** Frozen demo clock (2 h after capture) so relative times and windows stay meaningful later. */
export const DEMO_NOW = new Date(Date.parse(DEMO_CAPTURED_AT) + 2 * 3_600_000);

const env: Env = {
  ENVIRONMENT: "local",
  FIREBASE_PROJECT_ID: "demo",
  OWNER_UID: "demo-owner",
  ALLOWED_ORIGIN: "http://localhost",
  GEMINI_MODEL: "gemini-2.5-flash-lite",
  GEMINI_ENABLED: "false",
  DEV_AUTH_BYPASS: "true",
};

let store: MemoryStore | null = null;

async function seed(): Promise<MemoryStore> {
  const s = new MemoryStore();
  for (const src of SEED_SOURCES) await s.createIfAbsent(COL.sources, src.id, src as never);
  const captured = new Date(DEMO_CAPTURED_AT);
  const bodies: Record<string, string> = { congbao_bgddt: congbao, tuoitre_giaoduc: tuoitre, thanhnien_giaoduc: thanhnien };
  for (const [id, body] of Object.entries(bodies)) {
    const src = SEED_SOURCES.find((x) => x.id === id)!;
    await processSource(s, env, src, emptyState(id), captured, "local_cli", body);
  }
  return s;
}

/** Network fetch is disabled in demo: any attempt (refresh, AI) fails honestly. */
const noNetwork = (async () => {
  throw new Error("DEMO: không có kết nối mạng");
}) as unknown as typeof fetch;

export function demoTransport(): Transport {
  return async (method, path, body) => {
    store ??= await seed();
    const url = new URL(`http://localhost${path}`);
    const req = new Request(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined || method === "GET" ? undefined : JSON.stringify(body) });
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
