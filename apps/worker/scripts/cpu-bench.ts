/** Rough CPU cost of parse+normalize per source on a live-captured page (Node, not workerd). */
import { SEED_SOURCES } from "@eduintel/shared";
import { normalize } from "../src/ingest";

const urls: Record<string, string> = { congbao_bgddt: SEED_SOURCES.find((s) => s.id === "congbao_bgddt")!.url, tuoitre_giaoduc: "https://tuoitre.vn/rss/giao-duc.rss" };
for (const [id, url] of Object.entries(urls)) {
  const body = await (await fetch(url, { headers: { "User-Agent": "EduIntelBot/0.1" } })).text();
  const src = SEED_SOURCES.find((s) => s.id === id)!;
  await normalize(src, body, new Date().toISOString()); // warm-up (JIT)
  const t0 = process.cpuUsage();
  const N = 10;
  for (let i = 0; i < N; i++) await normalize(src, body, new Date().toISOString());
  const d = process.cpuUsage(t0);
  console.log(`${id}: ${(body.length / 1024).toFixed(0)} KB, CPU ≈ ${((d.user + d.system) / 1000 / N).toFixed(2)} ms per run (warm)`);
}
