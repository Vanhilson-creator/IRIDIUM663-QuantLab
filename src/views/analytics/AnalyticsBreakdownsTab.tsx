import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Panel, SignedValue } from '../../components/terminal';
import { formatCurrency, formatPct } from '../../core/math';
import {
  CHART_GRID_STROKE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from './analyticsShared';

interface RegimeRow {
  label: string;
  count: number;
  winRatePct: number;
  expectancy: number;
  netPnl: number;
}

interface AttrRow {
  label: string;
  count: number;
  winRatePct: number;
  avgHoldMin: number;
  expectancy: number;
  netPnl: number;
}

export interface AnalyticsBreakdownsTabProps {
  breakdowns: {
    byDirection: RegimeRow[];
    byWeekday: RegimeRow[];
    byVolatility: RegimeRow[];
    byMonth: RegimeRow[];
  };
  regimes: {
    sampleMatched: number;
    trendBuckets: RegimeRow[];
    volBuckets: RegimeRow[];
  } | null;
  sessionHeatmap: {
    hours: number[];
    weekdays: string[];
    cells: Record<string, { count: number; winRatePct: number; expectancy: number; netPnl: number }>;
    maxAbsPnl: number;
    bestHour: { hourEt: number; netPnl: number; count: number } | null;
    worstHour: { hourEt: number; netPnl: number; count: number } | null;
  } | null;
  tradeAttribution: {
    byDuration: AttrRow[];
    byExitReason: AttrRow[];
    maxWinStreak: number;
    avgWinStreak: number;
    maxLossStreak: number;
    avgLossStreak: number;
    streakHistogram: Array<{ length: string | number; wins: number; losses: number }>;
  } | null;
}

export const AnalyticsBreakdownsTab: React.FC<AnalyticsBreakdownsTabProps> = ({
  breakdowns,
  regimes,
  sessionHeatmap,
  tradeAttribution,
}) => {
  return (
    <div className="space-y-3">
      {regimes && regimes.sampleMatched > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {([
            ['REGIME', 'Trend vs. Chop (KER 14)', regimes.trendBuckets],
            ['VOL', 'ATR(14) Volatility Percentile', regimes.volBuckets],
          ] as Array<[string, string, RegimeRow[]]>).map(([code, title, rows]) => (
            <Panel
              key={title}
              code={code}
              title={title}
              subtitle={`${regimes.sampleMatched} matched`}
              bodyClassName="p-0"
            >
              <table className="term-table font-num">
                <thead>
                  <tr>
                    <th>REGIME</th>
                    <th className="text-right">TRADES</th>
                    <th className="text-right">WIN %</th>
                    <th className="text-right">EXP</th>
                    <th className="text-right">NET P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.label}>
                      <td className="text-[var(--t-accent)] font-bold">
                        {r.label}
                        {r.count < 20 && <span className="ml-1.5 text-[9px] text-[var(--t-warn)]">[LOW n]</span>}
                      </td>
                      <td className="text-right">{r.count}</td>
                      <td className="text-right">{formatPct(r.winRatePct, 1)}</td>
                      <td className="text-right">
                        <SignedValue value={r.expectancy} format={(abs) => formatCurrency(abs)} />
                      </td>
                      <td className="text-right font-bold">
                        <SignedValue value={r.netPnl} format={(abs) => formatCurrency(abs)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          ))}
        </div>
      )}

      {sessionHeatmap && sessionHeatmap.hours.length > 0 && (
        <Panel
          code="SESSION"
          title="ET Entry Hour × Weekday Edge Matrix"
          headerRight={
            <div className="flex flex-wrap items-center gap-3 text-[10px] font-num">
              {sessionHeatmap.bestHour && (
                <span className="text-[var(--t-gain)] font-bold">
                  BEST: {String(sessionHeatmap.bestHour.hourEt).padStart(2, '0')}:00 ET ({formatCurrency(sessionHeatmap.bestHour.netPnl, true)} · {sessionHeatmap.bestHour.count}tr)
                </span>
              )}
              {sessionHeatmap.worstHour && sessionHeatmap.worstHour.netPnl < 0 && (
                <span className="text-[var(--t-loss)] font-bold">
                  WORST: {String(sessionHeatmap.worstHour.hourEt).padStart(2, '0')}:00 ET ({formatCurrency(sessionHeatmap.worstHour.netPnl, true)} · {sessionHeatmap.worstHour.count}tr)
                </span>
              )}
            </div>
          }
          bodyClassName="p-0"
        >
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-num text-[10px]">
              <thead>
                <tr>
                  <th className="text-left text-[var(--t-cyan)] px-2 py-1.5 border-b border-r border-[var(--t-border)] bg-[var(--t-panel-alt)]">
                    HOUR (ET)
                  </th>
                  {sessionHeatmap.weekdays.map((wd) => (
                    <th
                      key={wd}
                      className="text-center text-[var(--t-muted)] px-2 py-1.5 border-b border-r last:border-r-0 border-[var(--t-border)] bg-[var(--t-panel-alt)]"
                    >
                      {wd.toUpperCase()}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sessionHeatmap.hours.map((hr) => (
                  <tr key={hr}>
                    <td className="text-[var(--t-accent)] font-bold px-2 py-1.5 border-b border-r border-[var(--t-rule)] bg-[var(--t-panel-alt)] whitespace-nowrap">
                      {String(hr).padStart(2, '0')}:00
                    </td>
                    {sessionHeatmap.weekdays.map((wd) => {
                      const cell = sessionHeatmap.cells[`${wd}-${hr}`];
                      if (!cell) {
                        return (
                          <td
                            key={wd}
                            className="text-center text-[var(--t-dim)] px-2 py-1.5 border-b border-r last:border-r-0 border-[var(--t-rule)]"
                          >
                            —
                          </td>
                        );
                      }
                      const ratio = Math.min(1, Math.abs(cell.netPnl) / Math.max(1, sessionHeatmap.maxAbsPnl));
                      const isPos = cell.netPnl >= 0;
                      return (
                        <td
                          key={wd}
                          title={`${wd} ${String(hr).padStart(2, '0')}:00 ET · ${cell.count} trades · ${cell.winRatePct.toFixed(1)}% win · Exp ${formatCurrency(cell.expectancy, true)}`}
                          className="px-2 py-1.5 border-b border-r last:border-r-0 border-[var(--t-rule)] text-center bg-[var(--t-panel)]"
                          style={{
                            borderLeftWidth: Math.max(2, Math.round(ratio * 5)),
                            borderLeftColor: isPos ? 'var(--t-gain)' : 'var(--t-loss)',
                          }}
                        >
                          <div className="font-bold">
                            <SignedValue value={cell.netPnl} format={(abs) => formatCurrency(abs)} />
                          </div>
                          <div className="text-[9px] text-[var(--t-muted)]">
                            {cell.count}tr · {cell.winRatePct.toFixed(0)}%
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {tradeAttribution &&
        (tradeAttribution.byDuration.length > 0 || tradeAttribution.byExitReason.length > 0) && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {([
                ['ATTR', 'By Holding Duration', tradeAttribution.byDuration],
                ['EXITS', 'By Exit Reason', tradeAttribution.byExitReason],
              ] as Array<[string, string, AttrRow[]]>).map(([code, title, rows]) => (
                <Panel key={title} code={code} title={title} bodyClassName="p-0">
                  <table className="term-table font-num">
                    <thead>
                      <tr>
                        <th>Bucket</th>
                        <th className="text-right">Trades</th>
                        <th className="text-right">Win %</th>
                        <th className="text-right">Avg Hold</th>
                        <th className="text-right">Exp</th>
                        <th className="text-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.label}>
                          <td className="text-[var(--t-accent)] font-bold">
                            {r.label}
                            {r.count < 20 && <span className="ml-1 text-[9px] text-[var(--t-warn)]">[n&lt;20]</span>}
                          </td>
                          <td className="text-right">{r.count}</td>
                          <td className="text-right">{formatPct(r.winRatePct, 1)}</td>
                          <td className="text-right text-[var(--t-muted)]">{r.avgHoldMin}m</td>
                          <td className="text-right">
                            <SignedValue value={r.expectancy} format={(abs) => formatCurrency(abs)} />
                          </td>
                          <td className="text-right font-bold">
                            <SignedValue value={r.netPnl} format={(abs) => formatCurrency(abs)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Panel>
              ))}
            </div>

            <Panel
              code="STREAKS"
              title="Consecutive Win / Loss Streak Distribution"
              headerRight={
                <div className="flex items-center gap-3 text-[10px] font-num">
                  <span className="text-[var(--t-gain)] font-bold">
                    MAX WIN: {tradeAttribution.maxWinStreak} (AVG {tradeAttribution.avgWinStreak})
                  </span>
                  <span className="text-[var(--t-loss)] font-bold">
                    MAX LOSS: {tradeAttribution.maxLossStreak} (AVG {tradeAttribution.avgLossStreak})
                  </span>
                </div>
              }
            >
              {tradeAttribution.streakHistogram.length > 0 ? (
                <div className="h-[175px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={tradeAttribution.streakHistogram}
                      margin={{ top: 6, right: 12, left: 4, bottom: 2 }}
                    >
                      <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                      <XAxis
                        dataKey="length"
                        tick={CHART_TICK_STYLE}
                        tickFormatter={(v) => `${v} in a row`}
                      />
                      <YAxis allowDecimals={false} tick={CHART_TICK_STYLE} />
                      <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                      <Bar dataKey="wins" name="Win Streaks" fill="var(--t-gain)" isAnimationActive={false} />
                      <Bar dataKey="losses" name="Loss Streaks" fill="var(--t-loss)" isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="text-[11px] font-num text-[var(--t-muted)] py-4 text-center">
                  INSUFFICIENT DATA — no streak histogram observations available.
                </div>
              )}
            </Panel>
          </div>
        )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {([
          ['DIR', 'By Direction', breakdowns.byDirection],
          ['DOW', 'By Weekday (ET Entry)', breakdowns.byWeekday],
          ['VOL-B', 'By Volatility Regime', breakdowns.byVolatility],
          ['MO', 'By Month', breakdowns.byMonth],
        ] as Array<[string, string, RegimeRow[]]>).map(([code, title, rows]) => (
          <Panel key={title} code={code} title={title} bodyClassName="p-0">
            <table className="term-table font-num">
              <thead>
                <tr>
                  <th>Bucket</th>
                  <th className="text-right">Trades</th>
                  <th className="text-right">Win %</th>
                  <th className="text-right">Expectancy</th>
                  <th className="text-right">Net P&amp;L</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.label}>
                    <td className="text-[var(--t-text)]">
                      {r.label}
                      {r.count < 20 && <span className="ml-1 text-[9px] text-[var(--t-warn)]">[n&lt;20]</span>}
                    </td>
                    <td className="text-right">{r.count}</td>
                    <td className="text-right">{formatPct(r.winRatePct, 1)}</td>
                    <td className="text-right">
                      <SignedValue value={r.expectancy} format={(abs) => formatCurrency(abs)} />
                    </td>
                    <td className="text-right font-bold">
                      <SignedValue value={r.netPnl} format={(abs) => formatCurrency(abs)} />
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-center py-6 text-[var(--t-muted)]">
                      No trades in bucket.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </Panel>
        ))}
      </div>
    </div>
  );
};
