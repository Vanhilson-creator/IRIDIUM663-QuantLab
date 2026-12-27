import React, { useMemo, useState } from 'react';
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
import { Download } from 'lucide-react';
import { Panel, SmallSampleBanner } from '../../components/terminal';
import type { UnderwaterPoint } from '../../core/analytics';
import { formatCurrency } from '../../core/math';
import type { EquitySnapshot, Trade } from '../../types/quant';
import { CHART_GRID_STROKE, CHART_TICK_STYLE, CHART_TOOLTIP_STYLE } from './analyticsShared';
import { ANALYTICS_INFO } from './analyticsDocs';
import { exportCsv } from './analyticsCsv';

interface InstitutionalEquityPanelProps {
  runId: string;
  equityCurve: EquitySnapshot[];
  underwaterSeries: UnderwaterPoint[];
  trades: Trade[];
  initialCapital: number;
  showBenchmark: boolean;
  onToggleBenchmark: (v: boolean) => void;
}

interface EquityChartPoint {
  label: string;
  timestampUtc: string;
  equity: number;
  benchmark: number | null;
  ddPct: number;
  tradesExited: Array<{ id: string; side: string; netPnl: number; r: number | null }>;
}

export const InstitutionalEquityPanel: React.FC<InstitutionalEquityPanelProps> = ({
  runId,
  equityCurve,
  underwaterSeries,
  trades,
  initialCapital,
  showBenchmark,
  onToggleBenchmark,
}) => {
  const [scale, setScale] = useState<'linear' | 'log'>('linear');

  const data = useMemo<EquityChartPoint[]>(() => {
    if (equityCurve.length === 0) return [];
    const tradesByDate = new Map<string, Trade[]>();
    for (const t of trades) {
      const k = t.exitTimeUtc.slice(0, 16);
      const list = tradesByDate.get(k);
      if (list) list.push(t);
      else tradesByDate.set(k, [t]);
    }
    const stride = Math.max(1, Math.ceil(equityCurve.length / 320));
    const points: EquityChartPoint[] = [];
    for (let i = 0; i < equityCurve.length; i += stride) {
      const pt = equityCurve[i];
      const uw = underwaterSeries[i];
      const matchedTrades: Trade[] = [];
      const endJ = Math.min(equityCurve.length, i + stride);
      for (let j = i; j < endJ; j++) {
        const list = tradesByDate.get(equityCurve[j].timestampUtc.slice(0, 16));
        if (list) matchedTrades.push(...list);
      }
      points.push({
        label: pt.timestampUtc.slice(2, 10),
        timestampUtc: pt.timestampUtc,
        equity: pt.equity,
        benchmark:
          pt.benchmarkEquity !== undefined && Number.isFinite(pt.benchmarkEquity)
            ? pt.benchmarkEquity
            : null,
        ddPct: uw ? -Number(uw.drawdownPct.toFixed(3)) : 0,
        tradesExited: matchedTrades.map((t) => ({
          id: t.id,
          side: t.side.toUpperCase(),
          netPnl: t.netPnl,
          r: t.rMultiple,
        })),
      });
    }
    return points;
  }, [equityCurve, underwaterSeries, trades]);

  const canUseLog = data.length > 0 && data.every((d) => d.equity > 0 && (d.benchmark === null || d.benchmark > 0));
  const hasBenchmark = data.some((d) => d.benchmark !== null);
  const activeScale = scale === 'log' && canUseLog ? 'log' : 'linear';

  const handleExport = () => {
    exportCsv(
      `${runId}_equity_underwater.csv`,
      ['timestampUtc', 'equity', 'benchmarkEquity', 'peakEquity', 'drawdownAbs', 'drawdownPct'],
      equityCurve.map((e, i) => [
        e.timestampUtc,
        e.equity,
        e.benchmarkEquity ?? '',
        underwaterSeries[i]?.peakEquity ?? '',
        underwaterSeries[i]?.drawdownAbs ?? '',
        underwaterSeries[i]?.drawdownPct ?? '',
      ])
    );
  };

  return (
    <Panel
      code="EQ+DD"
      title="Equity Curve & Underwater Drawdown"
      info={ANALYTICS_INFO.chartEquity}
      caption="Good shape: steady upward slope with brief, shallow underwater excursions; bad shape: long flat plateaus or deep unrecovered drawdowns."
      headerRight={
        <div className="flex items-center gap-1.5 font-num text-[10px]">
          <div className="flex border border-[var(--t-border)]">
            <button
              type="button"
              onClick={() => setScale('linear')}
              className={`px-2 py-0.5 cursor-pointer ${
                activeScale === 'linear'
                  ? 'bg-[var(--t-accent)] text-[#000000] font-bold'
                  : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
              }`}
            >
              LIN
            </button>
            <button
              type="button"
              disabled={!canUseLog}
              onClick={() => setScale('log')}
              title={canUseLog ? 'Logarithmic scale' : 'Requires strictly positive equity'}
              className={`px-2 py-0.5 cursor-pointer border-l border-[var(--t-border)] disabled:opacity-40 ${
                activeScale === 'log'
                  ? 'bg-[var(--t-accent)] text-[#000000] font-bold'
                  : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
              }`}
            >
              LOG
            </button>
          </div>
          {hasBenchmark && (
            <button
              type="button"
              onClick={() => onToggleBenchmark(!showBenchmark)}
              className={`px-2 py-0.5 border cursor-pointer ${
                showBenchmark
                  ? 'border-[var(--t-cyan)] text-[var(--t-cyan)] font-bold'
                  : 'border-[var(--t-border)] text-[var(--t-muted)]'
              }`}
            >
              BMK {showBenchmark ? 'ON' : 'OFF'}
            </button>
          )}
          <button
            type="button"
            onClick={handleExport}
            className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
          >
            <Download className="w-3 h-3" /> CSV
          </button>
        </div>
      }
      bodyClassName="space-y-2"
    >
      {data.length < 2 ? (
        <SmallSampleBanner
          count={data.length}
          minRecommended={2}
          insufficient
          reason="Requires at least 2 equity snapshots to plot equity and underwater curves."
        />
      ) : (
        <>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} syncId="inst-eq-sync">
                <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                <XAxis dataKey="label" tick={CHART_TICK_STYLE} minTickGap={30} />
                <YAxis
                  scale={activeScale}
                  domain={activeScale === 'log' ? ['auto', 'auto'] : ['auto', 'auto']}
                  tick={CHART_TICK_STYLE}
                  tickFormatter={(v) => `$${(Number(v) / 1000).toFixed(1)}k`}
                  width={56}
                />
                <ReferenceLine y={initialCapital} stroke="var(--t-dim)" strokeDasharray="3 3" />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const p = payload[0].payload as EquityChartPoint;
                    return (
                      <div style={CHART_TOOLTIP_STYLE} className="px-2.5 py-2 space-y-1 max-w-[260px]">
                        <div className="font-bold text-[var(--t-accent)]">{p.timestampUtc.slice(0, 16)}Z</div>
                        <div>Equity: <span className="font-bold">{formatCurrency(p.equity)}</span></div>
                        {showBenchmark && p.benchmark !== null && (
                          <div className="text-[var(--t-cyan)]">Benchmark: {formatCurrency(p.benchmark)}</div>
                        )}
                        <div className="text-[var(--t-loss)]">Drawdown: {p.ddPct.toFixed(2)}%</div>
                        {p.tradesExited.length > 0 && (
                          <div className="border-t border-[var(--t-rule)] pt-1 space-y-0.5">
                            <div className="text-[9.5px] uppercase text-[var(--t-muted)]">
                              Trade Exits ({p.tradesExited.length})
                            </div>
                            {p.tradesExited.slice(0, 4).map((t) => (
                              <div key={t.id} className="flex justify-between gap-2 text-[10px]">
                                <span>{t.side} {t.id}</span>
                                <span style={{ color: t.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}>
                                  {t.netPnl >= 0 ? '+' : ''}{formatCurrency(t.netPnl)}
                                  {t.r !== null ? ` (${t.r.toFixed(2)}R)` : ''}
                                </span>
                              </div>
                            ))}
                            {p.tradesExited.length > 4 && (
                              <div className="text-[9.5px] text-[var(--t-dim)]">+{p.tradesExited.length - 4} more</div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="equity"
                  name="Strategy Equity"
                  stroke="var(--t-accent)"
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                />
                {showBenchmark && hasBenchmark && (
                  <Line
                    type="monotone"
                    dataKey="benchmark"
                    name="Benchmark"
                    stroke="var(--t-cyan)"
                    strokeWidth={1.25}
                    strokeDasharray="4 2"
                    dot={false}
                    isAnimationActive={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="border-t border-[var(--t-rule)] pt-1.5">
            <div className="text-[9.5px] font-num uppercase text-[var(--t-muted)] mb-1">
              Underwater Drawdown (%)
            </div>
            <div className="h-28">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data} syncId="inst-eq-sync">
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="label" tick={CHART_TICK_STYLE} minTickGap={30} />
                  <YAxis
                    tick={CHART_TICK_STYLE}
                    tickFormatter={(v) => `${Number(v).toFixed(1)}%`}
                    width={56}
                    domain={['auto', 0]}
                  />
                  <ReferenceLine y={0} stroke="var(--t-dim)" />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(val) => [`${Number(val ?? 0).toFixed(2)}%`, 'Drawdown']}
                  />
                  <Area
                    type="monotone"
                    dataKey="ddPct"
                    stroke="var(--t-loss)"
                    fill="var(--t-loss)"
                    fillOpacity={0.22}
                    strokeWidth={1.25}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </Panel>
  );
};
