import type { AgentPolicyConfig } from '../types/solguard.ts';
import { computeAmmImpactBps, computeMaxSafeTradeUsd } from '../engine/policyGate.ts';

interface SlippageFrontierChartProps {
  symbol: string;
  reserveUsd: number;
  requestedTradeUsd: number;
  policy: AgentPolicyConfig;
}

const TRADE_GRID = [100, 500, 1000, 2500, 5000, 10000, 15000];
const MAX_X_USD = 15000;

export function SlippageFrontierChart({
  symbol,
  reserveUsd,
  requestedTradeUsd,
  policy,
}: SlippageFrontierChartProps) {
  const width = 520;
  const height = 220;
  const padLeft = 48;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 34;

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const samplePoints = [100, 250, 500, 1000, 1500, 2500, 4000, 6000, 8000, 10000, 12500, 15000];
  const maxImpactSeen = Math.max(
    policy.maxSlippageBps * 2.2,
    computeAmmImpactBps(MAX_X_USD, reserveUsd),
    computeAmmImpactBps(Math.min(MAX_X_USD, requestedTradeUsd), reserveUsd),
    300,
  );
  const yMaxBps = Math.min(10000, Math.ceil(maxImpactSeen / 100) * 100);

  const toX = (usd: number) => {
    const clamped = Math.max(0, Math.min(MAX_X_USD, usd));
    return padLeft + (clamped / MAX_X_USD) * plotW;
  };

  const toY = (bps: number) => {
    const clamped = Math.max(0, Math.min(yMaxBps, bps));
    return padTop + plotH - (clamped / yMaxBps) * plotH;
  };

  const curvePts = samplePoints.map((usd) => {
    const bps = computeAmmImpactBps(usd, reserveUsd);
    return { usd, bps, x: toX(usd), y: toY(bps) };
  });

  const polylineD = curvePts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaD = `${polylineD} L ${toX(MAX_X_USD).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${toX(100).toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

  const ceilingY = toY(policy.maxSlippageBps);
  const capX = toX(policy.maxTradeUsd);
  const safeTradeUsd = computeMaxSafeTradeUsd(reserveUsd, policy);
  const safeX = toX(safeTradeUsd);
  const safeY = toY(computeAmmImpactBps(safeTradeUsd, reserveUsd));

  const reqClamped = Math.min(MAX_X_USD, Math.max(100, requestedTradeUsd));
  const reqBps = computeAmmImpactBps(requestedTradeUsd, reserveUsd);
  const reqX = toX(reqClamped);
  const reqY = toY(reqBps);
  const reqExceeds = reqBps > policy.maxSlippageBps || requestedTradeUsd > policy.maxTradeUsd;

  const yTicks = [0, Math.round(yMaxBps * 0.33), Math.round(yMaxBps * 0.66), yMaxBps];
  const xTicks = [100, 5000, 10000, 15000];

  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-title-wrap">
          <h2 className="panel-title">AMM slippage and safety frontier</h2>
          <span className="panel-subtitle mono">{symbol}</span>
        </div>
        <span className="panel-subtitle mono">
          Safe cap ${safeTradeUsd.toLocaleString('en-US')}
        </span>
      </div>

      <div className="panel-body">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: '100%', height: 'auto', display: 'block' }}
          role="img"
          aria-label="Constant-product AMM slippage curve against policy ceiling"
        >
          <defs>
            <linearGradient id="slipArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#58A6FF" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#58A6FF" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal grid lines */}
          {yTicks.map((tick) => {
            const y = toY(tick);
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#2B313B"
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="#6E7681"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Vertical grid markers */}
          {TRADE_GRID.map((usd) => (
            <line
              key={usd}
              x1={toX(usd)}
              y1={padTop}
              x2={toX(usd)}
              y2={padTop + plotH}
              stroke="#1C2128"
              strokeWidth="1"
            />
          ))}

          {/* X-axis tick labels */}
          {xTicks.map((usd) => (
            <text
              key={usd}
              x={toX(usd)}
              y={height - 10}
              textAnchor="middle"
              fill="#6E7681"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              ${usd >= 1000 ? `${usd / 1000}k` : usd}
            </text>
          ))}

          {/* Area and AMM curve */}
          <path d={areaD} fill="url(#slipArea)" />
          <path d={polylineD} fill="none" stroke="#58A6FF" strokeWidth="2" strokeLinejoin="round" />

          {/* Policy maxTradeUsd vertical boundary */}
          {policy.maxTradeUsd <= MAX_X_USD && (
            <g>
              <line
                x1={capX}
                y1={padTop}
                x2={capX}
                y2={padTop + plotH}
                stroke="#D29922"
                strokeWidth="1.25"
                strokeDasharray="4 3"
              />
              <text
                x={Math.min(width - padRight - 4, capX + 5)}
                y={padTop + 12}
                fill="#D29922"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                Cap ${policy.maxTradeUsd}
              </text>
            </g>
          )}

          {/* Policy maxSlippageBps horizontal ceiling */}
          <line
            x1={padLeft}
            y1={ceilingY}
            x2={width - padRight}
            y2={ceilingY}
            stroke="#F85149"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />
          <text
            x={width - padRight - 4}
            y={Math.max(padTop + 10, ceilingY - 5)}
            textAnchor="end"
            fill="#F85149"
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            Ceiling {policy.maxSlippageBps} bps
          </text>

          {/* Max Safe Trade marker */}
          {safeTradeUsd > 0 && (
            <g>
              <circle cx={safeX} cy={safeY} r="4.5" fill="#3FB950" stroke="#0D1117" strokeWidth="1.5" />
            </g>
          )}

          {/* Requested trade marker */}
          <circle
            cx={reqX}
            cy={reqY}
            r="5.5"
            fill={reqExceeds ? '#F85149' : '#3FB950'}
            stroke="#E6EDF3"
            strokeWidth="1.5"
          />
        </svg>

        <div
          style={{
            marginTop: 8,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            fontSize: 12,
            color: 'var(--ink-secondary)',
          }}
        >
          <span>
            Pool reserve{' '}
            <strong className="mono" style={{ color: 'var(--ink-primary)' }}>
              ${Math.round(reserveUsd).toLocaleString('en-US')}
            </strong>
          </span>
          <span>
            Requested{' '}
            <strong
              className="mono"
              style={{ color: reqExceeds ? 'var(--deny)' : 'var(--allow)' }}
            >
              ${requestedTradeUsd.toLocaleString('en-US')} ({reqBps} bps)
            </strong>
          </span>
          <span>
            Max safe order{' '}
            <strong className="mono" style={{ color: 'var(--allow)' }}>
              ${safeTradeUsd.toLocaleString('en-US')}
            </strong>
          </span>
        </div>
      </div>
    </section>
  );
}
