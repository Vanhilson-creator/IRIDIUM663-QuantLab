import React, { useState } from 'react';
import { AlertTriangle, RefreshCw, Upload } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  analyzeCfdDataQuality,
  buildHistoryDepthEntry,
  buildMt5DatasetManifest,
  checkM15ToH1Consistency,
  fetchMt5Bars,
  fetchMt5Symbols,
  HistoryDepthEntry,
  MT5_TIMEFRAME_TO_CANONICAL,
  Mt5ApiError,
  Mt5NativeTimeframe,
  Mt5SelectableTimeframe,
  Mt5SymbolItem,
  normalizeMt5Bars,
  parseMt5Csv,
  ResampleIncompletePolicy,
  resampleM15ToM45,
} from '../core/cfdDataEngine';
import { Bar, QualityReport } from '../types/quant';
import { formatUtcShort } from '../core/math';

const ALL_MT5_TFS: Mt5SelectableTimeframe[] = ['M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'M45'];
const DEFAULT_TFS: Mt5SelectableTimeframe[] = ['M15', 'H1', 'M45'];

interface Mt5BridgePanelProps {
  onSelectDataset: (datasetId: string) => void;
}

export const Mt5BridgePanel: React.FC<Mt5BridgePanelProps> = ({ onSelectDataset }) => {
  const { meta, addDataset, updateSettings, pushToast } = useWorkspace();

  const [symbolFilter, setSymbolFilter] = useState('');
  const [symbols, setSymbols] = useState<Mt5SymbolItem[]>([]);
  const [loadingSymbols, setLoadingSymbols] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState('XAUUSD');
  const [bridgeNotice, setBridgeNotice] = useState<string | null>(null);

  const [selectedTfs, setSelectedTfs] = useState<Mt5SelectableTimeframe[]>(DEFAULT_TFS);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 90);
    return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [offsetHours, setOffsetHours] = useState<number>(meta.settings.mt5ServerUtcOffsetHours ?? 0);
  const [m45Policy, setM45Policy] = useState<ResampleIncompletePolicy>('drop_incomplete');

  const [pulling, setPulling] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [depthReport, setDepthReport] = useState<HistoryDepthEntry[]>([]);
  const [lastWeeklyOpen, setLastWeeklyOpen] = useState<QualityReport['weeklyOpenCheck'] | null>(null);
  const [lastConsistency, setLastConsistency] = useState<QualityReport['h1ConsistencyCheck'] | null>(null);
  const [lastSpreadStats, setLastSpreadStats] = useState<QualityReport['spreadStats'] | null>(null);

  // CSV fallback state
  const [csvPointSize, setCsvPointSize] = useState<string>('0.01');
  const [csvTf, setCsvTf] = useState<Mt5SelectableTimeframe>('M15');
  const [csvSymbol, setCsvSymbol] = useState('XAUUSD');
  const [csvWarnings, setCsvWarnings] = useState<string[]>([]);
  const [csvBusy, setCsvBusy] = useState(false);

  const toggleTf = (tf: Mt5SelectableTimeframe) => {
    setSelectedTfs((prev) =>
      prev.includes(tf) ? prev.filter((x) => x !== tf) : [...prev, tf]
    );
  };

  const handleLoadSymbols = async () => {
    setLoadingSymbols(true);
    setBridgeNotice(null);
    try {
      const list = await fetchMt5Symbols(symbolFilter.trim());
      setSymbols(list);
      if (list.length > 0 && !list.some((s) => s.name === selectedSymbol)) {
        setSelectedSymbol(list[0].name);
      }
      pushToast(`Loaded ${list.length} symbol(s) from running MT5 terminal.`, 'success');
    } catch (err) {
      const msg =
        err instanceof Mt5ApiError
          ? `${err.code}: ${err.message}`
          : 'This feature needs the app running locally on the same PC as MetaTrader 5.';
      setBridgeNotice(msg);
      pushToast(msg, 'error');
    } finally {
      setLoadingSymbols(false);
    }
  };

  const resolveInstrumentId = (sym: string): string => {
    const exact = meta.instruments.find((i) => i.symbol.toUpperCase() === sym.toUpperCase());
    if (exact) return exact.id;
    const cfdMatch = meta.instruments.find((i) => i.assetClass === 'cfd');
    return cfdMatch?.id || `cfd-${sym.toLowerCase()}`;
  };

  const handlePull = async () => {
    const sym = selectedSymbol.trim();
    if (!sym || selectedTfs.length === 0) {
      pushToast('Select a symbol and at least one timeframe.', 'warning');
      return;
    }
    updateSettings({ mt5ServerUtcOffsetHours: offsetHours });
    setPulling(true);
    setBridgeNotice(null);
    setDepthReport([]);
    setLastConsistency(null);
    setLastWeeklyOpen(null);
    setLastSpreadStats(null);

    const fromIso = `${dateFrom}T00:00:00.000Z`;
    const toIso = `${dateTo}T23:59:59.000Z`;

    try {
      const needM15ForDerive = selectedTfs.includes('M45') && !selectedTfs.includes('M15');
      const nativeQueue: Mt5NativeTimeframe[] = selectedTfs.filter(
        (tf): tf is Mt5NativeTimeframe => tf !== 'M45'
      );
      if (needM15ForDerive) nativeQueue.unshift('M15');

      const barsByTf: Partial<Record<Mt5NativeTimeframe, Bar[]>> = {};
      const hashByTf: Partial<Record<Mt5NativeTimeframe, string>> = {};
      let pointSize = 0;
      let maxBarsHint: number | null = null;
      const newDepth: HistoryDepthEntry[] = [];
      let lastAddedId = '';
      const existingSnapshot = [...meta.datasets];

      for (let i = 0; i < nativeQueue.length; i++) {
        const tf = nativeQueue[i];
        setProgressText(`Pulling ${sym} ${tf} (${i + 1}/${nativeQueue.length})...`);
        const resp = await fetchMt5Bars(sym, tf, fromIso, toIso);
        pointSize = resp.point;
        maxBarsHint = resp.terminal_max_bars;

        const norm = normalizeMt5Bars(resp.bars, offsetHours, resp.point);
        barsByTf[tf] = norm;

        if (!needM15ForDerive || tf !== 'M15') {
          const qa = analyzeCfdDataQuality(norm, MT5_TIMEFRAME_TO_CANONICAL[tf]);
          const depth = buildHistoryDepthEntry(sym, tf, qa.bars, maxBarsHint);
          newDepth.push(depth);

          const manifest = await buildMt5DatasetManifest({
            symbol: sym,
            instrumentId: resolveInstrumentId(sym),
            timeframe: MT5_TIMEFRAME_TO_CANONICAL[tf],
            selectableTf: tf,
            provider: 'mt5-bridge',
            serverUtcOffsetHours: offsetHours,
            bars: qa.bars,
            report: qa.report,
            historyDepth: depth,
            existingDatasets: existingSnapshot,
          });
          hashByTf[tf] = manifest.fingerprint;
          existingSnapshot.push(manifest);
          await addDataset(manifest, qa.bars);
          lastAddedId = manifest.id;
          if (!lastWeeklyOpen) setLastWeeklyOpen(qa.report.weeklyOpenCheck || null);
          if (qa.report.spreadStats) setLastSpreadStats(qa.report.spreadStats);
        }
      }

      if (selectedTfs.includes('M45') && barsByTf.M15) {
        setProgressText(`Resampling ${sym} M15 -> M45 (${m45Policy})...`);
        const resampled = resampleM15ToM45(barsByTf.M15, m45Policy);
        const qa45 = analyzeCfdDataQuality(resampled.bars, '45m', {
          incompleteCount: resampled.incompleteCount,
          incompleteBuckets: resampled.incompleteBuckets,
        });
        const depth45 = buildHistoryDepthEntry(sym, 'M45', qa45.bars, maxBarsHint);
        newDepth.push(depth45);

        const m45Manifest = await buildMt5DatasetManifest({
          symbol: sym,
          instrumentId: resolveInstrumentId(sym),
          timeframe: '45m',
          selectableTf: 'M45',
          provider: 'mt5-bridge',
          serverUtcOffsetHours: offsetHours,
          bars: qa45.bars,
          report: qa45.report,
          sourceDatasetHash: hashByTf.M15 || 'ephemeral-m15',
          resamplingRule: resampled.rule,
          historyDepth: depth45,
          existingDatasets: existingSnapshot,
        });
        await addDataset(m45Manifest, qa45.bars);
        lastAddedId = m45Manifest.id;
      }

      if (barsByTf.M15 && barsByTf.H1) {
        const cons = checkM15ToH1Consistency(barsByTf.M15, barsByTf.H1, pointSize);
        setLastConsistency(cons);
      }

      setDepthReport(newDepth);
      setProgressText('');
      if (lastAddedId) onSelectDataset(lastAddedId);
      pushToast(`Pulled ${sym} (${selectedTfs.join(', ')}) from MT5 Bridge.`, 'success');
    } catch (err) {
      const msg =
        err instanceof Mt5ApiError
          ? `${err.code}: ${err.message}`
          : `Pull failed: ${err instanceof Error ? err.message : String(err)}`;
      setBridgeNotice(msg);
      setProgressText('');
      pushToast(msg, 'error');
    } finally {
      setPulling(false);
    }
  };

  const handleMt5CsvFile = async (file: File) => {
    setCsvBusy(true);
    setCsvWarnings([]);
    try {
      const text = await file.text();
      const pt = Number(csvPointSize);
      const parsed = parseMt5Csv(text, offsetHours, Number.isFinite(pt) && pt > 0 ? pt : 0);
      setCsvWarnings(parsed.warnings);
      if (parsed.bars.length === 0) {
        pushToast('No valid bars found in MT5 CSV file.', 'error');
        return;
      }
      const qa = analyzeCfdDataQuality(parsed.bars, MT5_TIMEFRAME_TO_CANONICAL[csvTf]);
      const depth = buildHistoryDepthEntry(csvSymbol.trim().toUpperCase(), csvTf, qa.bars);
      setDepthReport([depth]);
      setLastWeeklyOpen(qa.report.weeklyOpenCheck || null);
      setLastSpreadStats(qa.report.spreadStats || null);

      const manifest = await buildMt5DatasetManifest({
        symbol: csvSymbol.trim().toUpperCase(),
        instrumentId: resolveInstrumentId(csvSymbol.trim()),
        timeframe: MT5_TIMEFRAME_TO_CANONICAL[csvTf],
        selectableTf: csvTf,
        provider: 'csv-mt5',
        serverUtcOffsetHours: offsetHours,
        bars: qa.bars,
        report: qa.report,
        historyDepth: depth,
        existingDatasets: meta.datasets,
      });
      await addDataset(manifest, qa.bars);
      onSelectDataset(manifest.id);
      pushToast(
        `Imported ${qa.bars.length.toLocaleString()} MT5 CSV bar(s) (${parsed.delimiter === '\t' ? 'TAB' : 'COMMA'}).`,
        'success'
      );
    } catch (err) {
      pushToast(`MT5 CSV error: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setCsvBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="term-pane">
        <div className="term-pane-head flex-wrap">
          <span className="term-pane-title">
            <span className="ir-code">[MT5]</span> LOCAL METATRADER 5 CFD BRIDGE (BID-BASED · READ-ONLY · NO PASSWORDS)
          </span>
          <span className="text-[10px] font-mono text-[#8B96A5]">
            PROVIDER: mt5-bridge · CONNECTS TO RUNNING TERMINAL
          </span>
        </div>

        <div className="p-3.5 space-y-3 text-[11px] font-mono">
          {bridgeNotice && (
            <div className="border border-[#FF3D57]/60 bg-[#FF3D57]/10 text-[#FFB3C0] px-3 py-2 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#FF3D57]" />
              <div>
                <div className="font-semibold text-[#FF3D57]">Bridge Notice</div>
                <div>{bridgeNotice}</div>
                <div className="text-[10px] text-[#A1AAB7] mt-0.5">
                  This feature requires the app running locally on the same PC as MetaTrader 5 (with Python + <code>pip install MetaTrader5</code>). Otherwise use the MT5 CSV importer below.
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-6 gap-2.5 items-end">
            <div className="md:col-span-2">
              <label className="block text-[10px] text-[#8B96A5] mb-1">Symbol Filter &amp; Picker</label>
              <div className="flex gap-1.5">
                <input
                  value={symbolFilter}
                  onChange={(e) => setSymbolFilter(e.target.value)}
                  placeholder="Filter e.g. XAU, EUR"
                  className="term-input w-full"
                />
                <button
                  type="button"
                  disabled={loadingSymbols}
                  onClick={() => void handleLoadSymbols()}
                  className="term-btn-secondary whitespace-nowrap px-2.5"
                >
                  {loadingSymbols ? 'Loading...' : 'List Symbols'}
                </button>
              </div>
            </div>
            <div>
              <label className="block text-[10px] text-[#8B96A5] mb-1">MT5 Symbol</label>
              {symbols.length > 0 ? (
                <select
                  value={selectedSymbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  className="term-input w-full"
                >
                  {symbols.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} {s.description ? `— ${s.description}` : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={selectedSymbol}
                  onChange={(e) => setSelectedSymbol(e.target.value)}
                  placeholder="XAUUSD"
                  className="term-input w-full"
                />
              )}
            </div>
            <div>
              <label className="block text-[10px] text-[#8B96A5] mb-1">From (UTC)</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="term-input w-full"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#8B96A5] mb-1">To (UTC)</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="term-input w-full"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#FF9900] mb-1">
                serverUtcOffsetHours (verify this, see the weekly-open check)
              </label>
              <input
                type="number"
                step={1}
                min={-12}
                max={14}
                value={offsetHours}
                onChange={(e) => setOffsetHours(Number(e.target.value))}
                className="term-input w-full"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1C232D]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[10px] text-[#8B96A5]">TIMEFRAMES:</span>
              {ALL_MT5_TFS.map((tf) => (
                <label key={tf} className="inline-flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedTfs.includes(tf)}
                    onChange={() => toggleTf(tf)}
                    className="accent-[#FF9900]"
                  />
                  <span className={tf === 'M45' ? 'text-[#FF9900]' : 'text-[#E6E9EE]'}>
                    {tf === 'M45' ? 'M45 (derived)' : tf}
                  </span>
                </label>
              ))}
              <select
                value={m45Policy}
                onChange={(e) => setM45Policy(e.target.value as ResampleIncompletePolicy)}
                className="term-input py-0.5 text-[10px]"
                title="Incomplete M45 bucket handling"
              >
                <option value="drop_incomplete">M45: drop_incomplete</option>
                <option value="include_incomplete">M45: include_incomplete</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              {progressText && <span className="text-[#FF9900] text-[10px]">{progressText}</span>}
              <button
                type="button"
                disabled={pulling}
                onClick={() => void handlePull()}
                className="term-btn-primary inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${pulling ? 'animate-spin' : ''}`} />
                {pulling ? 'Pulling...' : 'Pull from MT5'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* MT5 Export Bars CSV Fallback */}
      <div className="term-pane">
        <div className="term-pane-head">
          <span className="term-pane-title">
            <span className="ir-code">[CSV]</span> MT5 &ldquo;EXPORT BARS&rdquo; CSV IMPORTER (FALLBACK WHEN BRIDGE UNAVAILABLE)
          </span>
          <span className="text-[10px] font-mono text-[#8B96A5]">AUTO-DETECT TAB / COMMA · NO SILENT REPAIR</span>
        </div>
        <div className="p-3.5 space-y-2.5 text-[11px] font-mono">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 items-end">
            <div>
              <label className="block text-[10px] text-[#8B96A5] mb-1">Symbol</label>
              <input value={csvSymbol} onChange={(e) => setCsvSymbol(e.target.value)} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[10px] text-[#8B96A5] mb-1">Timeframe</label>
              <select value={csvTf} onChange={(e) => setCsvTf(e.target.value as Mt5SelectableTimeframe)} className="term-input w-full">
                {ALL_MT5_TFS.map((tf) => (
                  <option key={tf} value={tf}>{tf}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-[#8B96A5] mb-1">Point Size (e.g. 0.01 XAU, 0.00001 EUR)</label>
              <input value={csvPointSize} onChange={(e) => setCsvPointSize(e.target.value)} className="term-input w-full" />
            </div>
            <div>
              <label className="block text-[10px] text-[#8B96A5] mb-1">Server UTC Offset (hrs)</label>
              <input type="number" step={1} value={offsetHours} onChange={(e) => setOffsetHours(Number(e.target.value))} className="term-input w-full" />
            </div>
            <label className="term-btn-secondary inline-flex items-center justify-center gap-1.5 cursor-pointer py-1.5">
              <Upload className="w-3.5 h-3.5" />
              {csvBusy ? 'Importing...' : 'Choose MT5 CSV'}
              <input
                type="file"
                accept=".csv,.tsv,.txt"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleMt5CsvFile(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          {csvWarnings.length > 0 && (
            <div className="text-[10px] text-[#FFB300] max-h-24 overflow-y-auto border border-[#FFB300]/30 p-2 space-y-0.5">
              {csvWarnings.slice(0, 20).map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* History Depth & Quality Verification Report */}
      {(depthReport.length > 0 || lastWeeklyOpen || lastConsistency || lastSpreadStats) && (
        <div className="term-pane">
          <div className="term-pane-head">
            <span className="term-pane-title">
              <span className="ir-code">[QA]</span> HISTORY DEPTH REPORT, WEEKLY-OPEN CHECK &amp; SPREAD STATS
            </span>
          </div>
          <div className="p-3.5 space-y-3 text-[11px] font-mono">
            {depthReport.length > 0 && (
              <table className="term-table tabular-nums">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>TF</th>
                    <th>Earliest Bar (UTC)</th>
                    <th>Latest Bar (UTC)</th>
                    <th className="text-right">Bars</th>
                    <th>Warning</th>
                  </tr>
                </thead>
                <tbody>
                  {depthReport.map((d) => (
                    <tr key={`${d.symbol}-${d.timeframe}`}>
                      <td className="text-[#FF9900]">{d.symbol}</td>
                      <td>{d.timeframe}</td>
                      <td>{formatUtcShort(d.earliestBarUtc)}</td>
                      <td>{formatUtcShort(d.latestBarUtc)}</td>
                      <td className="text-right">{d.barCount.toLocaleString()}</td>
                      <td className={d.warning ? 'text-[#FFB300]' : 'text-[#00C853]'}>
                        {d.warning || 'OK'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {lastSpreadStats && (
                <div className="term-well p-2.5">
                  <div className="text-[10px] text-[#8B96A5]">SPREAD STATS ({lastSpreadStats.unit})</div>
                  <div className="mt-1 text-[#E6E9EE]">
                    Median: {lastSpreadStats.median.toFixed(5)} · P95: {lastSpreadStats.p95.toFixed(5)} · Max: {lastSpreadStats.max.toFixed(5)}
                  </div>
                </div>
              )}
              {lastWeeklyOpen && (
                <div className="term-well p-2.5">
                  <div className="text-[10px] text-[#FF9900]">
                    WEEKLY-OPEN CHECK (serverUtcOffsetHours={offsetHours})
                  </div>
                  <div className="mt-1 text-[#E6E9EE]">
                    Most common: {lastWeeklyOpen.mostCommon || 'N/A'} ({lastWeeklyOpen.entries.length} wk)
                  </div>
                  <div className="text-[10px] text-[#6C7787] mt-0.5">{lastWeeklyOpen.note}</div>
                </div>
              )}
              {lastConsistency && (
                <div className="term-well p-2.5">
                  <div className="text-[10px] text-[#8B96A5]">M15 → H1 CONSISTENCY CHECK</div>
                  <div className={`mt-1 ${lastConsistency.mismatchCount > 0 ? 'text-[#FFB300]' : 'text-[#00C853]'}`}>
                    Compared {lastConsistency.comparedBars} bars · {lastConsistency.mismatchCount} mismatch(es) &gt; 1 pt ({lastConsistency.thresholdPrice})
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
