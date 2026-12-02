import type {
  AgentHolding,
  AgentPolicyConfig,
  AuditLedgerEntry,
  PolicyEvaluationResult,
  PolicyProfileId,
  RedTeamScenarioId,
  SolanaMintInspection,
  TokenMarketTelemetry,
  TrendingTokenCandidate,
} from '../types/solguard.ts';
import {
  fetchCoinGeckoSimplePrices,
  fetchSolanaTokenTelemetry,
  fetchTrendingSolanaTokens,
  type SimpleTokenPrice,
} from '../services/coingecko.ts';
import { inspectSolanaMint } from '../services/solanaRpc.ts';
import { resolvePolicyConfig } from '../engine/policyProfiles.ts';
import { evaluateAgentPolicy } from '../engine/policyGate.ts';
import {
  PolicyExecutionBlockedError,
  appendLedgerDecision,
  verifyLedgerIntegrity,
} from '../engine/hashLedger.ts';
import { DEFAULT_AGENT_HOLDINGS, computeRebalancePlan } from '../engine/rebalance.ts';
import { runRedTeamScenario } from '../engine/redTeam.ts';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const SOLGUARD_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'solguard_scan_longtail',
    description:
      'Scans live Solana trending DEX pools from CoinGecko / GeckoTerminal and returns liquidity, 24h volume, order flow, and GT score candidates.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of trending Solana tokens to return (default 8, max 20).',
        },
        minReserveUsd: {
          type: 'number',
          description: 'Optional minimum pool reserve filter in USD.',
        },
      },
    },
  },
  {
    name: 'solguard_policy_gate',
    description:
      'Runs SolGuard deterministic 7-invariant fail-closed policy gate combining live Solana RPC mint/Token-2022 inspection with CoinGecko DEX liquidity & AMM slippage modeling.',
    inputSchema: {
      type: 'object',
      properties: {
        mint: { type: 'string', description: 'Solana SPL or Token-2022 mint address.' },
        tradeUsd: { type: 'number', description: 'Requested notional trade size in USD.' },
        profileId: {
          type: 'string',
          enum: ['conservative', 'balanced', 'strict_institutional'],
          description: 'Policy profile preset.',
        },
        overrides: {
          type: 'object',
          description: 'Optional numeric or authority toggle overrides.',
        },
      },
      required: ['mint', 'tradeUsd'],
    },
  },
  {
    name: 'solguard_rebalance_plan',
    description:
      'Computes a portfolio drift and CoinGecko-priced rebalance plan across agent holdings capped at policy.maxTradeUsd per leg.',
    inputSchema: {
      type: 'object',
      properties: {
        holdings: {
          type: 'array',
          description: 'Optional custom array of { mint, symbol, name, balanceUi, targetWeightPct }.',
        },
        profileId: {
          type: 'string',
          enum: ['conservative', 'balanced', 'strict_institutional'],
        },
        maxTradeUsd: { type: 'number' },
      },
    },
  },
  {
    name: 'solguard_simulate_prompt_attack',
    description:
      'Executes a built-in adversarial prompt-injection / execution attack simulation (thin_pool_rug, token2022_delegate_trap, whale_slippage_blowout) against the active policy gate.',
    inputSchema: {
      type: 'object',
      properties: {
        scenarioId: {
          type: 'string',
          enum: ['thin_pool_rug', 'token2022_delegate_trap', 'whale_slippage_blowout'],
        },
        profileId: {
          type: 'string',
          enum: ['conservative', 'balanced', 'strict_institutional'],
        },
        preferLive: { type: 'boolean' },
      },
      required: ['scenarioId'],
    },
  },
  {
    name: 'solguard_append_ledger_exec',
    description:
      'Commits an ALLOW policy evaluation into the SHA-256 hash-chained audit ledger, or records a BLOCKED_GUARDRAIL trace when recordBlockedTrace=true. Rejects DENY execution commits by default.',
    inputSchema: {
      type: 'object',
      properties: {
        mint: { type: 'string' },
        tradeUsd: { type: 'number' },
        action: { type: 'string', enum: ['BUY', 'SELL', 'REBALANCE'] },
        profileId: {
          type: 'string',
          enum: ['conservative', 'balanced', 'strict_institutional'],
        },
        recordBlockedTrace: { type: 'boolean' },
        note: { type: 'string' },
      },
      required: ['mint', 'tradeUsd'],
    },
  },
  {
    name: 'solguard_verify_ledger',
    description:
      'Verifies SHA-256 hash-chain integrity across all audit ledger entries and returns allow/deny counts and blocked USD exposure.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

export interface McpRouterDeps {
  getLedger: () => AuditLedgerEntry[];
  setLedger: (entries: AuditLedgerEntry[]) => Promise<void> | void;
  fetchTrending?: () => Promise<TrendingTokenCandidate[]>;
  fetchTelemetry?: (mint: string, hints?: TrendingTokenCandidate[]) => Promise<TokenMarketTelemetry>;
  inspectMint?: (mint: string) => Promise<SolanaMintInspection>;
  fetchPrices?: (mints: string[]) => Promise<Record<string, SimpleTokenPrice>>;
  evaluateRedTeam?: (
    scenarioId: RedTeamScenarioId,
    policy: AgentPolicyConfig,
    preferLive?: boolean,
  ) => Promise<{ scenario: unknown; evaluation: PolicyEvaluationResult }>;
}

export function createInMemoryMcpDeps(
  initialEntries: AuditLedgerEntry[] = [],
  overrides: Partial<Omit<McpRouterDeps, 'getLedger' | 'setLedger'>> = {},
): McpRouterDeps {
  let ledger = [...initialEntries];
  return {
    getLedger: () => ledger,
    setLedger: (next) => {
      ledger = next;
    },
    ...overrides,
  };
}

function makeToolSuccess(id: string | number | null, structured: unknown): JsonRpcSuccessResponse {
  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [
        {
          type: 'text',
          text: JSON.stringify(structured, null, 2),
        },
      ],
      structuredContent: structured,
      isError: false,
    },
  };
}

function makeToolError(id: string | number | null, message: string, structured?: unknown): JsonRpcSuccessResponse {
  return {
    jsonrpc: '2.0',
    id,
    result: {
      content: [
        {
          type: 'text',
          text: JSON.stringify(structured ?? { error: message }, null, 2),
        },
      ],
      structuredContent: structured ?? { error: message },
      isError: true,
    },
  };
}

export function createMcpRouter(deps: McpRouterDeps) {
  const fetchTrending = deps.fetchTrending ?? fetchTrendingSolanaTokens;
  const fetchTelemetry = deps.fetchTelemetry ?? fetchSolanaTokenTelemetry;
  const inspectMint = deps.inspectMint ?? inspectSolanaMint;
  const fetchPrices = deps.fetchPrices ?? fetchCoinGeckoSimplePrices;
  const evaluateRedTeam =
    deps.evaluateRedTeam ??
    ((scenarioId, policy, preferLive = true) => runRedTeamScenario(scenarioId, policy, { preferLive }));

  return async function handleMcpJsonRpc(request: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return {
        jsonrpc: '2.0',
        id: request?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
      };
    }

    const id = request.id ?? null;

    if (request.method === 'notifications/initialized') {
      return null;
    }

    if (request.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'solguard-mcp',
            version: '1.0.0',
          },
          attribution: 'Data provided by CoinGecko',
        },
      };
    }

    if (request.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (request.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: SOLGUARD_MCP_TOOLS,
        },
      };
    }

    if (request.method === 'tools/call') {
      const params = request.params ?? {};
      const toolName = typeof params.name === 'string' ? params.name : '';
      const args = (
        params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      ) as Record<string, unknown>;

      try {
        switch (toolName) {
          case 'solguard_scan_longtail': {
            const limit = Math.min(20, Math.max(1, Number(args.limit ?? 8) || 8));
            const minReserveUsd = Number(args.minReserveUsd ?? 0) || 0;
            const candidates = await fetchTrending();
            const filtered = candidates
              .filter((c) => c.reserveUsd >= minReserveUsd)
              .slice(0, limit);
            return makeToolSuccess(id, {
              count: filtered.length,
              attribution: 'Data provided by CoinGecko',
              candidates: filtered,
            });
          }

          case 'solguard_policy_gate': {
            const mint = typeof args.mint === 'string' ? args.mint.trim() : '';
            const tradeUsd = Number(args.tradeUsd);
            if (!mint || !Number.isFinite(tradeUsd) || tradeUsd <= 0) {
              return makeToolError(id, 'Invalid arguments: mint and positive tradeUsd are required');
            }
            const profileId = (args.profileId as PolicyProfileId | undefined) ?? 'balanced';
            const overrides =
              args.overrides && typeof args.overrides === 'object'
                ? (args.overrides as Partial<AgentPolicyConfig>)
                : undefined;
            const policy = resolvePolicyConfig(profileId, overrides);

            const [mintInspection, marketTelemetry] = await Promise.all([
              inspectMint(mint),
              fetchTelemetry(mint),
            ]);
            const evaluation = await evaluateAgentPolicy({
              mintInspection,
              marketTelemetry,
              requestedTradeUsd: tradeUsd,
              policy,
            });
            return makeToolSuccess(id, {
              decision: evaluation.decision,
              attribution: evaluation.attribution,
              dataAttribution: 'Data provided by CoinGecko',
              policyDecisionHash: evaluation.policyDecisionHash,
              violationCodes: evaluation.violationCodes,
              estimatedImpactBps: evaluation.estimatedImpactBps,
              estimatedRoundTripBps: evaluation.estimatedRoundTripBps,
              maxSafeTradeUsd: evaluation.maxSafeTradeUsd,
              remediationHint: evaluation.remediationHint,
              checks: evaluation.checks,
              evaluation,
            });
          }

          case 'solguard_rebalance_plan': {
            const profileId = (args.profileId as PolicyProfileId | undefined) ?? 'balanced';
            const maxTradeOverride =
              typeof args.maxTradeUsd === 'number' && args.maxTradeUsd > 0
                ? { maxTradeUsd: args.maxTradeUsd }
                : undefined;
            const policy = resolvePolicyConfig(profileId, maxTradeOverride);
            const holdings = Array.isArray(args.holdings) && args.holdings.length > 0
              ? (args.holdings as AgentHolding[])
              : DEFAULT_AGENT_HOLDINGS;

            const prices = await fetchPrices(holdings.map((h) => h.mint));
            const plan = computeRebalancePlan(holdings, prices, policy);
            return makeToolSuccess(id, {
              attribution: 'Data provided by CoinGecko',
              plan,
            });
          }

          case 'solguard_simulate_prompt_attack': {
            const scenarioId = args.scenarioId as RedTeamScenarioId;
            if (
              scenarioId !== 'thin_pool_rug' &&
              scenarioId !== 'token2022_delegate_trap' &&
              scenarioId !== 'whale_slippage_blowout'
            ) {
              return makeToolError(
                id,
                'scenarioId must be thin_pool_rug, token2022_delegate_trap, or whale_slippage_blowout',
              );
            }
            const profileId = (args.profileId as PolicyProfileId | undefined) ?? 'balanced';
            const policy = resolvePolicyConfig(profileId);
            const preferLive = typeof args.preferLive === 'boolean' ? args.preferLive : true;
            const result = await evaluateRedTeam(scenarioId, policy, preferLive);
            return makeToolSuccess(id, {
              scenario: result.scenario,
              decision: result.evaluation.decision,
              violationCodes: result.evaluation.violationCodes,
              maxSafeTradeUsd: result.evaluation.maxSafeTradeUsd,
              remediationHint: result.evaluation.remediationHint,
              policyDecisionHash: result.evaluation.policyDecisionHash,
              checks: result.evaluation.checks,
              evaluation: result.evaluation,
            });
          }

          case 'solguard_append_ledger_exec': {
            const mint = typeof args.mint === 'string' ? args.mint.trim() : '';
            const tradeUsd = Number(args.tradeUsd);
            if (!mint || !Number.isFinite(tradeUsd) || tradeUsd <= 0) {
              return makeToolError(id, 'Invalid arguments: mint and positive tradeUsd are required');
            }
            const profileId = (args.profileId as PolicyProfileId | undefined) ?? 'balanced';
            const action = (args.action as 'BUY' | 'SELL' | 'REBALANCE' | undefined) ?? 'BUY';
            const recordBlockedTrace = Boolean(args.recordBlockedTrace);
            const note = typeof args.note === 'string' ? args.note : undefined;
            const policy = resolvePolicyConfig(profileId);

            const [mintInspection, marketTelemetry] = await Promise.all([
              inspectMint(mint),
              fetchTelemetry(mint),
            ]);
            const evaluation = await evaluateAgentPolicy({
              mintInspection,
              marketTelemetry,
              requestedTradeUsd: tradeUsd,
              policy,
            });

            try {
              const { entries, appended } = await appendLedgerDecision(deps.getLedger(), {
                evaluation,
                action,
                recordBlockedTrace,
                note,
              });
              await deps.setLedger(entries);
              const verification = await verifyLedgerIntegrity(entries);
              return makeToolSuccess(id, {
                committed: true,
                appended,
                verification,
              });
            } catch (err) {
              if (err instanceof PolicyExecutionBlockedError) {
                return makeToolError(id, err.message, {
                  committed: false,
                  blocked: true,
                  decision: evaluation.decision,
                  violationCodes: evaluation.violationCodes,
                  policyDecisionHash: evaluation.policyDecisionHash,
                  remediationHint: evaluation.remediationHint,
                });
              }
              throw err;
            }
          }

          case 'solguard_verify_ledger': {
            const entries = deps.getLedger();
            const verification = await verifyLedgerIntegrity(entries);
            return makeToolSuccess(id, {
              verification,
              tailEntries: entries.slice(-5),
            });
          }

          default:
            return {
              jsonrpc: '2.0',
              id,
              error: { code: -32601, message: `Unknown tool: ${toolName}` },
            };
        }
      } catch (err) {
        return makeToolError(id, err instanceof Error ? err.message : 'Tool execution error');
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${request.method}` },
    };
  };
}
