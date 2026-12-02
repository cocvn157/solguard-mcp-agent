import type {
  AgentHolding,
  AgentPolicyConfig,
  RebalanceLeg,
  RebalancePlan,
} from '../types/solguard.ts';
import type { SimpleTokenPrice } from '../services/coingecko.ts';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
export const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
export const PYUSD_MINT = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo';

export const DEFAULT_AGENT_HOLDINGS: AgentHolding[] = [
  { mint: SOL_MINT, symbol: 'SOL', name: 'Wrapped SOL', balanceUi: 8.5, targetWeightPct: 45 },
  { mint: USDC_MINT, symbol: 'USDC', name: 'USD Coin', balanceUi: 950, targetWeightPct: 30 },
  { mint: JUP_MINT, symbol: 'JUP', name: 'Jupiter', balanceUi: 420, targetWeightPct: 15 },
  { mint: BONK_MINT, symbol: 'BONK', name: 'Bonk', balanceUi: 9_000_000, targetWeightPct: 10 },
];

export const FALLBACK_REFERENCE_PRICES: Record<string, SimpleTokenPrice> = {
  [SOL_MINT]: { usd: 185.0, usd_24h_change: 0 },
  [USDC_MINT]: { usd: 1.0, usd_24h_change: 0 },
  [JUP_MINT]: { usd: 0.92, usd_24h_change: 0 },
  [BONK_MINT]: { usd: 0.000028, usd_24h_change: 0 },
};

const REBALANCE_DRIFT_DEADBAND_USD = 25;

/**
 * Computes a policy-capped portfolio rebalance plan using live CoinGecko prices.
 */
export function computeRebalancePlan(
  holdings: AgentHolding[],
  pricesByMint: Record<string, SimpleTokenPrice>,
  policy: AgentPolicyConfig,
): RebalancePlan {
  let usedFallback = false;

  const valued = holdings.map((h) => {
    const live = pricesByMint[h.mint];
    let priceUsd = live?.usd;
    let priceChange24hPct = live?.usd_24h_change ?? null;
    if (typeof priceUsd !== 'number' || !Number.isFinite(priceUsd) || priceUsd <= 0) {
      usedFallback = true;
      priceUsd = FALLBACK_REFERENCE_PRICES[h.mint]?.usd ?? 0;
      priceChange24hPct = null;
    }
    const currentUsd = h.balanceUi * priceUsd;
    return { ...h, priceUsd, priceChange24hPct, currentUsd };
  });

  const totalPortfolioUsd = valued.reduce((sum, item) => sum + item.currentUsd, 0);

  const legs: RebalanceLeg[] = valued.map((item) => {
    const targetUsd = (totalPortfolioUsd * item.targetWeightPct) / 100;
    const currentWeightPct = totalPortfolioUsd > 0 ? (item.currentUsd / totalPortfolioUsd) * 100 : 0;
    const driftPct = currentWeightPct - item.targetWeightPct;
    const rawDeltaUsd = targetUsd - item.currentUsd;
    const absDelta = Math.abs(rawDeltaUsd);

    let side: 'BUY' | 'SELL' | 'HOLD' = 'HOLD';
    if (absDelta >= REBALANCE_DRIFT_DEADBAND_USD) {
      side = rawDeltaUsd > 0 ? 'BUY' : 'SELL';
    }

    const cappedTradeUsd =
      side === 'HOLD' ? 0 : Math.round(Math.min(absDelta, policy.maxTradeUsd) * 100) / 100;
    const cappedByPolicy = side !== 'HOLD' && absDelta > policy.maxTradeUsd;

    return {
      mint: item.mint,
      symbol: item.symbol,
      side,
      currentUsd: Math.round(item.currentUsd * 100) / 100,
      targetUsd: Math.round(targetUsd * 100) / 100,
      currentWeightPct: Math.round(currentWeightPct * 100) / 100,
      targetWeightPct: item.targetWeightPct,
      driftPct: Math.round(driftPct * 100) / 100,
      rawDeltaUsd: Math.round(rawDeltaUsd * 100) / 100,
      cappedTradeUsd,
      cappedByPolicy,
      priceUsd: item.priceUsd,
      priceChange24hPct: item.priceChange24hPct,
    };
  });

  return {
    totalPortfolioUsd: Math.round(totalPortfolioUsd * 100) / 100,
    maxTradeUsdCap: policy.maxTradeUsd,
    legs,
    executableLegsCount: legs.filter((l) => l.side !== 'HOLD').length,
    generatedAt: new Date().toISOString(),
    priceSource: usedFallback ? 'mixed' : 'coingecko',
  };
}
