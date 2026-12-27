import React, { useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BacktestRunSummary } from '../../../types/quant';
import { fmtNum, fmtPct, fmtUsd, type PitchPalette } from './pitchStyles';
import type { PitchDeckData } from './usePitchDeckData';

interface PerfProps {
  run: BacktestRunSummary;
  data: PitchDeckData;
  palette: PitchPalette;
}

export const SlideResultsVsBenchmark: React.FC<PerfProps> = ({ run, data, palette }) => {
  const [unit, setUnit] = useState<'usd' | 'pct'>('usd');
  const m = run.metrics;
  const recon = data.pnlReconciliation;
  const benchRet = data.benchmarkReturnPct;
  const hasBench = data.equityChartPoints.some((p) => typeof p.benchmarkEquity === 'number');

  const headline =
    benchRet !== null
      ? `Strategy ${m.returnPct >= benchRet ? 'outperformed' : 'trailed'} buy-and-hold (${fmtPct(m.returnPct, 2, true)} vs ${fmtPct(benchRet, 2, true)})`
      : `Historical equity returned ${fmtPct(m.returnPct, 2, true)} across ${data.trades.length} closed trades`;

  const tooltipStyle = {
    background: palette.surface,
    border: `1px solid ${palette.border}`,
    color: palette.text,
    fontSize: 11,
    fontFamily: 'var(--t-font-num)',
    borderRadius: 0,
  };

  const chartData = data.equityChartPoints.map((pt) => ({
    date: pt.date,
    strategy: unit === 'usd' ? pt.equity : pt.returnPct,
    benchmark: unit === 'usd' ? pt.benchmarkEquity : pt.benchmarkReturnPct,
  }));

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3 pb-2.5" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <div className="space-y-1">
            <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
              04 · Results vs Benchmark
            </div>
            <h2 className="text-[24px] md:text-[26px] font-bold tracking-[-0.015em]" style={{ color: palette.text }}>
              {headline}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 font-num text-[10.5px]">
            <button
              type="button"
              onClick={() => setUnit('usd')}
              className="px-2.5 py-1 border cursor-pointer"
              style={{
                background: unit === 'usd' ? palette.accent : palette.surface,
                color: unit === 'usd' ? palette.accentText : palette.muted,
                borderColor: unit === 'usd' ? palette.accent : palette.border,
              }}
            >
              Equity ($)
            </button>
            <button
              type="button"
              onClick={() => setUnit('pct')}
              className="px-2.5 py-1 border cursor-pointer"
              style={{
                background: unit === 'pct' ? palette.accent : palette.surface,
                color: unit === 'pct' ? palette.accentText : palette.muted,
                borderColor: unit === 'pct' ? palette.accent : palette.border,
              }}
            >
              Return (%)
            </button>
          </div>
        </div>

        <div className="p-3" style={{ background: palette.surface, border: `1px solid ${palette.border}` }}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-num mb-2" style={{ color: palette.muted }}>
            <span className="uppercase">
              — Strategy ({unit === 'usd' ? '$' : '%'}) {hasBench ? '· -- Buy & Hold Benchmark' : '· Benchmark unavailable'}
            </span>
            <span
              className="px-1.5 py-0.5 border"
              style={{
                background: palette.surfaceAlt,
                borderColor: run.sourceType === 'synthetic' ? palette.loss : palette.border,
                color: run.sourceType === 'synthetic' ? palette.loss : palette.text,
              }}
            >
              Data source: {data.dataSourceLabel} · {data.dateRange.label}
            </span>
          </div>

          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid stroke={palette.grid} strokeDasharray="2 2" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: palette.muted, fontSize: 10 }}
                  minTickGap={48}
                  label={{ value: 'Date', position: 'insideBottomRight', offset: -2, fill: palette.dim, fontSize: 10 }}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fill: palette.muted, fontSize: 10 }}
                  tickFormatter={(v) => (unit === 'usd' ? `$${Math.round(Number(v)).toLocaleString()}` : `${Number(v).toFixed(1)}%`)}
                  width={82}
                  label={{ value: unit === 'usd' ? 'Equity ($)' : 'Return (%)', angle: -90, position: 'insideLeft', fill: palette.dim, fontSize: 10 }}
                />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v, name) => {
                    const num = Number(v ?? 0);
                    return [
                      unit === 'usd' ? fmtUsd(num) : fmtPct(num, 2, true),
                      name === 'benchmark' ? 'Buy & Hold Benchmark' : 'Strategy',
                    ];
                  }}
                />
                <ReferenceLine y={unit === 'usd' ? data.initialCapital : 0} stroke={palette.dim} strokeDasharray="3 3" />
                {hasBench && (
                  <Line
                    type="monotone"
                    dataKey="benchmark"
                    stroke={palette.muted}
                    strokeDasharray="5 4"
                    dot={false}
                    strokeWidth={1.6}
                    isAnimationActive={false}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="strategy"
                  stroke={recon.totalAccountPnl >= 0 ? palette.gain : palette.loss}
                  dot={false}
                  strokeWidth={2.4}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Explicit Closed + Open = Total reconciliation strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-px" style={{ background: palette.border, border: `1px solid ${palette.border}` }}>
        {[
          { label: 'Closed-Trade P&L', val: fmtUsd(recon.closedTradePnl, true), col: recon.closedTradePnl >= 0 ? palette.gain : palette.loss },
          { label: 'Open-Position P&L', val: fmtUsd(recon.openPositionPnl, true), col: recon.openPositionPnl === 0 ? palette.text : recon.openPositionPnl > 0 ? palette.gain : palette.loss },
          { label: 'Total Account P&L', val: fmtUsd(recon.totalAccountPnl, true), col: recon.totalAccountPnl >= 0 ? palette.gain : palette.loss },
          { label: 'Reconciliation', val: recon.isReconciled ? 'Exact (≤1¢)' : `Diff ${recon.diffCents}¢`, col: recon.isReconciled ? palette.gain : palette.loss },
          { label: 'Sharpe / PF', val: `${fmtNum(m.sharpeRatio)} / ${m.profitFactorLabel}`, col: palette.text },
        ].map((k) => (
          <div key={k.label} className="px-3 py-2.5" style={{ background: palette.surface }}>
            <div className="text-[9.5px] font-num uppercase" style={{ color: palette.muted }}>{k.label}</div>
            <div className="text-[14px] font-bold font-num tabular-nums mt-0.5" style={{ color: k.col }}>{k.val}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

export const SlideRiskWorstCase: React.FC<PerfProps> = ({ run, data, palette }) => {
  const m = run.metrics;
  const mcP95 = data.savedConf?.mcResult?.maxDdPctP95 ?? null;
  const mcP99 = data.savedConf?.mcResult?.maxDdPctP99 ?? null;
  const tooltipStyle = {
    background: palette.surface,
    border: `1px solid ${palette.border}`,
    color: palette.text,
    fontSize: 11,
    fontFamily: 'var(--t-font-num)',
    borderRadius: 0,
  };

  const chartData = data.equityChartPoints.map((pt) => ({
    date: pt.date,
    dd: pt.drawdownPct,
  }));

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-4">
      <div className="space-y-3">
        <div className="space-y-1 pb-2.5" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
            05 · Risk &amp; Worst Case
          </div>
          <h2 className="text-[24px] md:text-[26px] font-bold tracking-[-0.015em]" style={{ color: palette.text }}>
            Peak-to-trough drawdown reached {fmtPct(-Math.abs(m.maxDrawdownPct))} ({mcP95 !== null ? `MC P95: ${fmtPct(-mcP95)}` : 'Monte Carlo not run'})
          </h2>
        </div>

        <div className="p-3" style={{ background: palette.surface, border: `1px solid ${palette.border}` }}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-num mb-2" style={{ color: palette.muted }}>
            <span className="uppercase">Underwater Drawdown Profile (% from prior equity peak)</span>
            <span
              className="px-1.5 py-0.5 border"
              style={{
                background: palette.surfaceAlt,
                borderColor: run.sourceType === 'synthetic' ? palette.loss : palette.border,
                color: run.sourceType === 'synthetic' ? palette.loss : palette.text,
              }}
            >
              Data source: {data.dataSourceLabel} · {data.dateRange.label}
            </span>
          </div>

          <div className="h-[245px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <CartesianGrid stroke={palette.grid} strokeDasharray="2 2" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: palette.muted, fontSize: 10 }}
                  minTickGap={48}
                  label={{ value: 'Date', position: 'insideBottomRight', offset: -2, fill: palette.dim, fontSize: 10 }}
                />
                <YAxis
                  tick={{ fill: palette.muted, fontSize: 10 }}
                  tickFormatter={(v) => `${Number(v).toFixed(1)}%`}
                  width={72}
                  label={{ value: 'Drawdown %', angle: -90, position: 'insideLeft', fill: palette.dim, fontSize: 10 }}
                />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${Number(v ?? 0).toFixed(2)}%`, 'Drawdown']} />
                <ReferenceLine y={0} stroke={palette.dim} />
                <Area
                  type="monotone"
                  dataKey="dd"
                  stroke={palette.loss}
                  fill={palette.loss}
                  fillOpacity={0.22}
                  strokeWidth={1.8}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-px" style={{ background: palette.border, border: `1px solid ${palette.border}` }}>
        {[
          { label: 'Max Historical DD (%)', val: fmtPct(-Math.abs(m.maxDrawdownPct)), sub: fmtUsd(-Math.abs(m.maxDrawdownAbs)), col: palette.loss },
          { label: 'Monte Carlo P95 DD', val: mcP95 !== null ? fmtPct(-mcP95) : 'Not run', sub: mcP99 !== null ? `P99: ${fmtPct(-mcP99)}` : 'Run in Confidence tab', col: palette.text },
          { label: 'Ulcer Index', val: fmtNum(data.ddAnalysis.ulcerIndex), sub: `TUW: ${fmtPct(data.ddAnalysis.timeUnderWaterPct, 1)}`, col: palette.text },
          { label: 'Max Losing Streak', val: `${data.tradeMetrics.maxConsecutiveLosses} trades`, sub: 'Historical consecutive losses', col: palette.text },
        ].map((k) => (
          <div key={k.label} className="px-3.5 py-2.5" style={{ background: palette.surface }}>
            <div className="text-[9.5px] font-num uppercase" style={{ color: palette.muted }}>{k.label}</div>
            <div className="text-[18px] font-bold font-num tabular-nums mt-0.5" style={{ color: k.col }}>{k.val}</div>
            <div className="text-[10px] font-num mt-0.5" style={{ color: palette.dim }}>{k.sub}</div>
          </div>
        ))}
      </div>
    </div>
  );
};
