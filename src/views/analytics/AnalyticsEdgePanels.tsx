import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Panel, SignedValue } from '../../components/terminal';
import { formatCurrency, formatNumber, formatPct } from '../../core/math';
import {
  CHART_GRID_STROKE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from './analyticsShared';

export interface AnalyticsEdgePanelsProps {
  isCfd: boolean;
  unitPointValue: number;
  winRatePct: number;
  payoffRatio: number | null;
  targetRiskPct: number;
  stopRiskDollars: number;
  onChangeTargetRiskPct: (v: number) => void;
  onChangeStopRiskDollars: (v: number) => void;
  sizingStats: {
    fullKellyPct: number;
    halfKellyPct: number;
    slippageBreakEvenTicks: number;
    fixedFractionalContracts: number;
    riskBudgetDollars: number;
    ruinApproxPct: number | null;
  };
  slippageSweep: {
    rows: Array<{
      label: string;
      extraCostTotal: number;
      netPnl: number;
      profitFactor: number | null;
      expectancy: number;
      returnPct: number;
    }>;
    breakEvenExtraTicks: number;
  };
  rollingEdge: {
    windowSize: number;
    series: Array<{ label: string; rollingExp: number; rollingWinPct: number }>;
  };
}

export const AnalyticsEdgePanels: React.FC<AnalyticsEdgePanelsProps> = ({
  isCfd,
  unitPointValue,
  winRatePct,
  payoffRatio,
  targetRiskPct,
  stopRiskDollars,
  onChangeTargetRiskPct,
  onChangeStopRiskDollars,
  sizingStats,
  slippageSweep,
  rollingEdge,
}) => {
  return (
    <div className="space-y-3">
      {/* Position Sizing, Kelly & Slippage Sensitivity Calculator */}
      <Panel
        code="KELLY"
        title="Position Sizing, Kelly Criterion & Slippage Break-Even"
        subtitle={`Win ${formatPct(winRatePct, 1)} · Payoff ${formatNumber(payoffRatio)} · $${unitPointValue.toFixed(2)}/${isCfd ? 'pt·lot' : 'tick'}`}
        headerRight={
          <div className="flex flex-wrap items-center gap-2 font-num text-[10px]">
            <label className="flex items-center gap-1 text-[var(--t-muted)]">
              <span>RISK %</span>
              <input
                type="number"
                min={0.1}
                max={10}
                step={0.25}
                value={targetRiskPct}
                onChange={(e) => onChangeTargetRiskPct(Math.max(0.1, Number(e.target.value)))}
                className="term-input w-16 py-0.5 text-right"
              />
            </label>
            <label className="flex items-center gap-1 text-[var(--t-muted)]">
              <span>STOP $/{isCfd ? 'LOT' : 'CT'}</span>
              <input
                type="number"
                min={10}
                step={25}
                value={stopRiskDollars}
                onChange={(e) => onChangeStopRiskDollars(Math.max(10, Number(e.target.value)))}
                className="term-input w-20 py-0.5 text-right"
              />
            </label>
          </div>
        }
        bodyClassName="p-0"
      >
        <div className="grid grid-cols-2 md:grid-cols-5 gap-px bg-[var(--t-border)] font-num">
          <div className="bg-[var(--t-panel)] px-3 py-2">
            <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Full Kelly %</div>
            <div
              className="text-[14px] font-bold mt-0.5"
              style={{ color: sizingStats.fullKellyPct > 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}
            >
              {formatPct(sizingStats.fullKellyPct, 2)}
            </div>
            <div className="text-[9.5px] text-[var(--t-dim)]">Theoretical upper bound</div>
          </div>
          <div className="bg-[var(--t-panel)] px-3 py-2">
            <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Half-Kelly %</div>
            <div className="text-[14px] font-bold mt-0.5 text-[var(--t-accent)]">
              {formatPct(sizingStats.halfKellyPct, 2)}
            </div>
            <div className="text-[9.5px] text-[var(--t-dim)]">50% fractional Kelly</div>
          </div>
          <div className="bg-[var(--t-panel)] px-3 py-2">
            <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Fixed-Fractional Size</div>
            <div className="text-[14px] font-bold mt-0.5 text-[var(--t-text)]">
              {sizingStats.fixedFractionalContracts} {isCfd ? 'lots' : 'ct'}
            </div>
            <div className="text-[9.5px] text-[var(--t-dim)]">Budget {formatCurrency(sizingStats.riskBudgetDollars)}</div>
          </div>
          <div className="bg-[var(--t-panel)] px-3 py-2">
            <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Slippage Break-Even</div>
            <div
              className="text-[14px] font-bold mt-0.5"
              style={{
                color:
                  sizingStats.slippageBreakEvenTicks >= 2
                    ? 'var(--t-gain)'
                    : sizingStats.slippageBreakEvenTicks > 0
                    ? 'var(--t-warn)'
                    : 'var(--t-loss)',
              }}
            >
              +{sizingStats.slippageBreakEvenTicks.toFixed(2)} {isCfd ? 'pts' : 'ticks'}/side
            </div>
            <div className="text-[9.5px] text-[var(--t-dim)]">Extra cost erasing net P&amp;L</div>
          </div>
          <div className="bg-[var(--t-panel)] px-3 py-2">
            <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Approx Ruin (20% DD)</div>
            <div
              className="text-[14px] font-bold mt-0.5"
              style={{
                color:
                  sizingStats.ruinApproxPct === null
                    ? 'var(--t-muted)'
                    : sizingStats.ruinApproxPct > 10
                    ? 'var(--t-loss)'
                    : 'var(--t-gain)',
              }}
            >
              {sizingStats.ruinApproxPct === null ? 'n < 10' : formatPct(sizingStats.ruinApproxPct, 2)}
            </div>
            <div className="text-[9.5px] text-[var(--t-dim)]">Analytical approximation</div>
          </div>
        </div>
      </Panel>

      {/* Slippage Decay Sweep & Rolling Expectancy */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {slippageSweep.rows.length > 0 && (
          <Panel
            className="xl:col-span-6"
            code="FRICTION"
            title="Slippage & Execution Cost Decay Sweep"
            headerRight={
              <span
                className="font-num text-[10px] font-bold"
                style={{
                  color:
                    slippageSweep.breakEvenExtraTicks >= 2
                      ? 'var(--t-gain)'
                      : slippageSweep.breakEvenExtraTicks > 0
                      ? 'var(--t-warn)'
                      : 'var(--t-loss)',
                }}
              >
                BE +{slippageSweep.breakEvenExtraTicks.toFixed(2)} {isCfd ? 'PTS' : 'TICKS'}/SIDE
              </span>
            }
          >
            <div className="space-y-2.5">
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={slippageSweep.rows} margin={{ top: 8, right: 12, left: 4, bottom: 2 }}>
                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                    <XAxis dataKey="label" tick={CHART_TICK_STYLE} />
                    <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${v}`} />
                    <ReferenceLine y={0} stroke="var(--t-loss)" strokeDasharray="3 3" />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      formatter={(val: unknown) => [formatCurrency(Number(val), true), 'Net P&L']}
                    />
                    <Bar dataKey="netPnl" isAnimationActive={false}>
                      {slippageSweep.rows.map((entry) => (
                        <Cell
                          key={entry.label}
                          fill={entry.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto border border-[var(--t-border)]">
                <table className="term-table font-num text-[10px]">
                  <thead>
                    <tr>
                      <th>SLIPPAGE</th>
                      <th className="text-right">ADDED COST</th>
                      <th className="text-right">NET P&amp;L</th>
                      <th className="text-right">PF</th>
                      <th className="text-right">EXP</th>
                      <th className="text-right">RET %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slippageSweep.rows.map((r) => (
                      <tr key={r.label}>
                        <td className="text-[var(--t-accent)] font-bold">{r.label}</td>
                        <td className="text-right text-[var(--t-muted)]">{formatCurrency(r.extraCostTotal)}</td>
                        <td className="text-right font-bold">
                          <SignedValue value={r.netPnl} format={(abs) => formatCurrency(abs)} />
                        </td>
                        <td className="text-right">{r.profitFactor === null ? '∞' : r.profitFactor.toFixed(2)}</td>
                        <td className="text-right">
                          <SignedValue value={r.expectancy} format={(abs) => formatCurrency(abs)} />
                        </td>
                        <td className="text-right">{formatPct(r.returnPct, 2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </Panel>
        )}

        {rollingEdge.series.length > 0 && (
          <Panel
            className={slippageSweep.rows.length > 0 ? 'xl:col-span-6' : 'xl:col-span-12'}
            code="EDGE"
            title={`Rolling ${rollingEdge.windowSize}-Trade Expectancy Drift`}
            subtitle={`${rollingEdge.series.length} windows`}
          >
            <div className="space-y-2.5">
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={rollingEdge.series} margin={{ top: 8, right: 12, left: 4, bottom: 2 }}>
                    <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                    <XAxis dataKey="label" tick={CHART_TICK_STYLE} minTickGap={18} />
                    <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${v}`} />
                    <ReferenceLine y={0} stroke="var(--t-loss)" strokeDasharray="3 3" />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      formatter={(val: unknown, name: unknown) => [
                        name === 'rollingExp' ? formatCurrency(Number(val), true) : `${Number(val).toFixed(1)}%`,
                        name === 'rollingExp' ? 'Rolling Expectancy' : 'Win %',
                      ]}
                    />
                    <Line
                      type="monotone"
                      dataKey="rollingExp"
                      stroke="var(--t-accent)"
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              {(() => {
                const first = rollingEdge.series[0];
                const last = rollingEdge.series[rollingEdge.series.length - 1];
                const delta = last.rollingExp - first.rollingExp;
                return (
                  <div className="grid grid-cols-3 gap-px bg-[var(--t-border)] border border-[var(--t-border)] font-num text-[10px]">
                    <div className="bg-[var(--t-panel-alt)] px-2.5 py-1.5">
                      <span className="text-[var(--t-muted)] block">EARLY WINDOW</span>
                      <SignedValue value={first.rollingExp} format={(abs) => `${formatCurrency(abs)}/tr`} className="font-bold" />
                    </div>
                    <div className="bg-[var(--t-panel-alt)] px-2.5 py-1.5">
                      <span className="text-[var(--t-muted)] block">LATEST WINDOW</span>
                      <SignedValue value={last.rollingExp} format={(abs) => `${formatCurrency(abs)}/tr`} className="font-bold" />
                    </div>
                    <div className="bg-[var(--t-panel-alt)] px-2.5 py-1.5">
                      <span className="text-[var(--t-muted)] block">DRIFT DELTA ({last.rollingWinPct.toFixed(0)}% W)</span>
                      <SignedValue value={delta} format={(abs) => formatCurrency(abs)} className="font-bold" />
                    </div>
                  </div>
                );
              })()}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
};
