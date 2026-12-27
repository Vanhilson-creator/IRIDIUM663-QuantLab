import React, { useEffect, useState } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { MetricRow, Panel } from '../components/terminal';
import { loadEvidenceThresholds, type EvidenceThresholds } from '../core/analytics';
import { EvidenceThresholdsEditor } from './analytics/EvidenceThresholdsEditor';
import { BackupBundle, estimateStorageUsage } from '../core/storage';
import { downloadTextFile } from '../core/reportExporter';
import { AmbiguousBarRule, ExecutionTiming } from '../types/quant';

export interface SettingsViewProps {
  envMode?: 'futures' | 'cfd';
}

export const SettingsView: React.FC<SettingsViewProps> = ({ envMode = 'futures' }) => {
  const {
    meta,
    updateSettings,
    exportBackup,
    importBackup,
    resetWorkspace,
    pushToast,
  } = useWorkspace();

  const [storageInfo, setStorageInfo] = useState<Awaited<ReturnType<typeof estimateStorageUsage>> | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [evidenceThresholds, setEvidenceThresholds] = useState<EvidenceThresholds>(() => loadEvidenceThresholds());

  const [capital, setCapital] = useState(meta.settings.defaultInitialCapital);
  const [slippage, setSlippage] = useState(meta.settings.defaultSlippageTicks);
  const [rfRate, setRfRate] = useState(meta.settings.defaultRiskFreeRatePct);
  const [timing, setTiming] = useState<ExecutionTiming>(meta.settings.defaultExecutionTiming);
  const [ambRule, setAmbRule] = useState<AmbiguousBarRule>(meta.settings.defaultAmbiguousRule);
  const [mt5Offset, setMt5Offset] = useState<number>(meta.settings.mt5ServerUtcOffsetHours ?? 0);
  const [mt5MapText, setMt5MapText] = useState<string>(() =>
    Object.entries(meta.settings.mt5SymbolMapping || {})
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')
  );
  const [cfdCapital, setCfdCapital] = useState<number>(meta.settings.cfdDefaultInitialCapital ?? 10_000);
  const [cfdSpreadMult, setCfdSpreadMult] = useState<number>(meta.settings.cfdDefaultSpreadMultiplier ?? 1.0);
  const [cfdSpreadFloorText, setCfdSpreadFloorText] = useState<string>(
    meta.settings.cfdDefaultSpreadFloor !== undefined && meta.settings.cfdDefaultSpreadFloor !== null
      ? String(meta.settings.cfdDefaultSpreadFloor)
      : ''
  );

  useEffect(() => {
    estimateStorageUsage().then(setStorageInfo);
  }, [meta.datasets.length, meta.runs.length]);

  const [includeBars, setIncludeBars] = useState(true);
  const [includeArtifacts, setIncludeArtifacts] = useState(true);

  const handleExportBackup = async () => {
    const bundle = await exportBackup({ includeBars, includeArtifacts });
    downloadTextFile(
      `iridium663_workspace_backup_v${bundle.version}_${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(bundle),
      'application/json'
    );
    const bpCount = meta.strategies.reduce(
      (acc, s) => acc + s.versions.filter((v) => Boolean(v.builderBlueprint)).length,
      0
    );
    pushToast(
      `Exported v${bundle.version} backup (${meta.strategies.length} strats, ${bpCount} blueprints, ${Object.keys(bundle.runArtifacts || {}).length} ledgers, ${Object.keys(bundle.tradeJournal || {}).length} journal entries).`,
      'success'
    );
  };

  const handleImportBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as BackupBundle;
        await importBackup(parsed);
      } catch {
        pushToast('Failed to parse JSON backup file.', 'error');
      }
    };
    reader.readAsText(file);
  };

  const handleSaveDefaults = () => {
    const map: Record<string, string> = {};
    for (const part of mt5MapText.split(',')) {
      const [k, v] = part.split('=').map((s) => s.trim());
      if (k && v) map[k.toUpperCase()] = v;
    }
    const trimmedFloor = cfdSpreadFloorText.trim();
    const parsedFloor = trimmedFloor === '' ? null : Number(trimmedFloor);
    if (parsedFloor !== null && (!Number.isFinite(parsedFloor) || parsedFloor < 0)) {
      pushToast('Optional CFD spread floor must be blank or a non-negative number.', 'error');
      return;
    }
    updateSettings({
      defaultInitialCapital: capital,
      defaultSlippageTicks: slippage,
      defaultRiskFreeRatePct: rfRate,
      defaultExecutionTiming: timing,
      defaultAmbiguousRule: ambRule,
      mt5ServerUtcOffsetHours: Number.isFinite(mt5Offset) ? mt5Offset : 0,
      mt5SymbolMapping: map,
      cfdDefaultInitialCapital: Math.max(100, Number.isFinite(cfdCapital) ? cfdCapital : 10_000),
      cfdDefaultSpreadMultiplier: Math.max(0.1, Number.isFinite(cfdSpreadMult) ? cfdSpreadMult : 1.0),
      cfdDefaultSpreadFloor: parsedFloor,
    });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
      <div className="space-y-2">
        <Panel
          code="SIM"
          title="Simulation & Accounting Defaults"
          headerRight={
            envMode === 'cfd' ? (
              <span className="font-num text-[9.5px] font-bold px-1.5 py-0.5 border border-[var(--t-cyan)] text-[var(--t-cyan)]">
                CFD DESK
              </span>
            ) : null
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Futures Initial Capital ($)
                </label>
                <input type="number" step={1000} value={capital} onChange={(e) => setCapital(Number(e.target.value))} className="term-input w-full" />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Futures Slippage (ticks/side)
                </label>
                <input type="number" min={0} max={20} value={slippage} onChange={(e) => setSlippage(Number(e.target.value))} className="term-input w-full" />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Default Risk-Free Rate (%)
                </label>
                <input type="number" step={0.25} value={rfRate} onChange={(e) => setRfRate(Number(e.target.value))} className="term-input w-full" />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Rounding Policy
                </label>
                <input readOnly value="tick_exact_integer (scaled cents)" className="term-input w-full opacity-70" />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Default Execution Timing
                </label>
                <select value={timing} onChange={(e) => setTiming(e.target.value as ExecutionTiming)} className="term-input w-full">
                  <option value="next_bar_open">Next-Bar Open (Zero Look-Ahead)</option>
                  <option value="close_of_bar_fill">Close-of-Bar Fill</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Default Same-Bar Ambiguity
                </label>
                <select value={ambRule} onChange={(e) => setAmbRule(e.target.value as AmbiguousBarRule)} className="term-input w-full">
                  <option value="stop_first">Stop First (Conservative)</option>
                  <option value="mark_ambiguous">Flag &amp; Stop First</option>
                  <option value="target_first">Target First (Optimistic)</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={handleSaveDefaults} className="term-btn-primary">
                Save Defaults
              </button>
            </div>
          </div>
        </Panel>

        <Panel
          code="CFD"
          title="CFD Desk & MT5 Bridge Defaults"
          subtitle="BID / ASK · UTC"
        >
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Default CFD Capital ($)
                </label>
                <input type="number" step={1000} min={100} value={cfdCapital} onChange={(e) => setCfdCapital(Number(e.target.value))} className="term-input w-full" />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Default Spread Multiplier (×)
                </label>
                <input type="number" step={0.1} min={0.1} value={cfdSpreadMult} onChange={(e) => setCfdSpreadMult(Number(e.target.value))} className="term-input w-full" />
              </div>
              <div className="col-span-2">
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  Optional Default Spread Floor (price units — blank = unset)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={cfdSpreadFloorText}
                  onChange={(e) => setCfdSpreadFloorText(e.target.value)}
                  placeholder="Blank = unset (Dukascopy raw runs warn & halt on null spread)"
                  className="term-input w-full"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-accent)] mb-1">
                  MT5 Server UTC Offset (hrs)
                </label>
                <input type="number" step={1} min={-12} max={14} value={mt5Offset} onChange={(e) => setMt5Offset(Number(e.target.value))} className="term-input w-full" />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
                  MT5 Symbol Mapping
                </label>
                <input
                  value={mt5MapText}
                  onChange={(e) => setMt5MapText(e.target.value)}
                  placeholder="XAUUSD=XAUUSDm, EURUSD=EURUSD.r"
                  className="term-input w-full"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={handleSaveDefaults} className="term-btn-primary">
                Save CFD &amp; MT5 Defaults
              </button>
            </div>
          </div>
        </Panel>
      </div>

      <div className="space-y-2">
        <Panel code="STOR" title="Local-First Storage Footprint (IndexedDB + Metadata)" bodyClassName="p-0">
          <div className="grid grid-cols-2 divide-x divide-[var(--t-rule)]">
            <div className="px-2.5">
              <MetricRow label="Market Data Datasets" value={`${storageInfo?.indexedDbDatasetCount ?? 0} stored`} />
              <MetricRow label="Workspace Metadata" value={`${((storageInfo?.metadataBytes ?? 0) / 1024).toFixed(1)} KB`} borderBottom={false} />
            </div>
            <div className="px-2.5">
              <MetricRow label="Backtest Run Ledgers" value={`${storageInfo?.indexedDbRunCount ?? 0} stored`} />
              <MetricRow label="Engine Version" value={meta.settings.engineVersion} highlight="accent" borderBottom={false} />
            </div>
          </div>
        </Panel>

        <Panel code="BKUP" title="Full Workspace Backup & Restore (v2 Snapshot .json)">
          <div className="space-y-3">
            <div className="text-[11px] text-[var(--t-muted)] leading-snug">
              Bundles all custom strategies, re-editable Rule Builder blueprints, datasets, backtest run ledgers, Trade Journal tags/notes, and auto-collector schedules into one checksum-verified file. Compatible with v1 backups.
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[10.5px] font-num text-[var(--t-muted)]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeBars}
                  onChange={(e) => setIncludeBars(e.target.checked)}
                  className="accent-[var(--t-accent)]"
                />
                Include OHLCV bars
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeArtifacts}
                  onChange={(e) => setIncludeArtifacts(e.target.checked)}
                  className="accent-[var(--t-accent)]"
                />
                Include full run ledgers
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void handleExportBackup()} className="term-btn-primary inline-flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5" /> Export Full Backup (.json)
              </button>
              <label className="term-btn-secondary inline-flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> Restore Backup (.json)
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImportBackup(f);
                  }}
                />
              </label>
            </div>
            <div className="pt-3 border-t border-[var(--t-rule)] flex items-center justify-between gap-3">
              <div className="text-[10.5px] text-[var(--t-muted)]">
                Reset clears local IndexedDB datasets and metadata and re-seeds the benchmark suite.
              </div>
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="term-btn-danger inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => setConfirmReset(false)} className="term-btn-secondary">
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await resetWorkspace();
                      setConfirmReset(false);
                    }}
                    className="term-btn-danger"
                  >
                    Confirm Reset
                  </button>
                </div>
              )}
            </div>
          </div>
        </Panel>

        <EvidenceThresholdsEditor
          thresholds={evidenceThresholds}
          onChange={setEvidenceThresholds}
          title="Evidence Scorecard Criteria (Stored Locally)"
        />
      </div>
    </div>
  );
};
