import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DataTable, DataTableColumn, Panel, SignedValue } from '../../components/terminal';
import { formatCurrency, formatNumber } from '../../core/math';
import { Experiment } from '../../types/quant';

type WfRow = NonNullable<Experiment['walkForwardWindows']>[number];

interface OptimizationWalkForwardAndMcProps {
  exp: Experiment;
}

export const OptimizationWalkForwardAndMc: React.FC<OptimizationWalkForwardAndMcProps> = ({
  exp,
}) => {
  const wfCols: DataTableColumn<WfRow>[] = [
    { key: 'idx', label: 'Win', render: (w) => <span className="text-[var(--t-accent)] font-bold">#{w.windowIndex}</span> },
    {
      key: 'range',
      label: 'OOS Range',
      render: (w) => (
        <span className="text-[10px] text-[var(--t-muted)]">
          {w.oosStartUtc.slice(0, 10)} → {w.oosEndUtc.slice(0, 10)}
        </span>
      ),
    },
    {
      key: 'isPnl',
      label: 'IS P&L',
      align: 'right',
      sortable: true,
      sortValue: (w) => w.isNetPnl,
      render: (w) => <SignedValue value={w.isNetPnl} format={(abs) => formatCurrency(abs, false)} />,
    },
    {
      key: 'oosPnl',
      label: 'OOS P&L',
      align: 'right',
      sortable: true,
      sortValue: (w) => w.oosNetPnl,
      render: (w) => (
        <SignedValue value={w.oosNetPnl} format={(abs) => formatCurrency(abs, false)} className="font-bold" />
      ),
    },
    { key: 'trd', label: 'Trd', align: 'right', render: (w) => <span>{w.oosTradeCount}</span> },
    { key: 'wfe', label: 'WFE', align: 'right', render: (w) => <span>{formatNumber(w.efficiencyRatio)}</span> },
  ];

  return (
    <div className="space-y-2">
      {exp.walkForwardWindows && exp.walkForwardWindows.length > 0 && (() => {
        const wfs = exp.walkForwardWindows;
        const avgWfe = wfs.reduce((a, w) => a + (w.efficiencyRatio ?? 0), 0) / wfs.length;
        const foldChart = wfs.map((w) => ({
          fold: `WF #${w.windowIndex}`,
          isPnl: Number(w.isNetPnl.toFixed(0)),
          oosPnl: Number(w.oosNetPnl.toFixed(0)),
        }));
        const wfeColor =
          avgWfe >= 0.5 ? 'var(--t-gain)' : avgWfe >= 0.25 ? 'var(--t-warn)' : 'var(--t-loss)';
        return (
          <div className="space-y-2">
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
              <Panel
                code="WF"
                title="Rolling Walk-Forward Folds (IS → Unseen OOS)"
                bodyClassName="p-0"
                headerRight={
                  <span className="font-num text-[10px] font-bold" style={{ color: wfeColor }}>
                    AVG WFE: {avgWfe.toFixed(2)}
                  </span>
                }
              >
                <DataTable
                  columns={wfCols}
                  rows={wfs}
                  rowKey={(w) => String(w.windowIndex)}
                />
              </Panel>

              <Panel
                code="DECAY"
                title="IS vs. OOS P&L by Fold"
                caption="Good shape: OOS bars stay positive and track a meaningful share of IS bars."
              >
                <div className="h-48 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={foldChart}>
                      <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                      <XAxis dataKey="fold" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                      <YAxis tick={{ fill: 'var(--t-muted)', fontSize: 10 }} tickFormatter={(v) => `$${v}`} />
                      <ReferenceLine y={0} stroke="var(--t-border)" />
                      <Tooltip
                        contentStyle={{
                          background: 'var(--t-panel)',
                          border: '1px solid var(--t-border-strong)',
                          fontSize: 11,
                          color: 'var(--t-text)',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 10 }} />
                      <Bar dataKey="isPnl" name="In-Sample ($)" fill="#5CC8FF" isAnimationActive={false} />
                      <Bar dataKey="oosPnl" name="Out-of-Sample ($)" fill="#00D26A" isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Panel>
            </div>

            {exp.stitchedOosEquity && exp.stitchedOosEquity.length > 0 && (
              <Panel code="OOS-EQ" title="Continuous Stitched Out-of-Sample Equity Curve">
                <div className="h-52 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={exp.stitchedOosEquity.filter(
                        (_, i, arr) => i % Math.max(1, Math.floor(arr.length / 140)) === 0 || i === arr.length - 1
                      )}
                    >
                      <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                      <XAxis
                        dataKey="timestampUtc"
                        tickFormatter={(v) => String(v).slice(5, 10)}
                        tick={{ fill: 'var(--t-muted)', fontSize: 10 }}
                      />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fill: 'var(--t-muted)', fontSize: 10 }}
                        tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
                      />
                      <Tooltip
                        contentStyle={{
                          background: 'var(--t-panel)',
                          border: '1px solid var(--t-border-strong)',
                          fontSize: 11,
                          color: 'var(--t-text)',
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey="equity"
                        name="Stitched OOS Equity"
                        stroke="#00D26A"
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Panel>
            )}
          </div>
        );
      })()}

      {exp.monteCarlo && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
          <Panel
            code="MC-FAN"
            title={`Monte Carlo Equity Confidence Fan (p5 / p50 / p95 · ${exp.monteCarlo.iterations} paths)`}
            caption="Good shape: lower p5 band stays near or above starting capital with narrow dispersion."
          >
            <div className="h-56 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={exp.monteCarlo.fanSeries}>
                  <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                  <XAxis dataKey="step" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fill: 'var(--t-muted)', fontSize: 10 }}
                    tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--t-panel)',
                      border: '1px solid var(--t-border-strong)',
                      fontSize: 11,
                      color: 'var(--t-text)',
                    }}
                  />
                  <Area type="monotone" dataKey="p95" stroke="#00D26A" fill="#00D26A" fillOpacity={0.08} isAnimationActive={false} />
                  <Area type="monotone" dataKey="p50" stroke="#FFA028" fill="#FFA028" fillOpacity={0.12} strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="p5" stroke="#FF4D4D" fill="#FF4D4D" fillOpacity={0.08} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 text-[9.5px] font-num text-[var(--t-dim)] space-y-0.5">
              {exp.monteCarlo.assumptions.map((a, i) => (
                <div key={i}>• {a}</div>
              ))}
            </div>
          </Panel>

          <Panel
            code="MC-DD"
            title="Monte Carlo Max Drawdown Distribution"
            caption="Bad shape: heavy right tail of drawdowns exceeding your account drawdown limit."
          >
            <div className="h-56 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={exp.monteCarlo.drawdownHistogram}>
                  <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                  <XAxis dataKey="bucket" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                  <YAxis tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--t-panel)',
                      border: '1px solid var(--t-border-strong)',
                      fontSize: 11,
                      color: 'var(--t-text)',
                    }}
                  />
                  <Bar dataKey="count" name="Paths" fill="#FF4D4D" fillOpacity={0.8} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
};
