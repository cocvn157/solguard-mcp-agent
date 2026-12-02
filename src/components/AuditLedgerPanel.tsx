import { Lock, ShieldCheck, ShieldAlert } from 'lucide-react';
import type { AuditLedgerEntry, LedgerVerificationResult } from '../types/solguard.ts';

interface AuditLedgerPanelProps {
  entries: AuditLedgerEntry[];
  verification: LedgerVerificationResult;
}

export function AuditLedgerPanel({ entries, verification }: AuditLedgerPanelProps) {
  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-title-wrap">
          <Lock size={16} strokeWidth={1.5} color="#9DA7B3" />
          <h2 className="panel-title">Hash-chained audit ledger</h2>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={`badge mono ${verification.valid ? 'badge-allow' : 'badge-deny'}`}>
            {verification.valid ? (
              <ShieldCheck size={12} strokeWidth={1.5} />
            ) : (
              <ShieldAlert size={12} strokeWidth={1.5} />
            )}
            {verification.valid ? 'SHA-256 Chain Verified' : `Tampered #${verification.tamperedIndex}`}
          </span>
          <span className="badge badge-neutral mono">
            Blocked ${verification.blockedExposureUsd.toLocaleString('en-US')}
          </span>
        </div>
      </div>

      <div className="panel-body" style={{ paddingTop: 12 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: 8,
            marginBottom: 12,
            fontSize: 12,
            color: 'var(--ink-muted)',
          }}
        >
          <span className="mono">
            Entries {verification.totalEntries} ({verification.allowCount} ALLOW / {verification.denyCount} DENY)
          </span>
          <span className="mono">
            Head {verification.headHash === 'GENESIS' ? 'GENESIS' : `${verification.headHash.slice(0, 18)}...`}
          </span>
        </div>

        {entries.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
            No ledger commits yet. Run a live agent cycle or commit an evaluation above.
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Type</th>
                <th>Token</th>
                <th>Notional</th>
                <th>Prev / Entry SHA-256</th>
              </tr>
            </thead>
            <tbody>
              {[...entries].reverse().map((entry) => (
                <tr key={`${entry.index}-${entry.entryHash}`}>
                  <td className="mono" style={{ color: 'var(--ink-muted)' }}>
                    {entry.index}
                  </td>
                  <td>
                    <span
                      className={`badge mono ${
                        entry.decision === 'ALLOW' ? 'badge-allow' : 'badge-deny'
                      }`}
                    >
                      {entry.entryType}
                    </span>
                  </td>
                  <td>
                    <div style={{ fontWeight: 500 }}>{entry.symbol}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      {entry.violationCodes.length > 0 ? entry.violationCodes[0] : '7/7 checks passed'}
                    </div>
                  </td>
                  <td className="mono">${entry.requestedTradeUsd.toLocaleString('en-US')}</td>
                  <td className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    <div>prev: {entry.prevHash === 'GENESIS' ? 'GENESIS' : `${entry.prevHash.slice(0, 10)}...`}</div>
                    <div style={{ color: 'var(--ink-secondary)' }}>
                      hash: {entry.entryHash.slice(0, 14)}...
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
