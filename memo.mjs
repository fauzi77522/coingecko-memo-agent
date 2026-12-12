#!/usr/bin/env node
/**
 * Token Due-Diligence Memo Agent — public mode + Analyst mode
 * Superteam Earn "Long Tail: AI Agents with CoinGecko Data" (AI Agents track)
 *
 * Usage:
 *   node memo.mjs <ticker | coingecko-id | solana-mint>
 *   node memo.mjs solana
 *   node memo.mjs So11111111111111111111111111111111111111112
 *   node memo.mjs solana --out samples/solana-memo.md
 *   COINGECKO_API_KEY=<analyst-key> node memo.mjs drift-protocol   # Analyst mode
 *
 * Every figure in the memo links to its CoinGecko source. No invented numbers.
 *
 * Public mode (no key): api.coingecko.com endpoints /coins/{id},
 * /coins/solana/contract/{mint}, /coins/{id}/market_chart, /coins/{id}/tickers,
 * /coins/markets, /search. The Analyst onchain section is marked unavailable.
 *
 * Analyst mode (COINGECKO_API_KEY set): additionally calls the CoinGecko Pro
 * onchain endpoints on pro-api.coingecko.com with the key sent as the
 * x-cg-pro-api-key header — token, token/info (GT score + security flags),
 * token/top_holders, token/pools. The key is read from the environment only;
 * never commit a real key (see .env.example).
 */
import { writeFileSync } from "node:fs";

const BASE = "https://api.coingecko.com/api/v3";
const PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const KEY = process.env.COINGECKO_API_KEY || "";
const headers = { accept: "application/json" };
const proHeaders = { accept: "application/json", ...(KEY ? { "x-cg-pro-api-key": KEY } : {}) };

async function get(path) {
  const res = await fetch(`${BASE}${path}`, { headers });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 200);
    throw new Error(`CoinGecko ${path} -> HTTP ${res.status}: ${body}`);
  }
  return res.json();
}

// Analyst endpoints must never sink the whole memo: return { error } instead.
async function getPro(path) {
  try {
    const res = await fetch(`${PRO_BASE}${path}`, { headers: proHeaders });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    return { data: await res.json() };
  } catch (e) {
    return { error: e.message };
  }
}

const fmtUSD = (n) => (n == null || Number.isNaN(Number(n)) ? "n/a" : "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: Number(n) < 1 ? 6 : 2 }));
const fmtPct = (n) => (n == null || Number.isNaN(Number(n)) ? "n/a" : `${Number(n).toFixed(2)}%`);
const fmtNum = (n) => (n == null || Number.isNaN(Number(n)) ? "n/a" : Number(n).toLocaleString("en-US"));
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

/**
 * Analyst onchain enrichment for a Solana mint. Returns null when no key or
 * no mint; otherwise { fetchedAt, token, info, topHolders, pools } where each
 * part is either the response `data` or { error }.
 */
async function fetchAnalyst(mint) {
  if (!KEY || !mint) return null;
  const base = `/onchain/networks/solana/tokens/${mint}`;
  const [token, info, topHolders, pools] = await Promise.all([
    getPro(base),
    getPro(`${base}/info`),
    getPro(`${base}/top_holders`),
    getPro(`${base}/pools?page=1`),
  ]);
  const unwrap = (r) => (r.error ? r : r.data?.data ?? { error: "empty response" });
  return {
    fetchedAt: new Date().toISOString(),
    token: unwrap(token),
    info: unwrap(info),
    topHolders: unwrap(topHolders),
    pools: pools.error ? pools : pools.data?.data ?? { error: "empty response" },
  };
}

/**
 * Pool pages can contain spoof pairs (e.g. a fake "MONERO / SOL" pool with
 * billions in claimed reserve quoting real wSOL). Never ingest raw pool
 * numbers: keep only pools where the target token is the base token (fall
 * back to quote-side pools only if there are none), and drop pools whose
 * claimed reserve is wildly out of line with their 24h volume.
 */
function filterPools(pools, mint) {
  if (!Array.isArray(pools)) return { kept: [], excluded: 0 };
  const targetId = `solana_${mint}`;
  const side = (p, k) => p.relationships?.[k]?.data?.id;
  let candidates = pools.filter((p) => side(p, "base_token") === targetId);
  if (!candidates.length) candidates = pools.filter((p) => side(p, "quote_token") === targetId);
  const kept = [];
  let excluded = pools.length - candidates.length;
  for (const p of candidates) {
    const reserve = Number(p.attributes?.reserve_in_usd);
    const vol24h = Number(p.attributes?.volume_usd?.h24);
    if (reserve > 1_000_000 && vol24h >= 0 && reserve > 50 * Math.max(vol24h, 1)) { excluded++; continue; }
    kept.push(p);
  }
  kept.sort((a, b) => Number(b.attributes?.reserve_in_usd || 0) - Number(a.attributes?.reserve_in_usd || 0));
  return { kept, excluded };
}

function analystFlags(analyst, coin) {
  const flags = [];
  if (!analyst) {
    flags.push(KEY
      ? "ℹ️ Analyst onchain data: not available for this token (no Solana mint on CoinGecko)."
      : "⏳ Holder concentration, security flags & pool depth: NOT AVAILABLE in public mode — set COINGECKO_API_KEY (CoinGecko Analyst plan) to enable. Do not treat this memo as a clean bill of health on holders or contract risk.");
    return flags;
  }
  const info = analyst.info?.attributes;
  const top10 = Number(info?.holders?.distribution_percentage?.top_10);
  if (Number.isFinite(top10)) {
    flags.push(top10 > 50
      ? `⚠️ Concentrated holders: top 10 wallets hold ${fmtPct(top10)} of supply — a single large holder exiting can move this market.`
      : `✅ Holder spread: top 10 wallets hold ${fmtPct(top10)} of supply.`);
  }
  const reserve = Number(analyst.token?.attributes?.total_reserve_in_usd);
  const mcap = coin.market_data?.market_cap?.usd;
  if (Number.isFinite(reserve) && mcap) {
    const pct = (reserve / mcap) * 100;
    flags.push(pct < 5
      ? `⚠️ Thin onchain depth: total pool reserve ${fmtUSD(reserve)} is only ${fmtPct(pct)} of market cap — DEX exits will slip; most volume is likely on CEXs.`
      : `✅ Onchain depth: total pool reserve ${fmtUSD(reserve)} (${fmtPct(pct)} of market cap).`);
  }
  if (info?.is_honeypot === "unknown") flags.push("⚠️ Honeypot status unknown — not a clean bill of health; verify the contract before sizing.");
  else if (info?.is_honeypot === "yes") flags.push("🚨 Honeypot flagged YES by CoinGecko Token Info — do not buy without independent verification.");
  if (info?.mint_authority === "yes" || info?.freeze_authority === "yes") {
    flags.push(`⚠️ Authority not renounced: mint authority "${info.mint_authority}", freeze authority "${info.freeze_authority}".`);
  }
  return flags;
}

function analystSection(analyst, mint) {
  const lines = [`## Analyst onchain data (CoinGecko Pro, fetched ${analyst.fetchedAt})`];
  const token = analyst.token?.attributes;
  const info = analyst.info?.attributes;
  const holders = analyst.topHolders?.attributes?.holders;
  if (analyst.info?.error) lines.push(`- Token Info unavailable (${analyst.info.error}).`);
  if (info?.holders) {
    const d = info.holders.distribution_percentage || {};
    const largest = holders?.[0];
    const second = holders?.[1];
    lines.push(`- Holders: ${fmtNum(info.holders.count)} wallets; top 10 hold ${fmtPct(d.top_10)} of supply${largest ? ` (largest ${fmtPct(largest.percentage)}, ~${fmtUSD(largest.value)}${second ? `; second ${fmtPct(second.percentage)}` : ""})` : ""}. Holder data updated ${info.holders.last_updated ?? "n/a"}.`);
  }
  if (info?.gt_score != null) {
    const g = info.gt_score_details || {};
    lines.push(`- GT score ${Number(info.gt_score).toFixed(2)}/100 (pool ${g.pool ?? "n/a"}, transaction ${g.transaction ?? "n/a"}, creation ${g.creation ?? "n/a"}, info ${g.info ?? "n/a"}, holders ${g.holders ?? "n/a"})${info.gt_verified ? ", verified listing" : ""}.`);
  }
  if (info) {
    lines.push(`- Security flags: mint authority ${info.mint_authority === "no" ? "renounced (no)" : `"${info.mint_authority}"`}, freeze authority ${info.freeze_authority === "no" ? "renounced (no)" : `"${info.freeze_authority}"`}, honeypot status ${info.is_honeypot}${info.is_honeypot === "unknown" ? " (not a clean bill of health)" : ""}, developer holding ${fmtPct(info.developer_holding_percentage)}.`);
  }
  if (analyst.token?.error) lines.push(`- Onchain token data unavailable (${analyst.token.error}).`);
  else if (token) {
    lines.push(`- Onchain price ${fmtUSD(token.price_usd)}, FDV ${fmtUSD(token.fdv_usd)}, total pool reserve ${fmtUSD(token.total_reserve_in_usd)}, onchain 24h volume ${fmtUSD(token.volume_usd?.h24)}.`);
  }
  if (analyst.pools?.error) lines.push(`- Pool data unavailable (${analyst.pools.error}).`);
  else {
    const { kept, excluded } = filterPools(analyst.pools, mint);
    // Rank active pools first: a deep pool with $0 24h volume is not exit liquidity.
    const active = kept.filter((p) => Number(p.attributes?.volume_usd?.h24) > 0);
    const inactive = kept.filter((p) => !(Number(p.attributes?.volume_usd?.h24) > 0));
    if (active.length) {
      lines.push(`- Deepest active pools (filtered, spoof-suspect pairs excluded):`);
      for (const p of active.slice(0, 3)) {
        const a = p.attributes || {};
        lines.push(`  - ${a.name ?? "?"} on ${p.relationships?.dex?.data?.id ?? "?"}: reserve ${fmtUSD(a.reserve_in_usd)}, 24h volume ${fmtUSD(a.volume_usd?.h24)}`);
      }
    } else lines.push("- No active pools passed the spoof filter.");
    if (inactive.length) {
      const inactiveReserve = inactive.reduce((s, p) => s + Number(p.attributes?.reserve_in_usd || 0), 0);
      lines.push(`- (${inactive.length} further pool(s) hold ${fmtUSD(inactiveReserve)} reserve but had $0 24h volume — inactive, not counted as exit liquidity.)`);
    }
    if (excluded) lines.push(`- (${excluded} pool(s) on the first page excluded by the filter: wrong pair side or reserve wildly out of line with volume.)`);
  }
  lines.push("");
  return lines;
}

function riskFlags(coin, chart, tickers, analyst) {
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
  flags.push(...analystFlags(analyst, coin));
  return flags;
}

async function buildMemo(input) {
  const { id, via, coin } = await resolve(input);
  const m = coin.market_data || {};
  const mint = coin.platforms?.solana || null;
  const [chartRaw, tickersRaw, analyst] = await Promise.all([
    get(`/coins/${id}/market_chart?vs_currency=usd&days=30`).catch(() => null),
    get(`/coins/${id}/tickers?page=1`).catch(() => null),
    fetchAnalyst(mint),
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
  lines.push(`> Resolved via: ${via}. Generated ${new Date().toISOString()} from the CoinGecko API (${analyst ? "Analyst mode: public + Pro onchain endpoints" : "public mode, no key"}).`);
  lines.push(`> Sources: every figure links to [${coin.name} on CoinGecko](${src}).`);
  lines.push("");
  const verdict = (() => {
    if (price == null) return "No price data — cannot form a verdict.";
    if (m.market_cap_rank && m.market_cap_rank <= 10) return "Large, liquid asset — diligence here is about entry timing and volatility, not survival.";
    if (m.market_cap?.usd && m.market_cap.usd < 10_000_000) return `Small-cap / long-tail token — high risk: verify holders, liquidity and contract flags ${analyst ? "in the Analyst section below" : "(needs Analyst key)"} before any size.`;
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
  lines.push(`| Solana contract | ${mint ? `\`${mint}\`` : "not a Solana token on CoinGecko"} | [CoinGecko](${src}) |`);
  lines.push("");
  lines.push(`## Liquidity & risk flags`);
  for (const f of riskFlags(coin, chart, tickers, analyst)) lines.push(`- ${f}`);
  lines.push("");
  if (analyst) lines.push(...analystSection(analyst, mint));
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
  lines.push(analyst
    ? `- Analyst data turning worse: rising top-10 concentration, a honeypot/authority flag appearing, or pool reserve draining.`
    : `- Analyst-key data (once available): concentrated top holders, security flags, or thin onchain pools.`);
  lines.push(`- A comparable in the same category decisively outperforming on volume and price.`);
  lines.push("");
  lines.push(`---`);
  lines.push(`*Powered by the [CoinGecko API](https://www.coingecko.com/en/api). Solana integration: the token is resolved by its Solana mint address where applicable${analyst ? ", and holder concentration, security flags and pool depth come from the CoinGecko Pro onchain endpoints for that mint" : "; set COINGECKO_API_KEY for the Analyst onchain section (holders, security flags, pool depth)"}. Not financial advice.*`);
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
