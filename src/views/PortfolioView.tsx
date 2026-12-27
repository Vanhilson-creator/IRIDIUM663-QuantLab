import React, { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { Panel, SignedValue, SmallSampleBanner } from '../components/terminal';
import { analyzePortfolio, PortfolioAllocation } from '../core/portfolioEngine';
import { computeInverseVolWeights } from '../core/quantDiagnostics';
import { BacktestRunArtifacts, BacktestRunSummary } from '../types/quant';
import { formatCurrency, formatPct } from '../core/math';
import { PortfolioChartsAndRisk } from './portfolio/PortfolioChartsAndRisk';
import { PortfolioSummaryStrips } from './portfolio/PortfolioSummaryStrips';

export interface PortfolioViewProps {
  envMode?: 'futures' | 'cfd';
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({ envMode = 'futures' }) => {
  const { meta, getArtifacts } = useWorkspace();

  const isCfdRun = (r: BacktestRunSummary) => {
    if (r.spreadSource !== undefined) return true;
    const inst = meta.instruments.find((i) => i.id === r.instrumentId);
    return inst?.assetClass === 'cfd';
  };

  const visibleRuns = useMemo(
    () => (envMode === 'cfd' ? meta.runs.filter(isCfdRun) : meta.runs),
    [envMode, meta.runs, meta.instruments]
  );

  const [allocatedCapital, setAllocatedCapital] = useState(envMode === 'cfd' ? 25_000 : 150_000);
  const [volTargetPct, setVolTargetPct] = useState<number>(0);
  const [weights, setWeights] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    visibleRuns.slice(0, 3).forEach((r) => {
      init[r.id] = 1;
    });
    return init;
  });
  const [loadedRuns, setLoadedRuns] = useState<
    Array<{ summary: BacktestRunSummary; artifacts: BacktestRunArtifacts }>
  >([]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const list: Array<{ summary: BacktestRunSummary; artifacts: BacktestRunArtifacts }> = [];
      for (const r of visibleRuns) {
        const a = await getArtifacts(r.id);
        if (a) list.push({ summary: r, artifacts: a });
      }
      if (mounted) setLoadedRuns(list);
    })();
    return () => {
      mounted = false;
    };
  }, [visibleRuns, getArtifacts]);

  const allocations: PortfolioAllocation[] = useMemo(
    () => Object.entries(weights).map(([runId, weight]) => ({ runId, weight })),
    [weights]
  );

  const analysis = useMemo(
    () => analyzePortfolio(loadedRuns, allocations, allocatedCapital),
    [loadedRuns, allocations, allocatedCapital]
  );

  const cfdDragStats = useMemo(() => {
    let totalSwap = 0;
    let totalComm = 0;
    let hasCfd = false;
    let estMargin = 0;
    for (const { summary, artifacts } of loadedRuns) {
      const w = weights[summary.id] ?? 0;
      if (w <= 0) continue;
      const inst = meta.instruments.find((i) => i.id === summary.instrumentId);
      const isCfd = isCfdRun(summary);
      if (isCfd) hasCfd = true;
      for (const t of artifacts.trades) {
        totalComm += (t.commission + t.exchangeFee) * w;
        totalSwap += (t.swap ?? 0) * w;
      }
      if (isCfd) {
        const lev = inst?.leverage && inst.leverage > 0 ? inst.leverage : 0;
        const cSize = inst?.contractSize && inst.contractSize > 0 ? inst.contractSize : 0;
        if (lev > 0 && cSize > 0 && artifacts.trades.length > 0) {
          const avgPx =
            artifacts.trades.reduce((a, t) => a + t.entryPrice, 0) / artifacts.trades.length;
          const avgQty =
            artifacts.trades.reduce((a, t) => a + t.quantity, 0) / artifacts.trades.length;
          estMargin += (avgPx * avgQty * w * cSize) / lev;
        }
      } else {
        const avgQty =
          artifacts.trades.length > 0
            ? artifacts.trades.reduce((a, t) => a + t.quantity, 0) / artifacts.trades.length
            : 0;
        estMargin += avgQty * w * 1650;
      }
    }
    return { totalSwap, totalComm, hasCfd, estMargin };
  }, [loadedRuns, weights, meta.instruments]);

  const chartData = useMemo(() => {
    const ec = analysis?.equityCurve || [];
    const stride = Math.max(1, Math.floor(ec.length / 220));
    return ec
      .filter((_, idx) => idx % stride === 0 || idx === ec.length - 1)
      .map((p) => ({
        day: p.timestampUtc.slice(5, 10),
        equity: p.equity,
        drawdownPct: -p.drawdownPct,
        gross: p.grossContracts,
        net: p.netContracts,
      }));
  }, [analysis]);

  const applyRiskParity = () => {
    const targetSum = Math.max(1, loadedRuns.length);
    setWeights(computeInverseVolWeights(loadedRuns, targetSum));
  };

  const applyHalfKelly = () => {
    const raw: Array<[string, number]> = loadedRuns.map((r) => {
      const m = r.summary.metrics;
      const p = m.winRatePct / 100;
      const b = m.payoffRatio && Number.isFinite(m.payoffRatio) ? m.payoffRatio : 1;
      const halfKelly = Math.max(0, 0.5 * (p - (1 - p) / Math.max(0.05, b)));
      return [r.summary.id, halfKelly];
    });
    const total = raw.reduce((a, [, v]) => a + v, 0);
    const next: Record<string, number> = {};
    if (total > 0) {
      const scale = Math.max(1, loadedRuns.length) / total;
      for (const [id, v] of raw) {
        next[id] = Number(Math.min(3, v * scale).toFixed(2));
      }
    } else {
      loadedRuns.forEach((r) => {
        next[r.summary.id] = 0.5;
      });
    }
    setWeights(next);
  };

  const applyEqual = () => {
    const eq: Record<string, number> = {};
    loadedRuns.forEach((r) => {
      eq[r.summary.id] = 1;
    });
    setWeights(eq);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--t-panel)] border border-[var(--t-border)] px-2.5 py-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-num text-[11px] font-bold text-[var(--t-accent)]">[PORT]</span>
            <h1 className="text-[12.5px] font-bold uppercase tracking-[0.04em] text-[var(--t-text)]">
              {envMode === 'cfd'
                ? 'CFD Portfolio Aggregation & Risk Exposure'
                : 'Portfolio Aggregation & Risk Exposure'}
            </h1>
          </div>
          <p className="text-[10.5px] text-[var(--t-muted)]">
            {envMode === 'cfd'
              ? 'Combine CFD strategy runs on aligned UTC timestamps with leverage margin usage, swap/commission drag, and stress tests.'
              : 'Combine completed strategy ledgers on aligned UTC timestamps with correlation, concurrent contracts, and stress tests.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={loadedRuns.length === 0}
            onClick={applyRiskParity}
            className="term-btn-secondary"
            title="Balance weights inversely proportional to daily volatility (Risk Parity)"
          >
            Auto: 1/Vol
          </button>
          <button
            type="button"
            disabled={loadedRuns.length === 0}
            onClick={applyHalfKelly}
            className="term-btn-secondary"
            title="Allocate weights using clamped Half-Kelly sizing"
          >
            Auto: Half-Kelly
          </button>
          <button
            type="button"
            disabled={loadedRuns.length === 0}
            onClick={applyEqual}
            className="term-btn-secondary"
          >
            Equal (1.0×)
          </button>
          <select
            value={volTargetPct}
            onChange={(e) => setVolTargetPct(Number(e.target.value))}
            className="term-input"
            title="Annualised Portfolio Volatility Target"
          >
            <option value={0}>Vol Target: OFF</option>
            <option value={8}>Vol Target: 8% ann</option>
            <option value={12}>Vol Target: 12% ann</option>
            <option value={16}>Vol Target: 16% ann</option>
            <option value={20}>Vol Target: 20% ann</option>
          </select>
          <label className="text-[10px] uppercase text-[var(--t-muted)]">Cap ($)</label>
          <input
            type="number"
            step={10_000}
            value={allocatedCapital}
            onChange={(e) => setAllocatedCapital(Math.max(10_000, Number(e.target.value)))}
            className="term-input w-24"
          />
        </div>
      </div>

      <Panel
        code="WGTS"
        title="Constituent Strategy Weights (Multiplier on Run Size; 0 = excluded)"
        bodyClassName="p-0"
      >
        <div className="overflow-x-auto">
          <table className="term-table font-num">
            <thead>
              <tr>
                <th>Run ID</th>
                <th>Type</th>
                <th>Strategy · Symbol</th>
                <th>Spread / Cost</th>
                <th className="text-right">Standalone Net</th>
                <th className="text-right">Standalone DD %</th>
                <th className="text-right">Weight (×)</th>
                <th className="text-right">Weighted Contribution</th>
              </tr>
            </thead>
            <tbody>
              {visibleRuns.map((r) => {
                const w = weights[r.id] ?? 0;
                const cfd = isCfdRun(r);
                return (
                  <tr key={r.id}>
                    <td className="text-[var(--t-accent)] font-bold">{r.id}</td>
                    <td>
                      <span
                        className="px-1.5 py-0.5 text-[9.5px] font-bold border"
                        style={{
                          borderColor: cfd ? 'var(--t-cyan)' : 'var(--t-accent)',
                          color: cfd ? 'var(--t-cyan)' : 'var(--t-accent)',
                        }}
                      >
                        {cfd ? 'CFD' : 'FUT'}
                      </span>
                    </td>
                    <td className="text-[var(--t-text)]">
                      {r.strategyName} · <span className="text-[var(--t-muted)]">{r.symbol}</span>
                    </td>
                    <td className="text-[10px] text-[var(--t-muted)]">
                      {cfd ? `${r.spreadSource || 'bar'} ×${r.spreadMultiplier ?? 1}` : 'fut fees'}
                    </td>
                    <td className="text-right">
                      <SignedValue
                        value={r.metrics.netPnl}
                        format={(abs) => formatCurrency(abs, false)}
                      />
                    </td>
                    <td className="text-right" style={{ color: 'var(--t-loss)' }}>
                      {formatPct(r.metrics.maxDrawdownPct, 2)}
                    </td>
                    <td className="text-right">
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={w}
                        onChange={(e) =>
                          setWeights({ ...weights, [r.id]: Math.max(0, Number(e.target.value)) })
                        }
                        className="term-input w-20 text-right py-0.5"
                      />
                    </td>
                    <td className="text-right font-bold">
                      <SignedValue
                        value={r.metrics.netPnl * w}
                        format={(abs) => formatCurrency(abs, false)}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visibleRuns.length === 0 && (
            <div className="p-4">
              <SmallSampleBanner
                count={0}
                insufficient
                reason={
                  envMode === 'cfd'
                    ? 'No CFD backtest runs available yet. Run strategies in F4 BTST first.'
                    : 'No backtest runs available yet. Run strategies in F5 BACKTEST first.'
                }
              />
            </div>
          )}
        </div>
      </Panel>

      {analysis && (
        <>
          <PortfolioSummaryStrips
            analysis={analysis}
            visibleRuns={visibleRuns}
            weights={weights}
            setWeights={setWeights}
            volTargetPct={volTargetPct}
            setVolTargetPct={setVolTargetPct}
            allocatedCapital={allocatedCapital}
            cfdDragStats={cfdDragStats}
          />
          <PortfolioChartsAndRisk analysis={analysis} chartData={chartData} />
        </>
      )}
    </div>
  );
};
