import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Lock } from 'lucide-react';
import { DataTable, DataTableColumn, Panel } from '../../components/terminal';
import type { StrategySummaryData } from '../../core/analytics';
import { formatCurrency, formatPct } from '../../core/math';
import { CHART_GRID_STROKE, CHART_TICK_STYLE, CHART_TOOLTIP_STYLE } from '../analytics/analyticsShared';
import { SUMMARY_INFO } from './summaryInfoDocs';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface EquitySectionProps {
  summary: StrategySummaryData;
}

export const SummaryEquitySection: React.FC<EquitySectionProps> = ({ summary }) => {
  const { equity, drawdown, header } = summary;
  const isPositive =
    equity.points.length >= 2
      ? equity.points[equity.points.length - 1].equity >= equity.points[0].equity
      : true;
  const eqColor = isPositive ? 'var(--t-gain)' : 'var(--t-loss)';
  const firstLabel = equity.points[0]?.label;
  const lastLabel = equity.points[equity.points.length - 1]?.label;
  const totalBars = equity.isBarCount + equity.holdoutBarCount;
  const holdoutPctLabel =
    totalBars > 0 ? `${Math.round((equity.holdoutBarCount / totalBars) * 100)}%` : 'Holdout';

  const subtitle = equity.holdoutSealed
    ? `IS: ${equity.isBarCount.toLocaleString()} bars · Sealed Holdout (${holdoutPctLabel}) hidden`
    : equity.holdoutBarCount > 0
    ? `IS: ${equity.isBarCount.toLocaleString()} bars · Holdout: ${equity.holdoutBarCount.toLocaleString()} bars (unsealed)`
    : `${equity.points.length} snapshots`;

  return (
    <Panel
      code="EQ"
      title="Equity Curve & Underwater Drawdown"
      subtitle={subtitle}
      info={SUMMARY_INFO.equityDrawdown}
      collapsible={false}
    >
      {equity.points.length < 2 ? (
        <div className="h-[220px] flex flex-col items-center justify-center text-[11px] text-[var(--t-muted)] border border-[var(--t-rule)] bg-[var(--t-panel-alt)]">
          <div className="font-bold text-[var(--t-text)]">Not available</div>
          <div className="mt-1">
            At least 2 equity snapshots are required to plot the curve (found {equity.points.length}).
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
          <div className={equity.holdoutSealed ? 'lg:col-span-9 min-w-0 space-y-2' : 'lg:col-span-12 min-w-0 space-y-2'}>
            {/* Equity Curve */}
            <div>
              <div className="flex items-center justify-between text-[9.5px] uppercase text-[var(--t-muted)] mb-1">
                <span>Account Equity ({header.instrumentSymbol} · {header.timeframe})</span>
                <span className="font-num flex items-center gap-3">
                  <span>
                    <strong className="text-[var(--t-text)]">Max DD:</strong>{' '}
                    <span style={{ color: 'var(--t-loss)' }}>
                      {drawdown.maxDrawdown ? `−${drawdown.maxDrawdown.depthPct.toFixed(2)}%` : '0.00%'}
                    </span>
                  </span>
                  <span>
                    <strong className="text-[var(--t-text)]">Time Underwater:</strong>{' '}
                    {drawdown.timeUnderWaterPct !== null ? `${drawdown.timeUnderWaterPct.toFixed(1)}%` : 'N/A'}
                  </span>
                </span>
              </div>
              <div className="h-[210px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={equity.points} syncId="sum-eq-dd" margin={{ top: 6, right: 12, left: 8, bottom: 14 }}>
                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                    <XAxis
                      dataKey="label"
                      tick={CHART_TICK_STYLE}
                      minTickGap={36}
                      label={{ value: 'Date (UTC)', position: 'insideBottom', offset: -8, fill: 'var(--t-muted)', fontSize: 9.5 }}
                    />
                    <YAxis
                      tick={CHART_TICK_STYLE}
                      width={64}
                      domain={['auto', 'auto']}
                      tickFormatter={(v) => `$${Math.round(Number(v)).toLocaleString()}`}
                      label={{ value: 'Equity ($)', angle: -90, position: 'insideLeft', offset: 2, fill: 'var(--t-muted)', fontSize: 9.5 }}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      formatter={(v, _name, item) => [
                        `${formatCurrency(Number(v ?? 0))}${item?.payload?.segment === 'HOLDOUT' ? ' (HOLDOUT)' : ' (IS)'}`,
                        'Equity',
                      ]}
                      labelFormatter={(_l, payload) => String(payload?.[0]?.payload?.timestampUtc ?? '').slice(0, 16).replace('T', ' ') + ' UTC'}
                    />
                    {!equity.holdoutSealed && equity.holdoutBoundaryLabel && lastLabel && (
                      <ReferenceArea
                        x1={equity.holdoutBoundaryLabel}
                        x2={lastLabel}
                        fill="var(--t-warn)"
                        fillOpacity={0.09}
                      />
                    )}
                    {!equity.holdoutSealed && equity.holdoutBoundaryLabel && (
                      <ReferenceLine
                        x={equity.holdoutBoundaryLabel}
                        stroke="var(--t-warn)"
                        strokeDasharray="4 2"
                        label={{ value: 'HOLDOUT', position: 'insideTopRight', fill: 'var(--t-warn)', fontSize: 9 }}
                      />
                    )}
                    <Area
                      type="monotone"
                      dataKey="equity"
                      stroke={eqColor}
                      strokeWidth={1.6}
                      fill={eqColor}
                      fillOpacity={0.14}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Underwater Drawdown */}
            <div>
              <div className="flex items-center justify-between text-[9.5px] uppercase text-[var(--t-muted)] mb-1">
                <span>Underwater Drawdown (%)</span>
                <span className="font-num">
                  {firstLabel && lastLabel ? `${firstLabel} → ${lastLabel}` : ''}
                </span>
              </div>
              <div className="h-[115px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={equity.points} syncId="sum-eq-dd" margin={{ top: 4, right: 12, left: 8, bottom: 16 }}>
                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                    <XAxis
                      dataKey="label"
                      tick={CHART_TICK_STYLE}
                      minTickGap={36}
                      label={{ value: 'Date (UTC)', position: 'insideBottom', offset: -10, fill: 'var(--t-muted)', fontSize: 9.5 }}
                    />
                    <YAxis
                      tick={CHART_TICK_STYLE}
                      width={64}
                      tickFormatter={(v) => `${Number(v).toFixed(1)}%`}
                      label={{ value: 'DD (%)', angle: -90, position: 'insideLeft', offset: 2, fill: 'var(--t-muted)', fontSize: 9.5 }}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      formatter={(v) => [`${Number(v ?? 0).toFixed(2)}%`, 'Drawdown']}
                      labelFormatter={(_l, payload) => String(payload?.[0]?.payload?.timestampUtc ?? '').slice(0, 16).replace('T', ' ') + ' UTC'}
                    />
                    <ReferenceLine y={0} stroke="var(--t-border-strong)" />
                    {!equity.holdoutSealed && equity.holdoutBoundaryLabel && (
                      <ReferenceLine x={equity.holdoutBoundaryLabel} stroke="var(--t-warn)" strokeDasharray="4 2" />
                    )}
                    <Area
                      type="monotone"
                      dataKey="drawdownPct"
                      stroke="var(--t-loss)"
                      strokeWidth={1.2}
                      fill="var(--t-loss)"
                      fillOpacity={0.22}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Sealed holdout panel — tail values are strictly masked */}
          {equity.holdoutSealed && (
            <div className="lg:col-span-3 border border-dashed border-[var(--t-border-strong)] bg-[var(--t-panel-alt)] p-3 flex flex-col items-center justify-center text-center gap-2 min-h-[160px]">
              <Lock className="w-5 h-5 text-[var(--t-warn)]" />
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--t-text)]">
                Sealed Holdout ({holdoutPctLabel})
              </div>
              <p className="text-[10px] text-[var(--t-muted)] leading-relaxed">
                Final {equity.holdoutBarCount.toLocaleString()} bar(s)
                {equity.holdoutHiddenPoints > 0 ? ` (${equity.holdoutHiddenPoints} equity point(s))` : ''} are hidden from view to prevent data leakage during tuning.
              </p>
              {equity.holdoutBoundaryUtc && (
                <div className="text-[9.5px] font-num text-[var(--t-dim)]">
                  Boundary: {equity.holdoutBoundaryUtc.slice(0, 10)}
                </div>
              )}
              <div className="text-[9.5px] text-[var(--t-warn)] font-semibold">
                Unseal explicitly in Analytics → Scorecard
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
};

interface PerformanceSectionProps {
  summary: StrategySummaryData;
}

export const SummaryPerformanceSection: React.FC<PerformanceSectionProps> = ({ summary }) => {
  const { performance, hasTrades, sectionsHaveWarnings } = summary;
  const { timeBreakdowns, rMultipleHistogram, rMultipleCount, quality, longSplit, shortSplit } = performance;

  // Build Year x Month heatmap grid directly from timeBreakdowns.monthlyReturns
  const { years, monthLookup, maxAbsMonth } = useMemo(() => {
    const map = new Map<string, { netPnl: number; returnPct: number | null; tradeCount: number }>();
    const yrSet = new Set<number>();
    let maxA = 1;
    for (const m of timeBreakdowns.monthlyReturns) {
      yrSet.add(m.year);
      map.set(`${m.year}-${m.month}`, { netPnl: m.netPnl, returnPct: m.returnPct, tradeCount: m.tradeCount });
      if (Math.abs(m.netPnl) > maxA) maxA = Math.abs(m.netPnl);
    }
    return {
      years: Array.from(yrSet).sort((a, b) => a - b),
      monthLookup: map,
      maxAbsMonth: maxA,
    };
  }, [timeBreakdowns.monthlyReturns]);

  const sideRows = useMemo(
    () => [
      { key: 'long', label: 'Long', ...longSplit },
      { key: 'short', label: 'Short', ...shortSplit },
    ],
    [longSplit, shortSplit]
  );

  const sideCols: DataTableColumn<(typeof sideRows)[number]>[] = [
    { key: 'side', label: 'Side', render: (r) => <span className="font-bold uppercase">{r.label}</span> },
    { key: 'n', label: 'Trades', align: 'right', render: (r) => r.tradeCount },
    {
      key: 'pnl',
      label: 'Net P&L',
      align: 'right',
      render: (r) =>
        r.tradeCount === 0 ? (
          <span className="text-[var(--t-muted)]">Not available</span>
        ) : (
          <span style={{ color: r.netProfit >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }} className="font-semibold">
            {formatCurrency(r.netProfit, true)}
          </span>
        ),
    },
    {
      key: 'wr',
      label: 'Win %',
      align: 'right',
      render: (r) => (r.winRate !== null ? formatPct(r.winRate * 100, 1) : 'Not available'),
    },
    {
      key: 'pf',
      label: 'PF',
      align: 'right',
      render: (r) => (r.profitFactor !== null ? r.profitFactor.toFixed(2) : 'Not available'),
    },
    {
      key: 'exp',
      label: 'Exp ($)',
      align: 'right',
      render: (r) =>
        r.expectancyUsd !== null ? (
          <span style={{ color: r.expectancyUsd >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}>
            {formatCurrency(r.expectancyUsd, true)}
          </span>
        ) : (
          'Not available'
        ),
    },
  ];

  const scatterWins = useMemo(() => quality.points.filter((p) => p.outcome === 'win'), [quality.points]);
  const scatterLosses = useMemo(() => quality.points.filter((p) => p.outcome === 'loss'), [quality.points]);
  const scatterBe = useMemo(() => quality.points.filter((p) => p.outcome === 'breakeven'), [quality.points]);

  const weekdayData = timeBreakdowns.byDayOfWeek.map((b) => ({
    label: b.label.slice(0, 3),
    netPnl: b.netPnl,
    tradeCount: b.tradeCount,
  }));

  const hourData = timeBreakdowns.byHourOfDay.map((b) => ({
    label: b.label.slice(0, 2),
    netPnl: b.netPnl,
    tradeCount: b.tradeCount,
  }));

  const heatBg = (val: number) => {
    const ratio = Math.min(1, Math.abs(val) / maxAbsMonth);
    const alpha = 0.14 + ratio * 0.42;
    return val >= 0
      ? `color-mix(in srgb, var(--t-gain) ${Math.round(alpha * 100)}%, transparent)`
      : `color-mix(in srgb, var(--t-loss) ${Math.round(alpha * 100)}%, transparent)`;
  };

  return (
    <Panel
      code="PERF"
      title="Performance Breakdown"
      subtitle={sectionsHaveWarnings.performance ? 'Auto-expanded (attention needed)' : 'Monthly, R-dist, side, timing, MAE/MFE'}
      defaultCollapsed={!sectionsHaveWarnings.performance}
    >
      {!hasTrades ? (
        <div className="py-6 text-center text-[11px] text-[var(--t-muted)] border border-[var(--t-rule)] bg-[var(--t-panel-alt)]">
          <strong className="text-[var(--t-text)]">Not available</strong> — Zero closed trades recorded in this run.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Monthly Returns Heatmap */}
          <div>
            <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)] mb-1.5">
              Monthly Net P&amp;L Heatmap ({timeBreakdowns.timezone})
            </div>
            {years.length === 0 ? (
              <div className="text-[10.5px] text-[var(--t-muted)]">Not available — No monthly trade buckets.</div>
            ) : (
              <div className="overflow-x-auto border border-[var(--t-rule)]">
                <table className="w-full text-[10px] font-num border-collapse">
                  <thead>
                    <tr className="bg-[var(--t-panel-alt)] text-[var(--t-muted)]">
                      <th className="px-2 py-1 text-left border-b border-r border-[var(--t-rule)]">Year</th>
                      {MONTH_NAMES.map((mn) => (
                        <th key={mn} className="px-1.5 py-1 text-right border-b border-r border-[var(--t-rule)]">
                          {mn}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {years.map((yr) => (
                      <tr key={yr} className="border-b border-[var(--t-rule)] last:border-b-0">
                        <td className="px-2 py-1 font-bold text-[var(--t-text)] border-r border-[var(--t-rule)] bg-[var(--t-panel-alt)]">
                          {yr}
                        </td>
                        {MONTH_NAMES.map((_, mIdx) => {
                          const cell = monthLookup.get(`${yr}-${mIdx + 1}`);
                          if (!cell) {
                            return (
                              <td key={mIdx} className="px-1.5 py-1 text-right text-[var(--t-dim)] border-r border-[var(--t-rule)] last:border-r-0">
                                —
                              </td>
                            );
                          }
                          return (
                            <td
                              key={mIdx}
                              title={`${yr}-${String(mIdx + 1).padStart(2, '0')}: ${formatCurrency(cell.netPnl, true)} (${cell.tradeCount} trade${cell.tradeCount === 1 ? '' : 's'})`}
                              className="px-1.5 py-1 text-right font-semibold border-r border-[var(--t-rule)] last:border-r-0 whitespace-nowrap"
                              style={{
                                background: heatBg(cell.netPnl),
                                color: cell.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)',
                              }}
                            >
                              {cell.netPnl >= 0 ? '+' : '−'}${Math.abs(cell.netPnl) >= 1000 ? `${(Math.abs(cell.netPnl) / 1000).toFixed(1)}k` : Math.round(Math.abs(cell.netPnl))}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Row 2: R-Multiple Histogram + Long vs Short */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-6 min-w-0 border border-[var(--t-rule)] p-2">
              <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)] mb-1">
                R-Multiple Distribution (n = {rMultipleCount})
              </div>
              {rMultipleHistogram.length === 0 ? (
                <div className="h-[180px] flex items-center justify-center text-[10.5px] text-[var(--t-muted)]">
                  Not available — Trades lack initial risk (R) values.
                </div>
              ) : (
                <div className="h-[190px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={rMultipleHistogram} margin={{ top: 6, right: 8, left: 4, bottom: 18 }}>
                      <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                      <XAxis
                        dataKey="label"
                        tick={CHART_TICK_STYLE}
                        label={{ value: 'R-Multiple Bin', position: 'insideBottom', offset: -12, fill: 'var(--t-muted)', fontSize: 9.5 }}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        width={36}
                        allowDecimals={false}
                        label={{ value: 'Trades', angle: -90, position: 'insideLeft', offset: 6, fill: 'var(--t-muted)', fontSize: 9.5 }}
                      />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        formatter={(v) => [`${Number(v ?? 0)} trades`, 'Count']}
                      />
                      <Bar dataKey="count" isAnimationActive={false}>
                        {rMultipleHistogram.map((bin, idx) => (
                          <Cell key={idx} fill={bin.max <= 0 ? 'var(--t-loss)' : bin.min >= 0 ? 'var(--t-gain)' : 'var(--t-accent)'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 min-w-0 border border-[var(--t-rule)] p-2 flex flex-col justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)] mb-1.5">
                  Long vs Short Split
                </div>
                <DataTable columns={sideCols} rows={sideRows} rowKey={(r) => r.key} />
              </div>
              <div className="grid grid-cols-2 gap-2 mt-2 text-[10px] font-num">
                <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-1.5">
                  <div className="text-[var(--t-muted)] uppercase text-[9px]">Best Day</div>
                  <div className="font-bold text-[var(--t-gain)] mt-0.5">
                    {timeBreakdowns.bestWorst.bestDay
                      ? `${formatCurrency(timeBreakdowns.bestWorst.bestDay.netPnl, true)} (${timeBreakdowns.bestWorst.bestDay.key})`
                      : 'Not available'}
                  </div>
                </div>
                <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-1.5">
                  <div className="text-[var(--t-muted)] uppercase text-[9px]">Worst Day</div>
                  <div className="font-bold text-[var(--t-loss)] mt-0.5">
                    {timeBreakdowns.bestWorst.worstDay
                      ? `${formatCurrency(timeBreakdowns.bestWorst.worstDay.netPnl, true)} (${timeBreakdowns.bestWorst.worstDay.key})`
                      : 'Not available'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Row 3: Weekday & Hour Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="border border-[var(--t-rule)] p-2 min-w-0">
              <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)] mb-1">
                Net P&amp;L by Weekday ({timeBreakdowns.timezone})
              </div>
              {weekdayData.length === 0 ? (
                <div className="h-[170px] flex items-center justify-center text-[10.5px] text-[var(--t-muted)]">Not available</div>
              ) : (
                <div className="h-[180px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={weekdayData} margin={{ top: 6, right: 8, left: 8, bottom: 18 }}>
                      <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                      <XAxis
                        dataKey="label"
                        tick={CHART_TICK_STYLE}
                        label={{ value: 'Weekday', position: 'insideBottom', offset: -12, fill: 'var(--t-muted)', fontSize: 9.5 }}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        width={54}
                        tickFormatter={(v) => `$${Math.round(Number(v))}`}
                        label={{ value: 'Net ($)', angle: -90, position: 'insideLeft', offset: 2, fill: 'var(--t-muted)', fontSize: 9.5 }}
                      />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        formatter={(v, _n, item) => [
                          `${formatCurrency(Number(v ?? 0), true)} (n=${item?.payload?.tradeCount ?? 0})`,
                          'Net P&L',
                        ]}
                      />
                      <ReferenceLine y={0} stroke="var(--t-border-strong)" />
                      <Bar dataKey="netPnl" isAnimationActive={false}>
                        {weekdayData.map((d, idx) => (
                          <Cell key={idx} fill={d.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="border border-[var(--t-rule)] p-2 min-w-0">
              <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)] mb-1">
                Net P&amp;L by Entry Hour ({timeBreakdowns.timezone})
              </div>
              {hourData.length === 0 ? (
                <div className="h-[170px] flex items-center justify-center text-[10.5px] text-[var(--t-muted)]">Not available</div>
              ) : (
                <div className="h-[180px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={hourData} margin={{ top: 6, right: 8, left: 8, bottom: 18 }}>
                      <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                      <XAxis
                        dataKey="label"
                        tick={CHART_TICK_STYLE}
                        label={{ value: 'Hour', position: 'insideBottom', offset: -12, fill: 'var(--t-muted)', fontSize: 9.5 }}
                      />
                      <YAxis
                        tick={CHART_TICK_STYLE}
                        width={54}
                        tickFormatter={(v) => `$${Math.round(Number(v))}`}
                        label={{ value: 'Net ($)', angle: -90, position: 'insideLeft', offset: 2, fill: 'var(--t-muted)', fontSize: 9.5 }}
                      />
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        formatter={(v, _n, item) => [
                          `${formatCurrency(Number(v ?? 0), true)} (n=${item?.payload?.tradeCount ?? 0})`,
                          'Net P&L',
                        ]}
                      />
                      <ReferenceLine y={0} stroke="var(--t-border-strong)" />
                      <Bar dataKey="netPnl" isAnimationActive={false}>
                        {hourData.map((d, idx) => (
                          <Cell key={idx} fill={d.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Row 4: MAE / MFE Scatter */}
          <div className="border border-[var(--t-rule)] p-2 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
              <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)]">
                MAE vs MFE Excursion Scatter (n = {quality.points.length})
              </div>
              <div className="flex items-center gap-3 text-[9.5px] font-num">
                <span style={{ color: 'var(--t-gain)' }}>● Wins ({scatterWins.length})</span>
                <span style={{ color: 'var(--t-loss)' }}>● Losses ({scatterLosses.length})</span>
                <span style={{ color: 'var(--t-muted)' }}>● Breakeven ({scatterBe.length})</span>
              </div>
            </div>
            {quality.points.length === 0 ? (
              <div className="h-[190px] flex items-center justify-center text-[10.5px] text-[var(--t-muted)]">
                Not available — No excursion telemetry recorded.
              </div>
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 8, right: 16, left: 10, bottom: 20 }}>
                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                    <XAxis
                      type="number"
                      dataKey="maeCurrency"
                      name="MAE"
                      tick={CHART_TICK_STYLE}
                      tickFormatter={(v) => `$${Math.round(Number(v))}`}
                      label={{ value: 'Max Adverse Excursion ($)', position: 'insideBottom', offset: -12, fill: 'var(--t-muted)', fontSize: 9.5 }}
                    />
                    <YAxis
                      type="number"
                      dataKey="mfeCurrency"
                      name="MFE"
                      tick={CHART_TICK_STYLE}
                      width={60}
                      tickFormatter={(v) => `$${Math.round(Number(v))}`}
                      label={{ value: 'Max Favorable Excursion ($)', angle: -90, position: 'insideLeft', offset: 2, fill: 'var(--t-muted)', fontSize: 9.5 }}
                    />
                    <Tooltip
                      cursor={{ strokeDasharray: '2 2' }}
                      contentStyle={CHART_TOOLTIP_STYLE}
                      formatter={(v, name) => [formatCurrency(Number(v ?? 0)), String(name ?? '')]}
                    />
                    <Scatter name="Wins" data={scatterWins} fill="var(--t-gain)" isAnimationActive={false} />
                    <Scatter name="Losses" data={scatterLosses} fill="var(--t-loss)" isAnimationActive={false} />
                    <Scatter name="Breakeven" data={scatterBe} fill="var(--t-muted)" isAnimationActive={false} />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
};
