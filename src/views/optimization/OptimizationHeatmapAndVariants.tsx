import React from 'react';
import { DataTable, DataTableColumn, MetricRow, Panel, SignedValue } from '../../components/terminal';
import { computeExperimentOverfitMetrics } from '../../core/quantDiagnostics';
import { formatCurrency, formatNumber, formatPct } from '../../core/math';
import { Experiment } from '../../types/quant';

type VariantRow = Experiment['variants'][number];

export const OptimizationSummaryPanel: React.FC<{ exp: Experiment }> = ({ exp }) => {
  const ov = computeExperimentOverfitMetrics(exp);
  const oos = exp.variants.find((v) => v.splitLabel === 'OOS');
  return (
    <Panel code="SUM" title="Experiment Diagnostics" bodyClassName="p-0">
      <div className="grid grid-cols-2 md:grid-cols-6 divide-x divide-[var(--t-rule)]">
        <div className="px-2">
          <MetricRow
            label="Variants"
            value={String(exp.totalVariantsAttempted)}
            sublabel={`${exp.trainPct}/${exp.valPct}/${exp.testPct}%`}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="PBO (Overfit)"
            value={formatPct(ov.pboPct, 1)}
            sublabel={ov.verdict}
            highlight={ov.pboPct <= 35 ? 'default' : 'warn'}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="DSR (Deflated)"
            value={formatPct(ov.dsrPct, 1)}
            sublabel={ov.degradationPct !== null ? `Δ${ov.degradationPct > 0 ? '+' : ''}${ov.degradationPct}%` : `${exp.totalVariantsAttempted}t`}
            highlight={ov.dsrPct >= 70 ? 'default' : 'warn'}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="OOS Net P&L"
            signedValue={oos ? oos.netPnl : null}
            signedFormat={(abs) => formatCurrency(abs, false)}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="MC p95 Max DD"
            signedValue={exp.monteCarlo ? -exp.monteCarlo.p95MaxDrawdownPct : null}
            signedFormat={(abs) => `${abs.toFixed(2)}%`}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="MC Ruin (-20%)"
            value={exp.monteCarlo ? formatPct(exp.monteCarlo.ruinProbabilityPct, 2) : '—'}
            highlight={exp.monteCarlo && exp.monteCarlo.ruinProbabilityPct > 5 ? 'warn' : 'default'}
            borderBottom={false}
          />
        </div>
      </div>
    </Panel>
  );
};

interface OptimizationHeatmapAndVariantsProps {
  exp: Experiment;
}

export const OptimizationHeatmapAndVariants: React.FC<OptimizationHeatmapAndVariantsProps> = ({
  exp,
}) => {
  const sortedVariants = [...exp.variants].sort((a, b) => {
    const order = { OOS: 0, VAL: 1, IS: 2 };
    if (order[a.splitLabel] !== order[b.splitLabel]) return order[a.splitLabel] - order[b.splitLabel];
    return b.compositeScore - a.compositeScore;
  });

  const columns: DataTableColumn<VariantRow>[] = [
    {
      key: 'split',
      label: 'Split',
      sortable: true,
      sortValue: (v) => v.splitLabel,
      render: (v) => (
        <span
          className="font-bold"
          style={{
            color:
              v.splitLabel === 'OOS'
                ? 'var(--t-accent)'
                : v.splitLabel === 'VAL'
                ? 'var(--t-cyan)'
                : 'var(--t-muted)',
          }}
        >
          {v.splitLabel}
        </span>
      ),
    },
    {
      key: 'params',
      label: 'Parameters',
      render: (v) => (
        <span className="text-[10.5px] text-[var(--t-muted)] truncate max-w-[180px] inline-block">
          {Object.entries(v.params).map(([k, val]) => `${k}=${val}`).join(' · ')}
        </span>
      ),
    },
    {
      key: 'netPnl',
      label: 'Net P&L',
      align: 'right',
      sortable: true,
      sortValue: (v) => v.netPnl,
      render: (v) => (
        <SignedValue value={v.netPnl} format={(abs) => formatCurrency(abs, false)} className="font-bold" />
      ),
    },
    {
      key: 'sharpe',
      label: 'Sharpe',
      align: 'right',
      sortable: true,
      sortValue: (v) => v.sharpeRatio,
      render: (v) => <span>{formatNumber(v.sharpeRatio)}</span>,
    },
    {
      key: 'dd',
      label: 'DD %',
      align: 'right',
      sortable: true,
      sortValue: (v) => v.maxDrawdownPct,
      render: (v) => (
        <span style={{ color: 'var(--t-loss)' }}>{formatPct(v.maxDrawdownPct, 2)}</span>
      ),
    },
    {
      key: 'trades',
      label: 'Trades',
      align: 'right',
      sortable: true,
      sortValue: (v) => v.tradeCount,
      render: (v) => <span>{v.tradeCount}</span>,
    },
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
      {exp.heatmapAxes && (() => {
        const axes = exp.heatmapAxes;
        const cells = axes.cells;
        const peak = [...cells].sort((a, b) => (b.value ?? -999) - (a.value ?? -999))[0];
        const positiveCount = cells.filter((c) => (c.value ?? -1) > 0).length;
        const plateauPct = cells.length > 0 ? (positiveCount / cells.length) * 100 : 0;
        const plateauColor =
          plateauPct >= 60 ? 'var(--t-gain)' : plateauPct >= 35 ? 'var(--t-warn)' : 'var(--t-loss)';
        return (
          <Panel
            code="HEAT"
            title={`2D Stability Plateau (${axes.xParam} × ${axes.yParam})`}
            caption="Good shape: a broad positive plateau rather than an isolated peak surrounded by negative cells."
            headerRight={
              <span className="font-num text-[10px] font-bold" style={{ color: plateauColor }}>
                PLATEAU: {plateauPct.toFixed(0)}% ({positiveCount}/{cells.length})
              </span>
            }
          >
            <div className="overflow-x-auto border border-[var(--t-border)]">
              <table className="w-full border-collapse font-num text-[10.5px]">
                <thead>
                  <tr className="bg-[var(--t-titlebar)]">
                    <th className="p-1.5 text-left text-[var(--t-muted)] border-b border-[var(--t-border)]">
                      {axes.yParam} \ {axes.xParam}
                    </th>
                    {axes.xValues.map((xv) => (
                      <th key={xv} className="p-1.5 text-center text-[var(--t-accent)] border-b border-[var(--t-border)]">
                        {xv}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {axes.yValues.map((yv) => (
                    <tr key={yv}>
                      <td className="p-1.5 text-[var(--t-muted)] font-bold bg-[var(--t-panel-alt)] border-b border-[var(--t-rule)]">
                        {yv}
                      </td>
                      {axes.xValues.map((xv) => {
                        const cell = cells.find((c) => c.x === xv && c.y === yv);
                        const v = cell?.value ?? null;
                        const isPeak = peak && peak.x === xv && peak.y === yv && v !== null;
                        const bg =
                          v === null
                            ? 'var(--t-panel-alt)'
                            : v >= 0
                            ? `rgba(0, 210, 106, ${Math.min(0.55, 0.12 + Math.abs(v) * 0.2)})`
                            : `rgba(255, 77, 77, ${Math.min(0.55, 0.12 + Math.abs(v) * 0.2)})`;
                        return (
                          <td
                            key={xv}
                            className={`p-2 text-center border ${
                              isPeak ? 'border-[var(--t-accent)] border-2' : 'border-[var(--t-bg)]'
                            }`}
                            style={{ backgroundColor: bg }}
                            title={`${isPeak ? 'PEAK · ' : ''}n=${cell?.tradeCount ?? 0} trades`}
                          >
                            <div className="font-bold text-[var(--t-text)]">
                              {v !== null ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}` : '—'}
                              {isPeak ? ' ★' : ''}
                            </div>
                            <div className="text-[9px] text-[var(--t-muted)]">n={cell?.tradeCount ?? 0}</div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        );
      })()}

      <Panel
        code="VARS"
        title="All Variants (IS Ranked + Held-Out VAL / OOS)"
        bodyClassName="p-0"
        className={exp.heatmapAxes ? '' : 'xl:col-span-2'}
      >
        <DataTable
          columns={columns}
          rows={sortedVariants}
          rowKey={(v) => v.id}
          maxHeight="288px"
        />
      </Panel>
    </div>
  );
};
