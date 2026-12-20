// Offline tests for the retrieval layer. All fixtures below are SYNTHETIC: they copy the documented SHAPE of
// each API answer so parsers and logic can be exercised without network. They are never written to the data store.
import assert from "node:assert/strict";
import { parseCsv, parseSdmxCsv, parseJsonStat, parseValet, parseBoeCsv, collapseChanges } from "./lib/parsers.mjs";
import { collect, mergeStore } from "./lib/collect.mjs";
import { SERIES } from "./lib/sources.mjs";
import { latest, applyOfficial, verifiedBlock, vsTarget, periodLabel } from "../src/derive.js";
import { fetchMacro } from "../src/shared.js";
import { FALLBACK } from "../src/seed.js";

const NOW = new Date("2026-12-20T12:00:00Z");
const months = ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"];
const vals = [2.0, 2.1, 2.2, 2.3, 2.5, 2.6];

// ---- parsers ----
assert.deepEqual(parseCsv('a,"b,c","d ""q"""\r\n1,2,3\n'), [["a", "b,c", 'd "q"'], ["1", "2", "3"]]);
const ecbCsv = `KEY,FREQ,TIME_PERIOD,OBS_VALUE,OBS_STATUS\n${months.map((m, i) => `ICP.X,M,${m},${vals[i]},A`).join("\n")}\n`;
assert.equal(parseSdmxCsv(ecbCsv).at(-1).value, 2.6);
assert.throws(() => parseSdmxCsv("<html>Forbidden</html>"), /markup/);
assert.throws(() => parseSdmxCsv("A,B\n1,2"), /TIME_PERIOD/);
assert.throws(() => parseSdmxCsv("TIME_PERIOD,OBS_VALUE\n2026-01,1\n2026-01,2"), /duplicate/);
assert.equal(parseSdmxCsv("TIME_PERIOD,OBS_VALUE\n2026-01,\n2026-02,1.5").length, 1, "empty value skipped");

const js = (n = months, v = vals, extra = {}) => ({
  version: "2.0", id: ["freq", "unit", "geo", "time"], size: [1, 1, 1, n.length], updated: "2026-12-17T11:00:00+0100",
  dimension: { time: { category: { index: Object.fromEntries(n.map((m, i) => [m, i])) } } },
  value: Object.fromEntries(v.map((x, i) => [String(i), x])), status: { [n.length - 1]: "p" }, ...extra,
});
const jp = parseJsonStat(js());
assert.equal(jp.at(-1).status, "p");
assert.equal(jp[0].publishedAt, "2026-12-17T11:00:00+0100");
assert.throws(() => parseJsonStat({ ...js(), size: [1, 2, 1, 6] }), /2 series/);
assert.throws(() => parseJsonStat({ error: [{ status: 400 }] }), /Eurostat error/);
assert.throws(() => parseJsonStat("{}"), /JSON-stat/);

const valet = { observations: [{ d: "2026-09-01", CPI_TRIM: { v: "3.1" } }, { d: "2026-10-01", CPI_TRIM: { v: "3.0" } }] };
assert.deepEqual(parseValet(valet, "CPI_TRIM").map(p => p.period), ["2026-09", "2026-10"]);
assert.throws(() => parseValet({}, "X"), /Valet/);

const boe = "DATE,IUDBEDR\n03 Nov 2026,3.75\n04 Nov 2026,3.75\n05 Nov 2026,4.00\n06 Nov 2026,4.00\n";
const bp = parseBoeCsv(boe);
assert.equal(bp[0].period, "2026-11-03");
assert.deepEqual(collapseChanges(bp).map(p => p.value), [3.75, 4.0]);
assert.throws(() => parseBoeCsv("<html></html>"), /markup/);

// ---- collector with a mocked network ----
const quarters = ["2026-Q1", "2026-Q2", "2026-Q3"];
const sdmx = (periods, vs) => `DATAFLOW,REF_AREA,TIME_PERIOD,OBS_VALUE,OBS_STATUS\n${periods.map((p, i) => `X,Y,${p},${vs[i]},A`).join("\n")}\n`;
function router(over = {}) {
  return async url => {
    for (const [k, f] of Object.entries(over)) if (url.includes(k)) return f(url);
    const ok = b => ({ ok: true, status: 200, text: async () => (typeof b === "string" ? b : JSON.stringify(b)) });
    if (url.includes("eurostat")) return url.includes("TOT_X_NRG_FOOD_NP") ? { ok: false, status: 400, text: async () => '{"error":[{"status":400}]}' } : ok(js());
    if (url.includes("data-api.ecb")) return url.includes("FM/") ? ok("KEY,TIME_PERIOD,OBS_VALUE\nK,2026-10-01,2.5\nK,2026-10-30,2.5\nK,2026-12-01,2.5\n") : ok(ecbCsv);
    if (url.includes("sdmx.oecd")) {
      const monthly = /\.M(\.|\?)/.test(url);
      if (url.includes("NZL") && monthly) return ok("TIME_PERIOD,OBS_VALUE\n");
      return ok(monthly ? sdmx(months, vals) : sdmx(quarters, [3.0, 3.1, 3.2]));
    }
    if (url.includes("bankofcanada")) return ok(url.includes("V39079") ? { observations: [{ d: "2026-10-01", V39079: { v: "2.25" } }, { d: "2026-10-28", V39079: { v: "2.50" } }] } : { observations: months.map((m, i) => ({ d: `${m}-01`, CPI_TRIM: { v: String(vals[i]) }, CPI_MEDIAN: { v: String(vals[i] + 0.1) } })) });
    if (url.includes("bankofengland")) return { ok: false, status: 403, text: async () => "<html>blocked</html>" };
    throw new Error("unrouted " + url);
  };
}
const run = (over, prior = []) => collect({ fetchImpl: router(over), now: NOW, prior, pauseMs: 0, retries: 0 });

const r1 = await run();
const h = (cur, ind, src) => r1.health.find(x => x.currency === cur && x.indicator === ind && x.source === src);
assert.ok(h("EUR", "core_cpi", "eurostat").ok, "second Eurostat candidate used after the first was rejected");
assert.ok(h("NZD", "core_cpi", "oecd").ok && h("NZD", "core_cpi", "oecd").latestPeriod === "2026-Q3", "OECD falls back from M to Q");
assert.equal(h("GBP", "policy_rate", "boe").ok, false, "blocked BoE is reported, not hidden");
assert.match(h("GBP", "policy_rate", "boe").error, /403/);
const o = r1.observations.find(x => x.id === "EUR.core_cpi.eurostat.2026-10");
for (const k of ["country", "currency", "indicator", "value", "referencePeriod", "publishedAt", "source", "retrievedAt", "previousValue", "consensus"]) assert.ok(k in o, `observation has ${k}`);
assert.equal(o.value, 2.6); assert.equal(o.previousValue, 2.5); assert.equal(o.consensus, null);
assert.equal(o.retrievedAt, NOW.toISOString()); assert.ok(o.flags.includes("status:p"));
assert.ok(r1.observations.every(x => x.consensus === null), "consensus is never filled");
assert.equal(r1.observations.filter(x => x.source === "ecb" && x.indicator === "policy_rate").length, 1, "constant daily rate collapses to one point");

// implausible values are rejected, not stored
const r2 = await run({ "geo=HU": async () => ({ ok: true, status: 200, text: async () => JSON.stringify(js(months, [2, 2, 2, 2, 2, 99])) }) });
assert.ok(!r2.observations.some(x => x.currency === "HUF" && x.value === 99), "99% CPI rejected");
assert.equal(h("HUF", "core_cpi", "eurostat") && r2.health.find(x => x.currency === "HUF" && x.indicator === "core_cpi").rejected, 1);

// failed source keeps its last stored observations; revisions are recorded
const prior = r1.observations;
const r3 = await run({ "geo=EA&": async () => ({ ok: false, status: 503, text: async () => "down" }), "CPI_TRIM": async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ observations: months.map((m, i) => ({ d: `${m}-01`, CPI_TRIM: { v: (vals[i] + (i === 5 ? 0.2 : 0)).toFixed(1) } })) }) }) }, prior);
assert.ok(r3.observations.some(x => x.id === "EUR.unemployment.eurostat.2026-10"), "old EUR data kept while Eurostat is down");
assert.equal(r3.health.find(x => x.currency === "EUR" && x.indicator === "unemployment" && x.source === "eurostat").ok, false);
const rev = r3.observations.find(x => x.id === "CAD.core_cpi.boc.2026-10");
assert.equal(rev.value, 2.8); assert.equal(rev.revisedFrom, 2.6); assert.equal(rev.firstRetrievedAt, NOW.toISOString());
assert.equal(mergeStore([], []).length, 0);

// ---- derivation ----
const obs = r1.observations;
const eur = latest(obs, "EUR", "core_cpi", NOW);
assert.equal(eur.value, 2.6); assert.equal(eur.change3m, 0.4, "Oct 2.6 minus Jul 2.2"); assert.equal(eur.source, "eurostat");
assert.ok(!eur.flags.includes("stale"));
assert.ok(latest(obs, "EUR", "core_cpi", new Date("2027-03-01")).flags.includes("stale"), "old reading flagged stale");
assert.equal(latest(obs, "NZD", "core_cpi", NOW).change3m, 0.1, "quarterly compares one quarter back");
assert.equal(latest(obs, "CAD", "policy_rate", NOW).value, 2.5);
assert.ok(!latest(obs, "CAD", "policy_rate", new Date("2027-06-01")).flags.includes("stale"), "policy rates are not aged out");
assert.equal(latest(obs, "GBP", "policy_rate", NOW), null, "no BoE data, no invented rate");

assert.deepEqual(vsTarget("EUR", 2.6), { text: "+0.6pp", dir: "above" });
assert.deepEqual(vsTarget("CHF", 0.3), { text: "Inside", dir: "on" });
assert.deepEqual(vsTarget("AUD", 2.7), { text: "On target", dir: "on" });
assert.deepEqual(vsTarget("HUF", 2.0), { text: "–1.0pp", dir: "below" });
assert.equal(periodLabel("2026-10"), "Oct '26"); assert.equal(periodLabel("2026-Q3"), "Q3 '26");

const conflict = obs.map(x => (x.source === "ecb" && x.indicator === "core_cpi" && x.referencePeriod === "2026-10" ? { ...x, value: 3.2 } : x));
assert.ok(latest(conflict, "EUR", "core_cpi", NOW).flags.some(f => f.startsWith("source_conflict")), "Eurostat vs ECB disagreement flagged");
const fb = latest(obs.filter(x => !(x.source === "eurostat" && x.indicator === "core_cpi" && x.currency === "EUR")), "EUR", "core_cpi", NOW);
assert.equal(fb.role, "secondary"); assert.ok(fb.flags.includes("secondary_source_used"));

const rows = applyOfficial(FALLBACK.rows, obs, NOW);
const row = c => rows.find(r => r.code === c);
assert.equal(row("USD").coreCPI, "2.6%"); assert.equal(row("USD").cpiDate, "Oct '26"); assert.equal(row("USD").official.coreCPI.source, "oecd");
assert.equal(row("CAD").coreCPI, "2.6% (median 2.7%)"); assert.equal(row("CAD").cbRate, "2.50%");
assert.equal(row("EUR").cbRate, "2.50% (depo)");
assert.equal(row("GBP").cbRate, FALLBACK.rows.find(r => r.code === "GBP").cbRate, "no official rate: previous value kept");
assert.match(row("EUR").dummy, /provisional/, "provisional status surfaces in the table note");
assert.deepEqual(applyOfficial(rows, obs, NOW), rows, "applying twice changes nothing");
const noChf = applyOfficial(FALLBACK.rows, obs.filter(x => x.currency !== "CHF"), NOW).find(r => r.code === "CHF");
assert.match(noChf.dummy, /no official reading/); assert.equal(noChf.coreCPI, FALLBACK.rows.find(r => r.code === "CHF").coreCPI);
assert.equal(verifiedBlock(FALLBACK.rows, obs.filter(x => x.currency !== "CHF"), NOW).find(r => r.code === "CHF").core_cpi, "NOT AVAILABLE");

// ---- AI step: gets verified numbers, cannot override them ----
let sent;
const apiRows = FALLBACK.rows.map(r => ({ ...r, coreCPI: "9.9%", unemp: "9.9%" }));
const fakeApi = async (url, init) => { sent = JSON.parse(init.body); return { ok: true, json: async () => ({ content: [{ type: "text", text: JSON.stringify({ refreshed: "2026-12-20", votesAsOf: "2026-12-20", rows: apiRows }) }] }) }; };
const out = await fetchMacro({ apiKey: "k", base: FALLBACK, fetchImpl: fakeApi, observations: obs });
const um = sent.messages[0].content;
assert.match(um, /VERIFIED_OBSERVATIONS/); assert.match(um, /"core_cpi":\{"value":2\.6/); assert.match(sent.system, /DATA PROVENANCE/);
assert.equal(out.rows.find(r => r.code === "USD").coreCPI, "2.6%", "AI figure replaced by official one");
assert.equal(out.rows.find(r => r.code === "USD").unemp, "2.6%".replace("2.6", String(vals.at(-1))) , "official unemployment wins");
const noObs = await fetchMacro({ apiKey: "k", base: FALLBACK, fetchImpl: fakeApi });
assert.match(sent.messages[0].content, /none retrieved/); assert.equal(noObs.rows.find(r => r.code === "USD").coreCPI, "9.9%");

// every configured series has a role, unit and at least one URL
for (const s of SERIES) { assert.ok(s.cur && s.ind && s.role && s.unit && s.urls(NOW).length, `${s.cur} ${s.ind}`); assert.ok(s.urls(NOW).every(u => u.startsWith("https://"))); }
console.log("all source, derivation and AI-step checks passed");
