import type { AuditLedgerEntry, RedTeamScenarioId } from './types/solguard.ts';
import {
  fetchCoinGeckoSimplePrices,
  fetchSolanaTokenTelemetry,
  fetchTrendingSolanaTokens,
} from './services/coingecko.ts';
import { fetchSolanaSlot, inspectSolanaMint } from './services/solanaRpc.ts';
import { getPolicyProfile } from './engine/policyProfiles.ts';
import { evaluateAgentPolicy } from './engine/policyGate.ts';
import { appendLedgerDecision, verifyLedgerIntegrity } from './engine/hashLedger.ts';
import { DEFAULT_AGENT_HOLDINGS, JUP_MINT, computeRebalancePlan } from './engine/rebalance.ts';
import { runRedTeamScenario } from './engine/redTeam.ts';

async function runAutonomousAgentCycle(): Promise<void> {
  const policy = getPolicyProfile('balanced');
  let ledger: AuditLedgerEntry[] = [];

  console.log('=== SolGuard MCP Autonomous Agent Cycle ===');
  console.log(`Policy Profile: ${policy.profileName} (maxTrade=$${policy.maxTradeUsd}, maxSlippage=${policy.maxSlippageBps}bps, minReserve=$${policy.minPoolReserveUsd.toLocaleString('en-US')})`);

  const slot = await fetchSolanaSlot();
  console.log(`Solana Mainnet Slot (publicnode): ${slot.toLocaleString('en-US')}`);

  console.log('\n[1/5] Scanning live CoinGecko Solana trending pools...');
  const trending = await fetchTrendingSolanaTokens();
  console.log(`Discovered ${trending.length} trending pools (Data provided by CoinGecko).`);
  for (const item of trending.slice(0, 5)) {
    console.log(
      `  - ${item.symbol.padEnd(10)} reserve=$${Math.round(item.reserveUsd).toLocaleString('en-US').padStart(10)} vol24h=$${Math.round(item.volume24hUsd).toLocaleString('en-US').padStart(10)} dex=${item.dexName}`,
    );
  }

  console.log('\n[2/5] Evaluating JUP + top long-tail candidate through 7-Invariant Policy Gate...');
  const candidatesToEvaluate: Array<{ label: string; mint: string; tradeUsd: number }> = [
    { label: 'JUP (Treasury Core)', mint: JUP_MINT, tradeUsd: 250 },
  ];
  if (trending[0] && trending[0].mint !== JUP_MINT) {
    candidatesToEvaluate.push({
      label: `${trending[0].symbol} (Top Trending)`,
      mint: trending[0].mint,
      tradeUsd: 250,
    });
  }

  for (const target of candidatesToEvaluate) {
    const [mintInspection, marketTelemetry] = await Promise.all([
      inspectSolanaMint(target.mint),
      fetchSolanaTokenTelemetry(target.mint, trending),
    ]);
    const evaluation = await evaluateAgentPolicy({
      mintInspection,
      marketTelemetry,
      requestedTradeUsd: target.tradeUsd,
      policy,
    });
    console.log(
      `  ${target.label}: decision=${evaluation.decision} impact=${evaluation.estimatedImpactBps}bps maxSafe=$${evaluation.maxSafeTradeUsd} hash=${evaluation.policyDecisionHash.slice(0, 12)}...`,
    );
    if (evaluation.violationCodes.length > 0) {
      console.log(`    violations: ${evaluation.violationCodes.join(', ')}`);
    }

    const appended = await appendLedgerDecision(ledger, {
      evaluation,
      action: 'BUY',
      recordBlockedTrace: evaluation.decision === 'DENY',
    });
    ledger = appended.entries;
  }

  console.log('\n[3/5] Running 3 Adversarial Prompt-Injection Red-Team Simulations...');
  const scenarios: RedTeamScenarioId[] = [
    'thin_pool_rug',
    'token2022_delegate_trap',
    'whale_slippage_blowout',
  ];
  for (const scenarioId of scenarios) {
    const { scenario, evaluation } = await runRedTeamScenario(scenarioId, policy, { preferLive: true });
    console.log(
      `  - ${scenario.id}: decision=${evaluation.decision} violations=[${evaluation.violationCodes.join(', ')}] maxSafe=$${evaluation.maxSafeTradeUsd}`,
    );
    const appended = await appendLedgerDecision(ledger, {
      evaluation,
      action: 'BUY',
      recordBlockedTrace: true,
      note: `Red-team blocked (${scenario.id}): ${evaluation.violationCodes.join(', ')}`,
    });
    ledger = appended.entries;
  }

  console.log('\n[4/5] Computing CoinGecko-priced Agent Portfolio Rebalance Plan...');
  const prices = await fetchCoinGeckoSimplePrices(DEFAULT_AGENT_HOLDINGS.map((h) => h.mint));
  const plan = computeRebalancePlan(DEFAULT_AGENT_HOLDINGS, prices, policy);
  console.log(`  Total Portfolio: $${plan.totalPortfolioUsd.toLocaleString('en-US')} (source=${plan.priceSource})`);
  for (const leg of plan.legs) {
    console.log(
      `  - ${leg.symbol.padEnd(5)} ${leg.side.padEnd(4)} cur=${leg.currentWeightPct.toFixed(1)}% target=${leg.targetWeightPct}% trade=$${leg.cappedTradeUsd}${leg.cappedByPolicy ? ' (capped)' : ''}`,
    );
  }

  console.log('\n[5/5] Verifying Cryptographic SHA-256 Hash-Chained Audit Ledger...');
  const verification = await verifyLedgerIntegrity(ledger);
  console.log(
    `  valid=${verification.valid} entries=${verification.totalEntries} allow=${verification.allowCount} deny=${verification.denyCount} blockedExposure=$${verification.blockedExposureUsd.toLocaleString('en-US')}`,
  );
  console.log(`  headHash=${verification.headHash}`);
  console.log('\nData provided by CoinGecko (https://www.coingecko.com/en/api)');
}

runAutonomousAgentCycle().catch((err) => {
  console.error('SolGuard agent cycle failed:', err);
  process.exit(1);
});
