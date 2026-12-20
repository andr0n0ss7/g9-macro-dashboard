# G9 Macro Dashboard

Core CPI, labour, central-bank rates, committee votes and language tilt for USD, EUR, JPY, GBP, CHF, CAD, NZD, AUD, HUF.
Published as a static site on GitHub Pages.

## How it works
- The page loads `public/data.json` (the latest snapshot). It also ships a built-in seed so it never renders empty.
- A GitHub Actions workflow rebuilds and deploys the site on every push, every weekday morning, and on demand.
- On the scheduled and manual runs, if the `ANTHROPIC_API_KEY` secret is set, the workflow first runs `npm run refresh`,
  which asks Claude (with web search) for new numbers and commits an updated `public/data.json`.
  If the search fails, the site is rebuilt with the previous data.

## One-time setup
1. Settings → Pages → Source: **GitHub Actions**.
2. Settings → Secrets and variables → Actions → New repository secret: `ANTHROPIC_API_KEY` (use a key with a spending limit). Optional: without it the site just shows the last committed snapshot.
3. Actions tab → "Build, refresh and deploy dashboard" → Run workflow. Your site is then at `https://<user>.github.io/<repo>/`.

## Refreshing
- **From anywhere, no key on the device:** Actions tab → Run workflow (needs your GitHub login).
- **Live search in the browser:** open the page, click "Enable live search in this browser" and paste your own API key.
  It stays in that browser's localStorage and goes only to api.anthropic.com.
- The page's refresh button never contains a key. Do not commit a key to this repo.

## Local use
```
npm install
npm run dev        # local preview
npm test           # offline parser checks
ANTHROPIC_API_KEY=... npm run refresh
```

## Caveats
Pages sites are reachable by anyone with the URL, even when the repository is private (private-repo Pages needs a paid plan).
The numbers are produced by a language model with web search: verify anything you trade on against the official releases.


## Data sources and verification

The numeric columns (core CPI, unemployment, listed policy rates) come from official statistics, not from the AI step:

| Currency | Core CPI | Unemployment | Policy rate |
|---|---|---|---|
| EUR | Eurostat (ECB cross-check) | Eurostat (ECB cross-check) | ECB deposit rate |
| HUF | Eurostat | Eurostat | none official; AI/snapshot, flagged |
| GBP | OECD | OECD | Bank of England |
| CAD | Bank of Canada (CPI-trim, median alongside) | OECD (the BoC has no labour series) | Bank of Canada |
| AUD, NZD, JPY, CHF | OECD | OECD | none official; AI/snapshot, flagged |
| USD | OECD (default, you did not name a source for USD) | OECD | none official; AI/snapshot, flagged |

Flow: `npm run collect` fetches and validates each series, rejects implausible values, and writes `public/observations.json`
(value, reference period, publication timestamp when the source gives one, source and series, retrieval timestamp, previous value,
consensus, flags, and the old value if a figure is later revised). The dashboard derives changes and gaps to target from that store.
The AI step receives those numbers as fixed input and cannot overwrite them. A failed series keeps its last stored data, is marked
FAILED in the Data provenance panel, and any figure without an official source is tagged "not official".

Market consensus is always empty: no independent official feed provides it.

Not yet confirmed: the series keys and endpoint URLs were written from the API documentation and had never been run against the live
services when this was added. The first workflow run settles that; open the Data provenance panel and fix any FAILED row in
`scripts/lib/sources.mjs`. OECD limits anonymous calls (about 20 per hour), so avoid re-running the workflow repeatedly.
