import React from 'react';
import { Download, Trash2 } from 'lucide-react';
import { Panel, ProvenanceFooter } from '../../components/terminal';
import { shortHash } from '../../core/math';
import { DatasetManifest } from '../../types/quant';

export interface DataCatalogueTabProps {
  datasets: DatasetManifest[];
  activeDatasetId: string;
  onInspectDataset: (id: string) => void;
  onExportCsv: (ds: DatasetManifest) => void;
  onDeleteDataset: (id: string) => void;
}

export const DataCatalogueTab: React.FC<DataCatalogueTabProps> = ({
  datasets,
  activeDatasetId,
  onInspectDataset,
  onExportCsv,
  onDeleteDataset,
}) => (
  <Panel
    code="CAT"
    title="Immutable Dataset Catalogue"
    subtitle={`${datasets.length} dataset${datasets.length === 1 ? '' : 's'}`}
    bodyClassName="p-0"
  >
    <div className="overflow-x-auto">
      <table className="term-table font-num">
        <thead>
          <tr>
            <th>Name</th>
            <th>Symbol</th>
            <th>TF</th>
            <th>Source</th>
            <th>Date Coverage (UTC)</th>
            <th className="text-right">Rows</th>
            <th className="text-right">Quality</th>
            <th>SHA-256</th>
            <th className="text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {datasets.map((ds) => {
            const prov = ds.provider || ds.sourceType;
            const badgeStyle =
              prov === 'databento'
                ? { borderColor: 'var(--t-accent)', color: 'var(--t-accent)' }
                : prov === 'dukascopy-node'
                ? { borderColor: 'var(--t-cyan)', color: 'var(--t-cyan)' }
                : prov === 'mt5-bridge'
                ? { borderColor: 'var(--t-gain)', color: 'var(--t-gain)' }
                : prov === 'csv-mt5'
                ? { borderColor: 'var(--t-warn)', color: 'var(--t-warn)' }
                : prov === 'yahoo'
                ? { borderColor: 'var(--t-accent)', color: 'var(--t-accent)' }
                : { borderColor: 'var(--t-border)', color: 'var(--t-muted)' };
            return (
              <tr
                key={ds.id}
                className={ds.id === activeDatasetId ? 'bg-[var(--t-selected)]' : ''}
              >
                <td>
                  <button
                    type="button"
                    onClick={() => onInspectDataset(ds.id)}
                    className="text-left text-[var(--t-text)] hover:text-[var(--t-accent)] font-bold cursor-pointer"
                  >
                    {ds.name}
                  </button>
                  <div className="text-[10px] text-[var(--t-dim)]">
                    v{ds.version}
                    {ds.contractSymbol ? ` · ${ds.contractSymbol}` : ''} · {ds.rollRule || ds.rollMethodology}
                  </div>
                </td>
                <td className="text-[var(--t-accent)] font-bold">{ds.symbol}</td>
                <td>{ds.timeframe}</td>
                <td>
                  <span className="inline-block px-1.5 py-0.5 text-[9.5px] border" style={badgeStyle}>
                    {prov}
                  </span>
                </td>
                <td className="text-[var(--t-muted)] text-[10.5px]">
                  {ds.dateStartUtc.slice(0, 10)} → {ds.dateEndUtc.slice(0, 10)}
                </td>
                <td className="text-right">{ds.rowCount.toLocaleString()}</td>
                <td className="text-right">
                  <span style={{ color: ds.status === 'validated' ? 'var(--t-gain)' : 'var(--t-warn)' }}>
                    {ds.qualityReport.qualityScore}/100
                  </span>
                </td>
                <td
                  className="text-[var(--t-dim)]"
                  title={ds.fileHash ? `File SHA-256: ${ds.fileHash}\nDataset FP: ${ds.fingerprint}` : ds.fingerprint}
                >
                  {shortHash(ds.fileHash || ds.fingerprint)}
                </td>
                <td className="text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onExportCsv(ds)}
                      className="p-1 text-[var(--t-muted)] hover:text-[var(--t-accent)] cursor-pointer"
                      title="Export canonical CSV"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteDataset(ds.id)}
                      className="p-1 text-[var(--t-dim)] hover:text-[var(--t-loss)] cursor-pointer"
                      title="Delete dataset (dependency checked)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {datasets.length === 0 && (
            <tr>
              <td colSpan={9} className="py-8 text-center text-[var(--t-muted)]">
                No datasets loaded yet. Pull from MT5, Dukascopy, Yahoo, or import a CSV above.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
    <ProvenanceFooter extra="Every imported dataset is hashed (SHA-256) and versioned immutably in IndexedDB." />
  </Panel>
);
