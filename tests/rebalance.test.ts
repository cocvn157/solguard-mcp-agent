import { describe, expect, it } from 'vitest';
import {
  BONK_MINT,
  DEFAULT_AGENT_HOLDINGS,
  JUP_MINT,
  SOL_MINT,
  USDC_MINT,
  computeRebalancePlan,
} from '../src/engine/rebalance.ts';
import { getPolicyProfile } from '../src/engine/policyProfiles.ts';

describe('computeRebalancePlan', () => {
  it('computes portfolio valuation and caps each leg at policy.maxTradeUsd', () => {
    const policy = getPolicyProfile('conservative'); // maxTradeUsd = 250
    const prices = {
      [SOL_MINT]: { usd: 200, usd_24h_change: 4.5 },
      [USDC_MINT]: { usd: 1, usd_24h_change: 0 },
      [JUP_MINT]: { usd: 1.0, usd_24h_change: -1.2 },
      [BONK_MINT]: { usd: 0.00003, usd_24h_change: 8.1 },
    };

    const plan = computeRebalancePlan(DEFAULT_AGENT_HOLDINGS, prices, policy);
    // 8.5*200 (1700) + 950 + 420 + 9M*0.00003 (270) = 3340
    expect(plan.totalPortfolioUsd).toBe(3340);
    expect(plan.priceSource).toBe('coingecko');
    expect(plan.maxTradeUsdCap).toBe(250);
    expect(plan.legs).toHaveLength(4);
    for (const leg of plan.legs) {
      expect(leg.cappedTradeUsd).toBeLessThanOrEqual(250);
    }
  });

  it('marks legs within $25 deadband as HOLD', () => {
    const policy = getPolicyProfile('balanced');
    const holdings = [
      { mint: SOL_MINT, symbol: 'SOL', name: 'Wrapped SOL', balanceUi: 5, targetWeightPct: 50 },
      { mint: USDC_MINT, symbol: 'USDC', name: 'USD Coin', balanceUi: 1000, targetWeightPct: 50 },
    ];
    const prices = {
      [SOL_MINT]: { usd: 200, usd_24h_change: 0 },
      [USDC_MINT]: { usd: 1, usd_24h_change: 0 },
    };
    const plan = computeRebalancePlan(holdings, prices, policy);
    expect(plan.legs.every((l) => l.side === 'HOLD')).toBe(true);
    expect(plan.executableLegsCount).toBe(0);
  });

  it('falls back cleanly when a token price is missing from CoinGecko response', () => {
    const policy = getPolicyProfile('balanced');
    const plan = computeRebalancePlan(DEFAULT_AGENT_HOLDINGS, { [USDC_MINT]: { usd: 1 } }, policy);
    expect(plan.priceSource).toBe('mixed');
    expect(plan.totalPortfolioUsd).toBeGreaterThan(0);
  });

  it('flags cappedByPolicy when raw drift exceeds maxTradeUsd', () => {
    const policy = getPolicyProfile('conservative'); // 250
    const holdings = [
      { mint: SOL_MINT, symbol: 'SOL', name: 'Wrapped SOL', balanceUi: 10, targetWeightPct: 20 },
      { mint: USDC_MINT, symbol: 'USDC', name: 'USD Coin', balanceUi: 500, targetWeightPct: 80 },
    ];
    const prices = {
      [SOL_MINT]: { usd: 200 },
      [USDC_MINT]: { usd: 1 },
    };
    const plan = computeRebalancePlan(holdings, prices, policy);
    const solLeg = plan.legs.find((l) => l.symbol === 'SOL');
    expect(solLeg?.side).toBe('SELL');
    expect(solLeg?.cappedByPolicy).toBe(true);
    expect(solLeg?.cappedTradeUsd).toBe(250);
  });
});
