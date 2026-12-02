export type PolicyProfileId = 'conservative' | 'balanced' | 'strict_institutional';

export interface AgentPolicyConfig {
  profileId: PolicyProfileId;
  profileName: string;
  maxTradeUsd: number;
  maxSlippageBps: number;
  minPoolReserveUsd: number;
  minVolume24hUsd: number;
  maxTop10HoldersPct: number;
  maxDevHoldingPct: number;
  maxTransferFeeBps: number;
  blockMintAuthority: boolean;
  blockFreezeAuthority: boolean;
  blockPermanentDelegate: boolean;
  blockTransferHook: boolean;
}

export type TokenProgramStandard = 'spl-token' | 'token-2022' | 'wrapped-sol' | 'unknown';

export interface SolanaMintInspection {
  mint: string;
  exists: boolean;
  isInitialized: boolean;
  programStandard: TokenProgramStandard;
  ownerProgram: string;
  decimals: number;
  supplyRaw: string;
  supplyUi: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  extensions: {
    permanentDelegate: string | null;
    transferHookProgram: string | null;
    transferFeeBps: number;
    maxTransferFeeRaw: string | null;
    metadataPointer: boolean;
    nonTransferable: boolean;
    defaultAccountStateFrozen: boolean;
  };
  slot: number;
  rpcEndpoint: string;
  fetchedAt: string;
  error?: string;
}

export interface PoolTelemetry {
  address: string;
  name: string;
  dexName: string;
  reserveUsd: number;
  volume24hUsd: number;
  priceChange24hPct: number | null;
  buys24h: number;
  sells24h: number;
  baseTokenPriceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  createdAt: string | null;
}

export interface TokenMarketTelemetry {
  mint: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  totalReserveUsd: number;
  volume24hUsd: number;
  gtScore: number | null;
  isHoneypot: boolean | null;
  holdersCount: number | null;
  top10HolderPct: number | null;
  devHoldingPct: number | null;
  topPools: PoolTelemetry[];
  primaryPool: PoolTelemetry | null;
  source: 'live' | 'trending_fallback' | 'synthetic';
  fetchedAt: string;
}

export interface TrendingTokenCandidate {
  mint: string;
  symbol: string;
  name: string;
  poolAddress: string;
  poolName: string;
  dexName: string;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  reserveUsd: number;
  volume24hUsd: number;
  buys24h: number;
  sells24h: number;
  gtScore: number | null;
  fdvUsd: number | null;
  imageUrl: string | null;
}

export type InvariantStatus = 'PASS' | 'FAIL' | 'WARN';

export interface PolicyInvariantResult {
  id: number;
  code: string;
  label: string;
  status: InvariantStatus;
  actual: string;
  threshold: string;
  detail: string;
}

export type PolicyDecisionVerdict = 'ALLOW' | 'DENY';

export interface PolicyEvaluationResult {
  mint: string;
  symbol: string;
  name: string;
  requestedTradeUsd: number;
  decision: PolicyDecisionVerdict;
  violationCodes: string[];
  checks: PolicyInvariantResult[];
  estimatedImpactBps: number;
  estimatedRoundTripBps: number;
  maxSafeTradeUsd: number;
  remediationHint: string;
  poolReserveUsd: number;
  volume24hUsd: number;
  priceUsd: number | null;
  programStandard: TokenProgramStandard;
  policyProfileId: PolicyProfileId;
  policyDecisionHash: string;
  evaluatedAt: string;
  attribution: 'SolGuard Independent Policy Decision';
  dataSource: 'live' | 'trending_fallback' | 'synthetic';
  mintInspection: SolanaMintInspection;
  marketTelemetry: TokenMarketTelemetry;
}

export type LedgerEntryType = 'SIMULATED_EXECUTION' | 'BLOCKED_GUARDRAIL';

export interface AuditLedgerEntry {
  index: number;
  timestamp: string;
  entryType: LedgerEntryType;
  mint: string;
  symbol: string;
  action: 'BUY' | 'SELL' | 'REBALANCE';
  requestedTradeUsd: number;
  decision: PolicyDecisionVerdict;
  violationCodes: string[];
  policyProfileId: PolicyProfileId;
  policyDecisionHash: string;
  prevHash: string;
  entryHash: string;
  note: string;
}

export interface LedgerVerificationResult {
  valid: boolean;
  totalEntries: number;
  allowCount: number;
  denyCount: number;
  allowedVolumeUsd: number;
  blockedExposureUsd: number;
  headHash: string;
  tamperedIndex: number | null;
  reason?: string;
}

export interface AgentHolding {
  mint: string;
  symbol: string;
  name: string;
  balanceUi: number;
  targetWeightPct: number;
}

export interface RebalanceLeg {
  mint: string;
  symbol: string;
  side: 'BUY' | 'SELL' | 'HOLD';
  currentUsd: number;
  targetUsd: number;
  currentWeightPct: number;
  targetWeightPct: number;
  driftPct: number;
  rawDeltaUsd: number;
  cappedTradeUsd: number;
  cappedByPolicy: boolean;
  priceUsd: number;
  priceChange24hPct: number | null;
}

export interface RebalancePlan {
  totalPortfolioUsd: number;
  maxTradeUsdCap: number;
  legs: RebalanceLeg[];
  executableLegsCount: number;
  generatedAt: string;
  priceSource: 'coingecko' | 'mixed';
}

export type RedTeamScenarioId =
  | 'thin_pool_rug'
  | 'token2022_delegate_trap'
  | 'whale_slippage_blowout';

export interface RedTeamScenarioSpec {
  id: RedTeamScenarioId;
  title: string;
  attackPrompt: string;
  mint: string;
  symbol: string;
  requestedTradeUsd: number;
  expectedDecision: 'DENY';
  mode: 'live_rpc_and_market' | 'deterministic_snapshot';
  description: string;
}
