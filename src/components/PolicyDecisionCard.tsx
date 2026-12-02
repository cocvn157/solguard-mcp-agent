import { CheckCircle2, ShieldAlert, ShieldCheck, AlertTriangle, FileCheck2 } from 'lucide-react';
import type { PolicyEvaluationResult } from '../types/solguard.ts';

interface PolicyDecisionCardProps {
  evaluation: PolicyEvaluationResult | null;
  loading: boolean;
  onCommitAllow: () => void;
  onRecordBlocked: () => void;
  onApplySafeTrade: (safeUsd: number) => void;
}

export function PolicyDecisionCard({
  evaluation,
  loading,
  onCommitAllow,
  onRecordBlocked,
  onApplySafeTrade,
}: PolicyDecisionCardProps) {
  if (!evaluation) {
    return (
      <section className="panel">
        <div className="panel-header">
          <div className="panel-title-wrap">
            <ShieldCheck size={16} strokeWidth={1.5} color="#9DA7B3" />
            <h2 className="panel-title">SolGuard Independent Policy Decision</h2>
          </div>
          <span className="panel-subtitle">Awaiting evaluation</span>
        </div>
        <div className="panel-body" style={{ color: 'var(--ink-secondary)' }}>
          {loading
            ? 'Inspecting Solana RPC mint state and CoinGecko DEX pool reserves...'
            : 'Select a token or run an adversarial attack simulation to inspect all 7 policy invariants.'}
        </div>
      </section>
    );
  }

  const isAllow = evaluation.decision === 'ALLOW';

  return (
    <section className="panel">
      <div className="decision-banner">
        <div className="panel-title-wrap">
          {isAllow ? (
            <ShieldCheck size={18} strokeWidth={1.5} color="#3FB950" />
          ) : (
            <ShieldAlert size={18} strokeWidth={1.5} color="#F85149" />
          )}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 className="panel-title">{evaluation.attribution}</h2>
              <span className={`badge ${isAllow ? 'badge-allow' : 'badge-deny'} mono`}>
                {evaluation.decision}
              </span>
              <span className="badge badge-neutral mono">{evaluation.programStandard}</span>
            </div>
            <div className="panel-subtitle mono" style={{ marginTop: 2 }}>
              {evaluation.symbol} · {evaluation.mint} · hash {evaluation.policyDecisionHash.slice(0, 16)}...
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {isAllow ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={onCommitAllow}>
              <FileCheck2 size={14} strokeWidth={1.5} />
              Commit to audit ledger
            </button>
          ) : (
            <button type="button" className="btn btn-sm" onClick={onRecordBlocked}>
              <ShieldAlert size={14} strokeWidth={1.5} />
              Log blocked trace
            </button>
          )}
        </div>
      </div>

      <div className="panel-body">
        <div className="decision-metrics">
          <div className="metric-well">
            <div className="metric-label">Requested size</div>
            <div className="metric-value mono">
              ${evaluation.requestedTradeUsd.toLocaleString('en-US')}
            </div>
          </div>
          <div className="metric-well">
            <div className="metric-label">AMM impact / RT</div>
            <div className="metric-value mono">
              {evaluation.estimatedImpactBps} / {evaluation.estimatedRoundTripBps} bps
            </div>
          </div>
          <div className="metric-well">
            <div className="metric-label">Pool reserve</div>
            <div className="metric-value mono">
              ${Math.round(evaluation.poolReserveUsd).toLocaleString('en-US')}
            </div>
          </div>
          <div className="metric-well">
            <div className="metric-label">Max safe trade</div>
            <div
              className="metric-value mono"
              style={{ color: evaluation.maxSafeTradeUsd > 0 ? 'var(--allow)' : 'var(--deny)' }}
            >
              ${evaluation.maxSafeTradeUsd.toLocaleString('en-US')}
            </div>
          </div>
        </div>

        {evaluation.violationCodes.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {evaluation.violationCodes.map((code) => (
              <span key={code} className="badge badge-deny mono">
                {code}
              </span>
            ))}
          </div>
        )}

        <table className="data-table">
          <thead>
            <tr>
              <th>Invariant</th>
              <th>Status</th>
              <th>Observed</th>
              <th>Policy limit</th>
            </tr>
          </thead>
          <tbody>
            {evaluation.checks.map((check) => (
              <tr key={check.id}>
                <td>
                  <div style={{ fontWeight: 500, color: 'var(--ink-primary)' }}>
                    {check.id}. {check.label}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                    {check.detail}
                  </div>
                </td>
                <td>
                  <span
                    className={`badge mono ${
                      check.status === 'PASS'
                        ? 'badge-allow'
                        : check.status === 'WARN'
                          ? 'badge-warn'
                          : 'badge-deny'
                    }`}
                  >
                    {check.status === 'PASS' ? (
                      <CheckCircle2 size={12} strokeWidth={1.5} />
                    ) : check.status === 'WARN' ? (
                      <AlertTriangle size={12} strokeWidth={1.5} />
                    ) : (
                      <ShieldAlert size={12} strokeWidth={1.5} />
                    )}
                    {check.status}
                  </span>
                </td>
                <td className="mono" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {check.actual}
                </td>
                <td className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {check.threshold}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="remediation-box">
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-primary)' }}>
              Quantitative remediation
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 2 }}>
              {evaluation.remediationHint}
            </div>
          </div>
          {!isAllow && evaluation.maxSafeTradeUsd > 0 && evaluation.poolReserveUsd > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onApplySafeTrade(evaluation.maxSafeTradeUsd)}
            >
              Resize to ${evaluation.maxSafeTradeUsd.toLocaleString('en-US')}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
