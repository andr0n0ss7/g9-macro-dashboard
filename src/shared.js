import { FALLBACK, GOV, GOV_FIELDS } from "./seed.js";
import { applyOfficial, verifiedBlock } from "./derive.js";

// ── Prompt (shorter, safer schema) ────────────────────────────
export const SYSTEM = `You are an institutional macroeconomist. Use web search to find the LATEST available macro data for all 9 currencies, then return ONLY a raw JSON object — no markdown fences, no explanation, no text before or after the JSON.

The JSON must follow this exact schema. Keep all string values SHORT (under 80 chars) to avoid JSON truncation. Escape any quotes inside strings with backslash.

{
  "refreshed": "YYYY-MM-DD",
  "overrides": ["string1","string2","string3"],
  "rows": [
    {
      "code": "USD",
      "coreCPI": "2.9%",
      "cpiDate": "May 2026",
      "headline": "4.2%",
      "vsTarget": "+0.9pp",
      "vtDir": "above",
      "trend": "Re-accelerating",
      "tDir": "hot",
      "unemp": "4.3%",
      "uDate": "May 2026",
      "labour": "Resilient",
      "lDir": "ok",
      "cbRate": "4.25-4.50%",
      "cbNote": "Held Jun 17",
      "score": 6,
      "signal": "Stagflation risk",
      "sDir": "warn",
      "context": "2-3 sentences max. No quotes inside this string.",
      "dummy": "",
      "pressure": "hike",
      "pressureNote": "1-2 sentences on why the CB's OWN mandate (inflation target + labour goal) points this direction, independent of what it just decided.",
      "voteSeries": [{"m":"Jul","h":3,"d":0},{"m":"Oct","h":2,"d":0}],
      "voteNote": "Latest vote split and who dissented, under 200 chars.",
      "voteTrend": "hawk_down",
      "tilt": "hawk",
      "tiltConf": "med",
      "tiltNote": "Why the statements and speeches lean this way, under 200 chars."
    }
  ]
}
Also include a top-level "votesAsOf": "YYYY-MM-DD" next to "refreshed".

Rules:
- DATA PROVENANCE: the user message contains a VERIFIED_OBSERVATIONS block taken from official statistics (Eurostat, ECB, OECD, Bank of Canada, Bank of England). Treat those numbers as given facts. Do NOT search for, restate with different values, or adjust core CPI, unemployment or policy-rate figures that appear there; the application overwrites those fields with the stored values anyway. Where a value says NOT AVAILABLE, use web search for it and say so in the dummy field. Use web search for what the statistics cannot give: central bank decisions, committee votes, statement language, forward guidance, market expectations. Never present a web-search figure as consensus unless a named source states it.
- vtDir: "above" | "on" | "below"
- tDir: "hot" | "warn" | "ok" | "cool"
- lDir: "tight" | "ok" | "soft" | "weak"
- sDir: "danger" | "warn" | "neutral" | "good" | "cool"
- score: integer 1-9
- dummy: empty string or short note about estimated/lagged data
- pressure: "hike" | "cut" | "hold" | "watch" | "none" — this is the KEY analytical field. Judge it purely from mandate logic: given where core inflation sits vs target AND where labour conditions sit vs the CB's employment/output goal, which direction would the central bank be FORCED toward if it followed its mandate mechanically — regardless of what it actually just did or is expected to do for political/gradualist/uncertainty reasons.
  - "hike" = inflation persistently above target and/or labour market too tight/overheating relative to mandate
  - "cut" = inflation persistently below target and/or labour market deteriorating beyond what the mandate tolerates
  - "hold" = both inflation and labour are genuinely close to mandate-consistent levels, no pressure either way
  - "watch" = conflicting signals or a decisive data point imminent that could flip the picture either way
  - "none" = central bank is at a hard constraint (e.g. zero lower bound, hard peg) where the mandate signal doesn't translate into a feasible rate move
- pressureNote: explain the mandate tension in plain English — especially call out cases where pressure direction CONTRADICTS what the central bank just did (e.g. inflation says hike, but bank held or cut due to weak labour)
- voteSeries: the last 3-6 meetings that have a published vote, oldest first. m = month label, h = members dissenting for TIGHTER policy than decided, d = members dissenting for LOOSER or PAUSED policy, x = dissent whose direction you could not verify. Use an empty array [] for banks that publish no votes (ECB, BoC, SNB, MNB). Never invent votes: skip a meeting you cannot verify.
- voteTrend: "hawk_up" (hawkish minority growing) | "hawk_down" (shrinking) | "won" (hawks became the majority and the bank is hiking) | "dove_up" (dissents for looser or paused policy growing) | "dove_down" | "flat" | "none" (no published votes)
- tilt (language tilt): "hawk" | "dove" | "neutral" — YOUR inference from the latest statement wording changes, press conference answers and named speakers. For banks with no published votes this is the main directional read; label it as inference, never as a vote.
- tiltConf: "high" | "med" | "low"
- Return ALL 9 currencies: USD, EUR, JPY, GBP, CHF, CAD, NZD, AUD, HUF
- context, pressureNote, voteNote and tiltNote must NOT contain double quotes — use single quotes or rephrase
- Keep context under 200 characters, pressureNote under 180 characters, voteNote and tiltNote under 200 characters`;

export const buildUser = (verified = null) => `Analyse USD, EUR, JPY, GBP, CHF, CAD, NZD, AUD, HUF. Search for central bank decisions, committee votes, statement language and forward guidance, and for any figure marked NOT AVAILABLE below. Today is ${new Date().toISOString().split("T")[0]}.
VERIFIED_OBSERVATIONS (official statistics, do not change): ${verified ? JSON.stringify(verified) : "none retrieved; use web search for all figures and flag them in the dummy field"}
Return ONLY the JSON object described.`;

// ── JSON repair utilities ──────────────────────────────────────
function sanitizeStrings(s) {
  let out = "", inStr = false, esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === "\\") { out += ch; esc = true; continue; }
      if (ch === '"') { out += ch; inStr = false; continue; }
      if (ch === "\n") { out += "\\n"; continue; }
      if (ch === "\r") { out += "\\r"; continue; }
      if (ch === "\t") { out += "\\t"; continue; }
      if (ch < " " || ch === "\u007f") continue;
      out += ch;
    } else {
      if (ch === '"') inStr = true;
      out += ch;
    }
  }
  return out;
}

export function extractJSON(raw) {
  // 1. strip markdown fences
  let s = raw.replace(/```json\s*/gi,"").replace(/```\s*/gi,"").trim();

  // 2. find outermost { }
  const start = s.indexOf("{");
  let end = s.lastIndexOf("}");
  if (start === -1) throw new Error("No JSON object found in response");
  // if the answer was cut off before any closing brace, keep everything after the first {
  if (end < start) end = s.length - 1;
  s = s.slice(start, end + 1);

  // 3. escape raw control characters, but ONLY inside string values.
  //    Whitespace between tokens (pretty-printed JSON) must be left alone.
  s = sanitizeStrings(s);

  // 4. try direct parse
  try { return JSON.parse(s); } catch (_) {}

  // 5. attempt to fix truncated JSON by closing unclosed structures
  s = repairTruncated(s);
  try { return JSON.parse(s); } catch (_) {}

  // 6. strip trailing commas before ] or }
  s = s.replace(/,\s*([}\]])/g, "$1");
  try { return JSON.parse(s); } catch (e) {
    throw new Error(`JSON parse failed: ${e.message}`);
  }
}

function repairTruncated(s) {
  // walk the text, remember which structures are open, then close them innermost-first
  const stack = [];
  let inStr = false, esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (esc) { esc = false; continue; }
    if (c === "\\" && inStr) { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === "{" || c === "[") stack.push(c);
    else if (c === "}" || c === "]") stack.pop();
  }
  if (inStr) s += '"';
  s = s.replace(/[,:]\s*$/, "");            // dangling comma or colon before the cut
  while (stack.length) s += stack.pop() === "{" ? "}" : "]";
  return s;
}

// Merge a parsed model answer onto a base dataset. Missing banks and missing vote/tilt
// fields are filled from the previous data (or the seed), so a partial answer never blanks a row.
export function validateAndMerge(parsed, base = FALLBACK) {
  const baseRows = (base && base.rows) || FALLBACK.rows;
  const byCode = Object.fromEntries(baseRows.map(r => [r.code, r]));
  const rows = [...(parsed.rows || [])];
  const have = new Set(rows.map(r => r.code));
  for (const b of baseRows) if (!have.has(b.code)) rows.push(b);

  let usedCache = false;
  const out = rows.map(r => {
    if (r.voteTrend && r.tilt) return r;
    usedCache = true;
    const prev = byCode[r.code] || {};
    const g = GOV[r.code] || {};
    const fill = {};
    GOV_FIELDS.forEach(k => { if (r[k] === undefined) fill[k] = prev[k] !== undefined ? prev[k] : g[k]; });
    return { ...r, ...fill };
  });
  const today = new Date().toISOString().split("T")[0];
  const refreshed = parsed.refreshed || today;
  return {
    refreshed,
    votesAsOf: usedCache ? (base.votesAsOf || FALLBACK.votesAsOf) : (parsed.votesAsOf || refreshed),
    overrides: Array.isArray(parsed.overrides) && parsed.overrides.length ? parsed.overrides : (base.overrides || FALLBACK.overrides),
    rows: out,
  };
}

// One Anthropic Messages API call with web search; returns merged dashboard data.
// Used by the scheduled job (Node) and, optionally, by the browser with the viewer's own key.
export const MODEL = "claude-sonnet-5-5";
export async function fetchMacro({ apiKey, base, browser = false, fetchImpl = fetch, observations = null }) {
  const baseRows = (base && base.rows) || FALLBACK.rows;
  const verified = observations && observations.length ? verifiedBlock(baseRows, observations) : null;
  const headers = { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
  if (browser) headers["anthropic-dangerous-direct-browser-access"] = "true";
  const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 8000,
      tools: [{ type: "web_search_20250305", name: "web_search" }],
      system: SYSTEM,
      messages: [{ role: "user", content: buildUser(verified) }],
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `HTTP ${res.status}`);
  }
  const data = await res.json();
  const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("\n");
  if (!text.trim()) throw new Error("Empty response from API");
  const merged = validateAndMerge(extractJSON(text), base);
  return observations && observations.length ? { ...merged, rows: applyOfficial(merged.rows, observations) } : merged;
}
