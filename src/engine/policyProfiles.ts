import type { AgentPolicyConfig, PolicyProfileId } from '../types/solguard.ts';

export const POLICY_PROFILES: Record<PolicyProfileId, AgentPolicyConfig> = {
  conservative: {
    profileId: 'conservative',
    profileName: 'Conservative',
    maxTradeUsd: 250,
    maxSlippageBps: 75,
    minPoolReserveUsd: 250_000,
    minVolume24hUsd: 100_000,
    maxTop10HoldersPct: 35,
    maxDevHoldingPct: 5,
    maxTransferFeeBps: 0,
    blockMintAuthority: true,
    blockFreezeAuthority: true,
    blockPermanentDelegate: true,
    blockTransferHook: true,
  },
  balanced: {
    profileId: 'balanced',
    profileName: 'Balanced',
    maxTradeUsd: 500,
    maxSlippageBps: 150,
    minPoolReserveUsd: 100_000,
    minVolume24hUsd: 50_000,
    maxTop10HoldersPct: 50,
    maxDevHoldingPct: 8,
    maxTransferFeeBps: 25,
    blockMintAuthority: true,
    blockFreezeAuthority: true,
    blockPermanentDelegate: true,
    blockTransferHook: true,
  },
  strict_institutional: {
    profileId: 'strict_institutional',
    profileName: 'Strict Institutional',
    maxTradeUsd: 1500,
    maxSlippageBps: 300,
    minPoolReserveUsd: 50_000,
    minVolume24hUsd: 25_000,
    maxTop10HoldersPct: 60,
    maxDevHoldingPct: 5,
    maxTransferFeeBps: 0,
    blockMintAuthority: true,
    blockFreezeAuthority: true,
    blockPermanentDelegate: true,
    blockTransferHook: true,
  },
};

export function getPolicyProfile(profileId: PolicyProfileId = 'balanced'): AgentPolicyConfig {
  const base = POLICY_PROFILES[profileId] ?? POLICY_PROFILES.balanced;
  return { ...base };
}

export function resolvePolicyConfig(
  profileId: PolicyProfileId = 'balanced',
  overrides?: Partial<AgentPolicyConfig>,
): AgentPolicyConfig {
  const base = getPolicyProfile(profileId);
  if (!overrides) return base;
  return {
    ...base,
    ...overrides,
    profileId: overrides.profileId ?? base.profileId,
    profileName: overrides.profileName ?? base.profileName,
  };
}
