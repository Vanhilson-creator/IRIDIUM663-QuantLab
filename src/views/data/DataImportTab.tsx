import React from 'react';
import { Upload } from 'lucide-react';
import { Panel } from '../../components/terminal';
import { ColumnMapping, CsvParseResult, validateBarsQuality } from '../../core/dataEngine';
import { Instrument, Timeframe } from '../../types/quant';

export interface DataImportTabProps {
  sampleCsv: string;
  rawText: string;
  parsed: CsvParseResult | null;
  importName: string;
  importInstId: string;
  importTf: Timeframe;
  dedupeSort: boolean;
  rollNote: string;
  mapping: ColumnMapping;
  instruments: Instrument[];
  previewValidation: ReturnType<typeof validateBarsQuality> | null;
  onParseText: (txt: string, fileName?: string) => void;
  onFileUpload: (file: File) => void;
  onSetImportName: (v: string) => void;
  onSetImportInstId: (v: string) => void;
  onSetImportTf: (v: Timeframe) => void;
  onSetDedupeSort: (v: boolean) => void;
  onSetRollNote: (v: string) => void;
  onSetMapping: (m: ColumnMapping) => void;
  onCommitImport: () => void;
}

export const DataImportTab: React.FC<DataImportTabProps> = ({
  sampleCsv,
  rawText,
  parsed,
  importName,
  importInstId,
  importTf,
  dedupeSort,
  rollNote,
  mapping,
  instruments,
  previewValidation,
  onParseText,
  onFileUpload,
  onSetImportName,
  onSetImportInstId,
  onSetImportTf,
  onSetDedupeSort,
  onSetRollNote,
  onSetMapping,
  onCommitImport,
}) => (
  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
    <Panel
      code="CSV-1"
      title="1. Upload or Paste CSV / TSV OHLCV Data"
      headerRight={
        <button
          type="button"
          onClick={() => onParseText(sampleCsv, 'MES_sample_upload.csv')}
          className="text-[10px] font-num text-[var(--t-accent)] hover:underline cursor-pointer"
        >
          Load Sample CSV
        </button>
      }
    >
      <div className="space-y-3">
        <label className="flex flex-col items-center justify-center border border-dashed border-[var(--t-border)] hover:border-[var(--t-accent)] bg-[var(--t-panel-alt)] py-5 px-4 cursor-pointer">
          <Upload className="w-4 h-4 text-[var(--t-accent)] mb-1" />
          <span className="text-[11.5px] text-[var(--t-text)] font-bold">Select local .csv / .tsv file</span>
          <span className="text-[10px] text-[var(--t-muted)] mt-0.5">
            All parsing &amp; SHA-256 hashing executes locally in browser
          </span>
          <input
            type="file"
            accept=".csv,.tsv,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onFileUpload(f);
            }}
          />
        </label>

        <textarea
          value={rawText}
          onChange={(e) => onParseText(e.target.value)}
          rows={7}
          placeholder="Or paste CSV rows here (timestamp,open,high,low,close,volume)..."
          className="term-input w-full resize-y font-num text-[11px]"
        />

        <div className="grid grid-cols-2 gap-2.5 text-[10.5px]">
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-muted)] font-bold mb-1">Dataset Name</label>
            <input value={importName} onChange={(e) => onSetImportName(e.target.value)} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-muted)] font-bold mb-1">Instrument</label>
            <select value={importInstId} onChange={(e) => onSetImportInstId(e.target.value)} className="term-input w-full">
              {instruments.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.symbol} — {i.exchange}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-muted)] font-bold mb-1">Bar Timeframe</label>
            <select value={importTf} onChange={(e) => onSetImportTf(e.target.value as Timeframe)} className="term-input w-full">
              {(['1m', '5m', '15m', '1h', '1d'] as Timeframe[]).map((tf) => (
                <option key={tf} value={tf}>{tf}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-muted)] font-bold mb-1">Source Timezone</label>
            <select
              value={mapping.sourceTimezone}
              onChange={(e) => onSetMapping({ ...mapping, sourceTimezone: e.target.value as ColumnMapping['sourceTimezone'] })}
              className="term-input w-full"
            >
              <option value="UTC">UTC</option>
              <option value="America/New_York">America/New_York (ET w/ DST)</option>
              <option value="America/Chicago">America/Chicago (CT w/ DST)</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-[9.5px] uppercase text-[var(--t-muted)] font-bold mb-1">
            Contract / Roll Methodology Note
          </label>
          <input value={rollNote} onChange={(e) => onSetRollNote(e.target.value)} className="term-input w-full" />
        </div>
      </div>
    </Panel>

    <Panel code="CSV-2" title="2. Column Mapping & Validation Preview">
      {parsed && parsed.headers.length > 0 ? (
        <div className="space-y-3 flex flex-col h-full">
          <div className="grid grid-cols-3 gap-2.5 text-[10.5px]">
            {([
              ['timestampCol', 'Timestamp'],
              ['openCol', 'Open'],
              ['highCol', 'High'],
              ['lowCol', 'Low'],
              ['closeCol', 'Close'],
              ['volumeCol', 'Volume'],
            ] as Array<[keyof ColumnMapping, string]>).map(([field, label]) => (
              <div key={field}>
                <label className="block text-[9.5px] uppercase text-[var(--t-muted)] font-bold mb-1">{label}</label>
                <select
                  value={mapping[field]}
                  onChange={(e) => onSetMapping({ ...mapping, [field]: Number(e.target.value) })}
                  className="term-input w-full"
                >
                  {parsed.headers.map((h, idx) => (
                    <option key={idx} value={idx}>
                      [{idx}] {h}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 text-[11px] text-[var(--t-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={dedupeSort}
              onChange={(e) => onSetDedupeSort(e.target.checked)}
              className="accent-[var(--t-accent)]"
            />
            Sort chronologically &amp; quarantine duplicate/invalid OHLC rows (logged transparently)
          </label>

          {previewValidation && (
            <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-3 space-y-2 font-num text-[10.5px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--t-text)] font-bold">Quality Check Preview</span>
                <span
                  className="font-bold"
                  style={{ color: previewValidation.report.qualityScore >= 90 ? 'var(--t-gain)' : 'var(--t-warn)' }}
                >
                  Score: {previewValidation.report.qualityScore}/100
                </span>
              </div>
              <div className="grid grid-cols-3 gap-y-1 text-[var(--t-muted)]">
                <span>Input rows: <strong className="text-[var(--t-text)]">{previewValidation.report.totalInputRows}</strong></span>
                <span>Accepted: <strong className="text-[var(--t-gain)]">{previewValidation.report.acceptedRows}</strong></span>
                <span>Quarantined: <strong className="text-[var(--t-loss)]">{previewValidation.report.rejectedRows}</strong></span>
                <span>Duplicates: {previewValidation.report.duplicateCount}</span>
                <span>Invalid OHLC: {previewValidation.report.invalidOhlcCount}</span>
                <span>Gaps: {previewValidation.report.missingIntervalCount}</span>
              </div>
              {previewValidation.report.issues.length > 0 && (
                <div className="max-h-32 overflow-y-auto border-t border-[var(--t-rule)] pt-1.5 space-y-1 text-[var(--t-warn)]">
                  {previewValidation.report.issues.slice(0, 8).map((iss, idx) => (
                    <div key={idx}>
                      Row {iss.rowIndex}: [{iss.type}] {iss.detail}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="pt-2 flex justify-end">
            <button type="button" onClick={onCommitImport} className="term-btn-primary">
              Commit Immutable Dataset Version
            </button>
          </div>
        </div>
      ) : (
        <div className="py-16 text-center text-[11.5px] text-[var(--t-muted)] font-num">
          Upload a CSV file or click &ldquo;Load Sample CSV&rdquo; to map columns and preview validation.
        </div>
      )}
    </Panel>
  </div>
);
