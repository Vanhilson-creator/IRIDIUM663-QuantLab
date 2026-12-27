import React from 'react';
import { AlertTriangle, CheckCircle2, Sparkles } from 'lucide-react';
import { Panel, ProvenanceFooter } from '../../components/terminal';
import { formatUtcShort, shortHash } from '../../core/math';
import { Bar, DatasetManifest, Timeframe } from '../../types/quant';

export interface DataInspectorTabProps {
  datasets: DatasetManifest[];
  selectedDataset: DatasetManifest;
  inspectorBars: Bar[];
  loadingBars: boolean;
  cleaningBusy: boolean;
  resampling: boolean;
  resampleTarget: Timeframe;
  availableResampleTargets: Timeframe[];
  onlyFlagged: boolean;
  page: number;
  pageSize: number;
  onSelectDataset: (id: string) => void;
  onCleanDataset: () => void;
  onSetResampleTarget: (tf: Timeframe) => void;
  onResampleDataset: () => void;
  onToggleOnlyFlagged: (v: boolean) => void;
  onChangePage: (p: number) => void;
}

export const DataInspectorTab: React.FC<DataInspectorTabProps> = ({
  datasets,
  selectedDataset,
  inspectorBars,
  loadingBars,
  cleaningBusy,
  resampling,
  resampleTarget,
  availableResampleTargets,
  onlyFlagged,
  page,
  pageSize,
  onSelectDataset,
  onCleanDataset,
  onSetResampleTarget,
  onResampleDataset,
  onToggleOnlyFlagged,
  onChangePage,
}) => {
  const flaggedCount = inspectorBars.filter((b) => (b.qualityFlags?.length || 0) > 0).length;
  const filtered = onlyFlagged
    ? inspectorBars.filter((b) => b.qualityFlags && b.qualityFlags.length > 0)
    : inspectorBars;
  const pageRows = filtered.slice(page * pageSize, (page + 1) * pageSize);
  const qr = selectedDataset.qualityReport;

  return (
    <div className="space-y-3">
      <div className="border border-[var(--t-border)] bg-[var(--t-panel)] px-3 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedDataset.id}
              onChange={(e) => onSelectDataset(e.target.value)}
              className="term-input font-bold"
            >
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <span className="font-num text-[10.5px] text-[var(--t-muted)]">
              {selectedDataset.symbol} · {selectedDataset.timeframe} · {selectedDataset.rowCount.toLocaleString()} rows · SHA-256:{' '}
              <span className="text-[var(--t-text)]">{shortHash(selectedDataset.fingerprint)}</span>
            </span>
          </div>
          <div className="text-[10px] font-num text-[var(--t-dim)]">
            {selectedDataset.sourceLabel} · Provider:{' '}
            <span className="text-[var(--t-text)]">{selectedDataset.provider || selectedDataset.sourceType}</span>
            {selectedDataset.contractSymbol ? (
              <>
                {' '}· Contract: <span className="text-[var(--t-text)]">{selectedDataset.contractSymbol}</span>
              </>
            ) : null}
            {' '}· Roll: <span className="text-[var(--t-text)]">{selectedDataset.rollRule || selectedDataset.rollMethodology}</span>
            {' '}· Downloaded {formatUtcShort(selectedDataset.downloadedAtUtc || selectedDataset.importedAtUtc)}
            {selectedDataset.fileHash ? (
              <>
                {' '}· File Hash: <span className="text-[var(--t-text)]" title={selectedDataset.fileHash}>{shortHash(selectedDataset.fileHash)}</span>
              </>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={cleaningBusy || loadingBars}
            onClick={onCleanDataset}
            className="term-btn-secondary py-1 px-2 text-[10.5px] inline-flex items-center gap-1 border-[var(--t-gain)] text-[var(--t-gain)] disabled:opacity-40"
          >
            <Sparkles className="w-3 h-3" />
            {cleaningBusy ? 'Cleaning...' : 'CLEAN & REPAIR'}
          </button>
          {availableResampleTargets.length > 0 && (
            <div className="flex items-center gap-1.5 border border-[var(--t-border)] bg-[var(--t-panel-alt)] px-2 py-0.5">
              <span className="text-[10px] font-num text-[var(--t-muted)]">Resample →</span>
              <select
                value={resampleTarget}
                onChange={(e) => onSetResampleTarget(e.target.value as Timeframe)}
                className="bg-transparent text-[10.5px] font-num text-[var(--t-accent)] focus:outline-none"
              >
                {availableResampleTargets.map((tf) => (
                  <option key={tf} value={tf} className="bg-[var(--t-panel)] text-[var(--t-text)]">
                    {tf}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={resampling || loadingBars}
                onClick={onResampleDataset}
                className="term-btn-primary py-0.5 px-2 text-[10px] disabled:opacity-50"
              >
                {resampling ? 'Working...' : 'Create'}
              </button>
            </div>
          )}
          <label className="flex items-center gap-1.5 text-[10.5px] font-num text-[var(--t-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={onlyFlagged}
              onChange={(e) => {
                onToggleOnlyFlagged(e.target.checked);
                onChangePage(0);
              }}
              className="accent-[var(--t-accent)]"
            />
            Flagged only ({flaggedCount})
          </label>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-px bg-[var(--t-border)] border border-[var(--t-border)] font-num">
        {[
          ['Quality Score', `${qr.qualityScore}/100`, selectedDataset.status === 'validated' ? 'var(--t-gain)' : 'var(--t-warn)'],
          ['Duplicates', String(qr.duplicateCount), qr.duplicateCount ? 'var(--t-loss)' : 'var(--t-text)'],
          ['Non-Monotonic', String(qr.nonMonotonicCount), qr.nonMonotonicCount ? 'var(--t-loss)' : 'var(--t-text)'],
          ['Unexpected Gaps', String(qr.missingIntervalCount), qr.missingIntervalCount ? 'var(--t-warn)' : 'var(--t-text)'],
          ['Invalid OHLC', String(qr.invalidOhlcCount), qr.invalidOhlcCount ? 'var(--t-loss)' : 'var(--t-text)'],
          ['Vol Outliers', String(qr.outlierVolumeCount), qr.outlierVolumeCount ? 'var(--t-warn)' : 'var(--t-text)'],
        ].map(([lbl, val, color]) => (
          <div key={lbl} className="bg-[var(--t-panel)] px-3 py-2">
            <div className="text-[9.5px] uppercase text-[var(--t-accent)] font-bold">{lbl}</div>
            <div className="text-[14px] font-bold mt-0.5" style={{ color }}>
              {val}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border border-[var(--t-border)] bg-[var(--t-panel-alt)] px-3 py-1.5 font-num text-[10px] text-[var(--t-muted)]">
        <span className="text-[var(--t-accent)] font-bold uppercase">Calendar / Info (Not Penalized)</span>
        <span>Daily Halts: <strong className="text-[var(--t-text)]">{qr.cmeMaintenanceGapsCount ?? 0}</strong></span>
        <span>Weekends: <strong className="text-[var(--t-text)]">{qr.cmeWeekendGapsCount ?? 0}</strong></span>
        <span>Holidays: <strong className="text-[var(--t-text)]">{qr.cmeHolidayGapsCount ?? 0}</strong></span>
        <span>Early Closes: <strong className="text-[var(--t-text)]">{qr.cmeEarlyCloseGapsCount ?? 0}</strong></span>
        <span>Quiet 1m Gaps: <strong className="text-[var(--t-text)]">{qr.quietMinuteGapsCount ?? 0}</strong></span>
        <span>Zero-Vol Bars: <strong className="text-[var(--t-text)]">{qr.zeroVolumeCount ?? 0}</strong></span>
      </div>

      {qr.issues.length > 0 && (
        <Panel
          code="QA"
          title="Logged Quality Anomalies (No Silent Repair Applied)"
          bodyClassName="p-2"
        >
          <div className="max-h-36 overflow-y-auto font-num text-[10.5px] space-y-1 text-[var(--t-muted)]">
            {qr.issues.map((iss, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <AlertTriangle
                  className="w-3 h-3 shrink-0"
                  style={{ color: iss.severity === 'error' ? 'var(--t-loss)' : 'var(--t-warn)' }}
                />
                <span style={{ color: iss.severity === 'error' ? 'var(--t-loss)' : 'var(--t-warn)' }}>
                  [{iss.severity.toUpperCase()}]
                </span>
                <span className="text-[var(--t-dim)]">Row {iss.rowIndex}</span>
                <span>{formatUtcShort(iss.timestampUtc)}</span>
                <span className="text-[var(--t-text)]">{iss.type}</span>
                <span>— {iss.detail}</span>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel code="BARS" title="Canonical OHLCV Rows" bodyClassName="p-0">
        <div className="overflow-x-auto max-h-[520px]">
          <table className="term-table font-num">
            <thead>
              <tr>
                <th>Timestamp UTC</th>
                <th>Contract</th>
                <th>Session</th>
                <th className="text-right">Open</th>
                <th className="text-right">High</th>
                <th className="text-right">Low</th>
                <th className="text-right">Close</th>
                <th className="text-right">Volume</th>
                <th>QA Flags</th>
              </tr>
            </thead>
            <tbody>
              {loadingBars ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-[var(--t-muted)]">
                    Loading canonical bars from IndexedDB...
                  </td>
                </tr>
              ) : (
                pageRows.map((b, idx) => (
                  <tr key={`${b.timestampUtc}-${idx}`}>
                    <td className="text-[var(--t-muted)]">{formatUtcShort(b.timestampUtc)}</td>
                    <td className="text-[var(--t-dim)]">{b.contractCode || selectedDataset.symbol}</td>
                    <td style={{ color: b.sessionId === 'RTH' ? 'var(--t-text)' : 'var(--t-dim)' }}>
                      {b.sessionId}
                    </td>
                    <td className="text-right">{b.open.toFixed(2)}</td>
                    <td className="text-right text-[var(--t-gain)]">{b.high.toFixed(2)}</td>
                    <td className="text-right text-[var(--t-loss)]">{b.low.toFixed(2)}</td>
                    <td className="text-right font-bold">{b.close.toFixed(2)}</td>
                    <td className="text-right text-[var(--t-muted)]">{b.volume.toLocaleString()}</td>
                    <td>
                      {b.qualityFlags && b.qualityFlags.length > 0 ? (
                        <span className="text-[var(--t-warn)]">{b.qualityFlags.join(', ')}</span>
                      ) : (
                        <span className="text-[var(--t-gain)] inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> ok
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
              {!loadingBars && pageRows.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-[var(--t-muted)]">
                    No rows match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between px-3 py-1.5 border-t border-[var(--t-border)] text-[10.5px] font-num text-[var(--t-muted)]">
          <span>
            Showing {filtered.length ? page * pageSize + 1 : 0}–
            {Math.min((page + 1) * pageSize, filtered.length)} of {filtered.length.toLocaleString()}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => onChangePage(Math.max(0, page - 1))}
              className="term-btn-secondary py-0.5 px-2"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={(page + 1) * pageSize >= filtered.length}
              onClick={() => onChangePage(page + 1)}
              className="term-btn-secondary py-0.5 px-2"
            >
              Next
            </button>
          </div>
        </div>
        <ProvenanceFooter
          datasetHash={shortHash(selectedDataset.fingerprint)}
          extra={`${selectedDataset.id} · v${selectedDataset.version}`}
        />
      </Panel>
    </div>
  );
};
