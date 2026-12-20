// CLI: fetch official statistics and write public/observations.json (observations + per-series health).
// If a source fails, its previous observations stay in the store and the failure is recorded in health.
// Exit code 2 when nothing at all could be retrieved, so the workflow shows a red step.
import { readFile, writeFile } from "node:fs/promises";
import { collect } from "./lib/collect.mjs";

const OUT = new URL("../public/observations.json", import.meta.url);
let prior = [];
try { prior = JSON.parse(await readFile(OUT, "utf8")).observations || []; } catch (_) {}

const res = await collect({ prior, pauseMs: 1500 });
const bad = res.health.filter(h => !h.ok);
await writeFile(OUT, JSON.stringify({ schema: 1, generatedAt: res.generatedAt, health: res.health, observations: res.observations }, null, 1) + "\n");

console.log(`Series ok: ${res.health.length - bad.length}/${res.health.length}; observations stored: ${res.observations.length}; fresh this run: ${res.fetched}`);
for (const h of bad) console.log(`  FAIL ${h.currency} ${h.indicator} via ${h.source}: ${h.error}`);
if (res.fetched === 0) { console.error("Nothing retrieved from any source."); process.exit(2); }
