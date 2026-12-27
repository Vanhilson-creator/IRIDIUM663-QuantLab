import React from 'react';

export interface ProvenanceFooterProps {
  datasetHash?: string;
  codeRevision?: string;
  parameters?: string;
  fees?: string;
  seed?: number | string;
  extra?: string;
}

/**
 * Audit footer attached to research panels and exported tear sheets.
 */
export const ProvenanceFooter: React.FC<ProvenanceFooterProps> = ({
  datasetHash,
  codeRevision,
  parameters,
  fees,
  seed,
  extra,
}) => {
  const items: Array<[string, string]> = [];
  if (datasetHash) items.push(['DATA', datasetHash]);
  if (codeRevision) items.push(['CODE', codeRevision]);
  if (parameters) items.push(['PARAMS', parameters]);
  if (fees) items.push(['COSTS', fees]);
  if (seed !== undefined) items.push(['SEED', String(seed)]);
  if (extra) items.push(['NOTE', extra]);

  return (
    <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 px-[var(--t-pad-x)] py-1.5 border-t border-[var(--t-border)] bg-[var(--t-panel-alt)] font-num text-[10px] text-[var(--t-muted)]">
      {items.map(([k, v]) => (
        <span key={k} className="inline-flex items-center gap-1">
          <span className="font-bold text-[var(--t-accent)]">{k}</span>
          <span className="text-[var(--t-text)]">{v}</span>
        </span>
      ))}
    </footer>
  );
};
