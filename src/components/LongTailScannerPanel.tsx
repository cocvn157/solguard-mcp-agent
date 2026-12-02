import { RefreshCw, ArrowUpRight } from 'lucide-react';
import type { AgentPolicyConfig, TrendingTokenCandidate } from '../types/solguard.ts';
import { computeAmmImpactBps } from '../engine/policyGate.ts';

interface LongTailScannerPanelProps {
  candidates: TrendingTokenCandidate[];
  loading: boolean;
  policy: AgentPolicyConfig;
  selectedMint: string;
  tradeUsd: number;
  onRefresh: () => void;
  onSelectCandidate: (candidate: TrendingTokenCandidate) => void;
}

export function LongTailScannerPanel({
  candidates,
  loading,
  policy,
  selectedMint,
  tradeUsd,
  onRefresh,
  onSelectCandidate,
}: LongTailScannerPanelProps) {
  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-title-wrap">
          <h2 className="panel-title">Live CoinGecko long-tail scanner</h2>
          <span className="panel-subtitle mono">{candidates.length} pools</span>
        </div>
        <button type="button" className="btn btn-sm" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={13} strokeWidth={1.5} />
          {loading ? 'Scanning' : 'Refresh'}
        </button>
      </div>

      <div>
        {candidates.length === 0 ? (
          <div className="panel-body" style={{ color: 'var(--ink-secondary)' }}>
            {loading
              ? 'Loading live Solana trending pools from GeckoTerminal...'
              : 'No trending pools loaded yet.'}
          </div>
        ) : (
          candidates.slice(0, 7).map((item) => {
            const impactBps = computeAmmImpactBps(tradeUsd, item.reserveUsd);
            const quickAllow =
              item.reserveUsd >= policy.minPoolReserveUsd &&
              item.volume24hUsd >= policy.minVolume24hUsd &&
              tradeUsd <= policy.maxTradeUsd &&
              impactBps <= policy.maxSlippageBps;
            const isSelected = item.mint === selectedMint;

            return (
              <div
                key={item.mint}
                className="scanner-row"
                style={{
                  backgroundColor: isSelected ? 'var(--bg-well)' : undefined,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
                      {item.symbol}
                    </span>
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {item.dexName}
                    </span>
                  </div>
                  <div
                    className="mono"
                    style={{
                      fontSize: 11,
                      color: 'var(--ink-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.mint}
                  </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <div className="mono" style={{ fontSize: 12 }}>
                    ${Math.round(item.reserveUsd).toLocaleString('en-US')}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Reserve</div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <div className="mono" style={{ fontSize: 12 }}>
                    ${Math.round(item.volume24hUsd).toLocaleString('en-US')}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>24h vol</div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <span className={`badge mono ${quickAllow ? 'badge-allow' : 'badge-deny'}`}>
                    {quickAllow ? 'ALLOW' : 'DENY'}
                  </span>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onSelectCandidate(item)}
                  >
                    Evaluate
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div
        style={{
          padding: '10px 16px',
          borderTop: '1px solid var(--border-hairline)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          backgroundColor: 'var(--bg-well)',
        }}
      >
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
        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
          Pre-screened at ${tradeUsd.toLocaleString('en-US')}
        </span>
      </div>
    </section>
  );
}
