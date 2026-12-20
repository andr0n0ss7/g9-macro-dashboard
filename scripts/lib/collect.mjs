// Retrieval layer: fetch official series, validate, normalise into observations, merge into the store.
// Observation = { id, country, currency, indicator, value, unit, referencePeriod, publishedAt, source,
//   sourceSeries, sourceUrl, role, retrievedAt, firstRetrievedAt, previousValue, previousPeriod,
//   consensus, flags[], revisedFrom? }
// consensus is always null: no independent official feed supplies it, and it is never filled by the AI step.
import { SERIES, RANGES } from "./sources.mjs";
import { parseSdmxCsv, parseJsonStat, parseValet, parseBoeCsv, collapseChanges } from "./parsers.mjs";

const UA = "Mozilla/5.0 (compatible; g9-macro-dashboard; +https://github.com/andr0n0ss7/g9-macro-dashboard)";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEEP = 8; // periods kept per (currency, indicator, source)

export async function httpGet(url, { fetchImpl = fetch, retries = 2, timeoutMs = 30000, pauseMs = 1000 } = {}) {
  let last;
  for (let a = 0; a <= retries; a++) {
    try {
      const res = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text();
      if (res.ok) return { status: res.status, text };
      last = new Error(`HTTP ${res.status}`); last.status = res.status;
      if (res.status < 500 && res.status !== 429) throw last;
    } catch (e) {
      last = e;
      if (e.status && e.status < 500 && e.status !== 429) throw e;
    }
    if (a < retries) await sleep(pauseMs * (a + 1));
  }
  throw last;
}

function parseBy(spec, text) {
  switch (spec.parse) {
    case "sdmxcsv": return parseSdmxCsv(text);
    case "jsonstat": return parseJsonStat(text);
    case "valet": return parseValet(text, spec.series, spec.mode);
    case "boecsv": return parseBoeCsv(text);
    default: throw new Error(`unknown parser ${spec.parse}`);
  }
}

// One series: try each candidate URL, first with usable data wins. Never throws; returns { points, used, error }.
export async function fetchSeries(spec, { fetchImpl, now = new Date(), pauseMs, retries } = {}) {
  const errors = [];
  for (const url of spec.urls(now)) {
    try {
      const { text } = await httpGet(url, { fetchImpl, pauseMs, retries });
      let pts = parseBy(spec, text);
      if (!pts.length) throw new Error("no observations in answer");
      const through = pts[pts.length - 1].period;
      if (spec.collapse) { pts = collapseChanges(pts); pts[pts.length - 1].through = through; }
      return { points: pts, used: url, error: null };
    } catch (e) { errors.push(`${e.message}`); }
  }
  return { points: [], used: null, error: errors.join(" | ").slice(0, 400) };
}

export function toObservations(spec, pts, used, retrievedAt) {
  const [lo, hi] = RANGES[spec.ind] || [-Infinity, Infinity];
  const kept = pts.slice(-KEEP);
  const out = [];
  kept.forEach((p, i) => {
    const prev = i > 0 ? kept[i - 1] : null;
    const flags = [];
    if (p.status && /^[ps]$|prov|estim/i.test(p.status)) flags.push(`status:${p.status}`);
    if (p.value < lo || p.value > hi) flags.push("implausible");
    out.push({
      id: `${spec.cur}.${spec.ind}.${spec.src}.${p.period}`,
      country: spec.country, currency: spec.cur, indicator: spec.ind,
      value: p.value, unit: spec.unit,
      referencePeriod: p.period, publishedAt: p.publishedAt || null,
      source: spec.src, sourceSeries: spec.series, sourceUrl: used, role: spec.role,
      retrievedAt, firstRetrievedAt: retrievedAt,
      previousValue: prev ? prev.value : null, previousPeriod: prev ? prev.period : null,
      observedThrough: p.through || null,
      consensus: null, flags,
    });
  });
  return out.filter(o => !o.flags.includes("implausible") || (o.flags.push("rejected"), false));
}

// Merge fresh observations into the store. Same id + same value keeps its first retrieval time;
// same id + new value is a revision and keeps the old value in revisedFrom.
export function mergeStore(prior, fresh) {
  const byId = new Map((prior || []).map(o => [o.id, o]));
  for (const o of fresh) {
    const old = byId.get(o.id);
    if (old) {
      o.firstRetrievedAt = old.firstRetrievedAt || old.retrievedAt;
      if (old.value !== o.value) o.revisedFrom = old.value;
      else if (old.revisedFrom !== undefined) o.revisedFrom = old.revisedFrom;
    }
    byId.set(o.id, o);
  }
  const groups = new Map();
  for (const o of byId.values()) {
    const k = `${o.currency}|${o.indicator}|${o.source}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(o);
  }
  const all = [];
  for (const g of groups.values()) { g.sort((a, b) => (a.referencePeriod < b.referencePeriod ? -1 : 1)); all.push(...g.slice(-KEEP)); }
  return all.sort((a, b) => (a.id < b.id ? -1 : 1));
}

export async function collect({ fetchImpl, now = new Date(), prior = [], pauseMs, retries, series = SERIES } = {}) {
  const retrievedAt = now.toISOString();
  const health = [], fresh = [];
  for (const spec of series) {
    const r = await fetchSeries(spec, { fetchImpl, now, pauseMs, retries });
    const obs = r.points.length ? toObservations(spec, r.points, r.used, retrievedAt) : [];
    const ok = obs.length > 0;
    health.push({
      currency: spec.cur, indicator: spec.ind, source: spec.src, role: spec.role, series: spec.series,
      ok, error: ok ? null : (r.error || "all points rejected"),
      latestPeriod: ok ? obs[obs.length - 1].referencePeriod : null, rejected: r.points.length - obs.length,
      url: r.used, checkedAt: retrievedAt,
    });
    fresh.push(...obs);
  }
  return { observations: mergeStore(prior, fresh), health, generatedAt: retrievedAt, fetched: fresh.length };
}
