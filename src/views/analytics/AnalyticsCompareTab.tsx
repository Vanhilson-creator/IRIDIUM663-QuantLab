import React from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Panel } from '../../components/terminal';
import { formatCurrency, formatNumber, formatPct } from '../../core/math';
import { BacktestRunSummary } from '../../types/quant';
import {
  CHART_GRID_STROKE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from './analyticsShared';

export interface AnalyticsCompareTabProps {
  run: BacktestRunSummary;
  compareRun: BacktestRunSummary | undefined;
  allRuns: BacktestRunSummary[];
  compareRunId: string;
  onSelectCompareRun: (id: string) => void;
  compareSeries: Array<{ day: string; runA: number; runB: number }>;
}

export const AnalyticsCompareTab: React.FC<AnalyticsCompareTabProps> = ({
  run,
  compareRun,
  allRuns,
  compareRunId,
  onSelectCompareRun,
  compareSeries,
}) => {
  const m = run.metrics;

  return (
    <div className="space-y-3">
      <div className="border border-[var(--t-border)] bg-[var(--t-panel)] px-3 py-2 flex flex-wrap items-center gap-2.5 text-[11px] font-num">
        <span className="text-[var(--t-muted)]">
          BASELINE A: <strong className="text-[var(--t-accent)]">{run.id}</strong>
        </span>
        <span className="text-[var(--t-dim)]">vs.</span>
        <select
          value={compareRunId}
          onChange={(e) => onSelectCompareRun(e.target.value)}
          className="term-input"
          aria-label="Select comparison run"
        >
          {allRuns.map((r) => (
            <option key={r.id} value={r.id}>
              {r.id} — {r.label}
            </option>
          ))}
        </select>
      </div>

      {compareRun && (
        <>
          <Panel code="CMP" title="Normalized Return Comparison (%)">
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={compareSeries}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="day" tick={CHART_TICK_STYLE} />
                  <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `${v}%`} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Line
                    type="monotone"
                    dataKey="runA"
                    name={`Run A (${run.id})`}
                    stroke="var(--t-accent)"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="runB"
                    name={`Run B (${compareRun.id})`}
                    stroke="var(--t-cyan)"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <Panel code="DELTA" title="Side-by-Side Metric Delta" bodyClassName="p-0">
            <table className="term-table font-num">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th className="text-right">Run A ({run.id})</th>
                  <th className="text-right">Run B ({compareRun.id})</th>
                  <th className="text-right">Delta (A − B)</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ['Net P&L', formatCurrency(m.netPnl, true), formatCurrency(compareRun.metrics.netPnl, true), formatCurrency(m.netPnl - compareRun.metrics.netPnl, true)],
                  ['Return %', formatPct(m.returnPct, 2, true), formatPct(compareRun.metrics.returnPct, 2, true), formatPct(m.returnPct - compareRun.metrics.returnPct, 2, true)],
                  ['Sharpe Ratio', formatNumber(m.sharpeRatio), formatNumber(compareRun.metrics.sharpeRatio), formatNumber((m.sharpeRatio ?? 0) - (compareRun.metrics.sharpeRatio ?? 0))],
                  ['Max Drawdown %', formatPct(m.maxDrawdownPct, 2), formatPct(compareRun.metrics.maxDrawdownPct, 2), formatPct(m.maxDrawdownPct - compareRun.metrics.maxDrawdownPct, 2, true)],
                  ['Profit Factor', m.profitFactorLabel, compareRun.metrics.profitFactorLabel, '—'],
                  ['Win Rate %', formatPct(m.winRatePct, 1), formatPct(compareRun.metrics.winRatePct, 1), formatPct(m.winRatePct - compareRun.metrics.winRatePct, 1, true)],
                  ['Trade Count', String(m.tradeCount), String(compareRun.metrics.tradeCount), String(m.tradeCount - compareRun.metrics.tradeCount)],
                  ['Slippage (ticks)', String(run.config.slippageTicks), String(compareRun.config.slippageTicks), String(run.config.slippageTicks - compareRun.config.slippageTicks)],
                ].map(([lbl, a, b, d]) => (
                  <tr key={lbl}>
                    <td className="text-[var(--t-text)]">{lbl}</td>
                    <td className="text-right text-[var(--t-accent)]">{a}</td>
                    <td className="text-right text-[var(--t-cyan)]">{b}</td>
                    <td className="text-right text-[var(--t-muted)]">{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </>
      )}
    </div>
  );
};
