import React from 'react';
import { CheckCircle2, Download, Trash2 } from 'lucide-react';
import { Panel, SmallSampleBanner } from '../../components/terminal';
import { DukascopyPanel } from '../../components/DukascopyPanel';
import { Mt5BridgePanel } from '../../components/Mt5BridgePanel';
import { barsToCsv, downloadTextFile } from '../../core/reportExporter';
import { formatUtcShort, shortHash } from '../../core/math';
import { Bar, DatasetManifest } from '../../types/quant';
import { CfdSourceBadge, formatPriceAuto } from './cfdShared';

interface CfdDataTabProps {
  dataProvider: 'dukascopy' | 'mt5';
  setDataProvider: (p: 'dukascopy' | 'mt5') => void;
  cfdDatasets: DatasetManifest[];
  inspectedDataset: DatasetManifest | null;
  inspectBars: Bar[];
  inspectLoading: boolean;
  inspectFlaggedOnly: boolean;
  setInspectFlaggedOnly: (v: boolean) => void;
  inspectPage: number;
  setInspectPage: React.Dispatch<React.SetStateAction<number>>;
  onSelectInspect: (id: string) => void;
  onTestDataset: (id: string) => void;
  getBars: (id: string) => Promise<Bar[]>;
  deleteDataset: (id: string) => Promise<{ ok: boolean; reason?: string }>;
  pushToast: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
}

export const CfdDataTab: React.FC<CfdDataTabProps> = ({
  dataProvider,
  setDataProvider,
  cfdDatasets,
  inspectedDataset,
  inspectBars,
  inspectLoading,
  inspectFlaggedOnly,
  setInspectFlaggedOnly,
  inspectPage,
  setInspectPage,
  onSelectInspect,
  onTestDataset,
  getBars,
  deleteDataset,
  pushToast,
}) => {
  const filteredInspect = inspectFlaggedOnly
    ? inspectBars.filter((b) => b.qualityFlags && b.qualityFlags.length > 0)
    : inspectBars;
  const pageSize = 25;
  const inspectRows = filteredInspect.slice(inspectPage * pageSize, (inspectPage + 1) * pageSize);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--t-panel)] border border-[var(--t-border)] px-2.5 py-1.5">
        <span className="text-[10.5px] font-num font-bold uppercase text-[var(--t-cyan)]">
          CFD Data Provider
        </span>
        <div className="flex items-center border border-[var(--t-border)]">
          <button
            type="button"
            onClick={() => setDataProvider('dukascopy')}
            className={`px-2.5 py-1 text-[10.5px] font-bold uppercase cursor-pointer ${
              dataProvider === 'dukascopy'
                ? 'bg-[var(--t-cyan)] text-[var(--t-bg)]'
                : 'bg-[var(--t-panel-alt)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
            }`}
          >
            Dukascopy (Free History)
          </button>
          <button
            type="button"
            onClick={() => setDataProvider('mt5')}
            className={`px-2.5 py-1 text-[10.5px] font-bold uppercase cursor-pointer ${
              dataProvider === 'mt5'
                ? 'bg-[var(--t-cyan)] text-[var(--t-bg)]'
                : 'bg-[var(--t-panel-alt)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
            }`}
          >
            MT5 Bridge &amp; CSV
          </button>
        </div>
      </div>

      {dataProvider === 'dukascopy' ? (
        <DukascopyPanel onSelectDataset={onSelectInspect} />
      ) : (
        <Mt5BridgePanel onSelectDataset={onSelectInspect} />
      )}

      <Panel code="CAT" title={`CFD Dataset Catalogue (${cfdDatasets.length})`} bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="term-table font-num">
            <thead>
              <tr>
                <th>Name</th>
                <th>Symbol</th>
                <th>TF</th>
                <th>Source</th>
                <th>Coverage (UTC)</th>
                <th className="text-right">Bars</th>
                <th className="text-right">Spread (med/max)</th>
                <th className="text-right">Unpaired</th>
                <th className="text-right">Q</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {cfdDatasets.map((ds) => (
                <tr
                  key={ds.id}
                  className={inspectedDataset?.id === ds.id ? 'bg-[var(--t-row-hover)]' : ''}
                >
                  <td>
                    <button
                      type="button"
                      onClick={() => onSelectInspect(ds.id)}
                      className="text-left text-[var(--t-text)] hover:text-[var(--t-cyan)] font-bold cursor-pointer"
                    >
                      {ds.name}
                    </button>
                    <div className="text-[9.5px] text-[var(--t-dim)]">SHA {shortHash(ds.fingerprint)}</div>
                  </td>
                  <td className="text-[var(--t-cyan)] font-bold">{ds.symbol}</td>
                  <td>{ds.timeframe}</td>
                  <td><CfdSourceBadge ds={ds} /></td>
                  <td className="text-[var(--t-muted)] text-[10px]">
                    {ds.dateStartUtc.slice(0, 10)} → {ds.dateEndUtc.slice(0, 10)}
                  </td>
                  <td className="text-right">{ds.rowCount.toLocaleString()}</td>
                  <td className="text-right text-[var(--t-muted)]">
                    {ds.spreadStats ? `${ds.spreadStats.median} / ${ds.spreadStats.max}` : '—'}
                  </td>
                  <td
                    className="text-right font-bold"
                    style={{ color: (ds.qualityReport.unpairedCount ?? 0) > 0 ? 'var(--t-warn)' : 'var(--t-gain)' }}
                  >
                    {ds.qualityReport.unpairedCount ?? 0}
                  </td>
                  <td
                    className="text-right font-bold"
                    style={{ color: ds.qualityReport.qualityScore >= 85 ? 'var(--t-gain)' : 'var(--t-warn)' }}
                  >
                    {ds.qualityReport.qualityScore}
                  </td>
                  <td className="text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onTestDataset(ds.id)}
                        className="term-btn-secondary py-0.5 px-1.5 text-[9.5px]"
                      >
                        Test
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const b = await getBars(ds.id);
                          downloadTextFile(`${ds.symbol}_${ds.timeframe}_${ds.id}.csv`, barsToCsv(b), 'text/csv');
                        }}
                        className="p-1 text-[var(--t-muted)] hover:text-[var(--t-cyan)] cursor-pointer"
                        title="Export CSV"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await deleteDataset(ds.id);
                          if (!res.ok) pushToast(res.reason || 'Dataset is referenced by a run.', 'warning');
                        }}
                        className="p-1 text-[var(--t-muted)] hover:text-[var(--t-loss)] cursor-pointer"
                        title="Delete dataset"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cfdDatasets.length === 0 && (
            <div className="p-3">
              <SmallSampleBanner
                count={0}
                insufficient
                reason="No CFD datasets pulled yet. Use Dukascopy or MT5 Bridge above."
              />
            </div>
          )}
        </div>
      </Panel>

      {inspectedDataset && (
        <Panel
          code="INSP"
          title={`${inspectedDataset.symbol} ${inspectedDataset.timeframe} · Bid Bar & Spread Inspector`}
          bodyClassName="p-0"
          headerRight={
            <label className="inline-flex items-center gap-1.5 text-[10px] font-num text-[var(--t-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={inspectFlaggedOnly}
                onChange={(e) => {
                  setInspectFlaggedOnly(e.target.checked);
                  setInspectPage(0);
                }}
                className="accent-[var(--t-cyan)]"
              />
              Flagged only
            </label>
          }
        >
          <div className="overflow-x-auto">
            <table className="term-table font-num">
              <thead>
                <tr>
                  <th>Timestamp UTC</th>
                  <th className="text-right">Bid Open</th>
                  <th className="text-right">Bid High</th>
                  <th className="text-right">Bid Low</th>
                  <th className="text-right">Bid Close</th>
                  <th className="text-right">Spread</th>
                  <th className="text-right">Feed / Tick Vol</th>
                  <th>QA Flags</th>
                </tr>
              </thead>
              <tbody>
                {inspectLoading ? (
                  <tr><td colSpan={8} className="py-6 text-center text-[var(--t-muted)]">Loading bars...</td></tr>
                ) : (
                  inspectRows.map((b, i) => (
                    <tr key={`${b.timestampUtc}-${i}`}>
                      <td className="text-[var(--t-muted)]">{formatUtcShort(b.timestampUtc)}</td>
                      <td className="text-right">{formatPriceAuto(b.open)}</td>
                      <td className="text-right" style={{ color: 'var(--t-gain)' }}>{formatPriceAuto(b.high)}</td>
                      <td className="text-right" style={{ color: 'var(--t-loss)' }}>{formatPriceAuto(b.low)}</td>
                      <td className="text-right font-bold">{formatPriceAuto(b.close)}</td>
                      <td className="text-right" style={{ color: b.spread === null ? 'var(--t-warn)' : 'var(--t-cyan)' }}>
                        {b.spread === null ? 'NULL' : b.spread !== undefined ? b.spread : b.spreadPoints !== undefined ? `${b.spreadPoints}pt` : '—'}
                      </td>
                      <td className="text-right text-[var(--t-muted)]">
                        {b.feedVolume !== undefined ? `${b.feedVolume.toFixed(2)} (feed)` : `${b.tickVolume ?? b.volume} (tick)`}
                      </td>
                      <td>
                        {b.qualityFlags && b.qualityFlags.length > 0 ? (
                          <span style={{ color: 'var(--t-warn)' }}>{b.qualityFlags.join(', ')}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1" style={{ color: 'var(--t-gain)' }}>
                            <CheckCircle2 className="w-3 h-3" /> ok
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between px-2.5 py-1.5 border-t border-[var(--t-rule)] text-[10px] font-num text-[var(--t-muted)]">
            <span>
              {filteredInspect.length ? inspectPage * pageSize + 1 : 0}–
              {Math.min((inspectPage + 1) * pageSize, filteredInspect.length)} of {filteredInspect.length.toLocaleString()}
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={inspectPage === 0}
                onClick={() => setInspectPage((p) => Math.max(0, p - 1))}
                className="term-btn-secondary py-0.5 px-2"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={(inspectPage + 1) * pageSize >= filteredInspect.length}
                onClick={() => setInspectPage((p) => p + 1)}
                className="term-btn-secondary py-0.5 px-2"
              >
                Next
              </button>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
};
