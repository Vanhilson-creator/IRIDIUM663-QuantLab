import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Panel, ProvenanceFooter, SignedValue } from '../../components/terminal';
import { formatCurrency, formatPct, shortHash } from '../../core/math';
import { BacktestRunArtifacts, BacktestRunSummary } from '../../types/quant';
import {
  CHART_GRID_STROKE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from './analyticsShared';

export interface InstitutionalDiagBundle {
  overfit: {
    verdict: string;
    psrPct: number;
    dsrPct: number;
    trialsAssumed: number;
    dailyVar95Pct: number;
    dailyCvar95Pct: number;
    dailySkew: number;
    dailyExcessKurtosis: number;
    expectedMaxSharpeNull: number;
  };
  blockBoot: {
    blockSize: number;
    iterations: number;
    p95MaxDdPct: number;
    p99MaxDdPct: number;
    ruinProb20Pct: number;
  };
  frontier: Array<{
    label: string;
    stopCapDollars: number;
    clippedWinners: number;
    savedLosers: number;
    simulatedNetPnl: number;
    deltaVsActual: number;
  }>;
}

export interface AnalyticsPerformanceTabProps {
  run: BacktestRunSummary;
  artifacts: BacktestRunArtifacts | null;
  eqChartData: Array<{ label: string; equity: number; benchmark?: number; drawdownPct: number }>;
  pnlHistogram: Array<{ label: string; count: number; positive: boolean }>;
  monthlyBreakdown: Array<{ label: string; netPnl: number; count: number; winRatePct: number }>;
  institutionalDiag: InstitutionalDiagBundle | null;
  showBenchmark: boolean;
  onToggleBenchmark: (next: boolean) => void;
  children?: React.ReactNode;
}

export const AnalyticsPerformanceTab: React.FC<AnalyticsPerformanceTabProps> = ({
  run,
  artifacts,
  eqChartData,
  pnlHistogram,
  monthlyBreakdown,
  institutionalDiag,
  showBenchmark,
  onToggleBenchmark,
  children,
}) => {
  const m = run.metrics;
  const maxAbsMonth = [1, ...monthlyBreakdown.map((b) => Math.abs(b.netPnl))].reduce((a, b) => Math.max(a, b), -Infinity);

  return (
    <div className="space-y-3">
      {/* Equity Curve */}
      <Panel
        code="EQ"
        title={`Equity Curve — ${run.symbol} ${run.timeframe}`}
        subtitle={`UTC · Initial ${formatCurrency(run.config.initialCapital)}`}
        headerRight={
          <label className="flex items-center gap-1.5 text-[10px] font-num text-[var(--t-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={showBenchmark}
              onChange={(e) => onToggleBenchmark(e.target.checked)}
              className="accent-[var(--t-accent)]"
            />
            <span>Buy &amp; Hold ({formatPct(m.benchmarkReturnPct, 2, true)})</span>
          </label>
        }
        caption="Upward slope with shallow, brief pullbacks suggests consistent edge; sharp cliff drops or long flat plateaus warn of regime dependence."
      >
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={eqChartData}>
              <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
              <XAxis dataKey="label" tick={CHART_TICK_STYLE} />
              <YAxis
                domain={['auto', 'auto']}
                tick={CHART_TICK_STYLE}
                tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Line
                type="monotone"
                dataKey="equity"
                name="Strategy Equity"
                stroke="var(--t-accent)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              {showBenchmark && (
                <Line
                  type="monotone"
                  dataKey="benchmark"
                  name="Buy & Hold"
                  stroke="var(--t-cyan)"
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                  dot={false}
                  isAnimationActive={false}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {/* Drawdown, Histogram & Excursion Scatter */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
        <Panel
          code="DD"
          title="Underwater Drawdown (%)"
          caption="Repeated deep or prolonged valleys signal high psychological and funding-limit stress."
        >
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={eqChartData}>
                <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                <XAxis dataKey="label" tick={CHART_TICK_STYLE} />
                <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `${v}%`} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Area
                  type="monotone"
                  dataKey="drawdownPct"
                  name="Drawdown %"
                  stroke="var(--t-loss)"
                  fill="var(--t-loss)"
                  fillOpacity={0.2}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          code="DIST"
          title="Trade Net P&L Distribution"
          caption="Right-skewed mass with contained left tails is healthier than clustered large losses."
        >
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={pnlHistogram}>
                <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                <XAxis dataKey="label" tick={CHART_TICK_STYLE} />
                <YAxis tick={CHART_TICK_STYLE} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Bar dataKey="count" name="Trades" isAnimationActive={false}>
                  {pnlHistogram.map((c, i) => (
                    <Cell key={i} fill={c.positive ? 'var(--t-gain)' : 'var(--t-loss)'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          code="MAE/MFE"
          title="Excursion Scatter ($)"
          caption="Winners clustered near low MAE and high MFE indicate clean entry timing and stop discipline."
        >
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart>
                <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                <XAxis type="number" dataKey="maeCurrency" name="MAE ($)" tick={CHART_TICK_STYLE} />
                <YAxis type="number" dataKey="mfeCurrency" name="MFE ($)" tick={CHART_TICK_STYLE} />
                <Tooltip cursor={{ strokeDasharray: '2 2' }} contentStyle={CHART_TOOLTIP_STYLE} />
                <Scatter data={artifacts?.trades || []} name="Trades" isAnimationActive={false}>
                  {(artifacts?.trades || []).map((t, i) => (
                    <Cell key={i} fill={t.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)'} />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Monthly Net P&L Heatmap Strip */}
      {monthlyBreakdown.length > 0 && (
        <Panel
          code="MO"
          title="Monthly Net P&L Heatmap Strip"
          subtitle={`${monthlyBreakdown.length} active month${monthlyBreakdown.length === 1 ? '' : 's'}`}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8 gap-1.5 font-num">
            {monthlyBreakdown.map((b) => {
              const ratio = Math.min(1, Math.abs(b.netPnl) / maxAbsMonth);
              const isPos = b.netPnl >= 0;
              return (
                <div
                  key={b.label}
                  className="px-2 py-1.5 border bg-[var(--t-panel-alt)]"
                  style={{
                    borderColor: isPos ? 'var(--t-gain)' : 'var(--t-loss)',
                    borderLeftWidth: Math.max(2, Math.round(ratio * 6)),
                  }}
                >
                  <div className="text-[10px] text-[var(--t-muted)] font-bold">{b.label}</div>
                  <div className="text-[11px] font-bold mt-0.5">
                    <SignedValue value={b.netPnl} format={(abs) => formatCurrency(abs)} />
                  </div>
                  <div className="text-[9.5px] text-[var(--t-dim)] mt-0.5">
                    {b.count}T · {formatPct(b.winRatePct, 0)} W
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Anti-Overfitting (PSR/DSR), Block-Bootstrap & MAE Stop Frontier */}
      {institutionalDiag && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          <Panel
            className="xl:col-span-6"
            code="OVERFIT"
            title="PSR · DSR · Block-Bootstrap · VaR"
            bodyClassName="p-0"
            headerRight={
              <span
                className="font-num text-[10px] font-bold"
                style={{
                  color:
                    institutionalDiag.overfit.verdict === 'ROBUST'
                      ? 'var(--t-gain)'
                      : institutionalDiag.overfit.verdict === 'LIKELY_OVERFIT'
                      ? 'var(--t-loss)'
                      : 'var(--t-warn)',
                }}
              >
                {institutionalDiag.overfit.verdict}
              </span>
            }
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[var(--t-border)] font-num">
              {[
                {
                  k: 'PSR (SR > 0)',
                  v: formatPct(institutionalDiag.overfit.psrPct, 1),
                  c: institutionalDiag.overfit.psrPct >= 95 ? 'var(--t-gain)' : 'var(--t-warn)',
                },
                {
                  k: `DSR (${institutionalDiag.overfit.trialsAssumed} TRLS)`,
                  v: formatPct(institutionalDiag.overfit.dsrPct, 1),
                  c:
                    institutionalDiag.overfit.dsrPct >= 80
                      ? 'var(--t-gain)'
                      : institutionalDiag.overfit.dsrPct >= 45
                      ? 'var(--t-accent)'
                      : 'var(--t-loss)',
                },
                {
                  k: 'VAR 95% (1D)',
                  v: `-${institutionalDiag.overfit.dailyVar95Pct.toFixed(2)}%`,
                  c: 'var(--t-loss)',
                },
                {
                  k: 'CVAR 95% (ES)',
                  v: `-${institutionalDiag.overfit.dailyCvar95Pct.toFixed(2)}%`,
                  c: 'var(--t-loss)',
                },
                {
                  k: 'DAILY SKEW',
                  v: institutionalDiag.overfit.dailySkew.toFixed(2),
                  c: institutionalDiag.overfit.dailySkew >= 0 ? 'var(--t-gain)' : 'var(--t-accent)',
                },
                {
                  k: 'EX KURTOSIS',
                  v: institutionalDiag.overfit.dailyExcessKurtosis.toFixed(2),
                  c: 'var(--t-text)',
                },
                {
                  k: 'BB P95 MAX DD',
                  v: formatPct(institutionalDiag.blockBoot.p95MaxDdPct, 2),
                  c: 'var(--t-accent)',
                },
                {
                  k: 'BB P99 MAX DD',
                  v: formatPct(institutionalDiag.blockBoot.p99MaxDdPct, 2),
                  c: 'var(--t-loss)',
                },
              ].map((c) => (
                <div key={c.k} className="bg-[var(--t-panel)] px-2.5 py-2">
                  <div className="text-[9.5px] text-[var(--t-cyan)] font-bold">{c.k}</div>
                  <div className="text-[13px] font-bold mt-0.5" style={{ color: c.c }}>
                    {c.v}
                  </div>
                </div>
              ))}
            </div>
            <div className="px-2.5 py-1.5 bg-[var(--t-panel-alt)] border-t border-[var(--t-rule)] text-[10px] font-num text-[var(--t-muted)] leading-snug">
              Moving-block bootstrap (block={institutionalDiag.blockBoot.blockSize}, n={institutionalDiag.blockBoot.iterations}) preserves losing streaks. Ruin prob (−20%):{' '}
              <strong className="text-[var(--t-warn)]">{formatPct(institutionalDiag.blockBoot.ruinProb20Pct, 1)}</strong> · Null Max SR ({institutionalDiag.overfit.trialsAssumed} trials):{' '}
              <strong className="text-[var(--t-text)]">{institutionalDiag.overfit.expectedMaxSharpeNull.toFixed(2)}</strong>.
            </div>
          </Panel>

          <Panel
            className="xl:col-span-6"
            code="MAE"
            title="Optimal Hard Stop-Cap Frontier"
            subtitle={`ACTUAL: ${formatCurrency(m.netPnl, true)}`}
            bodyClassName="p-0"
          >
            <div className="overflow-x-auto">
              <table className="term-table font-num">
                <thead>
                  <tr>
                    <th>QUANTILE</th>
                    <th className="text-right">STOP CAP</th>
                    <th className="text-right">CLIP WIN</th>
                    <th className="text-right">SAVE LOSS</th>
                    <th className="text-right">SIM NET</th>
                    <th className="text-right">Δ VS ACT</th>
                  </tr>
                </thead>
                <tbody>
                  {institutionalDiag.frontier.map((row) => (
                    <tr key={row.label}>
                      <td className="text-[var(--t-accent)] font-bold">{row.label}</td>
                      <td className="text-right">${row.stopCapDollars.toLocaleString()}</td>
                      <td className="text-right text-[var(--t-loss)]">{row.clippedWinners}</td>
                      <td className="text-right text-[var(--t-gain)]">{row.savedLosers}</td>
                      <td className="text-right font-bold">
                        <SignedValue value={row.simulatedNetPnl} format={(abs) => formatCurrency(abs)} />
                      </td>
                      <td className="text-right font-bold">
                        <SignedValue value={row.deltaVsActual} format={(abs) => formatCurrency(abs)} />
                      </td>
                    </tr>
                  ))}
                  {institutionalDiag.frontier.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-6 text-[var(--t-muted)]">
                        INSUFFICIENT DATA — minimum 5 trades with realised MAE required.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {children}

      <ProvenanceFooter
        datasetHash={shortHash(run.datasetFingerprint)}
        codeRevision={shortHash(run.strategyCodeHash)}
        fees={`Fees ${formatCurrency(m.totalFees)} / Slip ${formatCurrency(m.totalSlippage)}`}
        seed={run.config.randomSeed}
        extra={`Run ${run.id} · ${m.tradeCount} trades`}
      />
    </div>
  );
};
