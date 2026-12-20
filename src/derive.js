// Turns stored official observations into dashboard numbers. Pure functions, no network.
// The AI step may judge and explain; it may not change a figure this module produced.

// Target mid-point and half-width of the tolerance band, in percentage points.
export const TARGETS = {
  USD: { mid: 2, band: 0 }, EUR: { mid: 2, band: 0 }, JPY: { mid: 2, band: 0 }, GBP: { mid: 2, band: 0 },
  CHF: { mid: 1, band: 1 }, CAD: { mid: 2, band: 1 }, NZD: { mid: 2, band: 1 }, AUD: { mid: 2.5, band: 0.5 },
  HUF: { mid: 3, band: 1 },
};
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = 86400000;

export function periodLabel(p) {
  let m;
  if ((m = /^(\d{4})-(\d{2})-\d{2}$/.exec(p))) return `${MON[+m[2] - 1]} ${m[1]}`;
  if ((m = /^(\d{4})-(\d{2})$/.exec(p))) return `${MON[+m[2] - 1]} '${m[1].slice(2)}`;
  if ((m = /^(\d{4})-Q(\d)$/.exec(p))) return `Q${m[2]} '${m[1].slice(2)}`;
  return p;
}
export function periodEnd(p) {
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p))) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  if ((m = /^(\d{4})-(\d{2})$/.exec(p))) return Date.UTC(+m[1], +m[2], 0);
  if ((m = /^(\d{4})-Q(\d)$/.exec(p))) return Date.UTC(+m[1], +m[2] * 3, 0);
  return NaN;
}
const isQuarter = p => /Q\d$/.test(p);
function stepBack(p, n) { // period n steps earlier (months or quarters)
  let m;
  if ((m = /^(\d{4})-(\d{2})/.exec(p))) { const d = new Date(Date.UTC(+m[1], +m[2] - 1 - n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; }
  if ((m = /^(\d{4})-Q(\d)$/.exec(p))) { const t = +m[1] * 4 + (+m[2] - 1) - n; return `${Math.floor(t / 4)}-Q${(t % 4) + 1}`; }
  return null;
}

const series = (obs, cur, ind, src) => obs.filter(o => o.currency === cur && o.indicator === ind && o.source === src).sort((a, b) => (a.referencePeriod < b.referencePeriod ? -1 : 1));

// Latest reading plus 3-month change (one quarter back for quarterly series) and cross-source check.
export function latest(obs, cur, ind, now = new Date()) {
  const primSrc = [...new Set(obs.filter(o => o.currency === cur && o.indicator === ind && o.role === "primary").map(o => o.source))][0];
  const secSrc = [...new Set(obs.filter(o => o.currency === cur && o.indicator === ind && o.role === "secondary").map(o => o.source))][0];
  let src = primSrc, usedFallback = false;
  let pts = primSrc ? series(obs, cur, ind, primSrc) : [];
  if (!pts.length && secSrc) { src = secSrc; pts = series(obs, cur, ind, secSrc); usedFallback = true; }
  if (!pts.length) return null;
  const last = pts[pts.length - 1];
  const back = pts.find(p => p.referencePeriod === stepBack(last.referencePeriod, isQuarter(last.referencePeriod) ? 1 : 3));
  const flags = [...last.flags];
  if (usedFallback) flags.push("secondary_source_used");
  const end = periodEnd(last.observedThrough || last.referencePeriod);
  const ageDays = Number.isFinite(end) ? Math.floor((now.getTime() - end) / DAY) : null;
  const rate = ind === "policy_rate";
  if (!rate && ageDays !== null && ageDays > (isQuarter(last.referencePeriod) ? 150 : 80)) flags.push("stale");
  if (primSrc && secSrc && !usedFallback) { // cross-check against the secondary source for the same period
    const other = series(obs, cur, ind, secSrc).find(p => p.referencePeriod === last.referencePeriod);
    if (other && Math.abs(other.value - last.value) > 0.15) flags.push(`source_conflict:${secSrc}=${other.value}`);
  }
  return {
    value: last.value, period: last.referencePeriod, source: last.source, series: last.sourceSeries,
    publishedAt: last.publishedAt, retrievedAt: last.retrievedAt, previousValue: last.previousValue,
    previousPeriod: last.previousPeriod, change3m: back ? +(last.value - back.value).toFixed(2) : null,
    consensus: last.consensus, ageDays, flags, role: usedFallback ? "secondary" : "primary",
  };
}

const sign = n => (n > 0 ? "+" : n < 0 ? "–" : "");
const pp = n => `${sign(n)}${Math.abs(n).toFixed(1)}pp`;

export function vsTarget(cur, value) {
  const t = TARGETS[cur]; const d = +(value - t.mid).toFixed(2);
  if (Math.abs(d) <= 0.25) return { text: "On target", dir: "on" };
  if (t.band && Math.abs(d) < t.band) return { text: "Inside", dir: "on" };
  return { text: pp(d), dir: d > 0 ? "above" : "below" };
}
function trendOf(cur, v) {
  const c = v.change3m, t = TARGETS[cur];
  if (c === null) return { trend: "No 3M comparison", tDir: "ok" };
  const above = v.value > t.mid + t.band;
  if (c >= 0.4) return { trend: "Sharply rising", tDir: above ? "hot" : "warn" };
  if (c >= 0.15) return { trend: "Edging up", tDir: above ? "warn" : "ok" };
  if (c <= -0.4) return { trend: "Falling fast", tDir: v.value < t.mid - t.band ? "cool" : "ok" };
  if (c <= -0.15) return { trend: "Easing", tDir: v.value < t.mid - t.band ? "cool" : "ok" };
  return { trend: "Stable", tDir: above ? "warn" : "ok" };
}
const fmt = (n, d = 1) => `${n.toFixed(d)}%`;

// Official block for one currency: what the feed knows, with provenance. null parts are missing, never guessed.
export function officialFor(obs, cur, now = new Date()) {
  return { coreCPI: latest(obs, cur, "core_cpi", now), coreAlt: latest(obs, cur, "core_cpi_alt", now), unemp: latest(obs, cur, "unemployment", now), policyRate: latest(obs, cur, "policy_rate", now) };
}

// Overwrite numeric columns with official figures. Judgement columns (score, pressure, labour verdict,
// votes, tilt, context) stay with the analyst step. Rows with no official core CPI or unemployment keep
// their previous figure but are flagged so the table says so.
export function applyOfficial(rows, obs, now = new Date()) {
  return rows.map(r => {
    const o = officialFor(obs, r.code, now);
    const out = { ...r, official: o, sourceNotes: [] };
    if (o.coreCPI) {
      const v = o.coreCPI, vt = vsTarget(r.code, v.value), tr = trendOf(r.code, v);
      Object.assign(out, { coreCPI: fmt(v.value), cpiDate: periodLabel(v.period), vsTarget: vt.text, vtDir: vt.dir, ...tr });
      if (o.coreAlt) out.coreCPI += ` (median ${fmt(o.coreAlt.value)})`;
    } else out.sourceNotes.push("Core CPI: no official reading retrieved; figure is an AI web-search or older snapshot value");
    if (o.unemp) Object.assign(out, { unemp: fmt(o.unemp.value), uDate: periodLabel(o.unemp.period) });
    else out.sourceNotes.push("Unemployment: no official reading retrieved; figure is an AI web-search or older snapshot value");
    if (o.policyRate) out.cbRate = fmt(o.policyRate.value, 2) + (r.code === "EUR" ? " (depo)" : "");
    for (const [k, v] of Object.entries({ "Core CPI": o.coreCPI, Unemployment: o.unemp })) {
      if (!v) continue;
      if (v.flags.includes("stale")) out.sourceNotes.push(`${k}: latest official reading is ${periodLabel(v.period)}, ${v.ageDays} days old`);
      if (v.flags.includes("secondary_source_used")) out.sourceNotes.push(`${k}: primary source empty, secondary (${v.source}) used`);
      const c = v.flags.find(f => f.startsWith("source_conflict")); if (c) out.sourceNotes.push(`${k}: Eurostat and ECB disagree (${c.split(":")[1]})`);
      if (v.flags.some(f => f.startsWith("status:"))) out.sourceNotes.push(`${k}: ${periodLabel(v.period)} is flagged provisional by the source`);
    }
    out.dummy = out.sourceNotes.join("; ");
    return out;
  });
}

// Compact verified block handed to the AI step so it analyses these numbers and does not search for its own.
export function verifiedBlock(rows, obs, now = new Date()) {
  return rows.map(r => {
    const o = officialFor(obs, r.code, now), g = x => x && { value: x.value, period: x.period, prev: x.previousValue, chg3m: x.change3m, src: x.source };
    return { code: r.code, core_cpi: g(o.coreCPI) || "NOT AVAILABLE", unemployment: g(o.unemp) || "NOT AVAILABLE", policy_rate: g(o.policyRate) || "NOT AVAILABLE" };
  });
}
