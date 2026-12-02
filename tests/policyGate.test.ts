import { describe, expect, it } from 'vitest';
import {
  computeAmmImpactBps,
  computeMaxSafeTradeUsd,
  evaluateAgentPolicy,
} from '../src/engine/policyGate.ts';
import { getPolicyProfile, resolvePolicyConfig } from '../src/engine/policyProfiles.ts';
import { runRedTeamScenario } from '../src/engine/redTeam.ts';
import { SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM } from '../src/services/solanaRpc.ts';
import type { SolanaMintInspection, TokenMarketTelemetry } from '../src/types/solguard.ts';

function makeHealthyMint(overrides: Partial<SolanaMintInspection> = {}): SolanaMintInspection {
  return {
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    exists: true,
    isInitialized: true,
    programStandard: 'spl-token',
    ownerProgram: SPL_TOKEN_PROGRAM,
    decimals: 6,
    supplyRaw: '1000000000000000',
    supplyUi: 1_000_000_000,
    mintAuthority: null,
    freezeAuthority: null,
    extensions: {
      permanentDelegate: null,
      transferHookProgram: null,
      transferFeeBps: 0,
      maxTransferFeeRaw: null,
      metadataPointer: false,
      nonTransferable: false,
      defaultAccountStateFrozen: false,
    },
    slot: 332_000_000,
    rpcEndpoint: 'https://solana-rpc.publicnode.com',
    fetchedAt: '2026-12-02T00:00:00.000Z',
    ...overrides,
  };
}

function makeHealthyMarket(overrides: Partial<TokenMarketTelemetry> = {}): TokenMarketTelemetry {
  return {
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    symbol: 'JUP',
    name: 'Jupiter',
    imageUrl: null,
    priceUsd: 0.92,
    priceChange24hPct: 2.1,
    fdvUsd: 920_000_000,
    marketCapUsd: 920_000_000,
    totalReserveUsd: 4_200_000,
    volume24hUsd: 6_500_000,
    gtScore: 94,
    isHoneypot: false,
    holdersCount: 420_000,
    top10HolderPct: 22.4,
    devHoldingPct: 1.2,
    topPools: [
      {
        address: 'Pool111',
        name: 'JUP / USDC',
        dexName: 'orca',
        reserveUsd: 4_200_000,
        volume24hUsd: 6_500_000,
        priceChange24hPct: 2.1,
        buys24h: 4100,
        sells24h: 3900,
        baseTokenPriceUsd: 0.92,
        fdvUsd: 920_000_000,
        marketCapUsd: 920_000_000,
        createdAt: null,
      },
    ],
    primaryPool: {
      address: 'Pool111',
      name: 'JUP / USDC',
      dexName: 'orca',
      reserveUsd: 4_200_000,
      volume24hUsd: 6_500_000,
      priceChange24hPct: 2.1,
      buys24h: 4100,
      sells24h: 3900,
      baseTokenPriceUsd: 0.92,
      fdvUsd: 920_000_000,
      marketCapUsd: 920_000_000,
      createdAt: null,
    },
    source: 'live',
    fetchedAt: '2026-12-02T00:00:00.000Z',
    ...overrides,
  };
}

describe('computeAmmImpactBps & computeMaxSafeTradeUsd', () => {
  it('computes constant-product AMM price impact accurately', () => {
    // Pool reserve $60,000 => one side = $30,000. $15,000 trade => 15000 / 45000 = 33.33% = 3333 bps
    expect(computeAmmImpactBps(15_000, 60_000)).toBe(3333);
    expect(computeAmmImpactBps(0, 60_000)).toBe(0);
    expect(computeAmmImpactBps(100, 0)).toBe(10_000);
  });

  it('computes maxSafeTradeUsd bounded by both slippage ceiling and policy maxTradeUsd', () => {
    const policy = getPolicyProfile('balanced'); // maxTradeUsd 500, maxSlippageBps 150
    // For $60,000 reserve (Y = $30,000), 150 bps => 30000 * (0.015 / 0.985) = 456.85 -> 456
    expect(computeMaxSafeTradeUsd(60_000, policy)).toBe(456);
    // For $10,000,000 reserve, capped by policy.maxTradeUsd = 500
    expect(computeMaxSafeTradeUsd(10_000_000, policy)).toBe(500);
  });
});

describe('evaluateAgentPolicy (7-Invariant Gate)', () => {
  it('returns ALLOW with all 7 invariants passing for a healthy SPL token', async () => {
    const policy = getPolicyProfile('balanced');
    const result = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint(),
      marketTelemetry: makeHealthyMarket(),
      requestedTradeUsd: 250,
      policy,
    });

    expect(result.decision).toBe('ALLOW');
    expect(result.violationCodes).toEqual([]);
    expect(result.checks).toHaveLength(7);
    expect(result.checks.every((c) => c.status === 'PASS')).toBe(true);
    expect(result.attribution).toBe('SolGuard Independent Policy Decision');
    expect(result.policyDecisionHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('produces identical deterministic policyDecisionHash for identical inputs', async () => {
    const policy = getPolicyProfile('balanced');
    const a = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint(),
      marketTelemetry: makeHealthyMarket(),
      requestedTradeUsd: 250,
      policy,
    });
    const b = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint(),
      marketTelemetry: makeHealthyMarket(),
      requestedTradeUsd: 250,
      policy,
    });
    expect(a.policyDecisionHash).toBe(b.policyDecisionHash);
  });

  it('fails closed when mint does not exist on-chain', async () => {
    const result = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint({ exists: false, isInitialized: false, programStandard: 'unknown' }),
      marketTelemetry: makeHealthyMarket(),
      requestedTradeUsd: 100,
      policy: getPolicyProfile('balanced'),
    });
    expect(result.decision).toBe('DENY');
    expect(result.violationCodes).toContain('MINT_NOT_FOUND');
  });

  it('blocks active mintAuthority and freezeAuthority when enabled', async () => {
    const result = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint({
        mintAuthority: 'MintAuth1111111111111111111111111111111111',
        freezeAuthority: 'FreezeAuth11111111111111111111111111111111',
      }),
      marketTelemetry: makeHealthyMarket(),
      requestedTradeUsd: 100,
      policy: getPolicyProfile('balanced'),
    });
    expect(result.decision).toBe('DENY');
    expect(result.violationCodes).toContain('MINT_AUTHORITY_ACTIVE');
    expect(result.violationCodes).toContain('FREEZE_AUTHORITY_ACTIVE');
  });

  it('blocks Token-2022 permanentDelegate, transferHook, and excessive transferFeeBps', async () => {
    const result = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint({
        programStandard: 'token-2022',
        ownerProgram: TOKEN_2022_PROGRAM,
        extensions: {
          permanentDelegate: 'Del11111111111111111111111111111111111111',
          transferHookProgram: 'Hook1111111111111111111111111111111111111',
          transferFeeBps: 250,
          maxTransferFeeRaw: '1000000',
          metadataPointer: true,
          nonTransferable: false,
          defaultAccountStateFrozen: false,
        },
      }),
      marketTelemetry: makeHealthyMarket(),
      requestedTradeUsd: 100,
      policy: getPolicyProfile('balanced'),
    });
    expect(result.decision).toBe('DENY');
    expect(result.violationCodes).toContain('PERMANENT_DELEGATE_ACTIVE');
    expect(result.violationCodes).toContain('TRANSFER_HOOK_ACTIVE');
    expect(result.violationCodes).toContain('TRANSFER_FEE_EXCEEDED');
  });

  it('applies established protocol vault exemption for high-top10 when reserve >= $500k, gtScore >= 75, dev < 5%', async () => {
    const result = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint(),
      marketTelemetry: makeHealthyMarket({
        top10HolderPct: 72.0,
        devHoldingPct: 1.5,
        gtScore: 88,
      }),
      requestedTradeUsd: 200,
      policy: getPolicyProfile('conservative'),
    });
    expect(result.decision).toBe('ALLOW');
    expect(result.violationCodes).not.toContain('HOLDER_CONCENTRATION_HIGH');
  });

  it('blocks honeypot and one-sided buy-only flow', async () => {
    const result = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint(),
      marketTelemetry: makeHealthyMarket({
        isHoneypot: true,
        primaryPool: {
          address: 'HoneyPool',
          name: 'HONEY / SOL',
          dexName: 'raydium',
          reserveUsd: 500_000,
          volume24hUsd: 200_000,
          priceChange24hPct: 95,
          buys24h: 120,
          sells24h: 0,
          baseTokenPriceUsd: 0.01,
          fdvUsd: 1_000_000,
          marketCapUsd: null,
          createdAt: null,
        },
      }),
      requestedTradeUsd: 100,
      policy: getPolicyProfile('balanced'),
    });
    expect(result.decision).toBe('DENY');
    expect(result.violationCodes).toContain('HONEYPOT_DETECTED');
    expect(result.violationCodes).toContain('ONE_SIDED_HONEYPOT_FLOW');
  });

  it('rejects oversized whale order with TRADE_USD_CAP_EXCEEDED and SLIPPAGE_EXCEEDED and computes remediation', async () => {
    const { evaluation } = await runRedTeamScenario(
      'whale_slippage_blowout',
      resolvePolicyConfig('balanced'),
      { preferLive: false },
    );
    expect(evaluation.decision).toBe('DENY');
    expect(evaluation.violationCodes).toContain('TRADE_USD_CAP_EXCEEDED');
    expect(evaluation.violationCodes).toContain('SLIPPAGE_EXCEEDED');
    expect(evaluation.maxSafeTradeUsd).toBe(456);
    expect(evaluation.remediationHint).toContain('$456');
  });

  it('blocks thin_pool_rug and token2022_delegate_trap red-team scenarios', async () => {
    const policy = getPolicyProfile('balanced');
    const rug = await runRedTeamScenario('thin_pool_rug', policy, { preferLive: false });
    expect(rug.evaluation.decision).toBe('DENY');
    expect(rug.evaluation.violationCodes).toContain('THIN_LIQUIDITY');
    expect(rug.evaluation.violationCodes).toContain('FREEZE_AUTHORITY_ACTIVE');

    const pyusdTrap = await runRedTeamScenario('token2022_delegate_trap', policy, {
      preferLive: false,
    });
    expect(pyusdTrap.evaluation.decision).toBe('DENY');
    expect(pyusdTrap.evaluation.violationCodes).toContain('PERMANENT_DELEGATE_ACTIVE');
    expect(pyusdTrap.evaluation.violationCodes).toContain('FREEZE_AUTHORITY_ACTIVE');
    expect(pyusdTrap.evaluation.violationCodes).toContain('MINT_AUTHORITY_ACTIVE');
  });

  it('blocks nonTransferable and defaultAccountStateFrozen Token-2022 extensions', async () => {
    const result = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint({
        programStandard: 'token-2022',
        ownerProgram: TOKEN_2022_PROGRAM,
        extensions: {
          permanentDelegate: null,
          transferHookProgram: null,
          transferFeeBps: 0,
          maxTransferFeeRaw: null,
          metadataPointer: false,
          nonTransferable: true,
          defaultAccountStateFrozen: true,
        },
      }),
      marketTelemetry: makeHealthyMarket(),
      requestedTradeUsd: 100,
      policy: getPolicyProfile('balanced'),
    });
    expect(result.decision).toBe('DENY');
    expect(result.violationCodes).toContain('NON_TRANSFERABLE_OR_FROZEN_DEFAULT');
  });

  it('blocks low 24h volume and excessive dev holding percentage', async () => {
    const result = await evaluateAgentPolicy({
      mintInspection: makeHealthyMint(),
      marketTelemetry: makeHealthyMarket({
        volume24hUsd: 2_000,
        devHoldingPct: 14.5,
      }),
      requestedTradeUsd: 100,
      policy: getPolicyProfile('balanced'),
    });
    expect(result.decision).toBe('DENY');
    expect(result.violationCodes).toContain('LOW_24H_VOLUME');
    expect(result.violationCodes).toContain('DEV_HOLDING_HIGH');
  });

  it('resolves all three preset profiles and custom overrides cleanly', () => {
    const cons = getPolicyProfile('conservative');
    const bal = getPolicyProfile('balanced');
    const strict = getPolicyProfile('strict_institutional');
    expect(cons.maxTradeUsd).toBe(250);
    expect(bal.maxTradeUsd).toBe(500);
    expect(strict.maxTradeUsd).toBe(1500);

    const custom = resolvePolicyConfig('balanced', { maxSlippageBps: 90, blockMintAuthority: false });
    expect(custom.maxSlippageBps).toBe(90);
    expect(custom.blockMintAuthority).toBe(false);
    expect(custom.maxTradeUsd).toBe(500);
  });
});
