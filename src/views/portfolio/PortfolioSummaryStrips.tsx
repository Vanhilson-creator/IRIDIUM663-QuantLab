import React from 'react';
import { MetricRow, Panel } from '../../components/terminal';
import { PortfolioAnalysis } from '../../core/portfolioEngine';
import { computeVarCvar, extractDailyReturnsFromEquity } from '../../core/quantDiagnostics';
import { BacktestRunSummary } from '../../types/quant';
import { formatCurrency, formatNumber } from '../../core/math';

interface PortfolioSummaryStripsProps {
  analysis: PortfolioAnalysis;
  visibleRuns: BacktestRunSummary[];
  weights: Record<string, number>;
  setWeights: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  volTargetPct: number;
  setVolTargetPct: (n: number) => void;
  allocatedCapital: number;
  cfdDragStats: {
    totalSwap: number;
    totalComm: number;
    hasCfd: boolean;
    estMargin: number;
  };
}

export const PortfolioSummaryStrips: React.FC<PortfolioSummaryStripsProps> = ({
  analysis,
  visibleRuns,
  weights,
  setWeights,
  volTargetPct,
  setVolTargetPct,
  allocatedCapital,
  cfdDragStats,
}) => {
  const portRets = extractDailyReturnsFromEquity(
    analysis.equityCurve.map((p) => ({
      runId: 'PORT',
      timestampUtc: p.timestampUtc,
      timeSec: 0,
      cash: p.equity,
      realisedPnl: 0,
      unrealisedPnl: 0,
      equity: p.equity,
      drawdownAbs: 0,
      drawdownPct: p.drawdownPct,
      positionQty: p.netContracts,
    }))
  );
  const tailRisk = computeVarCvar(portRets, 0.95);
  const dailyMean =
    portRets.length > 0 ? portRets.reduce((a, b) => a + b, 0) / portRets.length : 0;
  const dailyVar =
    portRets.length > 1
      ? portRets.reduce((a, r) => a + (r - dailyMean) ** 2, 0) / (portRets.length - 1)
      : 0;
  const annVolPct = Math.sqrt(Math.max(0, dailyVar)) * Math.sqrt(252) * 100;
  const volScale =
    volTargetPct > 0 && annVolPct > 0.1
      ? Math.min(3.5, Math.max(0.2, volTargetPct / annVolPct))
      : 1;
  const estMarginUtilPct =
    allocatedCapital > 0 ? (cfdDragStats.estMargin / allocatedCapital) * 100 : 0;
  const undiversifiedDdAbs = visibleRuns.reduce(
    (acc, r) => acc + (weights[r.id] ?? 0) * r.metrics.maxDrawdownAbs,
    0
  );
  const corr1DdPct = allocatedCapital > 0 ? (undiversifiedDdAbs / allocatedCapital) * 100 : 0;
  const divBenefitPct =
    undiversifiedDdAbs > 0 ? (1 - analysis.maxDrawdownAbs / undiversifiedDdAbs) * 100 : 0;

  return (
    <>
      <Panel
        code="ALLOC"
        title="Vol-Targeting, Margin Utilization & Diversification Shield"
        bodyClassName="p-0"
        headerRight={
          volTargetPct > 0 ? (
            <button
              type="button"
              onClick={() => {
                const scaled: Record<string, number> = {};
                Object.entries(weights).forEach(([id, w]) => {
                  scaled[id] = Number((w * volScale).toFixed(2));
                });
                setWeights(scaled);
                setVolTargetPct(0);
              }}
              className="text-[10px] font-bold text-[var(--t-accent)] hover:underline cursor-pointer"
            >
              APPLY {volScale.toFixed(2)}× VOL-TARGET SCALE &lt;GO&gt;
            </button>
          ) : null
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-5 divide-x divide-[var(--t-rule)]">
          <div className="px-2">
            <MetricRow label="Realised Ann Vol" value={`${annVolPct.toFixed(2)}%`} borderBottom={false} />
          </div>
          <div className="px-2">
            <MetricRow
              label="Vol-Target Lev"
              value={volTargetPct > 0 ? `${volScale.toFixed(2)}× (${volTargetPct}%)` : '1.00× (OFF)'}
              highlight="accent"
              borderBottom={false}
            />
          </div>
          <div className="px-2">
            <MetricRow
              label="Est. Margin Util"
              value={`${estMarginUtilPct.toFixed(1)}%`}
              highlight={estMarginUtilPct > 65 ? 'warn' : 'default'}
              borderBottom={false}
            />
          </div>
          <div className="px-2">
            <MetricRow
              label="Corr→1 Stress DD"
              signedValue={-corr1DdPct}
              signedFormat={(abs) => `${abs.toFixed(2)}%`}
              borderBottom={false}
            />
          </div>
          <div className="px-2">
            <MetricRow
              label="Div. Benefit"
              value={divBenefitPct > 0 ? `-${divBenefitPct.toFixed(1)}% DD` : '0.0%'}
              highlight={divBenefitPct >= 15 ? 'cyan' : 'default'}
              borderBottom={false}
            />
          </div>
        </div>
      </Panel>

      <Panel code="SUM" title="Portfolio Summary Metrics" bodyClassName="p-0">
        <div className="grid grid-cols-2 md:grid-cols-6 divide-x divide-[var(--t-rule)]">
          <div className="px-2">
            <MetricRow
              label="Net P&L"
              signedValue={analysis.netPnl}
              signedFormat={(abs) => formatCurrency(abs, false)}
              borderBottom={false}
            />
          </div>
          <div className="px-2">
            <MetricRow label="Combined Sharpe" value={formatNumber(analysis.sharpeRatio)} borderBottom={false} />
          </div>
          <div className="px-2">
            <MetricRow
              label="Max DD"
              signedValue={-analysis.maxDrawdownPct}
              signedFormat={(abs) => `${abs.toFixed(2)}%`}
              borderBottom={false}
            />
          </div>
          <div className="px-2">
            <MetricRow
              label="VaR 95% (1D)"
              signedValue={-tailRisk.varPct}
              signedFormat={(abs) => `${abs.toFixed(2)}%`}
              borderBottom={false}
            />
          </div>
          <div className="px-2">
            <MetricRow
              label={cfdDragStats.hasCfd ? 'Comm + Swap' : 'CVaR 95% (ES)'}
              signedValue={
                cfdDragStats.hasCfd
                  ? -cfdDragStats.totalComm + cfdDragStats.totalSwap
                  : -tailRisk.cvarPct
              }
              signedFormat={(abs) =>
                cfdDragStats.hasCfd ? formatCurrency(abs, false) : `${abs.toFixed(2)}%`
              }
              borderBottom={false}
            />
          </div>
          <div className="px-2">
            <MetricRow
              label="Peak Concurrent"
              value={String(analysis.peakConcurrentPositions)}
              sublabel={`${analysis.avgGrossExposureContracts.toFixed(cfdDragStats.hasCfd ? 2 : 1)} ${cfdDragStats.hasCfd ? 'lots' : 'ct'}`}
              borderBottom={false}
            />
          </div>
        </div>
      </Panel>
    </>
  );
};
