// Pure parsers: raw response text -> [{ period, value, status?, publishedAt? }] ascending by period.
// Every parser throws on a shape it does not recognise (HTML error pages, renamed columns, several series
// mixed in one answer) instead of guessing. Nothing here touches the network.

export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, "");
  const rows = []; let row = [], f = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else inQ = false; } else f += c; }
    else if (c === '"') inQ = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f); f = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
}

const num = v => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const sortPts = pts => pts.sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));

function noDupes(pts, what) {
  const seen = new Set();
  for (const p of pts) { if (seen.has(p.period)) throw new Error(`${what}: duplicate period ${p.period} (answer holds more than one series)`); seen.add(p.period); }
}

// ECB and OECD SDMX-CSV share TIME_PERIOD / OBS_VALUE columns.
export function parseSdmxCsv(text) {
  if (/^\s*</.test(text)) throw new Error("expected CSV, got markup (blocked or error page)");
  const rows = parseCsv(text);
  const head = rows[0] || [];
  const iT = head.indexOf("TIME_PERIOD"), iV = head.indexOf("OBS_VALUE"), iS = head.indexOf("OBS_STATUS");
  if (iT < 0 || iV < 0) throw new Error(`SDMX-CSV without TIME_PERIOD/OBS_VALUE (columns: ${head.slice(0, 6).join("|")})`);
  const pts = [];
  for (const r of rows.slice(1)) {
    const value = num(r[iV]);
    if (value === null || !r[iT]) continue;
    pts.push({ period: r[iT], value, status: iS >= 0 && r[iS] ? r[iS] : undefined });
  }
  noDupes(pts, "SDMX-CSV");
  return sortPts(pts);
}

// Eurostat JSON-stat 2.0. The query pins every dimension except time, so the flat index equals the time index.
export function parseJsonStat(json) {
  const o = typeof json === "string" ? JSON.parse(json) : json;
  if (o && o.error) throw new Error(`Eurostat error: ${JSON.stringify(o.error).slice(0, 120)}`);
  if (!o || !Array.isArray(o.id) || !o.dimension || !o.value) throw new Error("not a JSON-stat dataset");
  const ti = o.id.indexOf("time");
  if (ti < 0) throw new Error("JSON-stat dataset without a time dimension");
  const others = o.size.reduce((p, n, i) => (i === ti ? p : p * n), 1);
  if (others !== 1) throw new Error(`JSON-stat answer holds ${others} series, expected 1`);
  const idx = o.dimension.time.category.index;
  const entries = Array.isArray(idx) ? idx.map((k, i) => [k, i]) : Object.entries(idx);
  const publishedAt = o.updated || undefined;
  const pts = [];
  for (const [period, i] of entries) {
    const value = num(Array.isArray(o.value) ? o.value[i] : o.value[String(i)]);
    if (value === null) continue;
    const status = o.status ? o.status[String(i)] : undefined;
    pts.push({ period, value, status, publishedAt });
  }
  return sortPts(pts);
}

// Bank of Canada Valet JSON. mode "month" keeps YYYY-MM, mode "day" keeps the full date.
export function parseValet(json, series, mode = "month") {
  const o = typeof json === "string" ? JSON.parse(json) : json;
  if (!o || !Array.isArray(o.observations)) throw new Error("not a Valet answer");
  const pts = [];
  for (const ob of o.observations) {
    const value = num(ob[series] && ob[series].v);
    if (value === null || !ob.d) continue;
    pts.push({ period: mode === "day" ? ob.d : ob.d.slice(0, 7), value });
  }
  noDupes(pts, "Valet");
  return sortPts(pts);
}

// Bank of England IADB CSV (CSVF=TN): header DATE,<code>, dates like "05 Nov 2026".
const M3 = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
export function parseBoeCsv(text) {
  if (/^\s*</.test(text)) throw new Error("expected CSV, got markup (blocked or error page)");
  const rows = parseCsv(text);
  if (!rows.length || rows[0][0].trim().toUpperCase() !== "DATE") throw new Error("BoE CSV without a DATE column");
  const pts = [];
  for (const r of rows.slice(1)) {
    const m = /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/.exec((r[0] || "").trim());
    const value = num(r[1]);
    if (!m || value === null || !M3[m[2].toLowerCase()]) continue;
    pts.push({ period: `${m[3]}-${M3[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`, value });
  }
  noDupes(pts, "BoE CSV");
  return sortPts(pts);
}

// Policy rates arrive as daily levels: keep only the days the level changed, plus the first day of the window.
export function collapseChanges(pts) {
  const out = [];
  for (const p of pts) if (!out.length || out[out.length - 1].value !== p.value) out.push(p);
  return out;
}
