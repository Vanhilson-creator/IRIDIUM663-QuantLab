import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { Panel, SmallSampleBanner } from '../../components/terminal';
import { buildHistogram, type TradeQualitySummary } from '../../core/analytics';
import { formatCurrency } from '../../core/math';
import type { Trade } from '../../types/quant';
import { CHART_GRID_STROKE, CHART_TICK_STYLE, CHART_TOOLTIP_STYLE } from './analyticsShared';
import { ANALYTICS_INFO } from './analyticsDocs';
import { exportCsv } from './analyticsCsv';

interface InstitutionalDistributionsProps {
  runId: string;
  trades: Trade[];
  quality: TradeQualitySummary;
}

export const InstitutionalDistributions: React.FC<InstitutionalDistributionsProps> = ({
  runId,
  trades,
  quality,
}) => {
  const pnlHist = useMemo(
    () => buildHistogram(trades.map((t) => t.netPnl), 10, 0),
    [trades]
  );

  const rValues = useMemo(
    () => trades.map((t) => t.rMultiple).filter((r): r is number => r !== null && Number.isFinite(r)),
    [trades]
  );
  const rHist = useMemo(() => buildHistogram(rValues, 10, 2), [rValues]);

  const streaks = useMemo(() => {
    const out: Array<{ idx: number; streak: number; kind: 'win' | 'loss' }> = [];
    let curSign = 0;
    let curLen = 0;
    for (const t of trades) {
      const s = t.netPnl > 0 ? 1 : t.netPnl < 0 ? -1 : 0;
      if (s === 0) {
        if (curSign !== 0 && curLen > 0) {
          out.push({ idx: out.length + 1, streak: curSign * curLen, kind: curSign > 0 ? 'win' : 'loss' });
        }
        curSign = 0;
        curLen = 0;
      } else if (s === curSign) {
        curLen += 1;
      } else {
        if (curSign !== 0 && curLen > 0) {
          out.push({ idx: out.length + 1, streak: curSign * curLen, kind: curSign > 0 ? 'win' : 'loss' });
        }
        curSign = s;
        curLen = 1;
      }
    }
    if (curSign !== 0 && curLen > 0) {
      out.push({ idx: out.length + 1, streak: curSign * curLen, kind: curSign > 0 ? 'win' : 'loss' });
    }
    return out;
  }, [trades]);

  const winPts = useMemo(() => quality.points.filter((p) => p.outcome === 'win'), [quality.points]);
  const lossPts = useMemo(() => quality.points.filter((p) => p.outcome === 'loss'), [quality.points]);
  const bePts = useMemo(() => quality.points.filter((p) => p.outcome === 'breakeven'), [quality.points]);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <Panel
          code="HIST$"
          title="Trade P&L Distribution (USD)"
          info={ANALYTICS_INFO.chartHistograms}
          caption="Good shape: right-skewed tail extending beyond left losses; bad shape: thin small-gain cluster with heavy negative left tail."
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_pnl_histogram.csv`,
                  ['bin', 'min', 'max', 'count', 'pct'],
                  pnlHist.map((b) => [b.label, b.min, b.max, b.count, b.pct])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
        >
          {trades.length < 5 ? (
            <SmallSampleBanner
              count={trades.length}
              minRecommended={5}
              insufficient
              reason="Requires at least 5 closed trades to form a meaningful P&L histogram."
            />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={pnlHist}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="label" tick={CHART_TICK_STYLE} interval={0} angle={-20} textAnchor="end" height={42} />
                  <YAxis tick={CHART_TICK_STYLE} allowDecimals={false} width={36} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Bar dataKey="count" name="Trades" isAnimationActive={false}>
                    {pnlHist.map((b, i) => (
                      <Cell key={i} fill={b.min + b.max >= 0 ? 'var(--t-gain)' : 'var(--t-loss)'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel
          code="HIST-R"
          title="R-Multiple Distribution"
          info={ANALYTICS_INFO.chartHistograms}
          caption="Good shape: tightly capped losses near −1R with multiple winners above +2R; bad shape: outliers well below −1R indicating slippage or stop failure."
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_r_histogram.csv`,
                  ['bin', 'min', 'max', 'count', 'pct'],
                  rHist.map((b) => [b.label, b.min, b.max, b.count, b.pct])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
        >
          {rValues.length < 5 ? (
            <SmallSampleBanner
              count={rValues.length}
              minRecommended={5}
              insufficient
              reason="Requires at least 5 trades with defined R-multiples."
            />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rHist}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="label" tick={CHART_TICK_STYLE} interval={0} angle={-20} textAnchor="end" height={42} />
                  <YAxis tick={CHART_TICK_STYLE} allowDecimals={false} width={36} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Bar dataKey="count" name="Trades" isAnimationActive={false}>
                    {rHist.map((b, i) => (
                      <Cell key={i} fill={b.min + b.max >= 0 ? 'var(--t-cyan)' : 'var(--t-loss)'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-2.5">
        <Panel
          code="MAE/MFE"
          title="MAE vs. MFE Scatter ($)"
          info={ANALYTICS_INFO.chartMaeMfe}
          caption="Good shape: green winners hug low MAE and high MFE; bad shape: red losers show high MFE given back before exiting."
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_mae_mfe.csv`,
                  ['tradeId', 'outcome', 'maeCurrency', 'mfeCurrency', 'netPnl', 'rMultiple', 'captureRatio'],
                  quality.points.map((p) => [
                    p.tradeId,
                    p.outcome,
                    p.maeCurrency,
                    p.mfeCurrency,
                    p.netPnl,
                    p.rMultiple ?? '',
                    p.captureRatio ?? '',
                  ])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
        >
          {quality.points.length < 3 ? (
            <SmallSampleBanner
              count={quality.points.length}
              minRecommended={3}
              insufficient
              reason="Requires at least 3 closed trades to inspect MAE vs MFE."
            />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis type="number" dataKey="maeCurrency" name="MAE" tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${Math.round(v)}`} />
                  <YAxis type="number" dataKey="mfeCurrency" name="MFE" tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${Math.round(v)}`} width={48} />
                  <ZAxis range={[28, 28]} />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v, name) => [formatCurrency(Number(v ?? 0)), String(name ?? '')]}
                  />
                  <Scatter name="Win" data={winPts} fill="var(--t-gain)" isAnimationActive={false} />
                  <Scatter name="Loss" data={lossPts} fill="var(--t-loss)" isAnimationActive={false} />
                  <Scatter name="Breakeven" data={bePts} fill="var(--t-accent)" isAnimationActive={false} />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel
          code="DUR"
          title="Trade Duration Histogram (min)"
          info={ANALYTICS_INFO.chartDuration}
          caption="Good shape: holding times match intended timeframe; bad shape: unexpected multi-day tail holding through weekend gaps."
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_duration_histogram.csv`,
                  ['binMinutes', 'min', 'max', 'count', 'pct'],
                  quality.durationHistogram.map((b) => [b.label, b.min, b.max, b.count, b.pct])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
        >
          {quality.durationMinutesStats.count < 3 ? (
            <SmallSampleBanner
              count={quality.durationMinutesStats.count}
              minRecommended={3}
              insufficient
              reason="Requires at least 3 closed trades with holding duration."
            />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={quality.durationHistogram}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="label" tick={CHART_TICK_STYLE} interval={0} angle={-20} textAnchor="end" height={42} />
                  <YAxis tick={CHART_TICK_STYLE} allowDecimals={false} width={34} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Bar dataKey="count" name="Trades" fill="var(--t-accent)" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel
          code="STRK"
          title="Win / Loss Streak Series"
          info={ANALYTICS_INFO.chartStreaks}
          caption="Good shape: bounded losing runs that recover promptly; bad shape: deepening consecutive red bars clustering in a regime."
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_streaks.csv`,
                  ['sequence', 'outcome', 'signedRunLength'],
                  streaks.map((s) => [s.idx, s.kind, s.streak])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
        >
          {streaks.length < 2 ? (
            <SmallSampleBanner
              count={streaks.length}
              minRecommended={2}
              insufficient
              reason="Requires at least 2 alternating win/loss runs."
            />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={streaks}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="idx" tick={CHART_TICK_STYLE} />
                  <YAxis tick={CHART_TICK_STYLE} allowDecimals={false} width={30} />
                  <ReferenceLine y={0} stroke="var(--t-dim)" />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Bar dataKey="streak" name="Run Length" isAnimationActive={false}>
                    {streaks.map((s, i) => (
                      <Cell key={i} fill={s.streak > 0 ? 'var(--t-gain)' : 'var(--t-loss)'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
};
