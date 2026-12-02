import { describe, expect, it } from 'vitest';
import {
  LEDGER_GENESIS_HASH,
  PolicyExecutionBlockedError,
  appendLedgerDecision,
  parseLedgerJsonl,
  serializeLedgerJsonl,
  verifyLedgerIntegrity,
} from '../src/engine/hashLedger.ts';
import { evaluateAgentPolicy } from '../src/engine/policyGate.ts';
import { getPolicyProfile } from '../src/engine/policyProfiles.ts';
import { runRedTeamScenario } from '../src/engine/redTeam.ts';
import { SPL_TOKEN_PROGRAM } from '../src/services/solanaRpc.ts';

async function makeAllowEvaluation() {
  return evaluateAgentPolicy({
    mintInspection: {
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
    },
    marketTelemetry: {
      mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      symbol: 'JUP',
      name: 'Jupiter',
      imageUrl: null,
      priceUsd: 0.92,
      priceChange24hPct: 1.5,
      fdvUsd: 900_000_000,
      marketCapUsd: 900_000_000,
      totalReserveUsd: 3_000_000,
      volume24hUsd: 4_000_000,
      gtScore: 95,
      isHoneypot: false,
      holdersCount: 300_000,
      top10HolderPct: 20,
      devHoldingPct: 1,
      topPools: [],
      primaryPool: {
        address: 'PoolJup',
        name: 'JUP / USDC',
        dexName: 'orca',
        reserveUsd: 3_000_000,
        volume24hUsd: 4_000_000,
        priceChange24hPct: 1.5,
        buys24h: 1000,
        sells24h: 950,
        baseTokenPriceUsd: 0.92,
        fdvUsd: 900_000_000,
        marketCapUsd: 900_000_000,
        createdAt: null,
      },
      source: 'live',
      fetchedAt: '2026-12-02T00:00:00.000Z',
    },
    requestedTradeUsd: 250,
    policy: getPolicyProfile('balanced'),
  });
}

describe('SHA-256 Hash-Chained Audit Ledger', () => {
  it('verifies empty ledger as valid GENESIS state', async () => {
    const verified = await verifyLedgerIntegrity([]);
    expect(verified.valid).toBe(true);
    expect(verified.headHash).toBe(LEDGER_GENESIS_HASH);
    expect(verified.totalEntries).toBe(0);
  });

  it('appends ALLOW execution commit linked from GENESIS and verifies chain', async () => {
    const allowEval = await makeAllowEvaluation();
    const { entries, appended } = await appendLedgerDecision([], {
      evaluation: allowEval,
      action: 'BUY',
      timestamp: '2026-12-02T01:00:00.000Z',
    });

    expect(appended.index).toBe(0);
    expect(appended.prevHash).toBe(LEDGER_GENESIS_HASH);
    expect(appended.entryType).toBe('SIMULATED_EXECUTION');
    expect(appended.entryHash).toMatch(/^[a-f0-9]{64}$/);

    const verified = await verifyLedgerIntegrity(entries);
    expect(verified.valid).toBe(true);
    expect(verified.allowCount).toBe(1);
    expect(verified.denyCount).toBe(0);
    expect(verified.allowedVolumeUsd).toBe(250);
  });

  it('rejects DENY decisions from execution commits by default', async () => {
    const { evaluation: denyEval } = await runRedTeamScenario(
      'thin_pool_rug',
      getPolicyProfile('balanced'),
      { preferLive: false },
    );

    await expect(
      appendLedgerDecision([], { evaluation: denyEval, action: 'BUY' }),
    ).rejects.toBeInstanceOf(PolicyExecutionBlockedError);
  });

  it('records BLOCKED_GUARDRAIL trace when recordBlockedTrace=true and tracks blockedExposureUsd', async () => {
    const allowEval = await makeAllowEvaluation();
    const { evaluation: denyEval } = await runRedTeamScenario(
      'thin_pool_rug',
      getPolicyProfile('balanced'),
      { preferLive: false },
    );

    const step1 = await appendLedgerDecision([], { evaluation: allowEval, action: 'BUY' });
    const step2 = await appendLedgerDecision(step1.entries, {
      evaluation: denyEval,
      action: 'BUY',
      recordBlockedTrace: true,
    });

    expect(step2.appended.prevHash).toBe(step1.appended.entryHash);
    expect(step2.appended.entryType).toBe('BLOCKED_GUARDRAIL');

    const verified = await verifyLedgerIntegrity(step2.entries);
    expect(verified.valid).toBe(true);
    expect(verified.totalEntries).toBe(2);
    expect(verified.allowCount).toBe(1);
    expect(verified.denyCount).toBe(1);
    expect(verified.blockedExposureUsd).toBe(2500);
  });

  it('detects tampering of entry amount, note, or prevHash link', async () => {
    const allowEval = await makeAllowEvaluation();
    const { evaluation: denyEval } = await runRedTeamScenario(
      'whale_slippage_blowout',
      getPolicyProfile('balanced'),
      { preferLive: false },
    );

    const s1 = await appendLedgerDecision([], { evaluation: allowEval, action: 'BUY' });
    const s2 = await appendLedgerDecision(s1.entries, {
      evaluation: denyEval,
      action: 'BUY',
      recordBlockedTrace: true,
    });

    // Tamper with entry #0 trade amount
    const tamperedAmount = s2.entries.map((e, idx) =>
      idx === 0 ? { ...e, requestedTradeUsd: 999_999 } : e,
    );
    const v1 = await verifyLedgerIntegrity(tamperedAmount);
    expect(v1.valid).toBe(false);
    expect(v1.tamperedIndex).toBe(0);

    // Tamper with entry #1 prevHash
    const tamperedLink = s2.entries.map((e, idx) =>
      idx === 1 ? { ...e, prevHash: '0'.repeat(64) } : e,
    );
    const v2 = await verifyLedgerIntegrity(tamperedLink);
    expect(v2.valid).toBe(false);
    expect(v2.tamperedIndex).toBe(1);
  });

  it('detects decision-type mismatch tampering', async () => {
    const allowEval = await makeAllowEvaluation();
    const s1 = await appendLedgerDecision([], { evaluation: allowEval, action: 'BUY' });
    const corrupted = [{ ...s1.entries[0], entryType: 'BLOCKED_GUARDRAIL' as const }];
    const verified = await verifyLedgerIntegrity(corrupted);
    expect(verified.valid).toBe(false);
    expect(verified.tamperedIndex).toBe(0);
  });

  it('round-trips JSONL serialization and parsing without breaking hashes', async () => {
    const allowEval = await makeAllowEvaluation();
    const s1 = await appendLedgerDecision([], { evaluation: allowEval, action: 'BUY' });
    const jsonl = serializeLedgerJsonl(s1.entries);
    const parsed = parseLedgerJsonl(jsonl);
    const verified = await verifyLedgerIntegrity(parsed);
    expect(verified.valid).toBe(true);
    expect(verified.headHash).toBe(s1.appended.entryHash);
  });
});
