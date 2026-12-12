#!/usr/bin/env node
/**
 * Token Due-Diligence Memo Agent — v1 (no API key needed)
 * Superteam Earn "Long Tail: AI Agents with CoinGecko Data" (AI Agents track)
 *
 * Usage:
 *   node memo.mjs <ticker | coingecko-id | solana-mint>
 *   node memo.mjs solana
 *   node memo.mjs So11111111111111111111111111111111111111112
 *   node memo.mjs solana --out samples/solana-memo.md
 *
 * Every figure in the memo links to its CoinGecko source. No invented numbers.
 * Public endpoints only in v1 (no key): /coins/{id}, /coins/solana/contract/{mint},
 * /coins/{id}/market_chart, /coins/{id}/tickers, /coins/markets, /search.
 * Analyst-only data (onchain pools/liquidity, top holders, Token Info security
 * flags, megafilter) is marked "not yet available" until the API key arrives.
 *
 * Env (optional): COINGECKO_API_KEY — if set, sent as x-cg-demo-api-key header
 * and the onchain endpoints are attempted. Never commit a real key.
 */
import { writeFileSync } from "node:fs";

const BASE = "https://api.coingecko.com/api/v3";
const KEY = process.env.COINGECKO_API_KEY || "";
const headers = { accept: "application/json", ...(KEY ? { "x-cg-demo-api-key": KEY } : {}) };

async function get(path) {
  const res = await fetch(`${BASE}${path}`, { headers });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 200);
    throw new Error(`CoinGecko ${path} -> HTTP ${res.status}: ${body}`);
  }
  return res.json();
}

const fmtUSD = (n) => (n == null ? "n/a" : "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 6 : 2 }));
const fmtPct = (n) => (n == null ? "n/a" : `${Number(n).toFixed(2)}%`);
const fmtNum = (n) => (n == null ? "n/a" : Number(n).toLocaleString("en-US"));
const cgLink = (id) => `https://www.coingecko.com/en/coins/${id}`;

async function resolve(input) {
  // 1. Solana mint address (base58, 32-44 chars) -> contract endpoint
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input)) {
    try {
      const c = await get(`/coins/solana/contract/${input}`);
      return { id: c.id, via: `Solana mint ${input} (contract endpoint)`, coin: c };
    } catch { /* fall through to search */ }
  }
  // 2. Direct CoinGecko id
  try {
    const c = await get(`/coins/${encodeURIComponent(input.toLowerCase())}?localization=false&tickers=false&community_data=false&developer_data=false`);
    return { id: c.id, via: `CoinGecko id "${input}"`, coin: c };
  } catch { /* fall through */ }
  // 3. Search by ticker/name
  const s = await get(`/search?query=${encodeURIComponent(input)}`);
  const hit = s.coins?.[0];
  if (!hit) throw new Error(`Could not resolve "${input}" as a CoinGecko id, ticker, or Solana mint.`);
  const c = await get(`/coins/${hit.id}?localization=false&tickers=false&community_data=false&developer_data=false`);
  return { id: hit.id, via: `search "${input}" -> ${hit.name} (${hit.id})`, coin: c };
}

function stats30d(prices) {
  if (!prices?.length) return null;
  const vals = prices.map(([, p]) => p);
  const first = vals[0], last = vals[vals.length - 1];
  const high = Math.max(...vals), low = Math.min(...vals);
  const rets = [];
  for (let i = 1; i < vals.length; i++) rets.push(vals[i] / vals[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length) * Math.sqrt(365) * 100;
  return { change30d: (last / first - 1) * 100, high, low, annualisedVolPct: vol };
}

function riskFlags(coin, chart, tickers) {
  const m = coin.market_data || {};
  const flags = [];
  const volMcap = m.total_volume?.usd && m.market_cap?.usd ? m.total_volume.usd / m.market_cap.usd : null;
  if (volMcap != null) {
    flags.push(volMcap < 0.02
      ? `⚠️ Thin trading: 24h volume is only ${(volMcap * 100).toFixed(2)}% of market cap — exits may move the price.`
      : `✅ Liquid enough to trade: 24h volume is ${(volMcap * 100).toFixed(1)}% of market cap.`);
  }
  if (m.ath_change_percentage?.usd != null && m.ath_change_percentage.usd < -90) {
    flags.push(`⚠️ Down ${fmtPct(-m.ath_change_percentage.usd)} from all-time high — check why before assuming a rebound.`);
  }
  if (chart?.annualisedVolPct != null && chart.annualisedVolPct > 150) {
    flags.push(`⚠️ Very volatile: ~${chart.annualisedVolPct.toFixed(0)}% annualised volatility over the last 30 days (hourly prices).`);
  }
  const scored = (tickers || []).filter((t) => t.trust_score != null);
  const trusted = scored.filter((t) => t.trust_score === "green").length;
  if (tickers?.length && scored.length === 0) flags.push("ℹ️ Trust scores were not reported for the top tickers checked — volume figures above are unverified by that signal.");
  else if (tickers?.length) flags.push(trusted === 0
    ? "⚠️ No green trust-score tickers among the top exchanges checked — verify where the volume actually trades."
    : `✅ ${trusted} of the top ${tickers.length} tickers checked carry a green trust score.`);
  flags.push("⏳ Holder concentration & security flags: NOT YET AVAILABLE — needs the CoinGecko Analyst API key (form due 12 Dec 2026, 23:59 UTC). Do not treat this memo as a clean bill of health on holders or contract risk.");
  return flags;
}

async function buildMemo(input) {
  const { id, via, coin } = await resolve(input);
  const m = coin.market_data || {};
  const [chartRaw, tickersRaw] = await Promise.all([
    get(`/coins/${id}/market_chart?vs_currency=usd&days=30`).catch(() => null),
    get(`/coins/${id}/tickers?page=1`).catch(() => null),
  ]);
  const chart = stats30d(chartRaw?.prices);
  const tickers = (tickersRaw?.tickers || []).slice(0, 5);
  const category = (coin.categories || []).find((c) => !/portfolio|holdings|index/i.test(c)) || coin.categories?.[0];
  let comparables = [];
  if (category) {
    try {
      // /coins/markets takes a category *id* (slug), not the display name.
      const cats = await get(`/coins/categories/list`);
      const match = cats.find((c) => c.name === category);
      const catId = match?.category_id;
      if (catId) comparables = await get(`/coins/markets?vs_currency=usd&category=${encodeURIComponent(catId)}&order=market_cap_desc&per_page=5&page=1&price_change_percentage=24h`);
    } catch { comparables = []; }
  }
  const price = m.current_price?.usd;
  const src = cgLink(id);
  const lines = [];
  lines.push(`# Due-Diligence Memo: ${coin.name} (${(coin.symbol || "").toUpperCase()})`);
  lines.push("");
  lines.push(`> Resolved via: ${via}. Generated ${new Date().toISOString()} from the public CoinGecko API (no key).`);
  lines.push(`> Sources: every figure links to [${coin.name} on CoinGecko](${src}).`);
  lines.push("");
  const verdict = (() => {
    if (price == null) return "No price data — cannot form a verdict.";
    if (m.market_cap_rank && m.market_cap_rank <= 10) return "Large, liquid asset — diligence here is about entry timing and volatility, not survival.";
    if (m.market_cap?.usd && m.market_cap.usd < 10_000_000) return "Small-cap / long-tail token — high risk: verify holders, liquidity and contract flags (Analyst key) before any size.";
    return "Mid-sized token — check liquidity, 30-day trend and comparables below before deciding.";
  })();
  lines.push(`## Verdict (1 line)`);
  lines.push(verdict);
  lines.push("");
  lines.push(`## Key numbers`);
  lines.push(`| Figure | Value | Source |`);
  lines.push(`|---|---|---|`);
  lines.push(`| Price | ${fmtUSD(price)} | [CoinGecko](${src}) |`);
  lines.push(`| Market cap (rank #${m.market_cap_rank ?? "n/a"}) | ${fmtUSD(m.market_cap?.usd)} | [CoinGecko](${src}) |`);
  lines.push(`| Fully diluted valuation | ${fmtUSD(m.fully_diluted_valuation?.usd)} | [CoinGecko](${src}) |`);
  lines.push(`| 24h volume | ${fmtUSD(m.total_volume?.usd)} | [CoinGecko](${src}) |`);
  lines.push(`| 24h change | ${fmtPct(m.price_change_percentage_24h)} | [CoinGecko](${src}) |`);
  lines.push(`| 24h range | ${fmtUSD(m.low_24h?.usd)} – ${fmtUSD(m.high_24h?.usd)} | [CoinGecko](${src}) |`);
  lines.push(`| 30d change | ${chart ? fmtPct(chart.change30d) : "n/a"} | [market chart](${src}#markets) |`);
  lines.push(`| 30d range | ${chart ? `${fmtUSD(chart.low)} – ${fmtUSD(chart.high)}` : "n/a"} | [market chart](${src}#markets) |`);
  lines.push(`| All-time high | ${fmtUSD(m.ath?.usd)} (${fmtPct(m.ath_change_percentage?.usd)} from ATH, ${m.ath_date?.usd?.slice(0, 10) ?? "n/a"}) | [CoinGecko](${src}) |`);
  lines.push(`| Circulating / total supply | ${fmtNum(m.circulating_supply)} / ${fmtNum(m.total_supply)} | [CoinGecko](${src}) |`);
  lines.push(`| Solana contract | ${coin.platforms?.solana ? `\`${coin.platforms.solana}\`` : "not a Solana token on CoinGecko"} | [CoinGecko](${src}) |`);
  lines.push("");
  lines.push(`## Liquidity & risk flags`);
  for (const f of riskFlags(coin, chart, tickers)) lines.push(`- ${f}`);
  lines.push("");
  lines.push(`## Where it trades (top tickers)`);
  if (!tickers.length) lines.push("- No ticker data returned.");
  for (const t of tickers) {
    lines.push(`- ${t.market?.name ?? "?"}: ${t.base}/${t.target} — last ${fmtUSD(t.converted_last?.usd ?? t.last)}, 24h volume ${fmtUSD(t.converted_volume?.usd)}, trust score ${t.trust_score ?? "n/a"} ([market](${t.trade_url || src}))`);
  }
  lines.push("");
  if (comparables.length) {
    lines.push(`## Comparables — category: ${category}`);
    lines.push(`| Token | Price | Market cap | 24h |`);
    lines.push(`|---|---|---|---|`);
    for (const c of comparables) {
      lines.push(`| [${c.name}](${cgLink(c.id)}) | ${fmtUSD(c.current_price)} | ${fmtUSD(c.market_cap)} | ${fmtPct(c.price_change_percentage_24h)} |`);
    }
    lines.push("");
  }
  lines.push(`## What would change my mind`);
  lines.push(`- A sharp fall in 24h volume vs market cap, or a new all-time-low leg on the 30-day chart.`);
  lines.push(`- Analyst-key data (once available): concentrated top holders, security flags, or thin onchain pools.`);
  lines.push(`- A comparable in the same category decisively outperforming on volume and price.`);
  lines.push("");
  lines.push(`---`);
  lines.push(`*Powered by the [CoinGecko API](https://www.coingecko.com/en/api). Solana integration: the token is resolved by its Solana mint address where applicable, and its Solana contract/pools are the subject of the Analyst-key stretch (onchain endpoints). Not financial advice.*`);
  return lines.join("\n") + "\n";
}

const input = process.argv[2];
if (!input || input === "--help" || input === "-h") {
  console.log("Usage: node memo.mjs <ticker | coingecko-id | solana-mint> [--out file.md]");
  process.exit(input ? 0 : 1);
}
const outIdx = process.argv.indexOf("--out");
const outFile = outIdx >= 0 ? process.argv[outIdx + 1] : null;
try {
  const memo = await buildMemo(input);
  if (outFile) { writeFileSync(outFile, memo); console.log(`Memo written to ${outFile}`); }
  else process.stdout.write(memo);
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
