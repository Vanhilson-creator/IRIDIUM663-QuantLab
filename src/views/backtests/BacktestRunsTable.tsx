import React from 'react';
import { Trash2 } from 'lucide-react';
import { BacktestRunSummary } from '../../types/quant';
import { BarMeter } from '../../components/Sparkline';
import { DataTable, DataTableColumn, Panel, ProvenanceFooter, SignedValue } from '../../components/terminal';
import { formatCurrency, formatPct, formatUtcShort } from '../../core/math';

export interface BacktestRunsTableProps {
  runs: BacktestRunSummary[];
  onOpenRun: (runId: string) => void;
  onOpenSummary?: (runId: string) => void;
  onDeleteRun: (runId: string) => void;
}

export const BacktestRunsTable: React.FC<BacktestRunsTableProps> = ({
  runs,
  onOpenRun,
  onOpenSummary,
  onDeleteRun,
}) => {
  const maxAbsPnl = Math.max(1, ...runs.map((r) => Math.abs(r.metrics.netPnl)));

  const columns: DataTableColumn<BacktestRunSummary>[] = [
    {
      key: 'id',
      label: 'Run ID',
      sortable: true,
      sortValue: (r) => r.id,
      render: (r) => (
        <button
          type="button"
          onClick={() => onOpenRun(r.id)}
          className="text-[var(--t-cyan)] hover:text-[var(--t-accent)] hover:underline font-bold cursor-pointer"
        >
          {r.id}
        </button>
      ),
    },
    {
      key: 'label',
      label: 'Label',
      sortable: true,
      sortValue: (r) => r.label,
      render: (r) => (
        <div className="max-w-[200px] truncate" title={r.label}>
          <span className="text-[var(--t-text)]">{r.label}</span>
          <div className="text-[9.5px] text-[var(--t-muted)]">{formatUtcShort(r.completedAtUtc)}</div>
        </div>
      ),
    },
    {
      key: 'rule',
      label: 'Rule',
      render: (r) => <span className="text-[var(--t-muted)] text-[10px]">{r.config.ambiguousBarRule}</span>,
    },
    {
      key: 'netPnl',
      label: 'Net P&L',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.netPnl,
      render: (r) => (
        <SignedValue
          value={r.metrics.netPnl}
          format={(abs) => formatCurrency(abs, false)}
          className="font-semibold"
        />
      ),
    },
    {
      key: 'scale',
      label: 'Scale',
      render: (r) => <BarMeter value={r.metrics.netPnl} maxAbs={maxAbsPnl} />,
    },
    {
      key: 'pf',
      label: 'PF',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.profitFactor ?? 0,
      render: (r) => <span>{r.metrics.profitFactorLabel}</span>,
    },
    {
      key: 'dd',
      label: 'DD %',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.maxDrawdownPct,
      render: (r) => (
        <span style={{ color: 'var(--t-loss)' }}>
          {formatPct(r.metrics.maxDrawdownPct, 2)}
        </span>
      ),
    },
    {
      key: 'trades',
      label: 'Trades',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.tradeCount,
      render: (r) => <span>{r.metrics.tradeCount}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => (
        <span
          className="uppercase text-[10px] font-bold"
          style={{
            color:
              r.status === 'completed'
                ? 'var(--t-gain)'
                : r.status === 'cancelled'
                ? 'var(--t-warn)'
                : 'var(--t-loss)',
          }}
        >
          {r.status}
        </span>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-2">
          {onOpenSummary && r.status === 'completed' && (
            <button
              type="button"
              onClick={() => onOpenSummary(r.id)}
              className="text-[10px] uppercase font-bold text-[var(--t-accent)] hover:underline cursor-pointer whitespace-nowrap"
            >
              View summary
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenRun(r.id)}
            className="text-[10px] uppercase font-bold text-[var(--t-cyan)] hover:text-[var(--t-accent)] cursor-pointer"
          >
            View
          </button>
          <button
            type="button"
            onClick={() => onDeleteRun(r.id)}
            className="p-0.5 text-[var(--t-muted)] hover:text-[var(--t-loss)] cursor-pointer"
            title="Delete run"
            aria-label={`Delete run ${r.id}`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <Panel
      code="ARCH"
      title="Backtest Run Archive"
      subtitle={`${runs.length} persisted`}
      className="xl:col-span-7"
      bodyClassName="p-0"
    >
      <DataTable
        columns={columns}
        rows={runs}
        rowKey={(r) => r.id}
        maxHeight="580px"
        emptyMessage="No backtest runs recorded yet."
      />
      <ProvenanceFooter
        extra="Every run freezes its dataset SHA-256 hash, strategy code hash, parameters, costs, slippage, and seed."
      />
    </Panel>
  );
};
