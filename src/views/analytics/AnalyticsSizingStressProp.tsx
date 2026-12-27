import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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

export { AnalyticsPropTab } from './AnalyticsPropTab';
export type { AnalyticsPropTabProps } from './AnalyticsPropTab';

interface SweepRow {
  label: string;
  netPnl: number;
  returnPct: number;
  maxDdPct: number;
  calmar: number | null;
  withinLimit: boolean;
  optimal: boolean;
}

export interface AnalyticsSizingTabProps {
  initialCapital: number;
  sizingMaxDdPct: number;
  onChangeSizingMaxDdPct: (v: number) => void;
  sizingSweep: {
    avgRiskDollars: number;
    fixedContracts: SweepRow[];
    fixedUsdRows: SweepRow[];
    riskPctRows: SweepRow[];
  };
}

export const AnalyticsSizingTab: React.FC<AnalyticsSizingTabProps> = ({
  initialCapital,
  sizingMaxDdPct,
  onChangeSizingMaxDdPct,
  sizingSweep,
}) => (
  <div className="space-y-3">
    <Panel
      code="SIZE"
      title="Position Sizing & Risk-Per-Trade Sweep"
      subtitle={`Est. base risk ≈ ${formatCurrency(sizingSweep.avgRiskDollars)}/tr · Capital ${formatCurrency(initialCapital)}`}
      headerRight={
        <label className="text-[var(--t-cyan)] font-num text-[10px] flex items-center gap-1.5">
          <span>MAX ALLOWED DD %:</span>
          <input
            type="number"
            step={0.5}
            min={1}
            max={50}
            value={sizingMaxDdPct}
            onChange={(e) => onChangeSizingMaxDdPct(Math.max(1, Number(e.target.value)))}
            className="term-input w-16 py-0.5 text-right"
          />
        </label>
      }
    >
      <div className="h-[210px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={sizingSweep.riskPctRows} margin={{ top: 6, right: 12, left: 6, bottom: 4 }}>
            <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
            <XAxis dataKey="label" tick={CHART_TICK_STYLE} />
            <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `${v}%`} />
            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
            <Bar dataKey="returnPct" name="Compounded Return %" isAnimationActive={false}>
              {sizingSweep.riskPctRows.map((row) => (
                <Cell
                  key={row.label}
                  fill={row.optimal ? 'var(--t-accent)' : row.withinLimit ? 'var(--t-gain)' : 'var(--t-loss)'}
                />
              ))}
            </Bar>
            <Bar dataKey="maxDdPct" name="Max DD %" fill="var(--t-cyan)" fillOpacity={0.55} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Panel>

    <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
      {([
        ['FIX-CT', 'Fixed Contract Count', sizingSweep.fixedContracts],
        ['FIX-$', 'Fixed USD Risk / Trade', sizingSweep.fixedUsdRows],
        ['COMP-%', 'Compounded % Equity Risk', sizingSweep.riskPctRows],
      ] as Array<[string, string, SweepRow[]]>).map(([code, title, rows]) => (
        <Panel key={title} code={code} title={title} bodyClassName="p-0">
          <table className="term-table font-num text-[10.5px]">
            <thead>
              <tr>
                <th>Size</th>
                <th className="text-right">Net P&amp;L</th>
                <th className="text-right">Max DD%</th>
                <th className="text-right">Calmar</th>
                <th className="text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className={r.optimal ? 'bg-[var(--t-selected)]' : ''}>
                  <td className="text-[var(--t-text)] font-bold">
                    {r.label}{' '}
                    {r.optimal && <span className="text-[var(--t-accent)] text-[9px] ml-1">★ BEST</span>}
                  </td>
                  <td className="text-right">
                    <SignedValue value={r.netPnl} format={(abs) => formatCurrency(abs)} />
                  </td>
                  <td
                    className="text-right font-bold"
                    style={{ color: r.withinLimit ? 'var(--t-muted)' : 'var(--t-loss)' }}
                  >
                    {r.maxDdPct.toFixed(2)}%
                  </td>
                  <td className="text-right">{r.calmar !== null ? r.calmar.toFixed(2) : '—'}</td>
                  <td
                    className="text-center font-bold text-[9.5px]"
                    style={{
                      color: r.optimal ? 'var(--t-accent)' : r.withinLimit ? 'var(--t-gain)' : 'var(--t-loss)',
                    }}
                  >
                    {r.optimal ? 'OPT' : r.withinLimit ? 'PASS' : 'OVER'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ))}
    </div>
  </div>
);

interface StressRow {
  id: string;
  scenario: string;
  assumption: string;
  stressedNetPnl: number;
  pnlDelta: number;
  stressedReturnPct: number;
  stressedMaxDdPct: number;
  stressedSharpe: number | null;
  verdict: string;
}

export interface AnalyticsStressTabProps {
  stressRows: StressRow[];
  onExportTearSheet: () => void;
}

export const AnalyticsStressTab: React.FC<AnalyticsStressTabProps> = ({
  stressRows,
  onExportTearSheet,
}) => {
  const slip2 = stressRows.find((s) => s.id === 'SLIP2');
  const slip3 = stressRows.find((s) => s.id === 'SLIP3');
  const passCount = stressRows.filter((s) => s.verdict === 'PASS').length;
  const worstDd = [0, ...stressRows.map((s) => s.stressedMaxDdPct)].reduce((a, b) => Math.max(a, b), -Infinity);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-[var(--t-border)] border border-[var(--t-border)] font-num">
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)]">Scenarios Passed</div>
          <div
            className="text-[14px] font-bold mt-0.5"
            style={{ color: passCount >= 5 ? 'var(--t-gain)' : 'var(--t-warn)' }}
          >
            {passCount} / {stressRows.length}
          </div>
          <div className="text-[9.5px] text-[var(--t-muted)]">Net &gt; 0 &amp; DD ≤ 13.5%</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)]">2× Slippage Net</div>
          <div className="text-[14px] font-bold mt-0.5">
            <SignedValue value={slip2?.stressedNetPnl ?? 0} format={(abs) => formatCurrency(abs)} />
          </div>
          <div className="text-[9.5px] text-[var(--t-muted)]">DD {(slip2?.stressedMaxDdPct ?? 0).toFixed(2)}%</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)]">3× Slippage (Illiquid)</div>
          <div className="text-[14px] font-bold mt-0.5">
            <SignedValue value={slip3?.stressedNetPnl ?? 0} format={(abs) => formatCurrency(abs)} />
          </div>
          <div className="text-[9.5px] text-[var(--t-muted)]">Verdict: {slip3?.verdict || '—'}</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)]">Worst Shock DD %</div>
          <div className="text-[14px] font-bold mt-0.5 text-[var(--t-loss)]">{worstDd.toFixed(2)}%</div>
          <div className="text-[9.5px] text-[var(--t-muted)]">Across 7 stress shocks</div>
        </div>
      </div>

      <Panel
        code="STRESS"
        title="Stressed Net P&L Across 7 Execution & Tail Shocks"
        headerRight={
          <button
            type="button"
            onClick={onExportTearSheet}
            className="text-[10px] font-num font-bold text-[var(--t-accent)] hover:underline cursor-pointer"
          >
            EXPORT IC TEAR SHEET (.HTML) →
          </button>
        }
      >
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={stressRows}>
              <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
              <XAxis dataKey="id" tick={CHART_TICK_STYLE} />
              <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`} />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Bar dataKey="stressedNetPnl" name="Stressed Net P&L ($)" isAnimationActive={false}>
                {stressRows.map((row) => (
                  <Cell
                    key={row.id}
                    fill={row.verdict === 'PASS' ? 'var(--t-gain)' : row.verdict === 'MARGINAL' ? 'var(--t-warn)' : 'var(--t-loss)'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <Panel code="MATRIX" title="Scenario Survival Audit" bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="term-table font-num text-[10.5px]">
            <thead>
              <tr>
                <th>Code</th>
                <th>Scenario</th>
                <th>Shock Assumption</th>
                <th className="text-right">Stressed Net</th>
                <th className="text-right">Δ vs Base</th>
                <th className="text-right">Return %</th>
                <th className="text-right">Max DD %</th>
                <th className="text-right">Sharpe</th>
                <th className="text-center">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {stressRows.map((r) => (
                <tr key={r.id}>
                  <td className="text-[var(--t-accent)] font-bold">{r.id}</td>
                  <td className="text-[var(--t-text)]">{r.scenario}</td>
                  <td className="text-[var(--t-muted)]">{r.assumption}</td>
                  <td className="text-right font-bold">
                    <SignedValue value={r.stressedNetPnl} format={(abs) => formatCurrency(abs)} />
                  </td>
                  <td className="text-right">
                    <SignedValue value={r.pnlDelta} format={(abs) => formatCurrency(abs)} />
                  </td>
                  <td className="text-right">{formatPct(r.stressedReturnPct, 2, true)}</td>
                  <td className="text-right text-[var(--t-loss)]">{formatPct(r.stressedMaxDdPct, 2)}</td>
                  <td className="text-right">{formatNumber(r.stressedSharpe)}</td>
                  <td
                    className="text-center font-bold"
                    style={{
                      color: r.verdict === 'PASS' ? 'var(--t-gain)' : r.verdict === 'MARGINAL' ? 'var(--t-warn)' : 'var(--t-loss)',
                    }}
                  >
                    {r.verdict}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
};
