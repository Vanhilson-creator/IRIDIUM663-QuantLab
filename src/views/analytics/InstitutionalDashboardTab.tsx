import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  MetricRow,
  Panel,
  ProvenanceFooter,
  SmallSampleBanner,
} from '../../components/terminal';
import {
  computeDrawdownAnalysis,
  computeRollingTradeMetrics,
  computeTimeBreakdowns,
  computeTradeQuality,
  computeTradeReturnMetrics,
  type AnalyticsTimezone,
} from '../../core/analytics';
import { formatCurrency } from '../../core/math';
import type { BacktestRunArtifacts, BacktestRunSummary } from '../../types/quant';
import { ANALYTICS_INFO } from './analyticsDocs';
import { exportCsv } from './analyticsCsv';
import { InstitutionalEquityPanel } from './InstitutionalEquityPanel';
import { InstitutionalHeatmaps } from './InstitutionalHeatmaps';
import { InstitutionalDistributions } from './InstitutionalDistributions';
import { InstitutionalRollingAndTables } from './InstitutionalRollingAndTables';

interface InstitutionalDashboardTabProps {
  run: BacktestRunSummary;
  artifacts: BacktestRunArtifacts | null;
  isCfd: boolean;
  showBenchmark: boolean;
  onToggleBenchmark: (v: boolean) => void;
}

const fmtRatio = (v: number | null, d = 2) =>
  v === null || !Number.isFinite(v) ? '—' : v.toFixed(d);
const fmtPctDec = (v: number | null, d = 2) =>
  v === null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(d)}%`;
const fmtUsd = (v: number | null) =>
  v === null || !Number.isFinite(v) ? '—' : formatCurrency(v);

export const InstitutionalDashboardTab: React.FC<InstitutionalDashboardTabProps> = ({
  run,
  artifacts,
  isCfd,
  showBenchmark,
  onToggleBenchmark,
}) => {
  // Explicit user-controlled inputs: NO silent default for accountSize (CAGR) or CFD periodsPerYear
  const [accountSizeInput, setAccountSizeInput] = useState<string>('');
  const [periodsInput, setPeriodsInput] = useState<string>(isCfd ? '' : '252');
  const [timezone, setTimezone] = useState<AnalyticsTimezone>('UTC');
  const [rollingWindow, setRollingWindow] = useState<number>(20);

  const accountSize = useMemo(() => {
    const n = Number(accountSizeInput);
    return accountSizeInput.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
  }, [accountSizeInput]);

  const periodsPerYear = useMemo(() => {
    const n = Number(periodsInput);
    return periodsInput.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
  }, [periodsInput]);

  const trades = artifacts?.trades || [];
  const equityCurve = artifacts?.equityCurve || [];

  const metrics = useMemo(
    () =>
      computeTradeReturnMetrics(trades, equityCurve, {
        assetClass: isCfd ? 'cfd' : 'futures',
        accountSize,
        periodsPerYear,
        riskFreeRatePerPeriod: 0,
        sortinoTargetPerPeriod: 0,
      }),
    [trades, equityCurve, isCfd, accountSize, periodsPerYear]
  );

  const drawdown = useMemo(() => computeDrawdownAnalysis(equityCurve), [equityCurve]);
  const quality = useMemo(() => computeTradeQuality(trades, 10), [trades]);
  const timeBreakdowns = useMemo(
    () => computeTimeBreakdowns(trades, timezone, accountSize),
    [trades, timezone, accountSize]
  );
  const rolling = useMemo(
    () => computeRollingTradeMetrics(trades, Math.max(2, rollingWindow)),
    [trades, rollingWindow]
  );

  const handleExportMetrics = () => {
    exportCsv(
      `${run.id}_institutional_metrics.csv`,
      ['metric', 'value', 'note'],
      [
        ['netProfit', metrics.netProfit, 'USD after fees/slippage/swap'],
        ['cagr', metrics.cagr ?? '', metrics.insufficientReasons.cagr || 'decimal'],
        ['annualizedVolatility', metrics.annualizedVolatility ?? '', `periodsPerYear=${metrics.periodsPerYearUsed ?? 'UNSET'}`],
        ['sharpe', metrics.sharpe ?? '', metrics.insufficientReasons.sharpe || 'annualized'],
        ['sortino', metrics.sortino ?? '', 'target=0 downside dev'],
        ['calmar', metrics.calmar ?? '', 'CAGR / maxDD fraction'],
        ['profitFactor', metrics.profitFactor ?? '', 'grossWin / |grossLoss|'],
        ['expectancyUsd', metrics.expectancyUsd ?? '', 'USD/trade'],
        ['expectancyR', metrics.expectancyR ?? '', 'R/trade'],
        ['payoffRatio', metrics.payoffRatio ?? '', 'avgWin / |avgLoss|'],
        ['winRate', metrics.winRate ?? '', 'decimal 0..1'],
        ['avgWin', metrics.avgWin ?? '', 'USD'],
        ['avgLoss', metrics.avgLoss ?? '', 'USD'],
        ['largestWin', metrics.largestWin ?? '', 'USD'],
        ['largestLoss', metrics.largestLoss ?? '', 'USD'],
        ['maxConsecutiveWins', metrics.maxConsecutiveWins, 'trades'],
        ['maxConsecutiveLosses', metrics.maxConsecutiveLosses, 'trades'],
        ['exposure', metrics.exposure ?? '', 'decimal 0..1'],
        ['tradesPerMonth', metrics.tradeFrequency.perMonth ?? '', `spanDays=${metrics.tradeFrequency.spanDays.toFixed(1)}`],
        ['recoveryFactor', metrics.recoveryFactor ?? '', 'netProfit / maxDD'],
        ['ulcerIndex', metrics.ulcerIndex ?? '', '% RMS drawdown'],
        ['sqnUncapped', metrics.sqn.uncapped ?? '', `n=${metrics.sqn.nUsed}`],
        ['sqnCapped100', metrics.sqn.capped100 ?? '', `cappedN=${metrics.sqn.cappedN}`],
        ['tailRatio', metrics.tailRatio ?? '', '|Q95| / |Q05|'],
        ['skewness', metrics.skewness ?? '', 'sample G1'],
        ['excessKurtosis', metrics.excessKurtosis ?? '', 'sample G2'],
        ['timeUnderWaterPct', drawdown.timeUnderWaterPct ?? '', '% bars underwater'],
      ]
    );
  };

  if (!artifacts) {
    return (
      <SmallSampleBanner
        count={0}
        minRecommended={1}
        insufficient
        reason="Run artifacts are loading or unavailable."
      />
    );
  }

  return (
    <div className="space-y-2.5">
      {/* Institutional Settings & Calculation Control Bar */}
      <div className="bg-[var(--t-panel)] border border-[var(--t-border)] px-3 py-2 flex flex-wrap items-center justify-between gap-3 font-num text-[10.5px]">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5">
            <span className="text-[var(--t-accent)] uppercase font-bold">Account Size ($)</span>
            <input
              type="number"
              min={0}
              step={1000}
              placeholder="Required for CAGR"
              value={accountSizeInput}
              onChange={(e) => setAccountSizeInput(e.target.value)}
              className="term-input w-32 py-0.5 text-[10.5px]"
              aria-label="Account size for CAGR"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-[var(--t-accent)] uppercase font-bold">Periods / Yr</span>
            <input
              type="number"
              min={1}
              step={1}
              placeholder={isCfd ? 'Set for CFD' : '252'}
              value={periodsInput}
              onChange={(e) => setPeriodsInput(e.target.value)}
              className="term-input w-24 py-0.5 text-[10.5px]"
              aria-label="Periods per year for annualization"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-[var(--t-accent)] uppercase font-bold">TZ</span>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value as AnalyticsTimezone)}
              className="term-input py-0.5 text-[10.5px]"
            >
              <option value="UTC">UTC</option>
              <option value="America/New_York">America/New_York</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-[var(--t-accent)] uppercase font-bold">Roll W</span>
            <input
              type="number"
              min={2}
              max={200}
              value={rollingWindow}
              onChange={(e) => setRollingWindow(Math.max(2, Number(e.target.value) || 20))}
              className="term-input w-16 py-0.5 text-[10.5px]"
            />
          </label>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-[var(--t-muted)]">
          <span>
            {metrics.periodsPerYearUsed !== null
              ? `ANN: √${metrics.periodsPerYearUsed}`
              : 'ANN: UNSET (CFD)'}
          </span>
          <button
            type="button"
            onClick={handleExportMetrics}
            className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
          >
            <Download className="w-3 h-3" /> Metrics CSV
          </button>
        </div>
      </div>

      {/* Missing-input notices */}
      {accountSize === null && (
        <div className="border border-[var(--t-cyan)] bg-[var(--t-panel-alt)] px-3 py-1.5 font-num text-[10px] text-[var(--t-cyan)]">
          CAGR &amp; Calmar show — until you enter an explicit <span className="font-bold">Account Size ($)</span> above (no silent default).
        </div>
      )}
      {isCfd && metrics.periodsPerYearUsed === null && (
        <div className="border border-[var(--t-warn)] bg-[var(--t-panel-alt)] px-3 py-1.5 font-num text-[10px] text-[var(--t-warn)]">
          CFD annualization (Ann. Vol, Sharpe, Sortino) requires an explicit <span className="font-bold">Periods / Yr</span> setting above.
        </div>
      )}

      {/* Equity & Underwater */}
      <InstitutionalEquityPanel
        runId={run.id}
        equityCurve={equityCurve}
        underwaterSeries={drawdown.underwaterSeries}
        trades={trades}
        initialCapital={run.config.initialCapital}
        showBenchmark={showBenchmark}
        onToggleBenchmark={onToggleBenchmark}
      />

      {/* Full Institutional Metrics Matrix (4 dense aligned columns) */}
      <Panel
        code="MATRIX"
        title="Full Institutional Metrics Matrix (Phase 3 Pure Analytics)"
        subtitle={`n=${metrics.tradeCount} trades`}
        bodyClassName="p-0"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-px bg-[var(--t-border)]">
          <div className="bg-[var(--t-panel)] px-3 py-1.5">
            <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)] border-b border-[var(--t-border)] pb-1 mb-0.5">
              Return &amp; Risk
            </div>
            <MetricRow label="Net Profit" signedValue={metrics.netProfit} signedFormat={(v) => formatCurrency(v)} info={ANALYTICS_INFO.netProfit} />
            <MetricRow label="CAGR" value={metrics.cagr !== null ? fmtPctDec(metrics.cagr) : '—'} sublabel={metrics.cagr === null ? 'set acct$' : undefined} info={ANALYTICS_INFO.cagr} />
            <MetricRow label="Ann. Volatility" value={fmtPctDec(metrics.annualizedVolatility)} info={ANALYTICS_INFO.annVol} />
            <MetricRow label="Sharpe Ratio" value={fmtRatio(metrics.sharpe)} info={ANALYTICS_INFO.sharpe} />
            <MetricRow label="Sortino (t=0)" value={fmtRatio(metrics.sortino)} info={ANALYTICS_INFO.sortino} />
            <MetricRow label="Calmar Ratio" value={fmtRatio(metrics.calmar)} info={ANALYTICS_INFO.calmar} borderBottom={false} />
          </div>

          <div className="bg-[var(--t-panel)] px-3 py-1.5">
            <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)] border-b border-[var(--t-border)] pb-1 mb-0.5">
              Trade Quality
            </div>
            <MetricRow label="Profit Factor" value={fmtRatio(metrics.profitFactor)} info={ANALYTICS_INFO.profitFactor} />
            <MetricRow label="Expectancy ($)" signedValue={metrics.expectancyUsd} signedFormat={(v) => formatCurrency(v)} info={ANALYTICS_INFO.expectancyUsd} />
            <MetricRow label="Expectancy (R)" value={metrics.expectancyR !== null ? `${metrics.expectancyR.toFixed(2)}R` : '—'} info={ANALYTICS_INFO.expectancyR} />
            <MetricRow label="Payoff Ratio" value={fmtRatio(metrics.payoffRatio)} info={ANALYTICS_INFO.payoffRatio} />
            <MetricRow label="Win Rate" value={metrics.winRate !== null ? `${(metrics.winRate * 100).toFixed(1)}%` : '—'} sublabel={`${metrics.winningTrades}W/${metrics.losingTrades}L/${metrics.breakevenTrades}B`} info={ANALYTICS_INFO.winRate} />
            <MetricRow label="SQN (uncap / 100)" value={metrics.sqn.uncapped !== null ? `${metrics.sqn.uncapped.toFixed(2)} / ${metrics.sqn.capped100!.toFixed(2)}` : '—'} info={ANALYTICS_INFO.sqn} borderBottom={false} />
          </div>

          <div className="bg-[var(--t-panel)] px-3 py-1.5">
            <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)] border-b border-[var(--t-border)] pb-1 mb-0.5">
              Extremes &amp; Tail
            </div>
            <MetricRow label="Avg Win / Loss" value={`${fmtUsd(metrics.avgWin)} / ${fmtUsd(metrics.avgLoss)}`} info={ANALYTICS_INFO.avgWinLoss} />
            <MetricRow label="Largest Win" signedValue={metrics.largestWin} signedFormat={(v) => formatCurrency(v)} info={ANALYTICS_INFO.largestWinLoss} />
            <MetricRow label="Largest Loss" signedValue={metrics.largestLoss} signedFormat={(v) => formatCurrency(v)} info={ANALYTICS_INFO.largestWinLoss} />
            <MetricRow label="Tail Ratio (95/5)" value={fmtRatio(metrics.tailRatio)} info={ANALYTICS_INFO.tailRatio} />
            <MetricRow label="Skewness (G1)" value={fmtRatio(metrics.skewness, 3)} info={ANALYTICS_INFO.skewness} />
            <MetricRow label="Excess Kurtosis (G2)" value={fmtRatio(metrics.excessKurtosis, 3)} info={ANALYTICS_INFO.excessKurtosis} borderBottom={false} />
          </div>

          <div className="bg-[var(--t-panel)] px-3 py-1.5">
            <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)] border-b border-[var(--t-border)] pb-1 mb-0.5">
              Drawdown &amp; Activity
            </div>
            <MetricRow label="Max Drawdown" value={drawdown.maxDrawdown ? `−${drawdown.maxDrawdown.depthPct.toFixed(2)}%` : '—'} sublabel={drawdown.maxDrawdown ? formatCurrency(drawdown.maxDrawdown.depthAbs) : undefined} info={ANALYTICS_INFO.topDrawdowns} />
            <MetricRow label="Recovery Factor" value={fmtRatio(metrics.recoveryFactor)} info={ANALYTICS_INFO.recoveryFactor} />
            <MetricRow label="Ulcer Index" value={fmtRatio(metrics.ulcerIndex)} sublabel={drawdown.timeUnderWaterPct !== null ? `TUW ${drawdown.timeUnderWaterPct.toFixed(1)}%` : undefined} info={ANALYTICS_INFO.ulcerIndex} />
            <MetricRow label="Max Streaks W/L" value={`${metrics.maxConsecutiveWins}W / ${metrics.maxConsecutiveLosses}L`} info={ANALYTICS_INFO.streaks} />
            <MetricRow label="Exposure" value={fmtPctDec(metrics.exposure, 1)} info={ANALYTICS_INFO.exposure} />
            <MetricRow label="Freq (per Mo)" value={metrics.tradeFrequency.perMonth !== null ? `${metrics.tradeFrequency.perMonth.toFixed(1)}/mo` : '—'} sublabel={metrics.tradeFrequency.perDay !== null ? `${metrics.tradeFrequency.perDay.toFixed(2)}/d` : undefined} info={ANALYTICS_INFO.tradeFrequency} borderBottom={false} />
          </div>
        </div>
      </Panel>

      {/* Heatmaps */}
      <InstitutionalHeatmaps
        runId={run.id}
        accountSize={accountSize}
        timeBreakdowns={timeBreakdowns}
      />

      {/* Distributions, MAE/MFE, Duration & Streaks */}
      <InstitutionalDistributions
        runId={run.id}
        trades={trades}
        quality={quality}
      />

      {/* Rolling Lines, Long/Short Split, Top 5 Drawdowns & Best/Worst */}
      <InstitutionalRollingAndTables
        runId={run.id}
        rollingWindow={rollingWindow}
        rolling={rolling}
        longSplit={metrics.longSplit}
        shortSplit={metrics.shortSplit}
        top5Drawdowns={drawdown.top5Drawdowns}
        bestWorst={timeBreakdowns.bestWorst}
      />

      <ProvenanceFooter
        datasetHash={run.datasetFingerprint}
        codeRevision={run.strategyCodeHash}
        parameters={JSON.stringify(run.config.params)}
        fees={`comm $${run.config.commissionPerSide}/side · exch $${run.config.exchangeFeePerSide}/side · slip ${run.config.slippageTicks}t`}
        seed={run.config.randomSeed}
        extra={run.engineVersion}
      />
    </div>
  );
};
