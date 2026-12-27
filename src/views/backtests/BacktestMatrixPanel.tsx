import React from 'react';
import { Play } from 'lucide-react';
import { DatasetManifest, Instrument, SpreadSource, Strategy } from '../../types/quant';
import { DataTable, DataTableColumn, MetricRow, Panel, SignedValue } from '../../components/terminal';
import { formatCurrency, formatNumber, formatPct } from '../../core/math';

export interface MatrixRow {
  datasetId: string;
  datasetName: string;
  symbol: string;
  timeframe: string;
  qualityScore: number;
  barsUsed: number;
  netPnl: number;
  returnPct: number;
  sharpeRatio: number | null;
  profitFactorLabel: string;
  maxDrawdownPct: number;
  winRatePct: number;
  tradeCount: number;
  slippageBeTicks: number;
  reconciled: boolean;
}

export interface BacktestMatrixPanelProps {
  strategies: Strategy[];
  datasets: DatasetManifest[];
  instruments: Instrument[];
  strategy: Strategy | undefined;
  strategyId: string;
  setStrategyId: (id: string) => void;
  matrixInstrumentOverride: string;
  setMatrixInstrumentOverride: (id: string) => void;
  matrixDatasetIds: string[];
  setMatrixDatasetIds: React.Dispatch<React.SetStateAction<string[]>>;
  matrixRunning: boolean;
  matrixRows: MatrixRow[];
  positionSize: number;
  isCfd: boolean;
  spreadSource: SpreadSource;
  spreadMultiplier: number;
  slippageTicks: number;
  sessionFilter: string;
  onRunMatrix: () => void;
}

export const BacktestMatrixPanel: React.FC<BacktestMatrixPanelProps> = (props) => {
  const {
    strategies, datasets, instruments, strategy, strategyId,
    matrixInstrumentOverride, matrixDatasetIds, matrixRunning, matrixRows,
    positionSize, isCfd, spreadSource, spreadMultiplier, slippageTicks, sessionFilter,
  } = props;

  const columns: DataTableColumn<MatrixRow>[] = [
    { key: 'rank', label: '#', render: (_, i) => <span className="font-bold text-[var(--t-accent)]">{i + 1}</span> },
    { key: 'ds', label: 'Dataset', sortable: true, sortValue: (r) => r.datasetName, render: (r) => <span>{r.datasetName}</span> },
    { key: 'sym', label: 'Sym / TF', sortable: true, sortValue: (r) => r.symbol, render: (r) => <span className="text-[var(--t-cyan)]">{r.symbol} · {r.timeframe}</span> },
    {
      key: 'q',
      label: 'Q',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.qualityScore,
      render: (r) => (
        <span style={{ color: r.qualityScore >= 85 ? 'var(--t-gain)' : 'var(--t-warn)' }}>
          {r.qualityScore}
        </span>
      ),
    },
    {
      key: 'netPnl',
      label: 'Net P&L',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.netPnl,
      render: (r) => <SignedValue value={r.netPnl} format={(abs) => formatCurrency(abs, false)} className="font-bold" />,
    },
    {
      key: 'ret',
      label: 'Ret %',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.returnPct,
      render: (r) => <SignedValue value={r.returnPct} format={(abs) => `${abs.toFixed(2)}%`} />,
    },
    { key: 'sr', label: 'Sharpe', align: 'right', sortable: true, sortValue: (r) => r.sharpeRatio ?? -99, render: (r) => <span>{formatNumber(r.sharpeRatio)}</span> },
    { key: 'pf', label: 'PF', align: 'right', render: (r) => <span>{r.profitFactorLabel}</span> },
    { key: 'dd', label: 'Max DD', align: 'right', sortable: true, sortValue: (r) => r.maxDrawdownPct, render: (r) => <span style={{ color: 'var(--t-loss)' }}>{formatPct(r.maxDrawdownPct, 2)}</span> },
    { key: 'wr', label: 'Win %', align: 'right', sortable: true, sortValue: (r) => r.winRatePct, render: (r) => <span>{formatPct(r.winRatePct, 1)}</span> },
    { key: 'tr', label: 'Trades', align: 'right', sortable: true, sortValue: (r) => r.tradeCount, render: (r) => <span>{r.tradeCount}</span> },
    {
      key: 'be',
      label: 'Slip BE',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.slippageBeTicks,
      render: (r) => (
        <span style={{ color: r.slippageBeTicks >= 2 ? 'var(--t-gain)' : r.slippageBeTicks > 0 ? 'var(--t-warn)' : 'var(--t-loss)' }}>
          +{r.slippageBeTicks.toFixed(1)}t
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <Panel
        code="MATRIX"
        title="Cross-Market Batch Backtest Runner"
        subtitle={`${strategy?.name || ''} · ${matrixDatasetIds.length}/${datasets.length} selected`}
        bodyClassName="space-y-2.5"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <select value={strategyId} onChange={(e) => props.setStrategyId(e.target.value)} className="term-input min-w-[220px]">
            {strategies.map((s) => (
              <option key={s.id} value={s.id}>{s.name} (v{s.versions[0]?.version})</option>
            ))}
          </select>
          <select value={matrixInstrumentOverride} onChange={(e) => props.setMatrixInstrumentOverride(e.target.value)} className="term-input min-w-[200px]">
            <option value="linked">Spec: Dataset Linked</option>
            {instruments.map((i) => (
              <option key={i.id} value={i.id}>Spec: {i.symbol} ({i.assetClass.toUpperCase()})</option>
            ))}
          </select>
          <span className="text-[10.5px] font-num text-[var(--t-muted)]">
            Size {positionSize} · {isCfd ? `spread=${spreadSource}×${spreadMultiplier}` : `slip=${slippageTicks}t`} · {sessionFilter}
          </span>
          <button type="button" disabled={matrixRunning} onClick={props.onRunMatrix} className="term-btn-primary ml-auto flex items-center gap-1.5">
            <Play className="w-3.5 h-3.5" />
            {matrixRunning ? 'RUNNING...' : 'RUN ALL DATASETS <GO>'}
          </button>
        </div>
        <div className="flex flex-wrap gap-1 pt-2 border-t border-[var(--t-rule)]">
          {datasets.map((d) => {
            const checked = matrixDatasetIds.includes(d.id);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() =>
                  props.setMatrixDatasetIds((prev) =>
                    prev.includes(d.id) ? prev.filter((id) => id !== d.id) : [...prev, d.id]
                  )
                }
                className={`px-2 py-0.5 text-[10px] font-num border cursor-pointer ${
                  checked
                    ? 'border-[var(--t-accent)] text-[var(--t-accent)] bg-[var(--t-panel-alt)] font-bold'
                    : 'border-[var(--t-border)] text-[var(--t-muted)] bg-[var(--t-bg)]'
                }`}
              >
                {d.symbol} {d.timeframe} · Q{d.qualityReport.qualityScore}
              </button>
            );
          })}
        </div>
      </Panel>

      {matrixRows.length > 0 && (
        <>
          <Panel code="SUM" title="Matrix Summary" collapsible={false} maximizable={false}>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-x-6">
              <MetricRow label="Positive Markets" value={`${matrixRows.filter((r) => r.netPnl > 0).length} / ${matrixRows.length}`} borderBottom={false} />
              <MetricRow label="Best Market" value={`${matrixRows[0].symbol} ${matrixRows[0].timeframe}`} signedValue={matrixRows[0].netPnl} signedFormat={(a) => formatCurrency(a, false)} borderBottom={false} />
              <MetricRow label="Worst Market" value={`${matrixRows[matrixRows.length - 1].symbol} ${matrixRows[matrixRows.length - 1].timeframe}`} signedValue={matrixRows[matrixRows.length - 1].netPnl} signedFormat={(a) => formatCurrency(a, false)} borderBottom={false} />
              <MetricRow label="Avg Sharpe" value={formatNumber(matrixRows.reduce((a, r) => a + (r.sharpeRatio ?? 0), 0) / matrixRows.length)} borderBottom={false} />
            </div>
          </Panel>

          <Panel code="RANK" title="Cross-Market Leaderboard" subtitle={`${matrixRows.length} markets`} bodyClassName="p-0">
            <DataTable columns={columns} rows={matrixRows} rowKey={(r) => r.datasetId} defaultSortKey="sr" defaultSortDir="desc" />
          </Panel>
        </>
      )}
    </div>
  );
};
