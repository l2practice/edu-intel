/**
 * Measure Firestore document reads per request / cron tick on the captured DEMO data.
 * Firestore bills 1 read per returned document (min 1 per query).  Run: npx tsx apps/worker/scripts/read-budget.ts
 */
import { readFileSync } from "node:fs";
import { SEED_SOURCES } from "@eduintel/shared";
import { dispatch } from "../src/api";
import type { Env } from "../src/env";
import { cronTick, processSource, loadSources } from "../src/scheduler";
import { MemoryStore } from "../src/store/memory";
import { COL } from "../src/store/types";

class CountingStore extends MemoryStore {
  reads = 0;
  override async get<T>(col: string, id: string) { this.reads++; return super.get<T>(col, id); }
  override async getMany<T>(col: string, ids: string[]) { const m = await super.getMany<T>(col, ids); this.reads += Math.max(m.size, ids.length ? 1 : 0); return m; }
  override async query<T>(col: string, q: Parameters<MemoryStore["query"]>[1]) { const r = await super.query<T>(col, q); this.reads += Math.max(r.length, 1); return r; }
}
const snap = JSON.parse(readFileSync(new URL("../../web/src/demo/snapshot.json", import.meta.url), "utf8"));
const env: Env = { ENVIRONMENT: "local", FIREBASE_PROJECT_ID: "demo", OWNER_UID: "demo-owner", ALLOWED_ORIGIN: "http://localhost", GEMINI_MODEL: "x", GEMINI_ENABLED: "false", DEV_AUTH_BYPASS: "true" };
const now = new Date(Date.parse(snap.capturedAt) + 2 * 3_600_000);
const store = new CountingStore();
store.load(snap.store);
for (const s of SEED_SOURCES) await store.createIfAbsent(COL.sources, s.id, s as never);
await loadSources(store, now); // build snapshot
const noNet = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
const measure = async (label: string, f: () => Promise<unknown>) => { store.reads = 0; await f(); console.log(`${String(store.reads).padStart(6)}  ${label}`); };
const get = (path: string) => dispatch({ req: new Request(`http://localhost${path}`), env, store, url: new URL(`http://localhost${path}`), now, fetchImpl: noNet });
console.log("reads  request");
for (const p of ["/api/status", "/api/glance?window=7d", "/api/items?kind=news&limit=40", "/api/items?scope=dong_nai&limit=40", "/api/items?q=th%C3%B4ng%20t%C6%B0&limit=40", "/api/matrix", "/api/docs", "/api/tasks", "/api/notifications", "/api/ai/usage", "/api/sources", "/api/prefs"])
  await measure(p, () => get(p).catch((e) => console.log("   (err)", p, (e as Error).message)));
await measure("cronTick (fetch fails)", () => cronTick(store, env, now, noNet));
const tt = store.dump()[COL.sources]!["tuoitre_giaoduc"] as never;
const xml = readFileSync(new URL("../../../tests/fixtures/tuoitre.xml", import.meta.url), "utf8");
await measure("processSource tuoitre (30 known items)", () => processSource(store, env, tt, undefined, now, "local_cli", xml));
console.log("--- repeat views (warm isolate cache + read index)");
for (const p of ["/api/glance?window=7d", "/api/status", "/api/items?kind=news&limit=40", "/api/items?q=th%C3%B4ng%20t%C6%B0&limit=40"])
  await measure(p + " (again)", () => get(p));
