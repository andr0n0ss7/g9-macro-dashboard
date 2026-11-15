// Offline checks for the JSON repair and merge logic, plus a mocked API round trip. No network, no key.
import assert from "node:assert/strict";
import { extractJSON, validateAndMerge, fetchMacro } from "../src/shared.js";
import { FALLBACK } from "../src/seed.js";

const row = (code, extra = {}) => ({ code, coreCPI: "2.0%", score: 5, ...extra });

// 1. fenced JSON with prose around it
assert.equal(extractJSON('Here you go:\n```json\n{"a":1}\n```\nDone').a, 1);
// 2. raw newline inside a string value is preserved as a newline
assert.equal(extractJSON('{"a":"line1\nline2"}').a, "line1\nline2");
// 2b. pretty-printed JSON (newlines and indentation between tokens), the usual shape of a model answer
assert.deepEqual(extractJSON('{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}'), { a: 1, b: [2, 3] });
// 3. truncated output gets closed
const t = extractJSON('{"rows":[{"code":"USD","context":"cut off here');
assert.equal(t.rows[0].code, "USD");
// 4. trailing comma
assert.deepEqual(extractJSON('{"a":[1,2,],}'), { a: [1, 2] });
// 5. no JSON at all throws
assert.throws(() => extractJSON("sorry, no data"));

// 6. merge: missing banks and missing vote fields come from the base, and votesAsOf stays honest
const merged = validateAndMerge({ refreshed: "2026-12-01", rows: [row("USD")] }, FALLBACK);
assert.equal(merged.rows.length, 9);
assert.ok(merged.rows.find(r => r.code === "USD").voteTrend, "USD keeps vote fields from base");
assert.equal(merged.votesAsOf, FALLBACK.votesAsOf, "cached votes keep their old date");
// 7. full answer with vote fields: votesAsOf follows the new data
const full = FALLBACK.rows.map(r => ({ ...r }));
const m2 = validateAndMerge({ refreshed: "2026-12-01", votesAsOf: "2026-12-01", rows: full }, FALLBACK);
assert.equal(m2.votesAsOf, "2026-12-01");

// 8. mocked API round trip, including header and payload checks
let seen;
const mock = async (url, init) => {
  seen = { url, init };
  return { ok: true, json: async () => ({ content: [{ type: "text", text: "```json\n" + JSON.stringify({ refreshed: "2026-12-02", rows: full }) + "\n```" }] }) };
};
const out = await fetchMacro({ apiKey: "k", base: FALLBACK, fetchImpl: mock });
assert.equal(seen.url, "https://api.anthropic.com/v1/messages");
assert.equal(seen.init.headers["x-api-key"], "k");
assert.equal(seen.init.headers["anthropic-dangerous-direct-browser-access"], undefined);
assert.equal(out.refreshed, "2026-12-02");
await fetchMacro({ apiKey: "k", base: FALLBACK, browser: true, fetchImpl: mock });
assert.equal(seen.init.headers["anthropic-dangerous-direct-browser-access"], "true");
// 9. API error surfaces its message
await assert.rejects(fetchMacro({ apiKey: "k", fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: { message: "bad key" } }) }) }), /bad key/);

console.log("all parser and merge checks passed");
