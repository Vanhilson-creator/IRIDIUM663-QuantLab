import React from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Play, Square } from 'lucide-react';
import { MetricRow, Panel, SmallSampleBanner } from '../../components/terminal';
import type {
  BootstrapResult,
  MonteCarloMode,
  MonteCarloSimulationResult,
} from '../../core/analytics';
import { formatCurrency } from '../../core/math';
import { exportCsv } from './analyticsCsv';
import { CHART_GRID_STROKE, CHART_TICK_STYLE, CHART_TOOLTIP_STYLE } from './analyticsShared';

interface ConfidenceMcBootstrapPanelProps {
  runId: string;
  tradeCount: number;
  seed: number;
  onChangeSeed: (v: number) => void;
  bsIterations: number;
  onChangeBsIterations: (v: number) => void;
  mcIterations: number;
  onChangeMcIterations: (v: number) => void;
  mcMode: MonteCarloMode;
  onChangeMcMode: (m: MonteCarloMode) => void;
  ddLimitPct: number;
  onChangeDdLimitPct: (v: number) => void;
  lossLimitPct: number;
  onChangeLossLimitPct: (v: number) => void;
  bsRunning: boolean;
  bsProgress: number;
  bsResult: BootstrapResult | null;
  bsError: string | null;
  mcRunning: boolean;
  mcProgress: number;
  mcResult: MonteCarloSimulationResult | null;
  mcError: string | null;
  onRunBootstrap: () => void;
  onCancelBootstrap: () => void;
  onRunMonteCarlo: () => void;
  onCancelMonteCarlo: () => void;
}

export const ConfidenceMcBootstrapPanel: React.FC<ConfidenceMcBootstrapPanelProps> = ({
  runId,
  tradeCount,
  seed,
  onChangeSeed,
  bsIterations,
  onChangeBsIterations,
  mcIterations,
  onChangeMcIterations,
  mcMode,
  onChangeMcMode,
  ddLimitPct,
  onChangeDdLimitPct,
  lossLimitPct,
  onChangeLossLimitPct,
  bsRunning,
  bsProgress,
  bsResult,
  bsError,
  mcRunning,
  mcProgress,
  mcResult,
  mcError,
  onRunBootstrap,
  onCancelBootstrap,
  onRunMonteCarlo,
  onCancelMonteCarlo,
}) => {
  const fmtCi = (
    ci: { observed: number | null; low95: number | null; high95: number | null } | undefined,
    fmt: (n: number) => string
  ) =>
    !ci || ci.low95 === null || ci.high95 === null
      ? '—'
      : `[${fmt(ci.low95)}, ${fmt(ci.high95)}]`;

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <Panel
          code="BTS"
          title="Bootstrap 95% Confidence Intervals (Web Worker)"
          caption="Good shape: lower 95% bound of expectancy stays above 0 with P(E≤0) near 0%; bad shape: CI straddles zero."
          info={{
            title: 'Bootstrap Confidence Intervals',
            whatItIs: 'Resamples observed trades with replacement to quantify sampling uncertainty for expectancy, profit factor, win rate, and Sharpe.',
            formula: '95% CI = [Q₀.₀₂₅(θ*), Q₀.₉₇₅(θ*)] across B resamples of size N (default B = 10,000, fixed seed).',
            howToRead: 'Focus on the 2.5th percentile lower bound — if expectancy ≤ 0 is inside the interval, edge evidence is weak.',
            commonTrap: 'Assuming trades are independent and identically distributed (ignores regime clustering and autocorrelation).',
          }}
          headerRight={
            <div className="flex items-center gap-1.5">
              <label className="text-[9px] font-num uppercase text-[var(--t-muted)] flex items-center gap-1">
                B
                <input
                  type="number"
                  min={100}
                  max={50000}
                  step={1000}
                  value={bsIterations}
                  onChange={(e) => onChangeBsIterations(Math.max(100, Number(e.target.value) || 10000))}
                  className="term-input w-16 py-0.5 text-right"
                />
              </label>
              {bsRunning ? (
                <button type="button" onClick={onCancelBootstrap} className="term-btn-danger py-0.5 px-2 text-[9.5px] flex items-center gap-1">
                  <Square className="w-2.5 h-2.5" /> CANCEL {bsProgress}%
                </button>
              ) : (
                <button type="button" onClick={onRunBootstrap} className="term-btn-primary py-0.5 px-2 text-[9.5px] flex items-center gap-1">
                  <Play className="w-2.5 h-2.5" /> RUN
                </button>
              )}
            </div>
          }
        >
          {tradeCount < 2 ? (
            <SmallSampleBanner count={tradeCount} minRecommended={20} insufficient reason="Requires at least 2 closed trades to bootstrap." />
          ) : (
            <div className="space-y-1.5">
              {bsRunning && (
                <div className="w-full h-2 bg-[var(--t-panel-alt)] border border-[var(--t-border)]">
                  <div className="h-full bg-[var(--t-accent)]" style={{ width: `${bsProgress}%` }} />
                </div>
              )}
              {bsError && <div className="text-[10px] font-num text-[var(--t-loss)]">{bsError}</div>}
              {!bsResult ? (
                <div className="text-[10.5px] font-num text-[var(--t-muted)] py-6 text-center border border-[var(--t-rule)]">
                  Click RUN to execute {bsIterations.toLocaleString()} bootstrap resamples (seed={seed}) in a Web Worker.
                </div>
              ) : (
                <>
                  <div className="text-[9.5px] font-num text-[var(--t-muted)] flex justify-between">
                    <span>
                      Completed: {bsResult.iterations.toLocaleString()} resamples · Seed: {bsResult.seed}
                      {bsResult.cancelled ? ' (CANCELLED PARTIAL)' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        exportCsv(
                          `${runId}_bootstrap_ci.csv`,
                          ['metric', 'observed', 'low95', 'high95'],
                          [
                            ['Expectancy USD', bsResult.expectancyUsd.observed, bsResult.expectancyUsd.low95, bsResult.expectancyUsd.high95],
                            ['Expectancy R', bsResult.expectancyR.observed, bsResult.expectancyR.low95, bsResult.expectancyR.high95],
                            ['Profit Factor', bsResult.profitFactor.observed, bsResult.profitFactor.low95, bsResult.profitFactor.high95],
                            ['Win Rate %', bsResult.winRatePct.observed, bsResult.winRatePct.low95, bsResult.winRatePct.high95],
                            ['Trade Sharpe', bsResult.tradeSharpe.observed, bsResult.tradeSharpe.low95, bsResult.tradeSharpe.high95],
                          ]
                        )
                      }
                      className="text-[var(--t-cyan)] flex items-center gap-0.5"
                    >
                      <Download className="w-2.5 h-2.5" /> CSV
                    </button>
                  </div>
                  <MetricRow
                    label="P(Expectancy ≤ 0)"
                    value={
                      bsResult.probExpectancyLteZero !== null ? (
                        <span
                          style={{
                            color:
                              bsResult.probExpectancyLteZero <= 0.05
                                ? 'var(--t-gain)'
                                : bsResult.probExpectancyLteZero >= 0.25
                                ? 'var(--t-loss)'
                                : 'var(--t-accent)',
                          }}
                        >
                          {(bsResult.probExpectancyLteZero * 100).toFixed(2)}%
                        </span>
                      ) : (
                        '—'
                      )
                    }
                  />
                  <MetricRow
                    label="Expectancy ($)"
                    value={`${bsResult.expectancyUsd.observed !== null ? formatCurrency(bsResult.expectancyUsd.observed, true) : '—'}  ${fmtCi(bsResult.expectancyUsd, (n) => formatCurrency(n, true))}`}
                  />
                  <MetricRow
                    label="Expectancy (R)"
                    value={
                      bsResult.expectancyR.observed !== null
                        ? `${bsResult.expectancyR.observed.toFixed(3)}R  ${fmtCi(bsResult.expectancyR, (n) => `${n.toFixed(3)}R`)}`
                        : 'INSUFFICIENT DATA (no R-multiples)'
                    }
                  />
                  <MetricRow
                    label="Profit Factor"
                    value={`${bsResult.profitFactor.observed !== null ? bsResult.profitFactor.observed.toFixed(2) : '—'}  ${fmtCi(bsResult.profitFactor, (n) => n.toFixed(2))}`}
                  />
                  <MetricRow
                    label="Win Rate (%)"
                    value={`${bsResult.winRatePct.observed !== null ? bsResult.winRatePct.observed.toFixed(1) : '—'}%  ${fmtCi(bsResult.winRatePct, (n) => `${n.toFixed(1)}%`)}`}
                  />
                  <MetricRow
                    label="Trade Sharpe"
                    value={`${bsResult.tradeSharpe.observed !== null ? bsResult.tradeSharpe.observed.toFixed(3) : '—'}  ${fmtCi(bsResult.tradeSharpe, (n) => n.toFixed(3))}`}
                  />
                </>
              )}
            </div>
          )}
        </Panel>

        <Panel
          code="MC"
          title="Monte Carlo Controls & Limit Probabilities"
          caption="Good shape: P95 drawdown stays below your personal limit with low breach probability; bad shape: P95/P99 breach risk tolerance."
          info={{
            title: 'Monte Carlo Resampling & Reshuffling',
            whatItIs: 'Simulates alternative trade sequences to stress drawdown depth and path risk. Shuffle permutes without replacement; Bootstrap resamples with replacement.',
            formula: 'Paths = 5,000 default, fixed Mulberry32 seed. Breach = maxDD% ≥ DD limit or equity ≤ Initial × (1 − Loss limit).',
            howToRead: 'Shuffle isolates sequence risk with identical final equity. Bootstrap adds outcome-sampling variance.',
            commonTrap: 'Treating median path as the expected outcome instead of planning risk around P95/P99 drawdowns.',
          }}
          headerRight={
            mcRunning ? (
              <button type="button" onClick={onCancelMonteCarlo} className="term-btn-danger py-0.5 px-2 text-[9.5px] flex items-center gap-1">
                <Square className="w-2.5 h-2.5" /> CANCEL {mcProgress}%
              </button>
            ) : (
              <button type="button" onClick={onRunMonteCarlo} className="term-btn-primary py-0.5 px-2 text-[9.5px] flex items-center gap-1">
                <Play className="w-2.5 h-2.5" /> RUN
              </button>
            )
          }
        >
          <div className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 font-num text-[9.5px] uppercase text-[var(--t-muted)]">
              <label>
                Mode
                <select
                  value={mcMode}
                  onChange={(e) => onChangeMcMode(e.target.value as MonteCarloMode)}
                  className="term-input w-full mt-0.5"
                >
                  <option value="shuffle">Shuffle (no repl.)</option>
                  <option value="bootstrap">Bootstrap (w/ repl.)</option>
                </select>
              </label>
              <label>
                Paths
                <input
                  type="number"
                  min={100}
                  max={25000}
                  step={500}
                  value={mcIterations}
                  onChange={(e) => onChangeMcIterations(Math.max(100, Number(e.target.value) || 5000))}
                  className="term-input w-full mt-0.5 text-right"
                />
              </label>
              <label>
                Seed
                <input
                  type="number"
                  value={seed}
                  onChange={(e) => onChangeSeed(Math.floor(Number(e.target.value) || 663))}
                  className="term-input w-full mt-0.5 text-right"
                />
              </label>
              <label>
                DD Limit %
                <input
                  type="number"
                  min={1}
                  max={99}
                  step={1}
                  value={ddLimitPct}
                  onChange={(e) => onChangeDdLimitPct(Math.max(1, Number(e.target.value) || 15))}
                  className="term-input w-full mt-0.5 text-right"
                />
              </label>
              <label>
                Loss Limit %
                <input
                  type="number"
                  min={1}
                  max={99}
                  step={1}
                  value={lossLimitPct}
                  onChange={(e) => onChangeLossLimitPct(Math.max(1, Number(e.target.value) || 20))}
                  className="term-input w-full mt-0.5 text-right"
                />
              </label>
            </div>
            {mcRunning && (
              <div className="w-full h-2 bg-[var(--t-panel-alt)] border border-[var(--t-border)]">
                <div className="h-full bg-[var(--t-accent)]" style={{ width: `${mcProgress}%` }} />
              </div>
            )}
            {mcError && <div className="text-[10px] font-num text-[var(--t-loss)]">{mcError}</div>}
            {mcResult && (
              <div className="space-y-1 pt-1 border-t border-[var(--t-rule)]">
                <MetricRow
                  label="Max DD P50 / P95 / P99"
                  value={`${mcResult.maxDdPctP50?.toFixed(2)}% / ${mcResult.maxDdPctP95?.toFixed(2)}% / ${mcResult.maxDdPctP99?.toFixed(2)}%`}
                />
                <MetricRow
                  label={`P(Max DD ≥ ${ddLimitPct}%)`}
                  value={
                    mcResult.probHitDrawdownLimit !== null ? (
                      <span style={{ color: mcResult.probHitDrawdownLimit > 0.1 ? 'var(--t-loss)' : 'var(--t-gain)' }}>
                        {(mcResult.probHitDrawdownLimit * 100).toFixed(2)}%
                      </span>
                    ) : (
                      '—'
                    )
                  }
                />
                <MetricRow
                  label={`P(Account Loss ≥ ${lossLimitPct}%)`}
                  value={
                    mcResult.probHitAccountLossLimit !== null ? (
                      <span style={{ color: mcResult.probHitAccountLossLimit > 0.05 ? 'var(--t-loss)' : 'var(--t-gain)' }}>
                        {(mcResult.probHitAccountLossLimit * 100).toFixed(2)}%
                      </span>
                    ) : (
                      '—'
                    )
                  }
                />
                <MetricRow
                  label="Final Equity P5 / P50 / P95"
                  value={`${mcResult.finalEquityP5 !== null ? formatCurrency(mcResult.finalEquityP5) : '—'} / ${mcResult.finalEquityP50 !== null ? formatCurrency(mcResult.finalEquityP50) : '—'} / ${mcResult.finalEquityP95 !== null ? formatCurrency(mcResult.finalEquityP95) : '—'}`}
                />
              </div>
            )}
          </div>
        </Panel>
      </div>

      {mcResult && mcResult.fanSeries.length > 0 && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          <Panel
            code="FAN"
            title={`Monte Carlo Equity Fan (${mcResult.mode.toUpperCase()} · ${mcResult.iterations.toLocaleString()} paths · seed=${mcResult.seed})`}
            caption="Good shape: even the P5 lower band slopes upward; bad shape: P25/P5 bands drift below starting capital."
          >
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={mcResult.fanSeries}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="step" tick={CHART_TICK_STYLE} />
                  <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${(Number(v) / 1000).toFixed(1)}k`} width={54} domain={['auto', 'auto']} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} formatter={(v, name) => [formatCurrency(Number(v ?? 0)), String(name ?? '')]} />
                  <ReferenceLine y={mcResult.initialCapital} stroke="var(--t-dim)" strokeDasharray="3 3" />
                  <Area type="monotone" dataKey="p95" stroke="var(--t-cyan)" fill="var(--t-cyan)" fillOpacity={0.08} strokeWidth={1} name="P95" isAnimationActive={false} />
                  <Line type="monotone" dataKey="p75" stroke="var(--t-gain)" strokeWidth={1} dot={false} strokeDasharray="3 2" name="P75" isAnimationActive={false} />
                  <Line type="monotone" dataKey="p50" stroke="var(--t-accent)" strokeWidth={1.75} dot={false} name="P50 (Median)" isAnimationActive={false} />
                  <Line type="monotone" dataKey="p25" stroke="var(--t-loss)" strokeWidth={1} dot={false} strokeDasharray="3 2" name="P25" isAnimationActive={false} />
                  <Line type="monotone" dataKey="p5" stroke="var(--t-loss)" strokeWidth={1.5} dot={false} name="P5" isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <Panel
            code="DDH"
            title="Monte Carlo Max Drawdown Distribution (%)"
            caption="Good shape: tight distribution clustered well left of your limit; bad shape: long right tail past P95/P99."
            headerRight={
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `${runId}_mc_dd_hist.csv`,
                    ['label', 'minPct', 'maxPct', 'count'],
                    mcResult.ddHistogram.map((b) => [b.label, b.minPct, b.maxPct, b.count])
                  )
                }
                className="text-[9.5px] font-num text-[var(--t-cyan)] flex items-center gap-0.5"
              >
                <Download className="w-2.5 h-2.5" /> CSV
              </button>
            }
          >
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={mcResult.ddHistogram}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="label" tick={CHART_TICK_STYLE} interval={2} />
                  <YAxis tick={CHART_TICK_STYLE} width={44} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Bar dataKey="count" fill="var(--t-loss)" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
};
