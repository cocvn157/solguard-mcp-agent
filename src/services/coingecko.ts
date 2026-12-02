import type {
  PoolTelemetry,
  TokenMarketTelemetry,
  TrendingTokenCandidate,
} from '../types/solguard.ts';

const GT_BASE = 'https://api.geckoterminal.com/api/v2';
const CG_BASE = 'https://api.coingecko.com/api/v3';

export const GT_MIN_SPACING_MS = 1100;
const CACHE_TTL_MS = 180_000;
const RETRY_DELAY_MS = 2600;
const REQUEST_TIMEOUT_MS = 12_000;
const SESSION_PREFIX = 'solguard_cg_v1:';

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
let optionalCgApiKey: string | null = null;
let lastGtRequestAt = 0;
let gtQueue: Promise<void> = Promise.resolve();

/**
 * Sets an optional in-memory CoinGecko Demo/Analyst key (never persisted to disk/localStorage).
 */
export function setInMemoryCoinGeckoKey(key: string | null): void {
  optionalCgApiKey = key && key.trim().length > 0 ? key.trim() : null;
}

function getEffectiveCoinGeckoKey(): string | null {
  if (optionalCgApiKey) return optionalCgApiKey;
  if (typeof process !== 'undefined' && process.env?.COINGECKO_API_KEY) {
    const envKey = process.env.COINGECKO_API_KEY.trim();
    return envKey.length > 0 ? envKey : null;
  }
  return null;
}

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
      return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function readCache<T>(key: string): T | null {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.data as T;
  }
  if (mem) {
    memoryCache.delete(key);
  }
  const ss = getSafeSessionStorage();
  if (ss) {
    try {
      const raw = ss.getItem(`${SESSION_PREFIX}${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as CacheEntry<T>;
        if (parsed && parsed.expiresAt > now) {
          memoryCache.set(key, parsed);
          return parsed.data;
        }
        ss.removeItem(`${SESSION_PREFIX}${key}`);
      }
    } catch {
      // Ignore storage parse/quota errors
    }
  }
  return null;
}

function writeCache<T>(key: string, data: T, ttlMs = CACHE_TTL_MS): void {
  const entry: CacheEntry<T> = {
    expiresAt: Date.now() + ttlMs,
    data,
  };
  memoryCache.set(key, entry);
  const ss = getSafeSessionStorage();
  if (ss) {
    try {
      ss.setItem(`${SESSION_PREFIX}${key}`, JSON.stringify(entry));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function clearMarketCache(): void {
  memoryCache.clear();
  const ss = getSafeSessionStorage();
  if (ss) {
    try {
      const toDelete: string[] = [];
      for (let i = 0; i < ss.length; i += 1) {
        const k = ss.key(i);
        if (k && k.startsWith(SESSION_PREFIX)) {
          toDelete.push(k);
        }
      }
      for (const k of toDelete) {
        ss.removeItem(k);
      }
    } catch {
      // Ignore
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function scheduleGtSlot(): Promise<void> {
  const next = gtQueue.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, lastGtRequestAt + GT_MIN_SPACING_MS - now);
    if (waitMs > 0) {
      await sleep(waitMs);
    }
    lastGtRequestAt = Date.now();
  });
  gtQueue = next.catch(() => {});
  await next;
}

async function fetchJsonWithRetry<T>(
  url: string,
  options: { isGeckoTerminal: boolean; allowOptional404?: boolean } = { isGeckoTerminal: true },
): Promise<T | null> {
  const cached = readCache<T>(url);
  if (cached !== null) {
    return cached;
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (!options.isGeckoTerminal) {
    const cgKey = getEffectiveCoinGeckoKey();
    if (cgKey) {
      headers['x-cg-demo-api-key'] = cgKey;
    }
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (options.isGeckoTerminal) {
      await scheduleGtSlot();
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(timer);

      if (response.status === 404 && options.allowOptional404) {
        return null;
      }

      if (response.status === 429 || response.status >= 500) {
        if (attempt === 0) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        throw new Error(`HTTP ${response.status} from ${url}`);
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${url}`);
      }

      const json = (await response.json()) as T;
      writeCache(url, json);
      return json;
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 0) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      throw err;
    }
  }
  return null;
}

export function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function extractMintFromRelationshipId(id: string | undefined): string {
  if (!id) return '';
  const idx = id.indexOf('_');
  return idx >= 0 ? id.slice(idx + 1) : id;
}

interface RawGtResource {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: { id?: string; type?: string } | Array<{ id?: string; type?: string }> }>;
}

interface RawGtResponse {
  data?: RawGtResource | RawGtResource[];
  included?: RawGtResource[];
}

export function parseTrendingPoolsResponse(payload: RawGtResponse): TrendingTokenCandidate[] {
  const pools = Array.isArray(payload.data) ? payload.data : [];
  const included = Array.isArray(payload.included) ? payload.included : [];
  const tokenMap = new Map<string, RawGtResource>();

  for (const item of included) {
    if (item.type === 'token') {
      tokenMap.set(item.id, item);
    }
  }

  const seenMints = new Set<string>();
  const candidates: TrendingTokenCandidate[] = [];

  for (const pool of pools) {
    const attrs = pool.attributes ?? {};
    const rels = pool.relationships ?? {};
    const baseTokenRef = rels.base_token?.data;
    const baseId = !Array.isArray(baseTokenRef) ? baseTokenRef?.id : undefined;
    const baseToken = baseId ? tokenMap.get(baseId) : undefined;
    const mint = extractMintFromRelationshipId(baseId);

    if (!mint || seenMints.has(mint)) continue;
    seenMints.add(mint);

    const tokenAttrs = baseToken?.attributes ?? {};
    const poolName = String(attrs.name ?? 'SOL Pool');
    const symbolGuess = poolName.split('/')[0]?.trim() || 'TOKEN';
    const dexRef = rels.dex?.data;
    const dexId = !Array.isArray(dexRef) && dexRef?.id ? String(dexRef.id) : 'solana-dex';

    const txns = (attrs.transactions as Record<string, { buys?: number; sells?: number }> | undefined)?.h24;
    const volObj = attrs.volume_usd as Record<string, unknown> | undefined;
    const changeObj = attrs.price_change_percentage as Record<string, unknown> | undefined;

    candidates.push({
      mint,
      symbol: String(tokenAttrs.symbol ?? symbolGuess),
      name: String(tokenAttrs.name ?? tokenAttrs.symbol ?? symbolGuess),
      poolAddress: String(attrs.address ?? extractMintFromRelationshipId(pool.id)),
      poolName,
      dexName: dexId,
      priceUsd: toNumber(attrs.base_token_price_usd),
      priceChange24hPct: toNumber(changeObj?.h24),
      reserveUsd: toNumber(attrs.reserve_in_usd) ?? 0,
      volume24hUsd: toNumber(volObj?.h24) ?? 0,
      buys24h: toNumber(txns?.buys) ?? 0,
      sells24h: toNumber(txns?.sells) ?? 0,
      gtScore: toNumber(tokenAttrs.gt_score) ?? toNumber(attrs.gt_score),
      fdvUsd: toNumber(attrs.fdv_usd),
      imageUrl: typeof tokenAttrs.image_url === 'string' ? tokenAttrs.image_url : null,
    });
  }

  return candidates;
}

function parsePoolResource(pool: RawGtResource): PoolTelemetry {
  const attrs = pool.attributes ?? {};
  const rels = pool.relationships ?? {};
  const dexRef = rels.dex?.data;
  const dexId = !Array.isArray(dexRef) && dexRef?.id ? String(dexRef.id) : 'solana-dex';
  const txns = (attrs.transactions as Record<string, { buys?: number; sells?: number }> | undefined)?.h24;
  const volObj = attrs.volume_usd as Record<string, unknown> | undefined;
  const changeObj = attrs.price_change_percentage as Record<string, unknown> | undefined;

  return {
    address: String(attrs.address ?? extractMintFromRelationshipId(pool.id)),
    name: String(attrs.name ?? 'Pool'),
    dexName: dexId,
    reserveUsd: toNumber(attrs.reserve_in_usd) ?? 0,
    volume24hUsd: toNumber(volObj?.h24) ?? 0,
    priceChange24hPct: toNumber(changeObj?.h24),
    buys24h: toNumber(txns?.buys) ?? 0,
    sells24h: toNumber(txns?.sells) ?? 0,
    baseTokenPriceUsd: toNumber(attrs.base_token_price_usd),
    fdvUsd: toNumber(attrs.fdv_usd),
    marketCapUsd: toNumber(attrs.market_cap_usd),
    createdAt: typeof attrs.pool_created_at === 'string' ? attrs.pool_created_at : null,
  };
}

export function parseTokenWithPoolsResponse(
  mint: string,
  tokenPayload: RawGtResponse | null,
  infoPayload: RawGtResponse | null,
): TokenMarketTelemetry | null {
  if (!tokenPayload?.data || Array.isArray(tokenPayload.data)) {
    return null;
  }

  const attrs = tokenPayload.data.attributes ?? {};
  const included = Array.isArray(tokenPayload.included) ? tokenPayload.included : [];
  const pools = included
    .filter((item) => item.type === 'pool')
    .map(parsePoolResource)
    .sort((a, b) => b.reserveUsd - a.reserveUsd);

  const primaryPool = pools[0] ?? null;
  const volObj = attrs.volume_usd as Record<string, unknown> | undefined;
  const infoAttrs =
    infoPayload?.data && !Array.isArray(infoPayload.data) ? (infoPayload.data.attributes ?? {}) : {};

  const holdersObj = infoAttrs.holders as Record<string, unknown> | undefined;
  const distObj = holdersObj?.distribution_percentage as Record<string, unknown> | undefined;

  const top10Pct =
    toNumber(distObj?.top_10) ??
    toNumber(infoAttrs.top_10_holder_percentage) ??
    null;

  const devPct =
    toNumber(infoAttrs.dev_holding_percentage) ??
    toNumber(distObj?.rest_dev) ??
    null;

  const gtScore =
    toNumber(infoAttrs.gt_score) ??
    toNumber(attrs.gt_score) ??
    null;

  const isHoneypot =
    typeof infoAttrs.is_honeypot === 'boolean'
      ? infoAttrs.is_honeypot
      : typeof attrs.is_honeypot === 'boolean'
        ? attrs.is_honeypot
        : null;

  const totalReserveUsd =
    toNumber(attrs.total_reserve_in_usd) ??
    pools.reduce((sum, p) => sum + p.reserveUsd, 0);

  return {
    mint,
    symbol: String(attrs.symbol ?? 'TOKEN'),
    name: String(attrs.name ?? attrs.symbol ?? 'Solana Token'),
    imageUrl:
      typeof infoAttrs.image_url === 'string'
        ? infoAttrs.image_url
        : typeof attrs.image_url === 'string'
          ? attrs.image_url
          : null,
    priceUsd: toNumber(attrs.price_usd) ?? primaryPool?.baseTokenPriceUsd ?? null,
    priceChange24hPct: primaryPool?.priceChange24hPct ?? null,
    fdvUsd: toNumber(attrs.fdv_usd) ?? primaryPool?.fdvUsd ?? null,
    marketCapUsd: toNumber(attrs.market_cap_usd) ?? primaryPool?.marketCapUsd ?? null,
    totalReserveUsd,
    volume24hUsd: toNumber(volObj?.h24) ?? primaryPool?.volume24hUsd ?? 0,
    gtScore,
    isHoneypot,
    holdersCount: toNumber(holdersObj?.count) ?? toNumber(infoAttrs.holders_count),
    top10HolderPct: top10Pct,
    devHoldingPct: devPct,
    topPools: pools,
    primaryPool,
    source: 'live',
    fetchedAt: new Date().toISOString(),
  };
}

const TRENDING_CACHE_KEY = 'solguard:trending_candidates';

/**
 * Fetches live Solana trending pools from GeckoTerminal ($0 CORS-safe).
 */
export async function fetchTrendingSolanaTokens(): Promise<TrendingTokenCandidate[]> {
  const url = `${GT_BASE}/networks/solana/trending_pools?page=1&include=base_token`;
  const payload = await fetchJsonWithRetry<RawGtResponse>(url, { isGeckoTerminal: true });
  const parsed = payload ? parseTrendingPoolsResponse(payload) : [];
  if (parsed.length > 0) {
    writeCache(TRENDING_CACHE_KEY, parsed);
  }
  return parsed;
}

/**
 * Fetches token + top pools + optional /info telemetry from GeckoTerminal,
 * falling back gracefully to cached trending pool telemetry if throttled.
 * Never throws or emits noisy errors when optional /info returns 404 or throttles.
 */
export async function fetchSolanaTokenTelemetry(
  mint: string,
  trendingHints?: TrendingTokenCandidate[],
): Promise<TokenMarketTelemetry> {
  const tokenUrl = `${GT_BASE}/networks/solana/tokens/${encodeURIComponent(mint)}?include=top_pools`;
  const infoUrl = `${GT_BASE}/networks/solana/tokens/${encodeURIComponent(mint)}/info`;

  let tokenPayload: RawGtResponse | null = null;
  let infoPayload: RawGtResponse | null = null;

  try {
    tokenPayload = await fetchJsonWithRetry<RawGtResponse>(tokenUrl, {
      isGeckoTerminal: true,
      allowOptional404: true,
    });
  } catch {
    tokenPayload = null;
  }

  // Optional /info: skip if /tokens/{mint} throttled, and fail silently so no noisy warnings occur
  if (tokenPayload) {
    try {
      infoPayload = await fetchJsonWithRetry<RawGtResponse>(infoUrl, {
        isGeckoTerminal: true,
        allowOptional404: true,
      });
    } catch {
      infoPayload = null;
    }
  }

  const parsed = parseTokenWithPoolsResponse(mint, tokenPayload, infoPayload);
  if (parsed) {
    return parsed;
  }

  // Graceful fallback using cached or provided trending pool telemetry
  const cachedTrending = trendingHints ?? readCache<TrendingTokenCandidate[]>(TRENDING_CACHE_KEY) ?? [];
  const match = cachedTrending.find((c) => c.mint === mint);
  if (match) {
    const fallbackPool: PoolTelemetry = {
      address: match.poolAddress,
      name: match.poolName,
      dexName: match.dexName,
      reserveUsd: match.reserveUsd,
      volume24hUsd: match.volume24hUsd,
      priceChange24hPct: match.priceChange24hPct,
      buys24h: match.buys24h,
      sells24h: match.sells24h,
      baseTokenPriceUsd: match.priceUsd,
      fdvUsd: match.fdvUsd,
      marketCapUsd: null,
      createdAt: null,
    };
    return {
      mint,
      symbol: match.symbol,
      name: match.name,
      imageUrl: match.imageUrl,
      priceUsd: match.priceUsd,
      priceChange24hPct: match.priceChange24hPct,
      fdvUsd: match.fdvUsd,
      marketCapUsd: null,
      totalReserveUsd: match.reserveUsd,
      volume24hUsd: match.volume24hUsd,
      gtScore: match.gtScore,
      isHoneypot: false,
      holdersCount: null,
      top10HolderPct: null,
      devHoldingPct: null,
      topPools: [fallbackPool],
      primaryPool: fallbackPool,
      source: 'trending_fallback',
      fetchedAt: new Date().toISOString(),
    };
  }

  return {
    mint,
    symbol: mint.slice(0, 6),
    name: 'Unknown Solana Mint',
    imageUrl: null,
    priceUsd: null,
    priceChange24hPct: null,
    fdvUsd: null,
    marketCapUsd: null,
    totalReserveUsd: 0,
    volume24hUsd: 0,
    gtScore: null,
    isHoneypot: null,
    holdersCount: null,
    top10HolderPct: null,
    devHoldingPct: null,
    topPools: [],
    primaryPool: null,
    source: 'trending_fallback',
    fetchedAt: new Date().toISOString(),
  };
}

export interface SimpleTokenPrice {
  usd: number;
  usd_24h_change?: number;
}

/**
 * Fetches simple USD prices + 24h change for Solana mints via CoinGecko /simple/token_price/solana.
 * Public $0 CoinGecko tier limits contract_addresses to 1 mint per request; when no API key is set,
 * fetches each mint individually with polite spacing so all portfolio prices resolve live.
 */
export async function fetchCoinGeckoSimplePrices(
  mints: string[],
): Promise<Record<string, SimpleTokenPrice>> {
  const unique = Array.from(new Set(mints.filter(Boolean)));
  if (unique.length === 0) return {};

  const hasKey = Boolean(getEffectiveCoinGeckoKey());
  if (hasKey) {
    const url = `${CG_BASE}/simple/token_price/solana?contract_addresses=${encodeURIComponent(
      unique.join(','),
    )}&vs_currencies=usd&include_24hr_change=true`;
    try {
      const raw = await fetchJsonWithRetry<Record<string, SimpleTokenPrice>>(url, {
        isGeckoTerminal: false,
      });
      return raw ?? {};
    } catch {
      return {};
    }
  }

  const merged: Record<string, SimpleTokenPrice> = {};
  for (let i = 0; i < unique.length; i += 1) {
    const mint = unique[i];
    const url = `${CG_BASE}/simple/token_price/solana?contract_addresses=${encodeURIComponent(
      mint,
    )}&vs_currencies=usd&include_24hr_change=true`;
    try {
      const single = await fetchJsonWithRetry<Record<string, SimpleTokenPrice>>(url, {
        isGeckoTerminal: false,
      });
      if (single && single[mint]) {
        merged[mint] = single[mint];
      }
    } catch {
      // Skip throttled single mint cleanly
    }
    if (i < unique.length - 1) {
      await sleep(350);
    }
  }
  return merged;
}
