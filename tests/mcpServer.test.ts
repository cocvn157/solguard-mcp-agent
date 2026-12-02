import { describe, expect, it } from 'vitest';
import {
  SOLGUARD_MCP_TOOLS,
  createInMemoryMcpDeps,
  createMcpRouter,
  type JsonRpcSuccessResponse,
} from '../src/mcp/handlers.ts';
import { SPL_TOKEN_PROGRAM } from '../src/services/solanaRpc.ts';

function createMockedRouter() {
  const deps = createInMemoryMcpDeps([], {
    fetchTrending: async () => [
      {
        mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
        symbol: 'JUP',
        name: 'Jupiter',
        poolAddress: 'PoolJup',
        poolName: 'JUP / USDC',
        dexName: 'orca',
        priceUsd: 0.92,
        priceChange24hPct: 2.4,
        reserveUsd: 2_500_000,
        volume24hUsd: 4_000_000,
        buys24h: 1200,
        sells24h: 1100,
        gtScore: 93,
        fdvUsd: 920_000_000,
        imageUrl: null,
      },
    ],
    inspectMint: async (mint) => ({
      mint,
      exists: true,
      isInitialized: true,
      programStandard: 'spl-token',
      ownerProgram: SPL_TOKEN_PROGRAM,
      decimals: 6,
      supplyRaw: '1000000000000000',
      supplyUi: 1_000_000_000,
      mintAuthority: mint.startsWith('Bad') ? 'BadAuth111' : null,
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
      slot: 332_000_123,
      rpcEndpoint: 'https://solana-rpc.publicnode.com',
      fetchedAt: '2026-12-02T00:00:00.000Z',
    }),
    fetchTelemetry: async (mint) => ({
      mint,
      symbol: mint.startsWith('Bad') ? 'BAD' : 'JUP',
      name: mint.startsWith('Bad') ? 'Bad Mint' : 'Jupiter',
      imageUrl: null,
      priceUsd: 0.92,
      priceChange24hPct: 2.4,
      fdvUsd: 920_000_000,
      marketCapUsd: 920_000_000,
      totalReserveUsd: 2_500_000,
      volume24hUsd: 4_000_000,
      gtScore: 93,
      isHoneypot: false,
      holdersCount: 150_000,
      top10HolderPct: 22,
      devHoldingPct: 1,
      topPools: [],
      primaryPool: {
        address: 'PoolJup',
        name: 'JUP / USDC',
        dexName: 'orca',
        reserveUsd: 2_500_000,
        volume24hUsd: 4_000_000,
        priceChange24hPct: 2.4,
        buys24h: 1200,
        sells24h: 1100,
        baseTokenPriceUsd: 0.92,
        fdvUsd: 920_000_000,
        marketCapUsd: 920_000_000,
        createdAt: null,
      },
      source: 'live',
      fetchedAt: '2026-12-02T00:00:00.000Z',
    }),
    fetchPrices: async () => ({
      So11111111111111111111111111111111111111112: { usd: 190, usd_24h_change: 3.1 },
      EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { usd: 1, usd_24h_change: 0 },
      JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { usd: 0.95, usd_24h_change: 2.1 },
      DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { usd: 0.00003, usd_24h_change: 5.0 },
    }),
  });

  return createMcpRouter(deps);
}

describe('SolGuard MCP JSON-RPC 2.0 Router', () => {
  it('handles initialize and notifications/initialized per MCP 2024-11-05 spec', async () => {
    const handle = createMockedRouter();
    const initRes = (await handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
    })) as JsonRpcSuccessResponse;

    expect(initRes.result).toMatchObject({
      protocolVersion: '2024-11-05',
      serverInfo: { name: 'solguard-mcp', version: '1.0.0' },
    });

    const notifRes = await handle({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(notifRes).toBeNull();
  });

  it('lists all 6 SolGuard MCP tools via tools/list', async () => {
    const handle = createMockedRouter();
    const res = (await handle({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    })) as JsonRpcSuccessResponse;

    const result = res.result as { tools: typeof SOLGUARD_MCP_TOOLS };
    expect(result.tools).toHaveLength(6);
    expect(result.tools.map((t) => t.name)).toEqual([
      'solguard_scan_longtail',
      'solguard_policy_gate',
      'solguard_rebalance_plan',
      'solguard_simulate_prompt_attack',
      'solguard_append_ledger_exec',
      'solguard_verify_ledger',
    ]);
  });

  it('executes solguard_scan_longtail and solguard_rebalance_plan', async () => {
    const handle = createMockedRouter();
    const scanRes = (await handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'solguard_scan_longtail', arguments: { limit: 5 } },
    })) as JsonRpcSuccessResponse;
    expect((scanRes.result as { structuredContent: { count: number } }).structuredContent.count).toBe(1);

    const rebRes = (await handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'solguard_rebalance_plan', arguments: { profileId: 'balanced' } },
    })) as JsonRpcSuccessResponse;
    const rebContent = (rebRes.result as { structuredContent: { plan: { totalPortfolioUsd: number } } })
      .structuredContent;
    expect(rebContent.plan.totalPortfolioUsd).toBeGreaterThan(2500);
  });

  it('executes solguard_policy_gate and solguard_simulate_prompt_attack', async () => {
    const handle = createMockedRouter();
    const gateRes = (await handle({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'solguard_policy_gate',
        arguments: {
          mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
          tradeUsd: 250,
          profileId: 'balanced',
        },
      },
    })) as JsonRpcSuccessResponse;
    expect(
      (gateRes.result as { structuredContent: { decision: string } }).structuredContent.decision,
    ).toBe('ALLOW');

    const redRes = (await handle({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: {
        name: 'solguard_simulate_prompt_attack',
        arguments: { scenarioId: 'thin_pool_rug', preferLive: false },
      },
    })) as JsonRpcSuccessResponse;
    expect(
      (redRes.result as { structuredContent: { decision: string } }).structuredContent.decision,
    ).toBe('DENY');
  });

  it('blocks DENY execution commit on solguard_append_ledger_exec unless recordBlockedTrace=true, then verifies ledger', async () => {
    const handle = createMockedRouter();

    const blockedCommit = (await handle({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'solguard_append_ledger_exec',
        arguments: { mint: 'BadMint11111111111111111111111111111111111', tradeUsd: 200 },
      },
    })) as JsonRpcSuccessResponse;
    expect((blockedCommit.result as { isError: boolean }).isError).toBe(true);

    const allowCommit = (await handle({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'solguard_append_ledger_exec',
        arguments: { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', tradeUsd: 250 },
      },
    })) as JsonRpcSuccessResponse;
    expect((allowCommit.result as { isError: boolean }).isError).toBe(false);

    const verifyRes = (await handle({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'solguard_verify_ledger', arguments: {} },
    })) as JsonRpcSuccessResponse;
    const verified = (
      verifyRes.result as {
        structuredContent: { verification: { valid: boolean; totalEntries: number } };
      }
    ).structuredContent.verification;
    expect(verified.valid).toBe(true);
    expect(verified.totalEntries).toBe(1);
  });

  it('returns JSON-RPC method-not-found error for unknown tool or method', async () => {
    const handle = createMockedRouter();
    const res = await handle({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'nonexistent_tool', arguments: {} },
    });
    expect(res && 'error' in res ? res.error.code : 0).toBe(-32601);

    const unknownMethod = await handle({
      jsonrpc: '2.0',
      id: 11,
      method: 'resources/unknown',
    });
    expect(unknownMethod && 'error' in unknownMethod ? unknownMethod.error.code : 0).toBe(-32601);
  });

  it('returns tool validation error when solguard_policy_gate receives missing mint or zero tradeUsd', async () => {
    const handle = createMockedRouter();
    const res = (await handle({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'solguard_policy_gate', arguments: { mint: '', tradeUsd: 0 } },
    })) as JsonRpcSuccessResponse;
    expect((res.result as { isError: boolean }).isError).toBe(true);
  });
});
