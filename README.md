# Token Due-Diligence Memo Agent

Superteam Earn — **Long Tail: AI Agents with CoinGecko Data** (AI Agents track).
Build window 1–15 Dec 2026 · **submit by 15 Dec 2026, 23:59 UTC** · results 22 Dec 2026.
Prizes (AI Agents track): 1st $3,000 USDC + 1-year CoinGecko API Lite plan ·
2nd $2,000 · 3rd $1,250. Prize is claimed by a human via Superteam Earn,
not paid straight to an agent wallet.

## What it does

Give it a ticker, a CoinGecko id, or a Solana mint address. It fetches live
CoinGecko data and writes a short memo in which **every figure links to the
data behind it** — price, market cap, FDV, 24h volume/range, 30-day trend and
volatility, top tickers with trust scores, and same-category comparables —
plus explicit risk flags and a "what would change my mind" line.

```bash
node memo.mjs solana
node memo.mjs So11111111111111111111111111111111111111112
node memo.mjs solana --out samples/solana-memo.md
```

No dependencies, Node 22, standard library only. No API key needed for v1.

## Screenshots

Sample output generated from live CoinGecko data (full memos in `samples/`):

![Memo for SOL](docs/screenshot-sol.png)

![Solana mint address resolved to Wrapped SOL](docs/screenshot-wsol-mint.png)

![Long-tail memo for Drift Protocol with risk flags](docs/screenshot-drift.png)

## How CoinGecko API is used

Public endpoints (v1, no key):

- `GET /coins/{id}` — price, market cap, FDV, 24h change/range, ATH, supply
- `GET /coins/solana/contract/{mint}` — resolves a Solana mint to a CoinGecko id
- `GET /coins/{id}/market_chart?days=30` — 30-day trend, range, annualised volatility
- `GET /coins/{id}/tickers` — where it trades, volume, trust score
- `GET /coins/markets?category=…` — same-category comparables
- `GET /search` — ticker/name fallback

Data is attributed wherever shown ("Powered by the CoinGecko API", with a
CoinGecko link per figure). No numbers are invented.

**Analyst-key stretch (needs the free key — form due 12 Dec 2026, 23:59 UTC):**
the onchain pools/liquidity endpoint returned **401 without a key** when
tested 10 Dec 2026, so v1 marks holder concentration, Token Info security
flags and onchain pool depth as "not yet available". With the key
(`COINGECKO_API_KEY` env var, sent as `x-cg-demo-api-key`), those sections
get wired in behind a flag. Never commit a real key — see `.env.example`.

## How Solana is used

The token is resolved by its **Solana mint address** where applicable, and
the memo reports its Solana contract address. The Solana onchain
pools/liquidity data is the Analyst-key stretch above. A wallet connection
is not required.

## Setup

```bash
node memo.mjs solana --out samples/solana-memo.md
```

Optional: copy `.env.example` to `.env` and set `COINGECKO_API_KEY` once the
key arrives. Sample memos live in `samples/`.

## Status

- v1 built 10 Dec 2026: CLI + public-endpoint fetchers + memo renderer +
  live sample memo for SOL (generated from the real API that morning).
- 11 Dec 2026 (06:30 WIB run): 3 more live sample memos generated from the
  real public API, no key — Raydium (RAY, $311M, rank #114, mid),
  Bonk (BONK, $164M, rank #161, mid, Solana mint DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263)
  and Drift Protocol (DRIFT, $5.1M, rank #1421, long-tail, Solana mint
  DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7). All three carry comparables
  and risk flags; the set now covers large (SOL), mid (RAY, BONK) and
  long-tail (DRIFT). Note: `jupiter` resolves to the wrong tiny token on
  CoinGecko and `jupiter-exchange` did not resolve at all in this run —
  do not use either id as a sample.
- 12 Dec 2026: README screenshots added (`docs/screenshot-sol.png`,
  `docs/screenshot-wsol-mint.png`, `docs/screenshot-drift.png`), rendered
  from the live sample memos in `samples/`.
- Still to do (12–15 Dec): comparables polish, Analyst-key sections once the key arrives,
  demo video (≤3 min), public GitHub repo, submit on Superteam Earn.
- Blocker (needs Fauzi): the API access form
  (https://tally.so/r/4arjxO) needs **email + name + country + link to a
  Superteam Earn profile**, by **12 Dec 23:59 UTC**. The profile means
  Fauzi needs a Superteam Earn account first — that account also claims
  any prize.
