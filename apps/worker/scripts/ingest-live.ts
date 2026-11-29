/**
 * Live ingestion run with the SAME pipeline the Worker uses, against real sources, into an
 * in-memory store. Writes data/ingest-snapshot.json (git-ignored) and prints an honest report.
 *
 *   npm run ingest:live                 # default sources
 *   npm run ingest:live -- tuoitre_giaoduc congbao_bgddt
 *
 * Proves end-to-end ingestion without Firebase credentials. It does NOT prove Firestore
 * persistence or Cloudflare deployment.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { formatVnDateTime, SEED_SOURCES } from "@eduintel/shared";
import type { Env } from "../src/env";
import { cronTick, processSource } from "../src/scheduler";
import { MemoryStore } from "../src/store/memory";
import { COL } from "../src/store/types";

const ids = process.argv.slice(2);
const wanted = ids.length ? ids : ["congbao_bgddt", "tuoitre_giaoduc", "thanhnien_giaoduc", "gdtd_home", "vnexpress_giaoduc", "moet"];
const env = { ENVIRONMENT: "local", OWNER_UID: "local-owner", FIREBASE_PROJECT_ID: "demo", ALLOWED_ORIGIN: "http://localhost:5173", GEMINI_MODEL: "gemini-flash-lite-latest", GEMINI_ENABLED: "false" } as Env;

const store = new MemoryStore();
for (const s of SEED_SOURCES) await store.createIfAbsent(COL.sources, s.id, s as never);

const now = new Date();
console.log(`Live ingest at ${formatVnDateTime(now.toISOString())}`);
for (const id of wanted) {
  const s = SEED_SOURCES.find((x) => x.id === id);
  if (!s) {
    console.log(`  ${id}: unknown source id`);
    continue;
  }
  if (s.adapter === "manual" || s.adapter === "sitemap" || (s.adapter === "html_list" && !s.listConfig)) {
    console.log(`  ${id}: adapter "${s.adapter}" not implemented — skipped (not counted as tested)`);
    continue;
  }
  const out = await processSource(store, env, { ...s, enabled: true }, undefined, now, "local_cli");
  const c = out.check;
  console.log(`  ${id}: ${c.outcome.toUpperCase()} http=${c.httpStatus ?? "-"} seen=${c.itemsSeen} new=${c.itemsNew} ${c.durationMs}ms ${c.error ? `error="${c.error}"` : ""}`);
}

// Second pass immediately: must be idempotent (no new items, no duplicate reminders).
const before = store.dump();
const itemCount = Object.keys(before[COL.items] ?? {}).length;
const remCount = Object.keys(before[COL.reminders("local-owner")] ?? {}).length;
for (const id of wanted.filter((x) => ["congbao_bgddt", "tuoitre_giaoduc"].includes(x))) {
  const s = SEED_SOURCES.find((x) => x.id === id)!;
  const out = await processSource(store, env, s, undefined, new Date(now.getTime() + 1000), "local_cli");
  console.log(`  re-run ${id}: new=${out.check.itemsNew} changed=${out.check.itemsChanged}`);
}
const after = store.dump();
console.log(`Idempotency: items ${itemCount} → ${Object.keys(after[COL.items] ?? {}).length}, reminders ${remCount} → ${Object.keys(after[COL.reminders("local-owner")] ?? {}).length}`);

// Deliver reminders as of now (shows which would fire today).
const tick = await cronTick(store, { ...env, SCHEDULER_BATCH: "1" }, new Date(now.getTime() + 2000));
console.log(`cron tick: leased=${tick.leased} reminders delivered now=${tick.reminders}`);

const dump = store.dump();
const legal = Object.values(dump[COL.items] ?? {}).filter((i) => (i as { kind: string }).kind === "legal") as { title: string; legal: { identity: { number: string }; effectiveDate: string | null; status: string } }[];
console.log("\nLegal documents (Công báo):");
for (const l of legal.slice(0, 8)) console.log(`  ${l.legal.identity.number} | hiệu lực ${l.legal.effectiveDate ?? "?"} | ${l.legal.status} | ${l.title.slice(0, 70)}`);
const events = Object.values(dump[COL.legalEvents] ?? {}) as { type: string; date: string; verification: string }[];
console.log(`Events: ${events.length} (${events.filter((e) => e.type === "effective").length} effective), reminders pending: ${Object.values(dump[COL.reminders("local-owner")] ?? {}).filter((r) => (r as { status: string }).status === "pending").length}`);

mkdirSync(new URL("../../../data/", import.meta.url), { recursive: true });
writeFileSync(new URL("../../../data/ingest-snapshot.json", import.meta.url), JSON.stringify({ capturedAt: now.toISOString(), store: dump }, null, 1));
console.log("\nSnapshot: data/ingest-snapshot.json (git-ignored)");
