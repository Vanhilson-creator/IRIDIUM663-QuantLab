import React from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import type {
  BestWorstPeriods,
  DrawdownEvent,
  RollingTradeMetricPoint,
  SideSplitMetrics,
} from '../../core/analytics';
import { formatCurrency } from '../../core/math';
import { CHART_GRID_STROKE, CHART_TICK_STYLE, CHART_TOOLTIP_STYLE } from './analyticsShared';
import { ANALYTICS_INFO } from './analyticsDocs';
import { exportCsv } from './analyticsCsv';

interface InstitutionalRollingAndTablesProps {
  runId: string;
  rollingWindow: number;
  rolling: RollingTradeMetricPoint[];
  longSplit: SideSplitMetrics;
  shortSplit: SideSplitMetrics;
  top5Drawdowns: DrawdownEvent[];
  bestWorst: BestWorstPeriods;
}

const fmtNum = (v: number | null, d = 2) => (v === null || !Number.isFinite(v) ? '—' : v.toFixed(d));
const fmtPct = (v: number | null, d = 1) =>
  v === null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(d)}%`;

export const InstitutionalRollingAndTables: React.FC<InstitutionalRollingAndTablesProps> = ({
  runId,
  rollingWindow,
  rolling,
  longSplit,
  shortSplit,
  top5Drawdowns,
  bestWorst,
}) => {
  const chartData = rolling.map((r) => ({
    label: `#${r.index + 1}`,
    expectancyUsd: r.expectancyUsd,
    winRatePct: r.winRate !== null ? r.winRate * 100 : null,
    tradeSharpe: r.tradeSharpe,
  }));

  return (
    <div className="space-y-2.5">
      <Panel
        code="ROLL"
        title={`Rolling Expectancy, Win Rate & Trade Sharpe (W=${rollingWindow} trades)`}
        info={ANALYTICS_INFO.chartRolling}
        caption="Good shape: rolling expectancy and Sharpe stay positive and stable across regimes; bad shape: sustained downward drift toward zero or negative."
        headerRight={
          <button
            type="button"
            onClick={() =>
              exportCsv(
                `${runId}_rolling_w${rollingWindow}.csv`,
                ['index', 'tradeId', 'timestampUtc', 'expectancyUsd', 'expectancyR', 'winRate', 'tradeSharpe'],
                rolling.map((r) => [
                  r.index + 1,
                  r.tradeId,
                  r.timestampUtc,
                  r.expectancyUsd ?? '',
                  r.expectancyR ?? '',
                  r.winRate ?? '',
                  r.tradeSharpe ?? '',
                ])
              )
            }
            className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
          >
            <Download className="w-3 h-3" /> CSV
          </button>
        }
      >
        {rolling.length < 2 ? (
          <SmallSampleBanner
            count={rolling.length}
            minRecommended={2}
            insufficient
            reason={`Needs at least ${rollingWindow + 1} closed trades for rolling window W=${rollingWindow}. Lower the window or test a longer sample.`}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div>
              <div className="text-[9.5px] font-num uppercase text-[var(--t-muted)] mb-1">
                Rolling Expectancy ($)
              </div>
              <div className="h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                    <XAxis dataKey="label" tick={CHART_TICK_STYLE} minTickGap={24} />
                    <YAxis tick={CHART_TICK_STYLE} width={44} />
                    <ReferenceLine y={0} stroke="var(--t-dim)" strokeDasharray="3 3" />
                    <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                    <Line type="monotone" dataKey="expectancyUsd" stroke="var(--t-accent)" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div>
              <div className="text-[9.5px] font-num uppercase text-[var(--t-muted)] mb-1">
                Rolling Win Rate (%)
              </div>
              <div className="h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                    <XAxis dataKey="label" tick={CHART_TICK_STYLE} minTickGap={24} />
                    <YAxis tick={CHART_TICK_STYLE} domain={[0, 100]} width={36} />
                    <ReferenceLine y={50} stroke="var(--t-dim)" strokeDasharray="3 3" />
                    <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                    <Line type="monotone" dataKey="winRatePct" stroke="var(--t-cyan)" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div>
              <div className="text-[9.5px] font-num uppercase text-[var(--t-muted)] mb-1">
                Rolling Trade Sharpe
              </div>
              <div className="h-40">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                    <XAxis dataKey="label" tick={CHART_TICK_STYLE} minTickGap={24} />
                    <YAxis tick={CHART_TICK_STYLE} width={36} />
                    <ReferenceLine y={0} stroke="var(--t-dim)" strokeDasharray="3 3" />
                    <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                    <Line type="monotone" dataKey="tradeSharpe" stroke="var(--t-gain)" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <Panel
          code="L/S"
          title="Long vs. Short Comparison"
          info={ANALYTICS_INFO.longShort}
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_long_short.csv`,
                  ['side', 'trades', 'netProfit', 'winRate', 'profitFactor', 'expectancyUsd', 'expectancyR', 'avgWin', 'avgLoss', 'payoffRatio'],
                  [longSplit, shortSplit].map((s) => [
                    s.side,
                    s.tradeCount,
                    s.netProfit,
                    s.winRate ?? '',
                    s.profitFactor ?? '',
                    s.expectancyUsd ?? '',
                    s.expectancyR ?? '',
                    s.avgWin ?? '',
                    s.avgLoss ?? '',
                    s.payoffRatio ?? '',
                  ])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
          bodyClassName="p-0"
        >
          <table className="term-table font-num text-[11px] tabular-nums">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="text-right">Long ({longSplit.tradeCount})</th>
                <th className="text-right">Short ({shortSplit.tradeCount})</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="text-[var(--t-muted)]">Net Profit</td>
                <td className="text-right"><SignedValue value={longSplit.netProfit} format={(v) => formatCurrency(v)} /></td>
                <td className="text-right"><SignedValue value={shortSplit.netProfit} format={(v) => formatCurrency(v)} /></td>
              </tr>
              <tr>
                <td className="text-[var(--t-muted)]">Win Rate</td>
                <td className="text-right">{fmtPct(longSplit.winRate)}</td>
                <td className="text-right">{fmtPct(shortSplit.winRate)}</td>
              </tr>
              <tr>
                <td className="text-[var(--t-muted)]">Profit Factor</td>
                <td className="text-right">{fmtNum(longSplit.profitFactor)}</td>
                <td className="text-right">{fmtNum(shortSplit.profitFactor)}</td>
              </tr>
              <tr>
                <td className="text-[var(--t-muted)]">Expectancy ($)</td>
                <td className="text-right"><SignedValue value={longSplit.expectancyUsd} format={(v) => formatCurrency(v)} /></td>
                <td className="text-right"><SignedValue value={shortSplit.expectancyUsd} format={(v) => formatCurrency(v)} /></td>
              </tr>
              <tr>
                <td className="text-[var(--t-muted)]">Expectancy (R)</td>
                <td className="text-right">{longSplit.expectancyR !== null ? `${longSplit.expectancyR.toFixed(2)}R` : '—'}</td>
                <td className="text-right">{shortSplit.expectancyR !== null ? `${shortSplit.expectancyR.toFixed(2)}R` : '—'}</td>
              </tr>
              <tr>
                <td className="text-[var(--t-muted)]">Avg Win / Avg Loss</td>
                <td className="text-right">{longSplit.avgWin !== null ? formatCurrency(longSplit.avgWin) : '—'} / {longSplit.avgLoss !== null ? formatCurrency(longSplit.avgLoss) : '—'}</td>
                <td className="text-right">{shortSplit.avgWin !== null ? formatCurrency(shortSplit.avgWin) : '—'} / {shortSplit.avgLoss !== null ? formatCurrency(shortSplit.avgLoss) : '—'}</td>
              </tr>
              <tr>
                <td className="text-[var(--t-muted)]">Payoff Ratio</td>
                <td className="text-right">{fmtNum(longSplit.payoffRatio)}</td>
                <td className="text-right">{fmtNum(shortSplit.payoffRatio)}</td>
              </tr>
            </tbody>
          </table>
        </Panel>

        <Panel
          code="DD5"
          title="Top 5 Drawdowns"
          info={ANALYTICS_INFO.topDrawdowns}
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_top5_drawdowns.csv`,
                  ['rank', 'startUtc', 'troughUtc', 'recoveryUtc', 'depthAbs', 'depthPct', 'durationBars', 'durationDays', 'recovered'],
                  top5Drawdowns.map((d) => [
                    d.rank,
                    d.startUtc,
                    d.troughUtc,
                    d.recoveryUtc ?? 'UNRECOVERED',
                    d.depthAbs,
                    d.depthPct,
                    d.durationBars,
                    d.durationDays.toFixed(1),
                    d.recovered,
                  ])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
          bodyClassName="p-0"
        >
          {top5Drawdowns.length === 0 ? (
            <div className="p-3">
              <SmallSampleBanner
                count={0}
                minRecommended={1}
                insufficient
                reason="No peak-to-trough drawdown episodes occurred in this equity series."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="term-table font-num text-[10.5px] tabular-nums">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Peak</th>
                    <th>Trough</th>
                    <th>Recovery</th>
                    <th className="text-right">Depth $</th>
                    <th className="text-right">Depth %</th>
                    <th className="text-right">Bars</th>
                    <th className="text-right">Days</th>
                  </tr>
                </thead>
                <tbody>
                  {top5Drawdowns.map((d) => (
                    <tr key={d.rank}>
                      <td className="font-bold text-[var(--t-accent)]">{d.rank}</td>
                      <td>{d.startUtc.slice(0, 10)}</td>
                      <td>{d.troughUtc.slice(0, 10)}</td>
                      <td className={d.recovered ? 'text-[var(--t-text)]' : 'text-[var(--t-loss)] font-bold'}>
                        {d.recoveryUtc ? d.recoveryUtc.slice(0, 10) : 'UNRECOVERED'}
                      </td>
                      <td className="text-right text-[var(--t-loss)]">−{formatCurrency(d.depthAbs)}</td>
                      <td className="text-right text-[var(--t-loss)] font-bold">−{d.depthPct.toFixed(2)}%</td>
                      <td className="text-right">{d.durationBars}</td>
                      <td className="text-right">{d.durationDays.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[var(--t-border)] border-t border-[var(--t-border)] font-num text-[10.5px]">
            <div className="bg-[var(--t-panel)] px-2.5 py-1.5">
              <div className="text-[9px] text-[var(--t-muted)] uppercase">Best Day</div>
              <SignedValue value={bestWorst.bestDay?.netPnl} format={(v) => formatCurrency(v)} />
              <div className="text-[9px] text-[var(--t-dim)]">{bestWorst.bestDay?.key ?? '—'}</div>
            </div>
            <div className="bg-[var(--t-panel)] px-2.5 py-1.5">
              <div className="text-[9px] text-[var(--t-muted)] uppercase">Worst Day</div>
              <SignedValue value={bestWorst.worstDay?.netPnl} format={(v) => formatCurrency(v)} />
              <div className="text-[9px] text-[var(--t-dim)]">{bestWorst.worstDay?.key ?? '—'}</div>
            </div>
            <div className="bg-[var(--t-panel)] px-2.5 py-1.5">
              <div className="text-[9px] text-[var(--t-muted)] uppercase">Best Month</div>
              <SignedValue value={bestWorst.bestMonth?.netPnl} format={(v) => formatCurrency(v)} />
              <div className="text-[9px] text-[var(--t-dim)]">{bestWorst.bestMonth?.key ?? '—'}</div>
            </div>
            <div className="bg-[var(--t-panel)] px-2.5 py-1.5">
              <div className="text-[9px] text-[var(--t-muted)] uppercase">Worst Month</div>
              <SignedValue value={bestWorst.worstMonth?.netPnl} format={(v) => formatCurrency(v)} />
              <div className="text-[9px] text-[var(--t-dim)]">{bestWorst.worstMonth?.key ?? '—'}</div>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
};
