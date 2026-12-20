// Source catalogue: which official series feeds which currency and indicator.
// STATUS: endpoint URLs and series keys below were written from the public API documentation and have
// NOT been confirmed by a live call from the build environment (its network blocks these hosts).
// The first run in GitHub Actions confirms or rejects each one in public/observations.json -> health.
// Where a source has several plausible keys, they are listed as candidates and the first that returns data wins.

const ES = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data";
const ECB = "https://data-api.ecb.europa.eu/service/data";
const OECD = "https://sdmx.oecd.org/public/rest/data";
const BOC = "https://www.bankofcanada.ca/valet/observations";
const BOE = "https://www.bankofengland.co.uk/boeapps/iadb/fromshowcolumns.asp";

const q = o => new URLSearchParams(o).toString();
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const yearAgo = now => { const d = new Date(now); d.setUTCFullYear(d.getUTCFullYear() - 1); return d; };

// Each builder returns { src, series, parse, urls(now) }.
const eurostat = (dataset, variants) => ({
  src: "eurostat", series: dataset, parse: "jsonstat",
  urls: () => variants.map(v => `${ES}/${dataset}?${q({ format: "JSON", lang: "EN", lastTimePeriod: "8", ...v })}`),
});
const ecb = (flow, key, { daily = false } = {}) => ({
  src: "ecb", series: `${flow}.${key}`, parse: "sdmxcsv", collapse: daily,
  urls: now => [`${ECB}/${flow}/${key}?${daily ? q({ startPeriod: yearAgo(now).toISOString().slice(0, 10) }) : q({ lastNObservations: "8" })}&format=csvdata`],
});
const oecd = (flowId, keys) => ({
  src: "oecd", series: flowId, parse: "sdmxcsv",
  urls: () => keys.map(k => `${OECD}/${flowId}/${k}?lastNObservations=8&format=csvfilewithlabels`),
});
const boc = (series, mode = "month") => ({
  src: "boc", series, parse: "valet", mode, collapse: mode === "day",
  urls: now => [`${BOC}/${series}/json?${mode === "day" ? q({ start_date: yearAgo(now).toISOString().slice(0, 10) }) : "recent=8"}`],
});
const boe = code => ({
  src: "boe", series: code, parse: "boecsv", collapse: true,
  urls: now => {
    const d = yearAgo(now);
    const from = `01/${MON[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
    return [`${BOE}?${q({ "csv.x": "yes", Datefrom: from, Dateto: "now", SeriesCodes: code, CSVF: "TN", UsingCodes: "Y", VPD: "Y", VFD: "N" })}`];
  },
});

// OECD key candidates. CPI: REF_AREA.FREQ.METHODOLOGY.MEASURE.UNIT.EXPENDITURE.ADJUSTMENT.TRANSFORMATION
// (CPI excluding food and energy, annual growth). Labour: unemployment rate, 15+, seasonally adjusted.
const CPI_FLOW = "OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,";
const UNE_FLOW = "OECD.SDD.TPS,DSD_LFS@DF_IALFS_UNE_M,";
const oecdCpi = c => oecd(CPI_FLOW, ["M", "Q"].map(f => `${c}.${f}.N.CPI.PA._TXCP01_NRG.N.GY`));
const oecdUne = c => oecd(UNE_FLOW, ["M", "Q"].flatMap(f => [`${c}.UNE_LF_M.PT_LF_SUB._Z.Y._T.Y_GE15._Z.${f}`, `${c}.UNE_LF_M.PT_LF_SUB._Z.Y._T.Y_GE15..${f}`]));

const S = (cur, country, ind, role, src, unit) => ({ cur, country, ind, role, unit, ...src });

export const SERIES = [
  // EUR: Eurostat primary, ECB secondary (cross-check)
  S("EUR", "Euro area", "core_cpi", "primary", eurostat("prc_hicp_manr", [
    { geo: "EA", coicop: "TOT_X_NRG_FOOD_NP", unit: "RCH_A" },
    { geo: "EA", coicop: "TOT_X_NRG_FOOD", unit: "RCH_A" },
  ]), "% y/y"),
  S("EUR", "Euro area", "core_cpi", "secondary", ecb("ICP", "M.U2.N.XEF000.4.ANR"), "% y/y"),
  S("EUR", "Euro area", "unemployment", "primary", eurostat("une_rt_m", [{ geo: "EA", s_adj: "SA", age: "TOTAL", sex: "T", unit: "PC_ACT" }]), "%"),
  S("EUR", "Euro area", "unemployment", "secondary", ecb("LFSI", "M.I9.S.UNEHRT.TOTAL0.15_74.T"), "%"),
  S("EUR", "Euro area", "policy_rate", "primary", ecb("FM", "B.U2.EUR.4F.KR.DFR.LEV", { daily: true }), "%"),
  // HUF: Eurostat
  S("HUF", "Hungary", "core_cpi", "primary", eurostat("prc_hicp_manr", [
    { geo: "HU", coicop: "TOT_X_NRG_FOOD_NP", unit: "RCH_A" },
    { geo: "HU", coicop: "TOT_X_NRG_FOOD", unit: "RCH_A" },
  ]), "% y/y"),
  S("HUF", "Hungary", "unemployment", "primary", eurostat("une_rt_m", [{ geo: "HU", s_adj: "SA", age: "TOTAL", sex: "T", unit: "PC_ACT" }]), "%"),
  // GBP: OECD for CPI and labour, Bank of England for Bank Rate
  S("GBP", "United Kingdom", "core_cpi", "primary", oecdCpi("GBR"), "% y/y"),
  S("GBP", "United Kingdom", "unemployment", "primary", oecdUne("GBR"), "%"),
  S("GBP", "United Kingdom", "policy_rate", "primary", boe("IUDBEDR"), "%"),
  // CAD: Bank of Canada core measures and target rate; the BoC has no labour series, OECD fills that gap
  S("CAD", "Canada", "core_cpi", "primary", boc("CPI_TRIM"), "% y/y (CPI-trim)"),
  S("CAD", "Canada", "core_cpi_alt", "primary", boc("CPI_MEDIAN"), "% y/y (CPI-median)"),
  S("CAD", "Canada", "unemployment", "primary", oecdUne("CAN"), "%"),
  S("CAD", "Canada", "policy_rate", "primary", boc("V39079", "day"), "%"),
  // OECD currencies
  ...[["AUD", "Australia", "AUS"], ["NZD", "New Zealand", "NZL"], ["JPY", "Japan", "JPN"], ["CHF", "Switzerland", "CHE"]].flatMap(([cur, name, c]) => [
    S(cur, name, "core_cpi", "primary", oecdCpi(c), "% y/y"),
    S(cur, name, "unemployment", "primary", oecdUne(c), "%"),
  ]),
  // USD is NOT in the list you named. OECD is used as the default so the table has no hole; change or delete here.
  S("USD", "United States", "core_cpi", "primary", oecdCpi("USA"), "% y/y"),
  S("USD", "United States", "unemployment", "primary", oecdUne("USA"), "%"),
];

// Plausibility bounds: anything outside is rejected and flagged, never stored as data.
export const RANGES = { core_cpi: [-5, 30], core_cpi_alt: [-5, 30], unemployment: [0, 40], policy_rate: [-2, 30] };
