import { PublicKey } from "@solana/web3.js";
import { InlineKeyboard } from "grammy";
import { SOL_MINT, TRACKED_TOKENS, getTrackedToken } from "./tokens";

export interface MarketQuote {
  symbol: string;
  name: string;
  mint: string;
  priceUsd: number;
  priceNative: number;
  change24h: number;
  liquidityUsd: number;
  volume24h: number;
  marketCap: number;
  pairAddress: string;
  fetchedAt: number;
  stale?: boolean;
}

export interface TrackedMarketQuote {
  key: string;
  symbol: string;
  name: string;
  mint: string;
  priceUsd: number;
  priceSol: number;
  change24h: number;
  liquidityUsd: number;
  volume24h: number;
  marketCap: number;
  fetchedAt: number;
  stale: boolean;
}

export interface MarketSnapshot {
  solUsd: number;
  quotes: Record<string, TrackedMarketQuote>;
  fetchedAt: number;
  stale: boolean;
}

interface CacheEntry {
  quote: MarketQuote;
  expiresAt: number;
}

const CACHE_MS = 30_000;
const REQUEST_TIMEOUT_MS = 3_000;
const SNAPSHOT_MAX_AGE_MS = 15_000;
const BASE_URL = "https://api.dexscreener.com";
const quoteCache = new Map<string, CacheEntry>();

// The tracked snapshot is refreshed in the background. Handlers always read
// the latest cached value instead of awaiting the market API, so a slow or
// rate-limited DexScreener response can never stall the Telegram update loop.
let cachedSnapshot: MarketSnapshot | null = null;
let snapshotFetchedAt = 0;
let snapshotRefresh: Promise<MarketSnapshot | null> | null = null;

const APPROVAL_PREFIXES = [
  "sub_approve_", "sub_deny_",
  "admin_approve_", "admin_deny_",
  "approve_dep_", "deny_dep_",
  "approve_prem_", "deny_prem_",
  "admin_kyc_approve_", "admin_kyc_reject_",
  "solcard_approve_", "solcard_deny_",
  "admin_withdraw_approve_", "admin_withdraw_deny_",
];

export function isApprovalKeyboard(extra: unknown): boolean {
  const markup = (extra as any)?.reply_markup?.inline_keyboard;
  if (!Array.isArray(markup)) return false;
  for (const row of markup) {
    if (!Array.isArray(row)) continue;
    for (const button of row) {
      const data = button?.callback_data;
      if (typeof data !== "string") continue;
      if (APPROVAL_PREFIXES.some(prefix => data.startsWith(prefix))) return true;
    }
  }
  return false;
}

function isValidMint(value: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return false;
  try {
    new PublicKey(value);
    return true;
  } catch {
    return false;
  }
}

function normalizePair(pair: any): MarketQuote | null {
  if (!pair || pair.chainId !== "solana") return null;
  const mint = pair.baseToken?.address;
  if (typeof mint !== "string" || !isValidMint(mint)) return null;
  const priceUsd = Number(pair.priceUsd);
  if (!Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  const native = Number(pair.priceNative);
  return {
    symbol: String(pair.baseToken?.symbol || "TOKEN").toUpperCase(),
    name: String(pair.baseToken?.name || pair.baseToken?.symbol || "Token"),
    mint,
    priceUsd,
    priceNative: Number.isFinite(native) && native > 0 ? native : priceUsd,
    change24h: Number(pair.priceChange?.h24) || 0,
    liquidityUsd: Number(pair.liquidity?.usd) || 0,
    volume24h: Number(pair.volume?.h24) || 0,
    marketCap: Number(pair.marketCap ?? pair.fdv) || 0,
    pairAddress: String(pair.pairAddress || ""),
    fetchedAt: Date.now(),
  };
}

function bestQuote(pairs: any[]): MarketQuote | null {
  const quotes = pairs
    .map(normalizePair)
    .filter((q): q is MarketQuote => q !== null)
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  return quotes[0] || null;
}

function cacheQuote(quote: MarketQuote): MarketQuote {
  quoteCache.set(quote.mint, { quote, expiresAt: Date.now() + CACHE_MS });
  return quote;
}

function cachedQuote(mint: string): MarketQuote | undefined {
  const entry = quoteCache.get(mint);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) return { ...entry.quote, stale: true };
  return entry.quote;
}

async function fetchJson(url: string): Promise<any> {
  const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`DexScreener HTTP ${response.status}`);
  return response.json();
}

export async function getQuoteByMint(mint: string): Promise<MarketQuote> {
  const cached = cachedQuote(mint);
  if (cached && !cached.stale) return cached;
  try {
    const pairs = await fetchJson(`${BASE_URL}/token-pairs/v1/solana/${encodeURIComponent(mint)}`);
    const quote = bestQuote(Array.isArray(pairs) ? pairs : []);
    if (!quote) throw new Error("No Solana pair found");
    return cacheQuote(quote);
  } catch (error) {
    if (cached) return { ...cached, stale: true };
    throw error;
  }
}

export async function searchSolanaPairs(query: string): Promise<MarketQuote[]> {
  const term = query.trim();
  if (!term || term.length > 64) return [];

  if (isValidMint(term)) {
    try {
      return [await getQuoteByMint(term)];
    } catch {
      return [];
    }
  }

  try {
    const data = await fetchJson(`${BASE_URL}/latest/dex/search?q=${encodeURIComponent(term)}`);
    const quotes = (Array.isArray(data?.pairs) ? data.pairs : [])
      .map(normalizePair)
      .filter((q: MarketQuote | null): q is MarketQuote => q !== null);
    const byMint = new Map<string, MarketQuote>();
    for (const quote of quotes) {
      const existing = byMint.get(quote.mint);
      if (!existing || quote.liquidityUsd > existing.liquidityUsd) byMint.set(quote.mint, quote);
    }
    const result = [...byMint.values()]
      .sort((a, b) => b.liquidityUsd - a.liquidityUsd)
      .slice(0, 5)
      .map(cacheQuote);
    return result;
  } catch {
    return [];
  }
}

export async function getQuotesByMints(mints: string[]): Promise<Map<string, MarketQuote | null>> {
  const result = new Map<string, MarketQuote | null>();
  const unique = [...new Set(mints.filter(mint => isValidMint(mint)))];
  const needed: string[] = [];

  for (const mint of unique) {
    const cached = cachedQuote(mint);
    if (cached && !cached.stale) result.set(mint, cached);
    else needed.push(mint);
  }

  for (let i = 0; i < needed.length; i += 30) {
    const chunk = needed.slice(i, i + 30);
    try {
      const pairs = await fetchJson(
        `${BASE_URL}/tokens/v1/solana/${chunk.map(encodeURIComponent).join(",")}`,
      );
      const byMint = new Map<string, MarketQuote>();
      for (const quote of (Array.isArray(pairs) ? pairs : [])
        .map(normalizePair)
        .filter((q: MarketQuote | null): q is MarketQuote => q !== null)) {
        const existing = byMint.get(quote.mint);
        if (!existing || quote.liquidityUsd > existing.liquidityUsd) byMint.set(quote.mint, quote);
      }
      for (const mint of chunk) {
        const quote = byMint.get(mint);
        if (quote) {
          result.set(mint, cacheQuote(quote));
          continue;
        }
        const cached = cachedQuote(mint);
        result.set(mint, cached ? { ...cached, stale: true } : null);
      }
    } catch {
      // Never fan out into per-mint requests here: that multiplies latency and
      // burns the rate limit. Fall back to cached quotes (marked stale) only.
      for (const mint of chunk) {
        const cached = cachedQuote(mint);
        result.set(mint, cached ? { ...cached, stale: true } : null);
      }
    }
  }

  return result;
}

async function buildTrackedMarketSnapshot(): Promise<MarketSnapshot> {
  const tokens = Object.values(TRACKED_TOKENS);
  const [solResult, mintQuotes] = await Promise.all([
    getQuoteByMint(SOL_MINT).catch(() => null),
    getQuotesByMints(tokens.map(token => token.mint)),
  ]);

  const solUsd = solResult && Number.isFinite(solResult.priceUsd) && solResult.priceUsd > 0
    ? solResult.priceUsd
    : 0;
  const quotes: Record<string, TrackedMarketQuote> = {};
  let stale = !solResult || Boolean(solResult.stale) || solUsd <= 0;

  for (const token of tokens) {
    const quote = mintQuotes.get(token.mint);
    if (!quote || !Number.isFinite(quote.priceUsd) || quote.priceUsd <= 0) {
      stale = true;
      continue;
    }
    const priceSol = solUsd > 0 ? quote.priceUsd / solUsd : 0;
    quotes[token.key] = {
      key: token.key,
      symbol: token.symbol,
      name: token.name,
      mint: token.mint,
      priceUsd: quote.priceUsd,
      priceSol,
      change24h: quote.change24h,
      liquidityUsd: quote.liquidityUsd,
      volume24h: quote.volume24h,
      marketCap: quote.marketCap,
      fetchedAt: quote.fetchedAt,
      stale: Boolean(quote.stale),
    };
    if (quote.stale || priceSol <= 0) stale = true;
  }

  return {
    solUsd,
    quotes,
    fetchedAt: Date.now(),
    stale,
  };
}

// Force a snapshot refresh, de-duplicating concurrent callers so the API is
// only ever hit by one request chain at a time.
export function refreshMarketSnapshot(): Promise<MarketSnapshot | null> {
  if (snapshotRefresh) return snapshotRefresh;

  snapshotRefresh = (async () => {
    try {
      const snapshot = await buildTrackedMarketSnapshot();
      cachedSnapshot = snapshot;
      snapshotFetchedAt = Date.now();
      return snapshot;
    } catch {
      return cachedSnapshot;
    } finally {
      snapshotRefresh = null;
    }
  })();

  return snapshotRefresh;
}

// Instant, non-blocking accessor used by all update handlers. It returns the
// cached snapshot immediately and kicks off a background refresh when stale.
export async function getTrackedMarketSnapshot(): Promise<MarketSnapshot> {
  if (cachedSnapshot) {
    if (Date.now() - snapshotFetchedAt > SNAPSHOT_MAX_AGE_MS) {
      void refreshMarketSnapshot();
    }
    return cachedSnapshot;
  }

  // Only the very first call (cold cache) has to wait for the network.
  const snapshot = await refreshMarketSnapshot();
  return snapshot ?? { solUsd: 0, quotes: {}, fetchedAt: Date.now(), stale: true };
}

export async function getTrackedMarketQuote(tokenOrSymbol: string): Promise<TrackedMarketQuote | null> {
  const token = getTrackedToken(tokenOrSymbol);
  if (!token) return null;
  const snapshot = await getTrackedMarketSnapshot();
  return snapshot.quotes[token.key] || null;
}

export async function resolveQuote(tokenOrMint: string): Promise<MarketQuote | null> {
  if (isValidMint(tokenOrMint)) {
    try {
      return await getQuoteByMint(tokenOrMint);
    } catch {
      return null;
    }
  }
  const results = await searchSolanaPairs(tokenOrMint);
  return results.find(q => q.symbol === tokenOrMint.toUpperCase()) || results[0] || null;
}

export function formatPrice(value: number): string {
  if (!Number.isFinite(value)) return "N/A";
  if (value >= 1000) return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (value >= 1) return value.toFixed(4);
  if (value >= 0.0001) return value.toFixed(6);
  return value.toExponential(4);
}

export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return "N/A";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(2)}K`;
  return `$${value.toFixed(2)}`;
}

export function shortMint(mint: string): string {
  return mint.length > 12 ? `${mint.slice(0, 6)}…${mint.slice(-4)}` : mint;
}

export function quoteSummary(quote: MarketQuote): string {
  const stale = quote.stale ? "\n⚠️ *Using cached quote (API unavailable)*" : "";
  return (
    `🪙 *${quote.symbol}* — ${quote.name}\n` +
    `💲 Price: $${formatPrice(quote.priceUsd)}\n` +
    `📈 24h: ${quote.change24h >= 0 ? "+" : ""}${quote.change24h.toFixed(2)}%\n` +
    `💧 Liquidity: ${formatCompact(quote.liquidityUsd)}\n` +
    `📊 24h Volume: ${formatCompact(quote.volume24h)}\n` +
    `🏦 Market Cap: ${formatCompact(quote.marketCap)}\n` +
    `🔗 Mint: \`${shortMint(quote.mint)}\`${stale}`
  );
}

export function pickListKeyboard(candidates: MarketQuote[], prefix = "mkt_pick"): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  candidates.forEach((quote, index) => {
    keyboard
      .text(
        `${index + 1}. ${quote.symbol} | ${formatCompact(quote.liquidityUsd)} liq`,
        `${prefix}_${index}`,
      )
      .row();
  });
  keyboard.text("⬅️ Cancel", "back_to_dashboard");
  return keyboard;
}
