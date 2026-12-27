import React, { useState } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { DataTable, MetricRow, Panel, SignedValue, SmallSampleBanner, type DataTableColumn } from '../../components/terminal';
import type {
  FullRegimeBreakdown,
  RegimeDimension,
  RegimeStatBucket,
  WalkForwardSummaryResult,
} from '../../core/analytics';
import { formatCurrency } from '../../core/math';
import { exportCsv } from './analyticsCsv';
import { CHART_GRID_STROKE, CHART_TICK_STYLE, CHART_TOOLTIP_STYLE } from './analyticsShared';

interface ConfidenceRegimeWfPanelProps {
  runId: string;
  regimes: FullRegimeBreakdown;
  walkForward: WalkForwardSummaryResult;
  walkForwardExperimentName?: string;
}

type RegimeKey = 'byYear' | 'byQuarter' | 'byVolTercile' | 'byHour' | 'byWeekday' | 'byDirection';

const REGIME_TABS: Array<[RegimeKey, string]> = [
  ['byYear', 'YEAR'],
  ['byQuarter', 'QUARTER'],
  ['byVolTercile', 'VOL TERCILE'],
  ['byHour', 'HOUR'],
  ['byWeekday', 'WEEKDAY'],
  ['byDirection', 'DIRECTION'],
];

export const ConfidenceRegimeWfPanel: React.FC<ConfidenceRegimeWfPanelProps> = ({
  runId,
  regimes,
  walkForward,
  walkForwardExperimentName,
}) => {
  const [dimKey, setDimKey] = useState<RegimeKey>('byYear');
  const dim: RegimeDimension = regimes[dimKey];

  const cols: DataTableColumn<RegimeStatBucket>[] = [
    { key: 'key', label: 'Bucket', align: 'left', sortValue: (r) => r.key, render: (r) => r.key },
    {
      key: 'n',
      label: 'n',
      align: 'right',
      sortValue: (r) => r.n,
      render: (r) => (
        <span className="inline-flex items-center gap-1">
          <span>{r.n}</span>
          {r.lowSample && (
            <span className="text-[8.5px] px-1 border border-[var(--t-accent)] text-[var(--t-accent)]">
              LOW
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'expectancyUsd',
      label: 'Expectancy',
      align: 'right',
      sortValue: (r) => r.expectancyUsd,
      render: (r) => <SignedValue value={r.expectancyUsd} prefix="$" decimals={2} />,
    },
    {
      key: 'profitFactor',
      label: 'PF',
      align: 'right',
      sortValue: (r) => r.profitFactor ?? -1,
      render: (r) => (r.profitFactor !== null ? r.profitFactor.toFixed(2) : '—'),
    },
    {
      key: 'netPnl',
      label: 'Net P&L',
      align: 'right',
      sortValue: (r) => r.netPnl,
      render: (r) => <SignedValue value={r.netPnl} prefix="$" decimals={2} />,
    },
  ];

  // Build shaded areas for IS and OOS segments in stitched walk-forward chart
  const wfData = walkForward.stitchedTimeline;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
      <Panel
        code="REG"
        title={`Regime Breakdown — ${dim.label}`}
        caption="Good shape: consistent positive expectancy across most years, quarters, and vol regimes; bad shape: profit isolated in one bucket."
        info={{
          title: 'Multi-Dimension Regime Breakdown',
          whatItIs: 'Splits closed trades by year, quarter, prior-only volatility tercile, time of day, weekday, and direction.',
          formula: 'Prior-only vol at entry bar i = std(returns[i−20..i−1]). Tercile cutoffs use expanding history strictly < i (zero look-ahead).',
          howToRead: 'Buckets with n < 20 are marked LOW sample. Check % Profitable Periods for consistency.',
          commonTrap: 'Using full-sample volatility quantiles which secretly leak future market volatility into past trade buckets.',
        }}
        headerRight={
          <div className="flex items-center gap-2">
            <span className="font-num text-[9.5px] text-[var(--t-accent)]">
              PROFITABLE: {dim.pctProfitable !== null ? `${dim.pctProfitable.toFixed(1)}%` : '—'}
            </span>
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_regime_${dimKey}.csv`,
                  ['bucket', 'n', 'lowSample', 'expectancyUsd', 'profitFactor', 'netPnl'],
                  dim.buckets.map((b) => [b.key, b.n, b.lowSample, b.expectancyUsd, b.profitFactor, b.netPnl])
                )
              }
              className="text-[9.5px] font-num text-[var(--t-cyan)] flex items-center gap-0.5"
            >
              <Download className="w-2.5 h-2.5" /> CSV
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap gap-1 mb-2">
          {REGIME_TABS.map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setDimKey(k)}
              className={`px-2 py-0.5 text-[9.5px] font-num uppercase border ${
                dimKey === k
                  ? 'border-[var(--t-accent)] bg-[var(--t-accent)] text-[#000000] font-bold'
                  : 'border-[var(--t-border)] bg-[var(--t-panel-alt)] text-[var(--t-muted)]'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {dim.buckets.length === 0 ? (
          <SmallSampleBanner
            count={dimKey === 'byVolTercile' ? regimes.volSampleMatched : 0}
            insufficient
            reason={
              dimKey === 'byVolTercile'
                ? 'Requires sufficient historical bars before each entry to compute prior-only volatility terciles (no look-ahead).'
                : 'No closed trades in this regime dimension.'
            }
          />
        ) : (
          <div className="max-h-60 overflow-auto">
            <DataTable rows={dim.buckets} columns={cols} rowKey={(r) => r.key} />
          </div>
        )}
      </Panel>

      <Panel
        code="WFA"
        title={`Walk-Forward Analysis${walkForwardExperimentName ? ` · ${walkForwardExperimentName}` : ''}`}
        caption="Good shape: stitched OOS curve climbs steadily with WFE ≥ 0.50 and most OOS windows positive; bad shape: OOS collapses vs IS."
        info={{
          title: 'Walk-Forward Efficiency (WFE)',
          whatItIs: 'Evaluates out-of-sample performance across rolling or anchored train/test windows.',
          formula: 'WFE = Σ(OOS P&L) / Σ(IS P&L) when IS > 0. % Profitable = count(OOS > 0) / total windows.',
          howToRead: 'Shaded amber regions mark in-sample (IS) tuning windows; unshaded/cyan regions mark out-of-sample (OOS) test windows.',
          commonTrap: 'Selecting parameters based on stitched OOS equity turns OOS back into in-sample.',
        }}
        headerRight={
          wfData.length > 0 && (
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_walk_forward.csv`,
                  ['windowIndex', 'label', 'phase', 'startUtc', 'endUtc', 'segmentPnl', 'cumOosPnl'],
                  wfData.map((w) => [w.windowIndex, w.label, w.phase, w.startUtc, w.endUtc, w.segmentPnl, w.cumOosPnl])
                )
              }
              className="text-[9.5px] font-num text-[var(--t-cyan)] flex items-center gap-0.5"
            >
              <Download className="w-2.5 h-2.5" /> CSV
            </button>
          )
        }
      >
        {walkForward.windowCount === 0 ? (
          <SmallSampleBanner
            count={0}
            insufficient
            reason="No walk-forward experiment found for this strategy yet. Run Optimization in Walk-Forward mode first."
          />
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1">
              <MetricRow label="Windows" value={String(walkForward.windowCount)} />
              <MetricRow
                label="OOS Profitable"
                value={
                  walkForward.pctOosProfitable !== null ? (
                    <span
                      style={{
                        color:
                          walkForward.pctOosProfitable >= 60
                            ? 'var(--t-gain)'
                            : walkForward.pctOosProfitable < 40
                            ? 'var(--t-loss)'
                            : 'var(--t-text)',
                      }}
                    >
                      {walkForward.pctOosProfitable.toFixed(1)}%
                    </span>
                  ) : (
                    '—'
                  )
                }
              />
              <MetricRow
                label="WFE (OOS/IS)"
                value={
                  walkForward.walkForwardEfficiency !== null ? (
                    <span
                      style={{
                        color:
                          walkForward.walkForwardEfficiency >= 0.5
                            ? 'var(--t-gain)'
                            : walkForward.walkForwardEfficiency < 0.25
                            ? 'var(--t-loss)'
                            : 'var(--t-text)',
                      }}
                    >
                      {(walkForward.walkForwardEfficiency * 100).toFixed(1)}%
                    </span>
                  ) : (
                    '—'
                  )
                }
              />
              <MetricRow
                label="Total OOS P&L"
                signedValue={walkForward.totalOosPnl}
                signedFormat={(abs) => formatCurrency(abs)}
              />
            </div>

            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={wfData}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="label" tick={CHART_TICK_STYLE} />
                  <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${Number(v).toFixed(0)}`} width={54} />
                  <ReferenceLine y={0} stroke="var(--t-dim)" />
                  {wfData.map((pt, idx) =>
                    idx < wfData.length - 1 ? (
                      <ReferenceArea
                        key={pt.label}
                        x1={pt.label}
                        x2={wfData[idx + 1].label}
                        fill={pt.phase === 'IS' ? 'var(--t-accent)' : 'var(--t-cyan)'}
                        fillOpacity={pt.phase === 'IS' ? 0.08 : 0.05}
                      />
                    ) : null
                  )}
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v, name) => [formatCurrency(Number(v ?? 0), true), String(name ?? '')]}
                  />
                  <Area
                    type="stepAfter"
                    dataKey="cumOosPnl"
                    stroke="var(--t-gain)"
                    fill="var(--t-gain)"
                    fillOpacity={0.14}
                    strokeWidth={1.75}
                    name="Stitched OOS Equity"
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="segmentPnl"
                    stroke="var(--t-accent)"
                    strokeWidth={1.25}
                    dot={{ r: 2.5 }}
                    name="Segment P&L"
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
};
