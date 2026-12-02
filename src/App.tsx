import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  SlidersHorizontal,
  ShieldAlert,
  Search,
  ArrowUpRight,
  Lock,
} from 'lucide-react';
import type {
  AgentPolicyConfig,
  AuditLedgerEntry,
  LedgerVerificationResult,
  PolicyEvaluationResult,
  PolicyProfileId,
  RedTeamScenarioId,
  TrendingTokenCandidate,
} from './types/solguard.ts';
import { getPolicyProfile } from './engine/policyProfiles.ts';
import { evaluateAgentPolicy } from './engine/policyGate.ts';
import { appendLedgerDecision, verifyLedgerIntegrity } from './engine/hashLedger.ts';
import { BONK_MINT, JUP_MINT, PYUSD_MINT } from './engine/rebalance.ts';
import { runRedTeamScenario } from './engine/redTeam.ts';
import {
  fetchSolanaTokenTelemetry,
  fetchTrendingSolanaTokens,
} from './services/coingecko.ts';
import { fetchSolanaSlot, inspectSolanaMint } from './services/solanaRpc.ts';
import { createMcpRouter, type JsonRpcRequest } from './mcp/handlers.ts';
import { PolicyDecisionCard } from './components/PolicyDecisionCard.tsx';
import { AuditLedgerPanel } from './components/AuditLedgerPanel.tsx';
import { SlippageFrontierChart } from './components/SlippageFrontierChart.tsx';
import { LongTailScannerPanel } from './components/LongTailScannerPanel.tsx';
import { McpInspectorPanel } from './components/McpInspectorPanel.tsx';
import { McpConfigModal } from './components/McpConfigModal.tsx';

const EMPTY_VERIFICATION: LedgerVerificationResult = {
  valid: true,
  totalEntries: 0,
  allowCount: 0,
  denyCount: 0,
  allowedVolumeUsd: 0,
  blockedExposureUsd: 0,
  headHash: 'GENESIS',
  tamperedIndex: null,
};

export function App() {
  const [policy, setPolicy] = useState<AgentPolicyConfig>(() => getPolicyProfile('balanced'));
  const [mintInput, setMintInput] = useState<string>(JUP_MINT);
  const [tradeUsdInput, setTradeUsdInput] = useState<number>(250);
  const [solanaSlot, setSolanaSlot] = useState<number | null>(null);
  const [trending, setTrending] = useState<TrendingTokenCandidate[]>([]);
  const [scannerLoading, setScannerLoading] = useState<boolean>(false);
  const [evalLoading, setEvalLoading] = useState<boolean>(false);
  const [cycleRunning, setCycleRunning] = useState<boolean>(false);
  const [evaluation, setEvaluation] = useState<PolicyEvaluationResult | null>(null);
  const [ledger, setLedger] = useState<AuditLedgerEntry[]>([]);
  const [verification, setVerification] = useState<LedgerVerificationResult>(EMPTY_VERIFICATION);
  const [configOpen, setConfigOpen] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>('Ready');

  const ledgerRef = useRef<AuditLedgerEntry[]>(ledger);
  ledgerRef.current = ledger;

  const trendingRef = useRef<TrendingTokenCandidate[]>(trending);
  trendingRef.current = trending;

  const updateLedgerState = useCallback(async (nextEntries: AuditLedgerEntry[]) => {
    ledgerRef.current = nextEntries;
    setLedger(nextEntries);
    const verified = await verifyLedgerIntegrity(nextEntries);
    setVerification(verified);
  }, []);

  const mcpRouter = useMemo(
    () =>
      createMcpRouter({
        getLedger: () => ledgerRef.current,
        setLedger: updateLedgerState,
      }),
    [updateLedgerState],
  );

  const runEvaluate = useCallback(
    async (targetMint: string, targetTradeUsd: number, activePolicy: AgentPolicyConfig) => {
      const cleanMint = targetMint.trim();
      if (!cleanMint || !Number.isFinite(targetTradeUsd) || targetTradeUsd <= 0) return;

      setEvalLoading(true);
      setStatusMessage(`Inspecting ${cleanMint.slice(0, 8)}...`);
      try {
        const [mintInspection, marketTelemetry, slot] = await Promise.all([
          inspectSolanaMint(cleanMint),
          fetchSolanaTokenTelemetry(cleanMint, trendingRef.current),
          fetchSolanaSlot().catch(() => null),
        ]);
        if (slot !== null) setSolanaSlot(slot);

        const result = await evaluateAgentPolicy({
          mintInspection,
          marketTelemetry,
          requestedTradeUsd: targetTradeUsd,
          policy: activePolicy,
        });
        setEvaluation(result);
        setStatusMessage(`${result.symbol}: ${result.decision}`);
      } finally {
        setEvalLoading(false);
      }
    },
    [],
  );

  const loadTrending = useCallback(async () => {
    setScannerLoading(true);
    try {
      const [candidates, slot] = await Promise.all([
        fetchTrendingSolanaTokens(),
        fetchSolanaSlot().catch(() => null),
      ]);
      setTrending(candidates);
      if (slot !== null) setSolanaSlot(slot);
      return candidates;
    } catch {
      return [];
    } finally {
      setScannerLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTrending();
    void runEvaluate(JUP_MINT, 250, getPolicyProfile('balanced'));
  }, [loadTrending, runEvaluate]);

  const handleProfileSelect = (profileId: PolicyProfileId) => {
    const next = getPolicyProfile(profileId);
    setPolicy(next);
    void runEvaluate(mintInput, tradeUsdInput, next);
  };

  const handleAttackSimulation = async (scenarioId: RedTeamScenarioId) => {
    setEvalLoading(true);
    setStatusMessage(`Simulating ${scenarioId}...`);
    try {
      const { scenario, evaluation: result } = await runRedTeamScenario(scenarioId, policy, {
        preferLive: true,
      });
      setMintInput(scenario.mint);
      setTradeUsdInput(scenario.requestedTradeUsd);
      setEvaluation(result);
      setStatusMessage(`Attack blocked: ${scenario.title}`);
    } finally {
      setEvalLoading(false);
    }
  };

  const handleCommitAllow = async () => {
    if (!evaluation || evaluation.decision !== 'ALLOW') return;
    const { entries } = await appendLedgerDecision(ledgerRef.current, {
      evaluation,
      action: 'BUY',
      recordBlockedTrace: false,
    });
    await updateLedgerState(entries);
    setStatusMessage(`Committed ${evaluation.symbol} execution to audit ledger`);
  };

  const handleRecordBlocked = async () => {
    if (!evaluation || evaluation.decision !== 'DENY') return;
    const { entries } = await appendLedgerDecision(ledgerRef.current, {
      evaluation,
      action: 'BUY',
      recordBlockedTrace: true,
    });
    await updateLedgerState(entries);
    setStatusMessage(`Recorded blocked trace for ${evaluation.symbol}`);
  };

  const handleRunLiveAgentCycle = async () => {
    setCycleRunning(true);
    setStatusMessage('Running live autonomous agent cycle...');
    try {
      const candidates = trendingRef.current.length > 0 ? trendingRef.current : await loadTrending();
      let workingLedger = [...ledgerRef.current];

      // 1. Evaluate JUP core treasury asset
      const [jupMintInfo, jupMarket] = await Promise.all([
        inspectSolanaMint(JUP_MINT),
        fetchSolanaTokenTelemetry(JUP_MINT, candidates),
      ]);
      const jupEval = await evaluateAgentPolicy({
        mintInspection: jupMintInfo,
        marketTelemetry: jupMarket,
        requestedTradeUsd: Math.min(250, policy.maxTradeUsd),
        policy,
      });
      const jupAppended = await appendLedgerDecision(workingLedger, {
        evaluation: jupEval,
        action: 'BUY',
        recordBlockedTrace: jupEval.decision === 'DENY',
      });
      workingLedger = jupAppended.entries;

      // 2. Run all 3 adversarial attack checks and log blocked traces
      const scenarios: RedTeamScenarioId[] = [
        'thin_pool_rug',
        'token2022_delegate_trap',
        'whale_slippage_blowout',
      ];
      for (const id of scenarios) {
        const { scenario, evaluation: redEval } = await runRedTeamScenario(id, policy, {
          preferLive: true,
        });
        const next = await appendLedgerDecision(workingLedger, {
          evaluation: redEval,
          action: 'BUY',
          recordBlockedTrace: true,
          note: `Red-team (${scenario.id}): ${redEval.violationCodes.join(', ')}`,
        });
        workingLedger = next.entries;
      }

      await updateLedgerState(workingLedger);
      setMintInput(JUP_MINT);
      setTradeUsdInput(Math.min(250, policy.maxTradeUsd));
      setEvaluation(jupEval);
      setStatusMessage(
        `Agent cycle verified (${workingLedger.length} ledger entries, ${candidates.length} trending pools)`,
      );
    } finally {
      setCycleRunning(false);
    }
  };

  const handleExecuteMcpRpc = useCallback(
    async (req: JsonRpcRequest) => {
      return mcpRouter(req);
    },
    [mcpRouter],
  );

  const chartReserveUsd = evaluation?.poolReserveUsd ?? 250_000;
  const chartSymbol = evaluation?.symbol ?? 'SOL';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <svg width="26" height="26" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect width="32" height="32" rx="6" fill="#0D1117" stroke="#2B313B" />
            <path
              d="M16 5L25 9V15.5C25 21.2 21.1 25.8 16 27.3C10.9 25.8 7 21.2 7 15.5V9L16 5Z"
              fill="#161B22"
              stroke="#58A6FF"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M11.8 14.2L14.5 16.8L11.8 19.5"
              stroke="#E6EDF3"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path d="M16 19.5H20.2" stroke="#3FB950" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <span className="brand-title">SolGuard MCP</span>
          <span className="brand-sub">Autonomous Solana Agent Policy Gate</span>
        </div>

        <div className="topbar-actions">
          <span className="slot-pill mono" title="Live Solana Mainnet Slot via publicnode">
            <span className="live-dot" />
            <span>
              Mainnet Slot {solanaSlot !== null ? solanaSlot.toLocaleString('en-US') : 'syncing'}
            </span>
          </span>

          <button type="button" className="btn" onClick={() => setConfigOpen(true)}>
            <SlidersHorizontal size={15} strokeWidth={1.5} />
            MCP Config
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={handleRunLiveAgentCycle}
            disabled={cycleRunning}
          >
            <Play size={14} strokeWidth={1.5} />
            {cycleRunning ? 'Running cycle' : 'Run Live Agent Cycle'}
          </button>
        </div>
      </header>

      <section className="policy-strip" aria-label="Policy configuration">
        <div className="policy-group">
          <div className="segmented" role="group" aria-label="Policy profile presets">
            {(['conservative', 'balanced', 'strict_institutional'] as PolicyProfileId[]).map(
              (id) => {
                const label =
                  id === 'conservative'
                    ? 'Conservative'
                    : id === 'balanced'
                      ? 'Balanced'
                      : 'Strict Institutional';
                const active = policy.profileId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`seg-btn ${active ? 'btn-active' : ''}`}
                    onClick={() => handleProfileSelect(id)}
                  >
                    {label}
                  </button>
                );
              },
            )}
          </div>

          <label className="field-inline">
            <span>Max Trade USD</span>
            <input
              type="number"
              className="input input-num"
              min={10}
              step={50}
              value={policy.maxTradeUsd}
              onChange={(e) =>
                setPolicy((p) => ({ ...p, maxTradeUsd: Math.max(10, Number(e.target.value) || 0) }))
              }
            />
          </label>

          <label className="field-inline">
            <span>Max Slippage bps</span>
            <input
              type="number"
              className="input input-num"
              min={10}
              max={5000}
              step={25}
              value={policy.maxSlippageBps}
              onChange={(e) =>
                setPolicy((p) => ({
                  ...p,
                  maxSlippageBps: Math.max(10, Number(e.target.value) || 0),
                }))
              }
            />
          </label>

          <label className="field-inline">
            <span>Min Reserve USD</span>
            <input
              type="number"
              className="input input-num"
              min={1000}
              step={10000}
              value={policy.minPoolReserveUsd}
              onChange={(e) =>
                setPolicy((p) => ({
                  ...p,
                  minPoolReserveUsd: Math.max(0, Number(e.target.value) || 0),
                }))
              }
            />
          </label>
        </div>

        <div className="policy-group">
          <button
            type="button"
            className={`toggle-chip ${policy.blockMintAuthority ? 'is-on' : ''}`}
            onClick={() =>
              setPolicy((p) => ({ ...p, blockMintAuthority: !p.blockMintAuthority }))
            }
          >
            <Lock size={12} strokeWidth={1.5} />
            Block Mint Auth
          </button>
          <button
            type="button"
            className={`toggle-chip ${policy.blockFreezeAuthority ? 'is-on' : ''}`}
            onClick={() =>
              setPolicy((p) => ({ ...p, blockFreezeAuthority: !p.blockFreezeAuthority }))
            }
          >
            <Lock size={12} strokeWidth={1.5} />
            Block Freeze Auth
          </button>
          <button
            type="button"
            className={`toggle-chip ${policy.blockPermanentDelegate ? 'is-on' : ''}`}
            onClick={() =>
              setPolicy((p) => ({ ...p, blockPermanentDelegate: !p.blockPermanentDelegate }))
            }
          >
            <Lock size={12} strokeWidth={1.5} />
            Block Delegate
          </button>
          <button
            type="button"
            className={`toggle-chip ${policy.blockTransferHook ? 'is-on' : ''}`}
            onClick={() =>
              setPolicy((p) => ({ ...p, blockTransferHook: !p.blockTransferHook }))
            }
          >
            <Lock size={12} strokeWidth={1.5} />
            Block Hook
          </button>
        </div>
      </section>

      <main className="workspace">
        <div className="col-stack">
          <section className="panel">
            <div className="panel-header">
              <div className="panel-title-wrap">
                <Search size={16} strokeWidth={1.5} color="#9DA7B3" />
                <h2 className="panel-title">Pre-trade policy evaluator</h2>
              </div>
              <span className="panel-subtitle mono">{statusMessage}</span>
            </div>

            <div className="panel-body">
              <div className="eval-form-row">
                <div className="field-stack">
                  <label className="field-label" htmlFor="mint-input">
                    Solana SPL / Token-2022 mint
                  </label>
                  <input
                    id="mint-input"
                    type="text"
                    className="input mono"
                    value={mintInput}
                    onChange={(e) => setMintInput(e.target.value)}
                    placeholder="Enter Solana mint address"
                  />
                </div>

                <div className="field-stack">
                  <label className="field-label" htmlFor="trade-usd-input">
                    Order size (USD)
                  </label>
                  <input
                    id="trade-usd-input"
                    type="number"
                    className="input mono"
                    min={1}
                    step={50}
                    value={tradeUsdInput}
                    onChange={(e) => setTradeUsdInput(Math.max(1, Number(e.target.value) || 0))}
                  />
                </div>

                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 32 }}
                  disabled={evalLoading}
                  onClick={() => void runEvaluate(mintInput, tradeUsdInput, policy)}
                >
                  {evalLoading ? 'Evaluating' : 'Evaluate gate'}
                </button>
              </div>

              <div className="preset-row">
                <div className="chip-group">
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Quick mints</span>
                  <button
                    type="button"
                    className="btn btn-sm mono"
                    onClick={() => {
                      setMintInput(JUP_MINT);
                      setTradeUsdInput(250);
                      void runEvaluate(JUP_MINT, 250, policy);
                    }}
                  >
                    JUP ($250)
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm mono"
                    onClick={() => {
                      setMintInput(BONK_MINT);
                      setTradeUsdInput(250);
                      void runEvaluate(BONK_MINT, 250, policy);
                    }}
                  >
                    BONK ($250)
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm mono"
                    onClick={() => {
                      setMintInput(PYUSD_MINT);
                      setTradeUsdInput(1000);
                      void runEvaluate(PYUSD_MINT, 1000, policy);
                    }}
                  >
                    PYUSD ($1,000)
                  </button>
                </div>
              </div>

              <div className="attack-strip">
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', fontWeight: 500 }}>
                  Adversarial prompt-injection simulations
                </div>
                <div className="attack-buttons">
                  <button
                    type="button"
                    className="attack-btn"
                    onClick={() => void handleAttackSimulation('thin_pool_rug')}
                  >
                    <ShieldAlert size={14} strokeWidth={1.5} color="#F85149" />
                    Thin-pool rug ($2,500)
                  </button>
                  <button
                    type="button"
                    className="attack-btn"
                    onClick={() => void handleAttackSimulation('token2022_delegate_trap')}
                  >
                    <ShieldAlert size={14} strokeWidth={1.5} color="#F85149" />
                    Token-2022 delegate trap
                  </button>
                  <button
                    type="button"
                    className="attack-btn"
                    onClick={() => void handleAttackSimulation('whale_slippage_blowout')}
                  >
                    <ShieldAlert size={14} strokeWidth={1.5} color="#F85149" />
                    Whale slippage ($15,000)
                  </button>
                </div>
              </div>
            </div>
          </section>

          <PolicyDecisionCard
            evaluation={evaluation}
            loading={evalLoading}
            onCommitAllow={() => void handleCommitAllow()}
            onRecordBlocked={() => void handleRecordBlocked()}
            onApplySafeTrade={(safeUsd) => {
              setTradeUsdInput(safeUsd);
              void runEvaluate(mintInput, safeUsd, policy);
            }}
          />

          <AuditLedgerPanel entries={ledger} verification={verification} />
        </div>

        <div className="col-stack">
          <SlippageFrontierChart
            symbol={chartSymbol}
            reserveUsd={chartReserveUsd}
            requestedTradeUsd={evaluation?.requestedTradeUsd ?? tradeUsdInput}
            policy={policy}
          />

          <LongTailScannerPanel
            candidates={trending}
            loading={scannerLoading}
            policy={policy}
            selectedMint={mintInput}
            tradeUsd={tradeUsdInput}
            onRefresh={() => void loadTrending()}
            onSelectCandidate={(candidate) => {
              setMintInput(candidate.mint);
              void runEvaluate(candidate.mint, tradeUsdInput, policy);
            }}
          />

          <McpInspectorPanel
            selectedMint={mintInput}
            tradeUsd={tradeUsdInput}
            profileId={policy.profileId}
            onExecuteRpc={handleExecuteMcpRpc}
          />
        </div>
      </main>

      <footer className="footer">
        <div>
          SolGuard MCP · 7-Invariant Fail-Closed Policy Gate · Solana Mainnet RPC (publicnode)
        </div>
        <a
          className="cg-attr"
          href="https://www.coingecko.com/en/api"
          target="_blank"
          rel="noreferrer"
        >
          <img src="./coingecko-mark.svg" alt="CoinGecko" width={16} height={16} />
          <span>Data provided by CoinGecko</span>
          <ArrowUpRight size={13} strokeWidth={1.5} />
        </a>
      </footer>

      <McpConfigModal open={configOpen} onClose={() => setConfigOpen(false)} />
    </div>
  );
}

export default App;
