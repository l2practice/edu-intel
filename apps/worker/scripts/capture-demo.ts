/**
 * Capture a DEMO snapshot: run every enabled, runnable seed source live through the real pipeline
 * into an in-memory store and save the result for the web app's DEMO mode.
 *   NODE_USE_ENV_PROXY=1 npx tsx apps/worker/scripts/capture-demo.ts
 * Output: apps/web/src/demo/snapshot.json (public data only: titles, links, excerpts, dates).
 */
import { writeFileSync } from "node:fs";
import { SEED_SOURCES } from "@eduintel/shared";
import type { Env } from "../src/env";
import { adapterSupported, processSource } from "../src/scheduler";
import { MemoryStore } from "../src/store/memory";
import { COL } from "../src/store/types";

const env = { ENVIRONMENT: "local", OWNER_UID: "demo-owner", FIREBASE_PROJECT_ID: "demo", ALLOWED_ORIGIN: "http://localhost", GEMINI_MODEL: "gemini-flash-lite-latest", GEMINI_ENABLED: "false" } as Env;
const store = new MemoryStore();
for (const s of SEED_SOURCES) await store.createIfAbsent(COL.sources, s.id, s as never);
const now = new Date();
const runnable = SEED_SOURCES.filter((s) => s.enabled && adapterSupported(s));
const queue = [...runnable];
// Small concurrency, one request per host at a time.
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const out = await processSource(store, env, s, undefined, now, "local_cli", undefined, undefined, 80);
      console.log(`${s.id.padEnd(22)} ${out.check.outcome.padEnd(8)} seen=${out.check.itemsSeen} new=${out.check.itemsNew}${out.check.error ? ` ${out.check.error}` : ""}`);
    }
  }),
);
const d = store.dump();
const keep = [COL.sources, COL.sourceState, COL.sourceChecks, COL.items, COL.versions, COL.evidence, COL.legalEvents, COL.reminders("demo-owner")];
const snapshot = { capturedAt: now.toISOString(), store: Object.fromEntries(keep.filter((k) => d[k]).map((k) => [k, d[k]])) };
writeFileSync(new URL("../../web/src/demo/snapshot.json", import.meta.url), JSON.stringify(snapshot));
console.log(`items=${Object.keys(d[COL.items] ?? {}).length}`);
