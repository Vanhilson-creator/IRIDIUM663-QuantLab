import React from 'react';
import { BarMeter } from '../../components/Sparkline';
import { DataTable, DataTableColumn, Panel, SignedValue } from '../../components/terminal';
import { formatCurrency, formatNumber, formatPct } from '../../core/math';
import { BacktestRunSummary } from '../../types/quant';

interface OverviewLeaderboardPanelProps {
  runs: BacktestRunSummary[];
  maxAbsPnl: number;
  onOpenBacktests: () => void;
  onOpenRun: (runId: string) => void;
}

export const OverviewLeaderboardPanel: React.FC<OverviewLeaderboardPanelProps> = ({
  runs,
  maxAbsPnl,
  onOpenBacktests,
  onOpenRun,
}) => {
  const columns: DataTableColumn<BacktestRunSummary>[] = [
    {
      key: 'run',
      label: 'Run / Tkr',
      sortable: true,
      sortValue: (r) => r.id,
      render: (r) => (
        <div>
          <div className="font-bold text-[var(--t-accent)]">{r.id}</div>
          <div className="text-[9.5px] text-[var(--t-dim)]">
            {r.symbol} · {r.metrics.tradeCount}T
          </div>
        </div>
      ),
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
          className="font-bold"
        />
      ),
    },
    {
      key: 'mag',
      label: 'Mag',
      render: (r) => <BarMeter value={r.metrics.netPnl} maxAbs={maxAbsPnl} />,
    },
    {
      key: 'sr',
      label: 'SR',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.sharpeRatio,
      render: (r) => <span className="text-[var(--t-text)]">{formatNumber(r.metrics.sharpeRatio)}</span>,
    },
    {
      key: 'pf',
      label: 'PF',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.profitFactor ?? -1,
      render: (r) => <span className="text-[var(--t-cyan)]">{r.metrics.profitFactorLabel}</span>,
    },
    {
      key: 'dd',
      label: 'DD%',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.metrics.maxDrawdownPct,
      render: (r) => (
        <span style={{ color: 'var(--t-loss)' }}>
          {formatPct(r.metrics.maxDrawdownPct, 1)}
        </span>
      ),
    },
  ];

  return (
    <Panel
      code="RANK"
      title="Run Leaderboard"
      bodyClassName="p-0"
      className="xl:col-span-4"
      headerRight={
        <button
          type="button"
          onClick={onOpenBacktests}
          className="text-[10px] font-bold text-[var(--t-accent)] hover:underline cursor-pointer"
        >
          F5 BTST
        </button>
      }
    >
      <DataTable
        columns={columns}
        rows={runs.slice(0, 9)}
        rowKey={(r) => r.id}
        defaultSortKey="netPnl"
        defaultSortDir="desc"
        maxHeight="252px"
        onRowClick={(r) => onOpenRun(r.id)}
        emptyMessage="INSUFFICIENT DATA (n=0) — no backtest runs recorded."
      />
    </Panel>
  );
};
