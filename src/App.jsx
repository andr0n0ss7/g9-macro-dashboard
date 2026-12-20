import { useState, useCallback, useEffect, useMemo } from "react";
import { CURRENCIES, FALLBACK } from "./seed.js";
import { fetchMacro } from "./shared.js";
import { applyOfficial, periodLabel } from "./derive.js";

const KEY_STORE = "g9_anthropic_key";
const readKey = () => { try { return localStorage.getItem(KEY_STORE) || ""; } catch (_) { return ""; } };
const writeKey = (v) => { try { v ? localStorage.setItem(KEY_STORE, v) : localStorage.removeItem(KEY_STORE); } catch (_) {} };

// Load the latest snapshot published with the site (data.json sits next to index.html).
async function loadSnapshot() {
  const res = await fetch(`./data.json?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`data.json: HTTP ${res.status}`);
  const d = await res.json();
  if (!d || !Array.isArray(d.rows) || !d.rows.length) throw new Error("data.json has no rows");
  return d;
}

// Stored official observations and per-series health, written by scripts/collect.mjs.
const EMPTY_OBS = { generatedAt: null, health: [], observations: [] };
async function loadObservations() {
  const res = await fetch(`./observations.json?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`observations.json: HTTP ${res.status}`);
  const d = await res.json();
  if (!d || !Array.isArray(d.observations)) throw new Error("observations.json has no observations");
  return d;
}
const SRC_NAME = { eurostat:"Eurostat", ecb:"ECB", oecd:"OECD", boc:"Bank of Canada", boe:"Bank of England" };
const srcTag = (v, fallback) => v
  ? <span title={`${SRC_NAME[v.source] || v.source} · series ${v.series} · retrieved ${(v.retrievedAt||"").slice(0,10)}`} style={{ background:"#dcfce7", color:"#166534", borderRadius:4, padding:"1px 4px", fontSize:9, fontWeight:600 }}>{SRC_NAME[v.source] || v.source}{v.flags.includes("stale") ? " · stale" : ""}</span>
  : <span title={fallback} style={{ background:"#fef9c3", color:"#a16207", borderRadius:4, padding:"1px 4px", fontSize:9, fontWeight:600 }}>⚠️ not official</span>;

// ── Style helpers ─────────────────────────────────────────────
const C = {
  hot:    ["#fee2e2","#b91c1c"],
  warn:   ["#ffedd5","#c2410c"],
  ok:     ["#dcfce7","#15803d"],
  cool:   ["#dbeafe","#1d4ed8"],
  good:   ["#dcfce7","#15803d"],
  neutral:["#f3f4f6","#374151"],
  danger: ["#fee2e2","#b91c1c"],
  above:  ["#ffedd5","#c2410c"],
  on:     ["#dcfce7","#15803d"],
  below:  ["#dbeafe","#1d4ed8"],
  tight:  ["#dcfce7","#15803d"],
  soft:   ["#fef9c3","#a16207"],
  weak:   ["#ffedd5","#c2410c"],
};

// pressure-specific pill: icon + color, distinct from generic badges
const PRESSURE = {
  hike: { bg:"#fee2e2", col:"#b91c1c", icon:"▲", label:"Hike bias" },
  cut:  { bg:"#dbeafe", col:"#1d4ed8", icon:"▼", label:"Cut bias" },
  hold: { bg:"#dcfce7", col:"#15803d", icon:"■", label:"Hold — on mandate" },
  watch:{ bg:"#fef9c3", col:"#a16207", icon:"◆", label:"Watch — data pending" },
  none: { bg:"#f3f4f6", col:"#6b7280", icon:"–", label:"Constrained" },
};
const pressurePill = (dir) => {
  const p = PRESSURE[dir] || PRESSURE.none;
  return (
    <span style={{ display:"inline-flex", alignItems:"center", gap:4, fontSize:10.5, fontWeight:700,
      padding:"3px 8px", borderRadius:12, background:p.bg, color:p.col, whiteSpace:"nowrap" }}>
      <span>{p.icon}</span>{p.label}
    </span>
  );
};
// committee-vote trend pill
const TREND = {
  hawk_up:  { bg:"#fee2e2", col:"#b91c1c", icon:"▲", label:"Hawkish minority growing" },
  hawk_down:{ bg:"#ffedd5", col:"#c2410c", icon:"▽", label:"Hawkish minority shrinking" },
  won:      { bg:"#fee2e2", col:"#b91c1c", icon:"✔", label:"Hawks won: now hiking" },
  dove_up:  { bg:"#dbeafe", col:"#1d4ed8", icon:"▼", label:"Pause camp growing" },
  dove_down:{ bg:"#e0f2fe", col:"#0369a1", icon:"△", label:"Pause camp shrinking" },
  flat:     { bg:"#fef9c3", col:"#a16207", icon:"●", label:"Stable split" },
  none:     { bg:"#f3f4f6", col:"#6b7280", icon:"–", label:"Votes not published" },
};
const trendPill = (k) => {
  const t = TREND[k] || TREND.none;
  return (
    <span style={{ display:"inline-flex", alignItems:"center", gap:4, fontSize:10.5, fontWeight:700,
      padding:"3px 8px", borderRadius:12, background:t.bg, color:t.col, whiteSpace:"nowrap" }}>
      <span>{t.icon}</span>{t.label}
    </span>
  );
};

// mini bar chart of dissents per meeting: red = for tighter, blue = for looser/paused, grey = direction unverified
const voteBars = (series) => {
  if (!Array.isArray(series) || !series.length) return null;
  const H = 30;
  const max = Math.max(3, ...series.map(s => (s.h||0) + (s.d||0) + (s.x||0)));
  const seg = (n, color, label) => n ? (
    <div title={`${n} ${label}`} style={{ height: Math.max(3, Math.round(n / max * H)), background:color }} />
  ) : null;
  return (
    <div style={{ display:"flex", gap:6, alignItems:"flex-end", marginTop:6 }}>
      {series.map((s, i) => {
        const total = (s.h||0) + (s.d||0) + (s.x||0);
        return (
          <div key={i} style={{ display:"flex", flexDirection:"column", alignItems:"center", minWidth:26 }}>
            <div style={{ fontSize:9.5, fontWeight:700, color:"#444", height:12 }}>{total}</div>
            <div style={{ display:"flex", flexDirection:"column", justifyContent:"flex-end", height:H, width:12,
              borderBottom:"1px solid #cbd5e1" }}>
              {seg(s.d, "#3b82f6", "dissent(s) for looser or paused policy")}
              {seg(s.x, "#9ca3af", "dissent(s), direction not verified")}
              {seg(s.h, "#ef4444", "dissent(s) for tighter policy")}
            </div>
            <div style={{ fontSize:9, color:"#777", marginTop:2 }}>{s.m}</div>
          </div>
        );
      })}
    </div>
  );
};

// language-tilt pill (analyst inference, not a vote count)
const TILT = {
  hawk:   { bg:"#fee2e2", col:"#b91c1c", icon:"▲", label:"Hawkish lean" },
  dove:   { bg:"#dbeafe", col:"#1d4ed8", icon:"▼", label:"Dovish lean" },
  neutral:{ bg:"#f3f4f6", col:"#374151", icon:"■", label:"Neutral / hold" },
};
const CONF = { high:"high confidence", med:"medium confidence", low:"low confidence" };
const tiltPill = (k) => {
  const t = TILT[k] || TILT.neutral;
  return (
    <span style={{ display:"inline-flex", alignItems:"center", gap:4, fontSize:10.5, fontWeight:700,
      padding:"3px 8px", borderRadius:12, background:t.bg, color:t.col, whiteSpace:"nowrap" }}>
      <span>{t.icon}</span>{t.label}
    </span>
  );
};

const badge = (label, dir) => {
  const [bg, col] = C[dir] || C.neutral;
  return (
    <span style={{ display:"inline-block", fontSize:10, fontWeight:600, padding:"2px 7px",
      borderRadius:12, background:bg, color:col, whiteSpace:"nowrap" }}>{label}</span>
  );
};
const scoreDot = (s) => {
  const [bg, col] = s >= 7 ? C.hot : s >= 5 ? ["#fef9c3","#a16207"] : s >= 3 ? C.cool : C.neutral;
  const border = s >= 7 ? "#fca5a5" : s >= 5 ? "#fde047" : s >= 3 ? "#93c5fd" : "#d1d5db";
  return (
    <span style={{ display:"inline-flex", alignItems:"center", justifyContent:"center",
      width:32, height:32, borderRadius:"50%", fontWeight:800, fontSize:14,
      background:bg, color:col, border:`2px solid ${border}` }}>{s}</span>
  );
};

const TH = ({ children }) => (
  <th style={{ fontSize:10, fontWeight:700, textTransform:"uppercase", letterSpacing:".04em",
    color:"#555", padding:"6px 8px", textAlign:"left", whiteSpace:"nowrap", verticalAlign:"bottom",
    borderBottom:"2px solid #ddd" }}>{children}</th>
);
const TD = ({ children, style={} }) => (
  <td style={{ padding:"8px 8px", verticalAlign:"top", lineHeight:1.4, ...style }}>{children}</td>
);

// ── Main component ─────────────────────────────────────────────
export default function MacroDashboard() {
  const [data,     setData]     = useState(FALLBACK);
  const [status,   setStatus]   = useState("idle");
  const [progress, setProgress] = useState(0);
  const [errMsg,   setErrMsg]   = useState("");
  const [apiKey,   setApiKey]   = useState(readKey);
  const [keyDraft, setKeyDraft] = useState("");
  const [showKey,  setShowKey]  = useState(false);
  const [source,   setSource]   = useState("built-in snapshot");
  const [obs,      setObs]      = useState(EMPTY_OBS);
  const rows = useMemo(() => obs.observations.length ? applyOfficial(data.rows, obs.observations) : data.rows.map(r => ({ ...r, dummy: r.dummy || "No official observations loaded; figure is from AI web search or an older snapshot" })), [data, obs]);

  // On first load, pick up the snapshot published with the site.
  useEffect(() => {
    loadSnapshot().then(d => { setData(d); setSource("published snapshot"); }).catch(() => {});
    loadObservations().then(setObs).catch(() => {});
  }, []);

  const refresh = useCallback(async () => {
    setStatus("loading"); setProgress(0); setErrMsg("");
    const tick = setInterval(() => setProgress(p => Math.min(p + Math.random()*7, 88)), 700);
    try {
      let fresh;
      if (apiKey) {
        // live search from this browser, using the viewer's own key
        fresh = await fetchMacro({ apiKey, base: data, browser: true, observations: obs.observations });
        setSource("live search from this browser");
      } else {
        fresh = await loadSnapshot();
        try { setObs(await loadObservations()); } catch (_) {}
        setSource("published snapshot");
      }
      clearInterval(tick); setProgress(100);
      setTimeout(() => { setData(fresh); setStatus("idle"); setProgress(0); }, 400);
    } catch (e) {
      clearInterval(tick);
      setStatus("error");
      setErrMsg(e.message || "Unknown error");
      setProgress(0);
    }
  }, [apiKey, data]);

  const saveKey = () => { const k = keyDraft.trim(); writeKey(k); setApiKey(k); setKeyDraft(""); setShowKey(false); };
  const clearKey = () => { writeKey(""); setApiKey(""); setKeyDraft(""); };

  const loading = status === "loading";

  return (
    <div style={{ fontFamily:"system-ui,sans-serif", color:"#111", padding:"1.25rem 1rem", maxWidth:1700 }}>

      {/* Header */}
      <div style={{ display:"flex", alignItems:"flex-start", justifyContent:"space-between",
        flexWrap:"wrap", gap:12, marginBottom:14 }}>
        <div>
          <h2 style={{ fontSize:18, fontWeight:700, margin:0 }}>G9 Macro Dashboard</h2>
          <div style={{ fontSize:12, color:"#555", marginTop:3 }}>Core CPI vs CB target · Labour market · Strength score 1–9</div>
          <div style={{ fontSize:11, color:"#999", marginTop:3 }}>
            {obs.generatedAt ? <>Official CPI &amp; labour collected: <strong style={{ color:"#111" }}>{obs.generatedAt.slice(0,10)}</strong> · AI analysis: </> : "CPI & labour data: "}<strong style={{ color:"#111" }}>{data.refreshed}</strong>
            {data.votesAsOf && (
              <span> · Rates, votes &amp; language tilt: <strong style={{ color:"#111" }}>{data.votesAsOf}</strong></span>
            )}
            <span> · Source: {source}</span>
            {data.votesAsOf && data.votesAsOf > data.refreshed && (
              <span style={{ marginLeft:8, background:"#fee2e2", color:"#b91c1c",
                borderRadius:6, padding:"1px 6px", fontSize:10, fontWeight:600 }}>
                {obs.observations.length ? "Pressure and score columns are older than the votes" : "CPI, labour, pressure and score columns are older than the votes"}
              </span>
            )}
            {rows.some(r => r.dummy) && (
              <span style={{ marginLeft:8, background:"#fef9c3", color:"#a16207",
                borderRadius:6, padding:"1px 6px", fontSize:10, fontWeight:600 }}>⚠️ Some estimated data</span>
            )}
          </div>
        </div>

        <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end", gap:6 }}>
          <button onClick={refresh} disabled={loading} style={{
            display:"flex", alignItems:"center", gap:8,
            padding:"9px 18px", borderRadius:8, border:"none",
            background: loading ? "#e0e7ef" : "#1d4ed8",
            color: loading ? "#6b7280" : "#fff",
            fontWeight:700, fontSize:13, cursor: loading ? "not-allowed" : "pointer",
          }}>
            <span style={{ display:"inline-block", animation: loading ? "spin 1s linear infinite" : "none" }}>⟳</span>
            {loading ? (apiKey ? "Searching live data…" : "Loading…") : (apiKey ? "Refresh live data" : "Reload latest snapshot")}
          </button>
          <button onClick={() => setShowKey(s => !s)} style={{ background:"none", border:"none", padding:0,
            fontSize:11, color:"#1d4ed8", cursor:"pointer", textDecoration:"underline" }}>
            {apiKey ? "Live search key saved in this browser" : "Enable live search in this browser"}
          </button>
        </div>
      </div>

      {/* Optional live-search key (stays in this browser only) */}
      {showKey && (
        <div style={{ background:"#f8fafc", border:"1px solid #e2e8f0", borderRadius:8,
          padding:"10px 14px", marginBottom:12, fontSize:12, lineHeight:1.6 }}>
          <div style={{ marginBottom:6 }}>
            The page normally shows the latest scheduled snapshot. To run a live web search from this device, paste your own
            Anthropic API key. It is stored only in this browser (localStorage) and sent only to api.anthropic.com. Use a key
            with a spending limit, and do not use it on a shared computer.
          </div>
          <div style={{ display:"flex", gap:8, flexWrap:"wrap" }}>
            <input type="password" value={keyDraft} onChange={e => setKeyDraft(e.target.value)} placeholder="sk-ant-..."
              autoComplete="off" style={{ flex:"1 1 260px", padding:"6px 8px", border:"1px solid #cbd5e1", borderRadius:6, fontSize:12 }} />
            <button onClick={saveKey} disabled={!keyDraft.trim()} style={{ padding:"6px 14px", borderRadius:6, border:"none",
              background:"#1d4ed8", color:"#fff", fontWeight:600, fontSize:12, cursor:"pointer" }}>Save</button>
            {apiKey && (
              <button onClick={clearKey} style={{ padding:"6px 14px", borderRadius:6, border:"1px solid #fca5a5",
                background:"#fff", color:"#b91c1c", fontWeight:600, fontSize:12, cursor:"pointer" }}>Remove key</button>
            )}
          </div>
        </div>
      )}

      {/* Progress bar */}
      {loading && (
        <div style={{ marginBottom:12 }}>
          <div style={{ height:4, background:"#e5e7eb", borderRadius:4, overflow:"hidden" }}>
            <div style={{ height:"100%", width:`${progress}%`, background:"#1d4ed8",
              borderRadius:4, transition:"width .5s ease" }} />
          </div>
          <div style={{ fontSize:11, color:"#1d4ed8", marginTop:4 }}>
            Running web searches across 9 currencies — core CPI, unemployment, CB decisions…
          </div>
        </div>
      )}

      {/* Error banner */}
      {status === "error" && (
        <div style={{ background:"#fee2e2", border:"1px solid #fca5a5", borderRadius:8,
          padding:"10px 14px", marginBottom:12, fontSize:12, color:"#b91c1c",
          display:"flex", alignItems:"center", gap:10 }}>
          <span>⚠️ <strong>Refresh failed:</strong> {errMsg}. Showing last known data.</span>
          <button onClick={refresh} style={{ background:"#b91c1c", color:"#fff", border:"none",
            borderRadius:6, padding:"4px 12px", fontSize:11, cursor:"pointer", fontWeight:600,
            whiteSpace:"nowrap" }}>Retry</button>
        </div>
      )}

      {/* Global overrides */}
      <div style={{ background:"#eff6ff", border:"1px solid #bfdbfe", borderRadius:8,
        padding:"10px 14px", marginBottom:14, fontSize:12 }}>
        <div style={{ fontWeight:700, color:"#1d4ed8", marginBottom:5 }}>⚡ Key macro overrides</div>
        {data.overrides.map((o,i) => (
          <div key={i} style={{ marginBottom: i < data.overrides.length-1 ? 5 : 0, lineHeight:1.6 }}>{o}</div>
        ))}
      </div>

      {/* Table */}
      <div style={{ overflowX:"auto" }}>
        <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12, minWidth:1300 }}>
          <thead>
            <tr>
              <TH>Currency</TH>
              <TH>Core CPI</TH>
              <TH>CB Target</TH>
              <TH>vs Target</TH>
              <TH>3M Trend</TH>
              <TH>Unemployment</TH>
              <TH>Labour</TH>
              <TH>CB Rate</TH>
              <TH>Committee Votes</TH>
              <TH>Language Tilt*</TH>
              <TH>Policy Pressure</TH>
              <TH>Score</TH>
              <TH>Signal / Context</TH>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const meta = CURRENCIES.find(x => x.code === r.code) || {};
              return (
                <tr key={r.code} style={{ borderBottom:"1px solid #eee",
                  background: i % 2 === 0 ? "#fff" : "#fafafa" }}>

                  <TD>
                    <div style={{ fontWeight:700, fontSize:13 }}>{meta.flag} {r.code}</div>
                    <div style={{ fontSize:10, color:"#666", marginTop:1 }}>{meta.cb}</div>
                  </TD>

                  <TD>
                    <span style={{ fontWeight:700 }}>{r.coreCPI}</span> {srcTag(r.official && r.official.coreCPI, "No official core CPI retrieved: AI web-search or older snapshot figure")}
                    <div style={{ fontSize:10, color:"#666", marginTop:2 }}>
                      {r.cpiDate}{r.official && r.official.coreCPI && r.official.coreCPI.change3m !== null ? ` · 3M ${r.official.coreCPI.change3m >= 0 ? "+" : "–"}${Math.abs(r.official.coreCPI.change3m).toFixed(1)}pp` : ""}<br/>
                      <span style={{ color:"#999" }}>Headline: {r.headline}</span>
                    </div>
                  </TD>

                  <TD style={{ color:"#555" }}>{meta.target}</TD>

                  <TD>{badge(r.vsTarget, r.vtDir)}</TD>

                  <TD>{badge(r.trend, r.tDir)}</TD>

                  <TD>
                    <span style={{ fontWeight:700 }}>{r.unemp}</span> {srcTag(r.official && r.official.unemp, "No official unemployment retrieved: AI web-search or older snapshot figure")}
                    <div style={{ fontSize:10, color:"#666", marginTop:2 }}>{r.uDate}</div>
                  </TD>

                  <TD>{badge(r.labour, r.lDir)}</TD>

                  <TD>
                    <span style={{ fontWeight:700 }}>{r.cbRate}</span>
                    <div style={{ fontSize:10, color:"#666", marginTop:2 }}>{r.cbNote}</div>
                  </TD>

                  <TD style={{ maxWidth:210 }}>
                    {trendPill(r.voteTrend)}
                    {voteBars(r.voteSeries)}
                    {r.voteNote && (
                      <div style={{ fontSize:10.5, color:"#555", marginTop:5, lineHeight:1.45 }}>{r.voteNote}</div>
                    )}
                  </TD>

                  <TD style={{ maxWidth:210 }}>
                    {tiltPill(r.tilt)}
                    {r.tiltConf && (
                      <span style={{ marginLeft:6, fontSize:9.5, color:"#888" }}>{CONF[r.tiltConf] || r.tiltConf}</span>
                    )}
                    {r.tiltNote && (
                      <div style={{ fontSize:10.5, color:"#555", marginTop:5, lineHeight:1.45 }}>{r.tiltNote}</div>
                    )}
                  </TD>

                  <TD style={{ maxWidth:170 }}>
                    {pressurePill(r.pressure)}
                    {r.pressureNote && (
                      <div style={{ fontSize:10.5, color:"#555", marginTop:4, lineHeight:1.45 }}>{r.pressureNote}</div>
                    )}
                  </TD>

                  <TD style={{ textAlign:"center" }}>{scoreDot(r.score)}</TD>

                  <TD style={{ maxWidth:240 }}>
                    {badge(r.signal, r.sDir)}
                    <div style={{ fontSize:11, color:"#444", marginTop:4, lineHeight:1.5 }}>{r.context}</div>
                    {r.dummy && (
                      <div style={{ fontSize:10, color:"#999", marginTop:4, fontStyle:"italic" }}>{r.dummy}</div>
                    )}
                  </TD>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Data provenance */}
      <details style={{ marginTop:14, fontSize:11, color:"#444" }}>
        <summary style={{ cursor:"pointer", fontWeight:600 }}>
          Data provenance · {obs.health.filter(h => h.ok).length}/{obs.health.length} official series retrieved
          {obs.generatedAt ? ` · last collection ${obs.generatedAt.slice(0,16).replace("T"," ")} UTC` : " · no collection has run yet"}
        </summary>
        <div style={{ margin:"8px 0", color:"#666", lineHeight:1.5 }}>
          Figures marked with a green source tag come from the stated official feed. Yellow means the figure is not from an official feed
          and should be treated as an estimate. Market consensus is not available from any official source and is deliberately left empty.
        </div>
        {obs.health.length === 0 ? <div>No health data yet. Run the workflow once to collect official statistics.</div> : (
          <div style={{ overflowX:"auto" }}>
            <table style={{ borderCollapse:"collapse", fontSize:11, minWidth:900 }}>
              <thead><tr style={{ background:"#f3f4f6", textAlign:"left" }}>
                {["Currency","Indicator","Source","Role","Status","Latest period","Prev","Published","Retrieved","Detail"].map(h => <th key={h} style={{ padding:"4px 8px", fontWeight:600 }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {obs.health.map((h, i) => {
                  const last = obs.observations.filter(o => o.currency === h.currency && o.indicator === h.indicator && o.source === h.source).sort((a, b) => a.referencePeriod < b.referencePeriod ? -1 : 1).at(-1);
                  return (
                    <tr key={i} style={{ borderTop:"1px solid #eee" }}>
                      <td style={{ padding:"3px 8px" }}>{h.currency}</td>
                      <td style={{ padding:"3px 8px" }}>{h.indicator}</td>
                      <td style={{ padding:"3px 8px" }}>{SRC_NAME[h.source] || h.source}</td>
                      <td style={{ padding:"3px 8px" }}>{h.role}</td>
                      <td style={{ padding:"3px 8px", color:h.ok ? "#166534" : "#b91c1c", fontWeight:600 }}>{h.ok ? "OK" : (last ? "FAILED, older data kept" : "FAILED")}</td>
                      <td style={{ padding:"3px 8px" }}>{last ? `${periodLabel(last.referencePeriod)}: ${last.value}` : "–"}</td>
                      <td style={{ padding:"3px 8px" }}>{last && last.previousValue !== null ? last.previousValue : "–"}</td>
                      <td style={{ padding:"3px 8px" }}>{last && last.publishedAt ? last.publishedAt.slice(0,10) : "n/a"}</td>
                      <td style={{ padding:"3px 8px" }}>{last ? last.retrievedAt.slice(0,10) : "–"}</td>
                      <td style={{ padding:"3px 8px", color:"#888", maxWidth:360 }}>{h.ok ? (h.rejected ? `${h.rejected} implausible value(s) rejected` : "") : h.error}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </details>

      {/* Pressure legend */}
      <div style={{ display:"flex", flexWrap:"wrap", gap:10, marginTop:14,
        fontSize:11, color:"#555", alignItems:"center" }}>
        <strong>Policy Pressure (mandate logic, not the CB's actual decision):</strong>
      </div>
      <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginTop:6,
        fontSize:11, color:"#555", alignItems:"center" }}>
        {pressurePill("hike")}<span>inflation/labour argue for tightening</span>
        {pressurePill("cut")}<span>argue for easing</span>
        {pressurePill("hold")}<span>both near mandate-consistent levels</span>
        {pressurePill("watch")}<span>conflicting signals, decisive data pending</span>
        {pressurePill("none")}<span>at a hard policy constraint (e.g. zero floor)</span>
      </div>

      {/* Votes and tilt legend */}
      <div style={{ marginTop:14, fontSize:11, color:"#555", lineHeight:1.6 }}>
        <strong>Committee Votes:</strong> bars show dissents per meeting, the number above is the total.
        <span style={{ color:"#ef4444", fontWeight:700 }}> Red</span> = wanted tighter policy,
        <span style={{ color:"#3b82f6", fontWeight:700 }}> blue</span> = wanted looser or paused policy,
        <span style={{ color:"#9ca3af", fontWeight:700 }}> grey</span> = direction not verified.
        Banks that publish no votes (ECB, BoC, SNB, MNB) show no bars.
      </div>
      <div style={{ marginTop:4, fontSize:11, color:"#555", lineHeight:1.6 }}>
        <strong>*Language Tilt</strong> is an analyst inference from statement wording, press conference answers and named speakers.
        It is a judgment call, not a vote count, and central banks choose their words strategically.
      </div>

      {/* Legend */}
      <div style={{ display:"flex", flexWrap:"wrap", gap:8, marginTop:12,
        fontSize:11, color:"#555", alignItems:"center" }}>
        <strong>Score:</strong>
        {[["8–9","Overheating","hot"],["6–7","Strengthening","warn"],["5","Mixed","soft"],["3–4","Soft/stagfl.","cool"],["1–2","Weakening","neutral"]].map(([s,l,d]) => (
          <span key={s} style={{ display:"flex", alignItems:"center", gap:4 }}>
            {badge(s, d)} <span>{l}</span>
          </span>
        ))}
      </div>

      <div style={{ fontSize:10, color:"#bbb", marginTop:10, lineHeight:1.6 }}>
        Core CPI, unemployment and listed policy rates: official feeds (Eurostat, ECB, OECD, Bank of Canada, Bank of England) where the provenance panel shows OK. Decisions, votes, language tilt, pressure and score: AI analysis with web search. ⚠️ = not from an official feed
      </div>

      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}

