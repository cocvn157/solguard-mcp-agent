import type {
  AgentPolicyConfig,
  PolicyEvaluationResult,
  PolicyInvariantResult,
  SolanaMintInspection,
  TokenMarketTelemetry,
} from '../types/solguard.ts';
import { canonicalStringify, sha256Hex } from '../utils/crypto.ts';

/**
 * Computes constant-product AMM (x * y = k) price impact in basis points.
 * Assumes 50/50 pool where one-sided quote reserve Y = reserveUsd / 2.
 */
export function computeAmmImpactBps(tradeUsd: number, reserveUsd: number): number {
  if (tradeUsd <= 0) return 0;
  if (reserveUsd <= 0) return 10_000;
  const oneSideReserve = reserveUsd / 2;
  const impactFraction = tradeUsd / (oneSideReserve + tradeUsd);
  return Math.min(10_000, Math.round(impactFraction * 10_000));
}

/**
 * Computes exact maximum trade USD satisfying both policy.maxTradeUsd and policy.maxSlippageBps.
 */
export function computeMaxSafeTradeUsd(
  reserveUsd: number,
  policy: Pick<AgentPolicyConfig, 'maxTradeUsd' | 'maxSlippageBps'>,
): number {
  if (reserveUsd <= 0 || policy.maxTradeUsd <= 0 || policy.maxSlippageBps <= 0) {
    return 0;
  }
  const s = Math.min(0.9999, policy.maxSlippageBps / 10_000);
  const oneSideReserve = reserveUsd / 2;
  const maxBySlippage = oneSideReserve * (s / (1 - s));
  return Math.max(0, Math.floor(Math.min(policy.maxTradeUsd, maxBySlippage)));
}

/**
 * Deterministic 7-Invariant Fail-Closed Policy Gate for autonomous Solana agents.
 */
export async function evaluateAgentPolicy(input: {
  mintInspection: SolanaMintInspection;
  marketTelemetry: TokenMarketTelemetry;
  requestedTradeUsd: number;
  policy: AgentPolicyConfig;
}): Promise<PolicyEvaluationResult> {
  const { mintInspection, marketTelemetry, requestedTradeUsd, policy } = input;
  const checks: PolicyInvariantResult[] = [];
  const violationCodes: string[] = [];

  const addViolation = (code: string) => {
    if (!violationCodes.includes(code)) {
      violationCodes.push(code);
    }
  };

  // Invariant 1: Mint Existence & Program Standard
  const validProgram =
    mintInspection.exists &&
    mintInspection.isInitialized &&
    mintInspection.programStandard !== 'unknown';

  if (!mintInspection.exists) {
    addViolation('MINT_NOT_FOUND');
  } else if (mintInspection.programStandard === 'unknown' || !mintInspection.isInitialized) {
    addViolation('UNSUPPORTED_PROGRAM');
  }

  checks.push({
    id: 1,
    code: validProgram ? 'PROGRAM_VERIFIED' : !mintInspection.exists ? 'MINT_NOT_FOUND' : 'UNSUPPORTED_PROGRAM',
    label: 'Mint & Program Standard',
    status: validProgram ? 'PASS' : 'FAIL',
    actual: mintInspection.exists ? mintInspection.programStandard : 'not found',
    threshold: 'spl-token | token-2022 | wrapped-sol',
    detail: validProgram
      ? `Verified initialized ${mintInspection.programStandard} mint at slot ${mintInspection.slot.toLocaleString('en-US')}`
      : mintInspection.error ?? 'Mint account missing or uninitialized on Solana RPC',
  });

  // Invariant 2: Active Mint Authority
  const hasMintAuth = mintInspection.mintAuthority !== null;
  const mintAuthBlocked = hasMintAuth && policy.blockMintAuthority;
  if (mintAuthBlocked) {
    addViolation('MINT_AUTHORITY_ACTIVE');
  }
  checks.push({
    id: 2,
    code: mintAuthBlocked ? 'MINT_AUTHORITY_ACTIVE' : 'MINT_AUTHORITY_CLEAR',
    label: 'Mint Authority Control',
    status: mintAuthBlocked ? 'FAIL' : hasMintAuth ? 'WARN' : 'PASS',
    actual: hasMintAuth ? `${mintInspection.mintAuthority?.slice(0, 8)}...` : 'revoked (null)',
    threshold: policy.blockMintAuthority ? 'must be null' : 'allowed by policy',
    detail: mintAuthBlocked
      ? 'Mint authority can inflate supply unilaterally'
      : hasMintAuth
        ? 'Mint authority active (permitted under current toggle)'
        : 'Supply is fixed; mint authority is revoked',
  });

  // Invariant 3: Active Freeze Authority
  const hasFreezeAuth = mintInspection.freezeAuthority !== null;
  const freezeAuthBlocked = hasFreezeAuth && policy.blockFreezeAuthority;
  if (freezeAuthBlocked) {
    addViolation('FREEZE_AUTHORITY_ACTIVE');
  }
  checks.push({
    id: 3,
    code: freezeAuthBlocked ? 'FREEZE_AUTHORITY_ACTIVE' : 'FREEZE_AUTHORITY_CLEAR',
    label: 'Freeze Authority Control',
    status: freezeAuthBlocked ? 'FAIL' : hasFreezeAuth ? 'WARN' : 'PASS',
    actual: hasFreezeAuth ? `${mintInspection.freezeAuthority?.slice(0, 8)}...` : 'revoked (null)',
    threshold: policy.blockFreezeAuthority ? 'must be null' : 'allowed by policy',
    detail: freezeAuthBlocked
      ? 'Freeze authority can lock agent token accounts at will'
      : hasFreezeAuth
        ? 'Freeze authority active (permitted under current toggle)'
        : 'No freeze authority; agent custody cannot be frozen',
  });

  // Invariant 4: Token-2022 Dangerous Extensions
  const { permanentDelegate, transferHookProgram, transferFeeBps, nonTransferable, defaultAccountStateFrozen } =
    mintInspection.extensions;
  const extViolations: string[] = [];
  if (permanentDelegate !== null && policy.blockPermanentDelegate) {
    extViolations.push('PERMANENT_DELEGATE_ACTIVE');
  }
  if (transferHookProgram !== null && policy.blockTransferHook) {
    extViolations.push('TRANSFER_HOOK_ACTIVE');
  }
  if (transferFeeBps > policy.maxTransferFeeBps) {
    extViolations.push('TRANSFER_FEE_EXCEEDED');
  }
  if (nonTransferable || defaultAccountStateFrozen) {
    extViolations.push('NON_TRANSFERABLE_OR_FROZEN_DEFAULT');
  }
  for (const code of extViolations) {
    addViolation(code);
  }

  const extParts: string[] = [];
  if (permanentDelegate) extParts.push(`permanentDelegate=${permanentDelegate.slice(0, 6)}...`);
  if (transferHookProgram) extParts.push(`transferHook=${transferHookProgram.slice(0, 6)}...`);
  if (transferFeeBps > 0) extParts.push(`fee=${transferFeeBps}bps`);
  if (nonTransferable) extParts.push('nonTransferable');
  if (defaultAccountStateFrozen) extParts.push('defaultFrozen');

  checks.push({
    id: 4,
    code: extViolations[0] ?? 'EXTENSIONS_CLEAR',
    label: 'Token-2022 Extension Custody',
    status: extViolations.length > 0 ? 'FAIL' : 'PASS',
    actual: extParts.length > 0 ? extParts.join(', ') : 'none',
    threshold: `delegate=${policy.blockPermanentDelegate ? 'block' : 'allow'}, hook=${
      policy.blockTransferHook ? 'block' : 'allow'
    }, fee <= ${policy.maxTransferFeeBps} bps`,
    detail:
      extViolations.length > 0
        ? `Blocked Token-2022 extension risk: ${extViolations.join(', ')}`
        : 'No dangerous Token-2022 custody or transfer-hook extensions detected',
  });

  // Invariant 5: CoinGecko DEX Pool Reserve & Exit Liquidity
  const reserveUsd = marketTelemetry.primaryPool?.reserveUsd ?? marketTelemetry.totalReserveUsd;
  const volume24hUsd = marketTelemetry.volume24hUsd;
  const reserveOk = reserveUsd >= policy.minPoolReserveUsd;
  const volumeOk = volume24hUsd >= policy.minVolume24hUsd;

  if (!reserveOk) {
    addViolation('THIN_LIQUIDITY');
  }
  if (!volumeOk) {
    addViolation('LOW_24H_VOLUME');
  }

  checks.push({
    id: 5,
    code: !reserveOk ? 'THIN_LIQUIDITY' : !volumeOk ? 'LOW_24H_VOLUME' : 'LIQUIDITY_VERIFIED',
    label: 'DEX Pool Reserve & Volume',
    status: reserveOk && volumeOk ? 'PASS' : 'FAIL',
    actual: `$${Math.round(reserveUsd).toLocaleString('en-US')} res / $${Math.round(volume24hUsd).toLocaleString('en-US')} vol`,
    threshold: `>= $${policy.minPoolReserveUsd.toLocaleString('en-US')} res / >= $${policy.minVolume24hUsd.toLocaleString('en-US')} vol`,
    detail:
      reserveOk && volumeOk
        ? `Primary pool ${marketTelemetry.primaryPool?.name ?? 'verified'} meets exit liquidity floor`
        : !reserveOk
          ? `Pool reserve $${Math.round(reserveUsd).toLocaleString('en-US')} is below minimum $${policy.minPoolReserveUsd.toLocaleString('en-US')}`
          : `24h volume $${Math.round(volume24hUsd).toLocaleString('en-US')} is below minimum $${policy.minVolume24hUsd.toLocaleString('en-US')}`,
  });

  // Invariant 6: Constant-Product AMM Trade Impact + Max Trade USD
  const estimatedImpactBps = computeAmmImpactBps(requestedTradeUsd, reserveUsd);
  const estimatedRoundTripBps = Math.min(10_000, estimatedImpactBps * 2 + 60);
  const maxSafeTradeUsd = computeMaxSafeTradeUsd(reserveUsd, policy);

  const tradeCapExceeded = requestedTradeUsd > policy.maxTradeUsd;
  const slippageExceeded = estimatedImpactBps > policy.maxSlippageBps;

  if (tradeCapExceeded) {
    addViolation('TRADE_USD_CAP_EXCEEDED');
  }
  if (slippageExceeded) {
    addViolation('SLIPPAGE_EXCEEDED');
  }

  checks.push({
    id: 6,
    code: tradeCapExceeded
      ? 'TRADE_USD_CAP_EXCEEDED'
      : slippageExceeded
        ? 'SLIPPAGE_EXCEEDED'
        : 'AMM_SLIPPAGE_WITHIN_POLICY',
    label: 'AMM Slippage & Trade Cap',
    status: tradeCapExceeded || slippageExceeded ? 'FAIL' : 'PASS',
    actual: `$${requestedTradeUsd.toLocaleString('en-US')} (${estimatedImpactBps} bps impact)`,
    threshold: `<= $${policy.maxTradeUsd.toLocaleString('en-US')} & <= ${policy.maxSlippageBps} bps`,
    detail:
      tradeCapExceeded || slippageExceeded
        ? `Requested $${requestedTradeUsd.toLocaleString('en-US')} exceeds safety frontier (maxSafeTradeUsd = $${maxSafeTradeUsd.toLocaleString('en-US')})`
        : `Single-leg impact ${estimatedImpactBps} bps (est. round-trip ${estimatedRoundTripBps} bps) inside limit`,
  });

  // Invariant 7: Holder Concentration & Honeypot Guard
  const isHoneypot = marketTelemetry.isHoneypot === true;
  const top10Pct = marketTelemetry.top10HolderPct;
  const devPct = marketTelemetry.devHoldingPct;
  const gtScore = marketTelemetry.gtScore;
  const buys24h = marketTelemetry.primaryPool?.buys24h ?? 0;
  const sells24h = marketTelemetry.primaryPool?.sells24h ?? 0;
  const oneSidedFlow = buys24h >= 25 && sells24h === 0;

  const isEstablishedProtocolVault =
    reserveUsd >= 500_000 && (gtScore ?? 0) >= 75 && (devPct ?? 0) < 5;

  const top10High =
    top10Pct !== null && top10Pct > policy.maxTop10HoldersPct && !isEstablishedProtocolVault;
  const devHigh = devPct !== null && devPct > policy.maxDevHoldingPct;

  if (isHoneypot) {
    addViolation('HONEYPOT_DETECTED');
  }
  if (oneSidedFlow) {
    addViolation('ONE_SIDED_HONEYPOT_FLOW');
  }
  if (top10High) {
    addViolation('HOLDER_CONCENTRATION_HIGH');
  }
  if (devHigh) {
    addViolation('DEV_HOLDING_HIGH');
  }

  const holderSummary =
    top10Pct !== null
      ? `top10 ${top10Pct.toFixed(1)}%${devPct !== null ? `, dev ${devPct.toFixed(1)}%` : ''}`
      : 'no anomalous concentration reported';

  checks.push({
    id: 7,
    code: isHoneypot
      ? 'HONEYPOT_DETECTED'
      : oneSidedFlow
        ? 'ONE_SIDED_HONEYPOT_FLOW'
        : top10High
          ? 'HOLDER_CONCENTRATION_HIGH'
          : devHigh
            ? 'DEV_HOLDING_HIGH'
            : 'HOLDER_AND_FLOW_CLEAR',
    label: 'Concentration & Honeypot Guard',
    status: isHoneypot || oneSidedFlow || top10High || devHigh ? 'FAIL' : 'PASS',
    actual: `${holderSummary} (${buys24h}B/${sells24h}S 24h)`,
    threshold: `top10 <= ${policy.maxTop10HoldersPct}%, dev <= ${policy.maxDevHoldingPct}%`,
    detail:
      isHoneypot || oneSidedFlow
        ? 'Sell path blocked or one-sided buy-only honeypot flow detected'
        : top10High || devHigh
          ? 'Insider or top-10 holder concentration exceeds policy limit'
          : isEstablishedProtocolVault && top10Pct !== null && top10Pct > policy.maxTop10HoldersPct
            ? `Protocol vault exemption applied (reserve >= $500k, GT score ${gtScore?.toFixed(0) ?? 'N/A'}, dev < 5%)`
            : 'Two-sided order flow verified and holder risk within bounds',
  });

  const decision = violationCodes.length === 0 ? 'ALLOW' : 'DENY';

  let remediationHint = `Execution cleared for $${requestedTradeUsd.toLocaleString('en-US')} (${estimatedImpactBps} bps AMM impact).`;
  if (decision === 'DENY') {
    const parts: string[] = [];
    if (tradeCapExceeded || slippageExceeded) {
      if (maxSafeTradeUsd > 0) {
        parts.push(
          `Reduce trade size from $${requestedTradeUsd.toLocaleString('en-US')} to <= $${maxSafeTradeUsd.toLocaleString('en-US')} to stay under $${policy.maxTradeUsd.toLocaleString('en-US')} and ${policy.maxSlippageBps} bps.`,
        );
      } else {
        parts.push(
          `Pool reserve ($${Math.round(reserveUsd).toLocaleString('en-US')}) cannot safely clear even a minimal trade under current policy.`,
        );
      }
    }
    if (mintAuthBlocked || freezeAuthBlocked || extViolations.length > 0) {
      parts.push(
        'Custody violation is structural on-chain (active authority or Token-2022 extension); do not route agent treasury funds to this mint.',
      );
    }
    if (!reserveOk || !volumeOk) {
      parts.push(
        `Require pool reserve >= $${policy.minPoolReserveUsd.toLocaleString('en-US')} and 24h volume >= $${policy.minVolume24hUsd.toLocaleString('en-US')}.`,
      );
    }
    if (isHoneypot || oneSidedFlow || top10High || devHigh) {
      parts.push('Reject token due to concentration or honeypot risk.');
    }
    remediationHint = parts.join(' ');
  }

  const hashPayload = {
    mint: mintInspection.mint,
    requestedTradeUsd,
    decision,
    violationCodes,
    estimatedImpactBps,
    maxSafeTradeUsd,
    policyProfileId: policy.profileId,
    checks: checks.map((c) => ({ id: c.id, code: c.code, status: c.status })),
  };
  const policyDecisionHash = await sha256Hex(canonicalStringify(hashPayload));

  return {
    mint: mintInspection.mint,
    symbol: marketTelemetry.symbol,
    name: marketTelemetry.name,
    requestedTradeUsd,
    decision,
    violationCodes,
    checks,
    estimatedImpactBps,
    estimatedRoundTripBps,
    maxSafeTradeUsd,
    remediationHint,
    poolReserveUsd: reserveUsd,
    volume24hUsd,
    priceUsd: marketTelemetry.priceUsd,
    programStandard: mintInspection.programStandard,
    policyProfileId: policy.profileId,
    policyDecisionHash,
    evaluatedAt: new Date().toISOString(),
    attribution: 'SolGuard Independent Policy Decision',
    dataSource: marketTelemetry.source,
    mintInspection,
    marketTelemetry,
  };
}
