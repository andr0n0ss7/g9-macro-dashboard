// Scheduled refresh: asks Claude (with web search) for the latest data and writes public/data.json.
// Needs ANTHROPIC_API_KEY in the environment. On any failure it exits non-zero and leaves data.json untouched.
import { readFile, writeFile } from "node:fs/promises";
import { fetchMacro } from "../src/shared.js";
import { FALLBACK } from "../src/seed.js";

const OUT = new URL("../public/data.json", import.meta.url);
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) { console.error("ANTHROPIC_API_KEY is not set"); process.exit(1); }

let base = FALLBACK, observations = [];
try { observations = JSON.parse(await readFile(new URL("../public/observations.json", import.meta.url), "utf8")).observations || []; } catch (_) { console.warn("No observations.json: figures will come from AI web search and be flagged"); }
try { base = JSON.parse(await readFile(OUT, "utf8")); } catch (_) {}

const fresh = await fetchMacro({ apiKey, base, observations });
if (!Array.isArray(fresh.rows) || fresh.rows.length < 9) { console.error("Refusing to write: fewer than 9 rows"); process.exit(1); }
await writeFile(OUT, JSON.stringify(fresh, null, 2) + "\n");
console.log(`Wrote ${fresh.rows.length} rows, refreshed=${fresh.refreshed}, votesAsOf=${fresh.votesAsOf}`);
