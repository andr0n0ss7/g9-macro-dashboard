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
