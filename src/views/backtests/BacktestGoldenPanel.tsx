import React from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { GoldenTestResult } from '../../types/quant';
import { DataTable, DataTableColumn, Panel } from '../../components/terminal';
import { formatNumber } from '../../core/math';

export interface BacktestGoldenPanelProps {
  goldenResults: GoldenTestResult[];
  onRerun: () => void;
}

export const BacktestGoldenPanel: React.FC<BacktestGoldenPanelProps> = ({
  goldenResults,
  onRerun,
}) => {
  const passed = goldenResults.filter((g) => g.passed).length;

  const columns: DataTableColumn<GoldenTestResult>[] = [
    { key: 'id', label: 'ID', sortable: true, sortValue: (g) => g.id, render: (g) => <span className="font-bold text-[var(--t-accent)]">{g.id}</span> },
    { key: 'ref', label: 'Ref', render: (g) => <span className="text-[var(--t-muted)]">{g.blueprintRef}</span> },
    {
      key: 'name',
      label: 'Scenario',
      render: (g) => (
        <div className="whitespace-normal max-w-[280px]">
          <div className="font-semibold text-[var(--t-text)]">{g.name}</div>
          <div className="text-[10px] text-[var(--t-muted)]">{g.description}</div>
        </div>
      ),
    },
    { key: 'expected', label: 'Expected Outcome', render: (g) => <span className="text-[var(--t-muted)] text-[10px]">{g.expectedSummary}</span> },
    { key: 'actual', label: 'Actual Engine Output', render: (g) => <span className="text-[var(--t-text)] text-[10px]">{g.actualSummary}</span> },
    { key: 'diff', label: 'Diff (¢)', align: 'right', sortable: true, sortValue: (g) => g.diffCents, render: (g) => <span>{formatNumber(g.diffCents, 0)}¢</span> },
    {
      key: 'status',
      label: 'Status',
      sortable: true,
      sortValue: (g) => (g.passed ? 1 : 0),
      render: (g) =>
        g.passed ? (
          <span className="inline-flex items-center gap-1 font-bold" style={{ color: 'var(--t-gain)' }}>
            <CheckCircle2 className="w-3.5 h-3.5" /> PASS
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 font-bold" style={{ color: 'var(--t-loss)' }}>
            <XCircle className="w-3.5 h-3.5" /> FAIL
          </span>
        ),
    },
  ];

  return (
    <Panel
      code="GOLD"
      title={`Golden Execution & Accounting Suite (${passed}/${goldenResults.length})`}
      subtitle="Hand-calculated fixtures"
      bodyClassName="p-0"
      headerRight={
        <button type="button" onClick={onRerun} className="term-btn-primary py-0.5 text-[10px]">
          Re-Run All {goldenResults.length}
        </button>
      }
      caption="Each fixture compares engine output directly against independently hand-calculated expected trade ledgers."
    >
      <DataTable columns={columns} rows={goldenResults} rowKey={(g) => g.id} maxHeight="620px" />
    </Panel>
  );
};
