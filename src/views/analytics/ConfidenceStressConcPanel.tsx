import React, { useMemo, useState } from 'react';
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
import { DataTable, Panel, SignedValue, SmallSampleBanner, type DataTableColumn } from '../../components/terminal';
import type { ConcentrationRow, CostStressCell, CostStressResult } from '../../core/analytics';
import { formatCurrency } from '../../core/math';
import { exportCsv } from './analyticsCsv';
import { CHART_GRID_STROKE, CHART_TICK_STYLE, CHART_TOOLTIP_STYLE } from './analyticsShared';

interface ConfidenceStressConcPanelProps {
  runId: string;
  costStress: CostStressResult;
  concentration: ConcentrationRow[];
}

export const ConfidenceStressConcPanel: React.FC<ConfidenceStressConcPanelProps> = ({
  runId,
  costStress,
  concentration,
}) => {
  const [spreadFilter, setSpreadFilter] = useState<number>(1);
  const spreadOptions = useMemo(
    () => Array.from(new Set(costStress.cells.map((c) => c.spreadMultiplier))).sort((a, b) => a - b),
    [costStress.cells]
  );

  const visibleCells = useMemo(
    () => costStress.cells.filter((c) => c.spreadMultiplier === spreadFilter),
    [costStress.cells, spreadFilter]
  );

  const stressCols: DataTableColumn<CostStressCell>[] = [
    { key: 'feeMultiplier', label: 'Fee ×', align: 'right', sortValue: (r) => r.feeMultiplier, render: (r) => `${r.feeMultiplier}×` },
    { key: 'extraSlippageTicks', label: '+Slip (ticks)', align: 'right', sortValue: (r) => r.extraSlippageTicks, render: (r) => `+${r.extraSlippageTicks}t` },
    ...(costStress.isCfd
      ? [{ key: 'spreadMultiplier', label: 'Spread ×', align: 'right' as const, sortValue: (r: CostStressCell) => r.spreadMultiplier, render: (r: CostStressCell) => `${r.spreadMultiplier}×` }]
      : []),
    {
      key: 'expectancyUsd',
      label: 'Expectancy',
      align: 'right',
      sortValue: (r) => r.expectancyUsd,
      render: (r) => <SignedValue value={r.expectancyUsd} prefix="$" decimals={2} />,
    },
    {
      key: 'netPnl',
      label: 'Net P&L',
      align: 'right',
      sortValue: (r) => r.netPnl,
      render: (r) => <SignedValue value={r.netPnl} prefix="$" decimals={2} />,
    },
    {
      key: 'profitFactor',
      label: 'PF',
      align: 'right',
      sortValue: (r) => r.profitFactor ?? -1,
      render: (r) => (r.profitFactor !== null ? r.profitFactor.toFixed(2) : '—'),
    },
  ];

  const concCols: DataTableColumn<ConcentrationRow>[] = [
    { key: 'label', label: 'Scenario', align: 'left', sortValue: (r) => r.label, render: (r) => r.label },
    { key: 'remainingCount', label: 'n Rem.', align: 'right', sortValue: (r) => r.remainingCount, render: (r) => String(r.remainingCount) },
    {
      key: 'remainingNetPnl',
      label: 'Net P&L',
      align: 'right',
      sortValue: (r) => r.remainingNetPnl,
      render: (r) => <SignedValue value={r.remainingNetPnl} prefix="$" decimals={2} />,
    },
    {
      key: 'expectancyUsd',
      label: 'Expectancy',
      align: 'right',
      sortValue: (r) => r.expectancyUsd ?? -1e12,
      render: (r) => (r.expectancyUsd !== null ? <SignedValue value={r.expectancyUsd} prefix="$" decimals={2} /> : '—'),
    },
    {
      key: 'retentionPct',
      label: 'Retention',
      align: 'right',
      sortValue: (r) => r.retentionPct ?? -1e12,
      render: (r) => (r.retentionPct !== null ? `${r.retentionPct.toFixed(1)}%` : '—'),
    },
  ];

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <Panel
          code="CST"
          title="Cost Stress Test (Fees × 1/1.5/2/3 & Extra Slippage)"
          caption="Good shape: expectancy stays positive at 2× fees and +1–2 ticks slippage; bad shape: thin margin flips negative immediately."
          info={{
            title: 'Execution Cost Stress Matrix',
            whatItIs: 'Re-prices every closed trade with escalated commissions, extra slippage ticks, and (for CFDs) wider spread multipliers.',
            formula: 'adjPnl = netPnl − (feeMult−1)×fees − extraTicks×2×tickValue×qty − (spreadMult−1)×spreadCost. Break-even ticks = ΣnetPnl / (2×tickValue×Σqty).',
            howToRead: 'Higher break-even slippage buffer gives more headroom against live fill degradation.',
            commonTrap: 'Only testing historical fees without realistic slippage during volatile opens or news releases.',
          }}
          headerRight={
            <div className="flex items-center gap-2">
              {costStress.isCfd && spreadOptions.length > 1 && (
                <select
                  value={spreadFilter}
                  onChange={(e) => setSpreadFilter(Number(e.target.value))}
                  className="term-input py-0.5 text-[9.5px]"
                >
                  {spreadOptions.map((s) => (
                    <option key={s} value={s}>
                      Spread {s}×
                    </option>
                  ))}
                </select>
              )}
              <span className="font-num text-[9.5px] text-[var(--t-accent)]">
                BE SLIP: {costStress.breakEvenExtraSlippageTicks !== null ? `${costStress.breakEvenExtraSlippageTicks.toFixed(2)}t` : '—'}
              </span>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    `${runId}_cost_stress.csv`,
                    ['feeMultiplier', 'extraSlippageTicks', 'spreadMultiplier', 'netPnl', 'expectancyUsd', 'profitFactor', 'extraCostTotal'],
                    costStress.cells.map((c) => [c.feeMultiplier, c.extraSlippageTicks, c.spreadMultiplier, c.netPnl, c.expectancyUsd, c.profitFactor, c.extraCostTotal])
                  )
                }
                className="text-[9.5px] font-num text-[var(--t-cyan)] flex items-center gap-0.5"
              >
                <Download className="w-2.5 h-2.5" /> CSV
              </button>
            </div>
          }
        >
          {costStress.cells.length === 0 ? (
            <SmallSampleBanner count={0} insufficient reason="No closed trades available for cost stress testing." />
          ) : (
            <div className="max-h-64 overflow-auto">
              <DataTable rows={visibleCells} columns={stressCols} rowKey={(r) => `${r.feeMultiplier}-${r.extraSlippageTicks}-${r.spreadMultiplier}`} />
            </div>
          )}
        </Panel>

        <Panel
          code="CSK"
          title="Expectancy vs Extra Execution Cost Curve"
          caption="Good shape: gradual downward slope staying above zero across +2–3 ticks; bad shape: steep plunge crossing zero under +1 tick."
        >
          {costStress.curve.length === 0 ? (
            <SmallSampleBanner count={0} insufficient reason="No trades available to plot cost curve." />
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={costStress.curve}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="label" tick={CHART_TICK_STYLE} />
                  <YAxis tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${Number(v).toFixed(0)}`} width={50} />
                  <ReferenceLine y={0} stroke="var(--t-loss)" strokeDasharray="3 3" />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v) => [formatCurrency(Number(v ?? 0), true), 'Expectancy']}
                  />
                  <Line type="monotone" dataKey="expectancyUsd" stroke="var(--t-accent)" strokeWidth={1.75} dot={{ r: 3 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </div>

      <Panel
        code="CON"
        title="Concentration Tests (Outlier Dependency)"
        caption="Good shape: positive expectancy remains after removing top 3–5 trades and best month; bad shape: profit collapses when outliers are dropped."
        info={{
          title: 'Trade & Month Concentration',
          whatItIs: 'Measures how dependent total expectancy is on a tiny handful of lucky outlier wins or a single exceptional month.',
          formula: 'Expectancy_excl = (ΣnetPnl − ΣtopK_netPnl) / (N − K) for K = 1, 3, 5, ceil(5%×N), and best calendar month.',
          howToRead: 'If dropping the best 1–3 trades turns expectancy negative, the strategy edge is fragile.',
          commonTrap: 'Dismissing trend-following outlier wins as noise — always judge retention relative to the strategy style.',
        }}
        headerRight={
          <button
            type="button"
            onClick={() =>
              exportCsv(
                `${runId}_concentration.csv`,
                ['label', 'removedCount', 'remainingCount', 'remainingNetPnl', 'expectancyUsd', 'retentionPct'],
                concentration.map((c) => [c.label, c.removedCount, c.remainingCount, c.remainingNetPnl, c.expectancyUsd, c.retentionPct])
              )
            }
            className="text-[9.5px] font-num text-[var(--t-cyan)] flex items-center gap-0.5"
          >
            <Download className="w-2.5 h-2.5" /> CSV
          </button>
        }
      >
        {concentration.length === 0 ? (
          <SmallSampleBanner count={0} insufficient reason="No closed trades available for concentration tests." />
        ) : (
          <DataTable rows={concentration} columns={concCols} rowKey={(r) => r.label} />
        )}
      </Panel>
    </div>
  );
};
