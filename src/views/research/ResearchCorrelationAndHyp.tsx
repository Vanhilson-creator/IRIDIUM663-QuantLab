import React from 'react';
import { Panel, SmallSampleBanner } from '../../components/terminal';
import { Hypothesis } from '../../types/quant';

interface ResearchCorrelationTabProps {
  corrData: {
    labels: string[];
    matrix: Array<Array<number | null>>;
    overlapCounts: Array<Array<number>>;
  } | null;
  datasetCount: number;
}

export const ResearchCorrelationTab: React.FC<ResearchCorrelationTabProps> = ({
  corrData,
  datasetCount,
}) => (
  <Panel
    code="CORR"
    title="Cross-Dataset Return Correlation Matrix (Timestamp-Aligned UTC)"
    subtitle="Pairwise Pearson on overlapping buckets"
    caption="Good diversification: near-zero correlation across instruments reduces combined drawdown."
  >
    {corrData ? (
      <div className="overflow-x-auto border border-[var(--t-border)]">
        <table className="term-table font-num">
          <thead>
            <tr>
              <th>Instrument</th>
              {corrData.labels.map((l, idx) => (
                <th key={`${l}-${idx}`} className="text-right">
                  {l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {corrData.labels.map((rowLbl, i) => (
              <tr key={`${rowLbl}-${i}`}>
                <td className="font-bold text-[var(--t-text)]">{rowLbl}</td>
                {corrData.matrix[i].map((val, j) => {
                  const intensity = val !== null ? Math.min(1, Math.abs(val)) : 0;
                  const bg =
                    val === null
                      ? 'transparent'
                      : val >= 0
                      ? `rgba(0, 210, 106, ${0.1 + intensity * 0.35})`
                      : `rgba(255, 77, 77, ${0.1 + intensity * 0.35})`;
                  return (
                    <td
                      key={j}
                      className="text-right"
                      style={{ backgroundColor: bg }}
                      title={`Overlap observations: ${corrData.overlapCounts[i][j]}`}
                    >
                      <div className="font-bold text-[var(--t-text)]">
                        {val !== null ? `${val >= 0 ? '+' : ''}${val.toFixed(2)}` : '—'}
                      </div>
                      <div className="text-[9px] text-[var(--t-dim)]">
                        n={corrData.overlapCounts[i][j]}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : datasetCount < 2 ? (
      <SmallSampleBanner
        count={datasetCount}
        minRecommended={2}
        insufficient
        reason="Requires at least 2 datasets with overlapping UTC bars to compute cross-correlation."
      />
    ) : (
      <div className="py-8 text-center text-[11px] font-num text-[var(--t-muted)]">
        Computing timestamp-aligned correlations...
      </div>
    )}
  </Panel>
);

interface ResearchHypothesesTabProps {
  hypotheses: Hypothesis[];
  hypTitle: string;
  setHypTitle: (s: string) => void;
  hypStatement: string;
  setHypStatement: (s: string) => void;
  onAddHyp: (e: React.FormEvent) => void;
  onUpdateStatus: (id: string, status: Hypothesis['status']) => void;
  envMode: 'futures' | 'cfd';
  hasDataset: boolean;
}

export const ResearchHypothesesTab: React.FC<ResearchHypothesesTabProps> = ({
  hypotheses,
  hypTitle,
  setHypTitle,
  hypStatement,
  setHypStatement,
  onAddHyp,
  onUpdateStatus,
  envMode,
  hasDataset,
}) => (
  <div className="grid grid-cols-1 xl:grid-cols-3 gap-2">
    <Panel code="HYP+" title="Log Pre-Test Hypothesis (Blueprint §5.1)">
      <form onSubmit={onAddHyp} className="space-y-2.5">
        <p className="text-[10.5px] text-[var(--t-muted)] leading-snug">
          Document your economic rationale before sweeping parameters to reduce hindsight rationalization and p-hacking.
        </p>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
            Hypothesis Title
          </label>
          <input
            value={hypTitle}
            onChange={(e) => setHypTitle(e.target.value)}
            className="term-input w-full"
            placeholder="e.g. Post-FOMC Drift Reversion"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
            Falsifiable Statement
          </label>
          <textarea
            value={hypStatement}
            onChange={(e) => setHypStatement(e.target.value)}
            rows={4}
            className="term-input w-full"
            placeholder="Define trigger, expected outcome, and failure condition..."
          />
        </div>
        <button type="submit" disabled={!hasDataset} className="term-btn-primary w-full">
          Record Hypothesis
        </button>
      </form>
    </Panel>

    <Panel
      code="LOG"
      title={`Recorded Research Hypotheses (${hypotheses.length})`}
      bodyClassName="p-0"
      className="xl:col-span-2"
    >
      <div className="divide-y divide-[var(--t-rule)]">
        {hypotheses.map((h) => (
          <div key={h.id} className="p-3 flex flex-col gap-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-num text-[10.5px] font-bold text-[var(--t-accent)] shrink-0">
                  {h.id}
                </span>
                <span className="text-[12px] font-bold text-[var(--t-text)] truncate">
                  {h.title}
                </span>
              </div>
              <select
                value={h.status}
                onChange={(e) => onUpdateStatus(h.id, e.target.value as Hypothesis['status'])}
                className="term-input py-0.5 text-[10.5px]"
              >
                <option value="open">Open</option>
                <option value="supported">Supported</option>
                <option value="inconclusive">Inconclusive</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
            <p className="text-[11px] text-[var(--t-muted)]">{h.statement}</p>
            <div className="text-[10px] font-num text-[var(--t-dim)]">
              {h.evidenceSummary} · Linked runs: {h.linkedRunIds.join(', ') || 'none'}
            </div>
          </div>
        ))}
        {hypotheses.length === 0 && (
          <div className="p-6">
            <SmallSampleBanner
              count={0}
              insufficient
              reason={
                envMode === 'cfd'
                  ? 'No CFD hypotheses logged yet.'
                  : 'No research hypotheses logged yet.'
              }
            />
          </div>
        )}
      </div>
    </Panel>
  </div>
);
