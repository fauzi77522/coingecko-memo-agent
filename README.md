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
COINGECKO_API_KEY=<analyst-key> node memo.mjs drift-protocol   # Analyst mode
```

No dependencies, Node 22, standard library only. No API key needed for
public mode; with a CoinGecko Analyst key it adds holder concentration,
security flags and onchain pool depth (see below).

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

**Analyst mode (live since 13 Dec 2026):** the hackathon Analyst key was
claimed via the access form (submitted 13 Dec 03:38 WIB; complimentary access
to 31 Dec 2026, verified live: 500 requests/min, 500k monthly credits). With
`COINGECKO_API_KEY` set, the agent additionally calls the CoinGecko Pro
onchain endpoints on `pro-api.coingecko.com` (key sent as the
`x-cg-pro-api-key` header) for tokens with a Solana mint:

- `GET /onchain/networks/solana/tokens/{mint}` — onchain price, FDV, total pool reserve, 24h onchain volume
- `GET /onchain/networks/solana/tokens/{mint}/info` — GT score, mint/freeze authority, honeypot flag, developer holding, holder distribution
- `GET /onchain/networks/solana/tokens/{mint}/top_holders` — largest wallets and their share/value
- `GET /onchain/networks/solana/tokens/{mint}/pools` — pool depth; spoof-suspect pairs are filtered out (target must be the base token, reserve must not be wildly out of line with volume) and inactive $0-volume pools are reported separately, never counted as exit liquidity

New risk flags from that data: top-10 holders over 50% of supply, total pool
reserve under 5% of market cap, honeypot "unknown", authority not renounced.
Without a key, public mode still runs and marks the Analyst section
unavailable. The key is read from the environment only — never commit a real
key, see `.env.example`. Sample: `samples/drift-memo.md` is an Analyst-mode
memo (DRIFT: top 10 hold 54.53%, pool reserve only 2.27% of market cap).

## How Solana is used

The token is resolved by its **Solana mint address** where applicable, and
the memo reports its Solana contract address. In Analyst mode, holder
concentration, security flags and pool depth come from the CoinGecko Pro
onchain endpoints for that Solana mint. A wallet connection is not required.

## Setup

```bash
# Public mode (no key)
node memo.mjs solana --out samples/solana-memo.md

# Analyst mode (adds holders, security flags, pool depth for Solana tokens)
COINGECKO_API_KEY=<analyst-key> node memo.mjs drift-protocol
```

The key is read from the `COINGECKO_API_KEY` environment variable only and
sent as the `x-cg-pro-api-key` header to `pro-api.coingecko.com`. Keep it
private: never commit it, publish it, or share it — `.env.example` shows the
variable name with an empty placeholder. Sample memos live in `samples/`.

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
- 13 Dec 2026: public repo live at
  https://github.com/fauzi77522/coingecko-memo-agent; Analyst access form
  submitted (03:38 WIB) and key verified live; Analyst mode wired in
  (holders, security flags, pool depth with spoof-pool filtering) and the
  Drift sample regenerated as an Analyst-mode memo.
- Still to do (by 15 Dec 23:59 UTC): demo video (≤3 min), submit on
  Superteam Earn.
