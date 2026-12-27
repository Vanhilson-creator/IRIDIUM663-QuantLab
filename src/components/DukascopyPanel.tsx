import React, { useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, Search, Square } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  analyzeCfdDataQuality,
  buildHistoryDepthEntry,
  HistoryDepthEntry,
  ResampleIncompletePolicy,
  resampleM15ToM45,
} from '../core/cfdDataEngine';
import {
  buildDukascopyDatasetManifest,
  DUKASCOPY_TF_TO_CANONICAL,
  DukascopyInstrumentItem,
  DukascopyNativeTimeframe,
  DukascopyRawBar,
  DukascopySelectableTimeframe,
  fetchDukascopyInstruments,
  fetchDukascopyWindowBars,
  mergeDukascopyBidAsk,
  dropClosedMarketRows,
  splitIntoMonthlyWindows,
} from '../core/dukascopyEngine';
import { Bar, QualityReport } from '../types/quant';
import { formatUtcShort } from '../core/math';

const ALL_DKS_TFS: DukascopySelectableTimeframe[] = ['m5', 'm15', 'm30', 'h1', 'h4', 'd1', 'M45'];
const DEFAULT_DKS_TFS: DukascopySelectableTimeframe[] = ['m15', 'h1', 'M45'];

interface DukascopyPanelProps {
  onSelectDataset: (datasetId: string) => void;
}

function dedupeRawByTimestamp(rows: DukascopyRawBar[]): DukascopyRawBar[] {
  const map = new Map<number, DukascopyRawBar>();
  for (const r of rows) {
    if (Number.isFinite(r.timestamp)) {
      map.set(r.timestamp, r);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp);
}

async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export const DukascopyPanel: React.FC<DukascopyPanelProps> = ({ onSelectDataset }) => {
  const { meta, addDataset, pushToast } = useWorkspace();

  const [query, setQuery] = useState('');
  const [instruments, setInstruments] = useState<DukascopyInstrumentItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedInstrument, setSelectedInstrument] = useState('xauusd');
  const [selectedTfs, setSelectedTfs] = useState<DukascopySelectableTimeframe[]>(DEFAULT_DKS_TFS);

  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [batchSize, setBatchSize] = useState<number>(10);
  const [pauseBetweenBatchesMs, setPauseBetweenBatchesMs] = useState<number>(1000);
  const [m45Policy, setM45Policy] = useState<ResampleIncompletePolicy>('drop_incomplete');

  const [pulling, setPulling] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [depthReport, setDepthReport] = useState<HistoryDepthEntry[]>([]);
  const [lastWeeklyOpen, setLastWeeklyOpen] = useState<QualityReport['weeklyOpenCheck'] | null>(null);
  const [lastSpreadStats, setLastSpreadStats] = useState<QualityReport['spreadStats'] | null>(null);
  const [lastUnpairedCount, setLastUnpairedCount] = useState<number | null>(null);
  const [lastPullMs, setLastPullMs] = useState<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const toggleTf = (tf: DukascopySelectableTimeframe) => {
    setSelectedTfs((prev) => (prev.includes(tf) ? prev.filter((x) => x !== tf) : [...prev, tf]));
  };

  const handleSearchInstruments = async () => {
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const res = await fetchDukascopyInstruments(query);
      setInstruments(res.instruments);
      if (res.instruments.length > 0 && !res.instruments.some((i) => i.id === selectedInstrument)) {
        setSelectedInstrument(res.instruments[0].id);
      }
      pushToast(`Loaded ${res.count} Dukascopy instrument(s) (v${res.version}).`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      pushToast(`Dukascopy instruments error: ${msg}`, 'error');
    } finally {
      setLoadingList(false);
    }
  };

  const resolveInstrumentId = (dksId: string): string => {
    const exact = meta.instruments.find((i) => i.symbol.toUpperCase() === dksId.toUpperCase());
    if (exact) return exact.id;
    const cfdMatch = meta.instruments.find((i) => i.assetClass === 'cfd');
    return cfdMatch?.id || `cfd-${dksId.toLowerCase()}`;
  };

  const handleCancel = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      setProgressText('Cancelling after current request...');
    }
  };

  const handlePull = async () => {
    const instId = selectedInstrument.trim().toLowerCase();
    if (!instId || selectedTfs.length === 0) {
      pushToast('Select an instrument and at least one timeframe.', 'warning');
      return;
    }
    const windows = splitIntoMonthlyWindows(dateFrom, dateTo);
    if (windows.length === 0) {
      pushToast('Invalid date range. Ensure From <= To.', 'error');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setPulling(true);
    setErrorMsg(null);
    setDepthReport([]);
    setLastWeeklyOpen(null);
    setLastSpreadStats(null);
    setLastUnpairedCount(null);
    setLastPullMs(null);
    setProgressPct(0);

    const startedAt = Date.now();
    try {
      const needM15ForDerive = selectedTfs.includes('M45') && !selectedTfs.includes('m15');
      const nativeQueue: DukascopyNativeTimeframe[] = selectedTfs.filter(
        (tf): tf is DukascopyNativeTimeframe => tf !== 'M45'
      );
      if (needM15ForDerive) nativeQueue.unshift('m15');

      const totalSteps = nativeQueue.length * windows.length;
      let doneSteps = 0;

      const barsByTf: Partial<Record<DukascopyNativeTimeframe, Bar[]>> = {};
      const hashByTf: Partial<Record<DukascopyNativeTimeframe, string>> = {};
      const newDepth: HistoryDepthEntry[] = [];
      let lastAddedId = '';
      let libraryVersion = '1.52.0';
      const existingSnapshot = [...meta.datasets];

      for (const tf of nativeQueue) {
        const allBid: DukascopyRawBar[] = [];
        const allAsk: DukascopyRawBar[] = [];
        let pullSettings: Record<string, any> = {};

        for (let wi = 0; wi < windows.length; wi++) {
          if (controller.signal.aborted) {
            throw new DOMException('Cancelled by user', 'AbortError');
          }
          const win = windows[wi];
          setProgressText(
            `${instId.toUpperCase()} ${tf} · window ${wi + 1}/${windows.length} (${win.from} → ${win.to})`
          );

          // Retry failed windows with exponential backoff (never fake data)
          let resp: Awaited<ReturnType<typeof fetchDukascopyWindowBars>> | null = null;
          let lastErr: unknown = null;
          const maxAttempts = 3;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              resp = await fetchDukascopyWindowBars({
                instrument: instId,
                timeframe: tf,
                from: win.from,
                to: win.to,
                batchSize,
                pauseBetweenBatchesMs,
                signal: controller.signal,
              });
              break;
            } catch (err) {
              if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) {
                throw err;
              }
              lastErr = err;
              if (attempt < maxAttempts) {
                const backoffMs = 1000 * Math.pow(2, attempt - 1);
                setProgressText(
                  `${instId.toUpperCase()} ${tf} · window ${wi + 1}/${windows.length} failed (attempt ${attempt}/${maxAttempts}), retrying in ${backoffMs / 1000}s...`
                );
                await sleepWithAbort(backoffMs, controller.signal);
              }
            }
          }
          if (!resp) {
            throw new Error(
              `Window ${win.from}..${win.to} (${instId} ${tf}) failed after 3 attempts: ${
                lastErr instanceof Error ? lastErr.message : String(lastErr)
              }`
            );
          }

          libraryVersion = resp.libraryVersion || libraryVersion;
          pullSettings = resp.pullSettings || pullSettings;
          for (const b of resp.bidBars) allBid.push(b);
          for (const b of resp.askBars) allAsk.push(b);

          doneSteps++;
          setProgressPct(Math.round((doneSteps / Math.max(1, totalSteps)) * 100));
        }

        const dedupedBid = dedupeRawByTimestamp(allBid);
        const dedupedAsk = dedupeRawByTimestamp(allAsk);
        const openBid = dropClosedMarketRows(dedupedBid, dedupedAsk);
        const merged = mergeDukascopyBidAsk(openBid, dedupedAsk);
        const qa = analyzeCfdDataQuality(merged.bars, DUKASCOPY_TF_TO_CANONICAL[tf]);
        barsByTf[tf] = qa.bars;

        if (!needM15ForDerive || tf !== 'm15') {
          const depth = buildHistoryDepthEntry(instId.toUpperCase(), tf, qa.bars);
          newDepth.push(depth);

          const manifest = await buildDukascopyDatasetManifest({
            instrumentId: resolveInstrumentId(instId),
            dukascopyInstrumentId: instId,
            timeframe: DUKASCOPY_TF_TO_CANONICAL[tf],
            selectableTf: tf,
            libraryVersion,
            pullSettings: {
              ...pullSettings,
              from: dateFrom,
              to: dateTo,
              windows: windows.length,
              droppedClosedMarketBars: dedupedBid.length - openBid.length,
              batchSize,
              pauseBetweenBatchesMs,
            },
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
          setLastUnpairedCount((prev) => (prev ?? 0) + (qa.report.unpairedCount ?? 0));
        }
      }

      if (selectedTfs.includes('M45') && barsByTf.m15) {
        setProgressText(`Resampling ${instId.toUpperCase()} m15 → M45 (${m45Policy})...`);
        const resampled = resampleM15ToM45(barsByTf.m15, m45Policy);
        const qa45 = analyzeCfdDataQuality(resampled.bars, '45m', {
          incompleteCount: resampled.incompleteCount,
          incompleteBuckets: resampled.incompleteBuckets,
        });
        const depth45 = buildHistoryDepthEntry(instId.toUpperCase(), 'M45', qa45.bars);
        newDepth.push(depth45);

        const m45Manifest = await buildDukascopyDatasetManifest({
          instrumentId: resolveInstrumentId(instId),
          dukascopyInstrumentId: instId,
          timeframe: '45m',
          selectableTf: 'M45',
          libraryVersion,
          pullSettings: {
            derivedFrom: 'm15',
            m45Policy,
            from: dateFrom,
            to: dateTo,
          },
          bars: qa45.bars,
          report: qa45.report,
          sourceDatasetHash: hashByTf.m15 || 'ephemeral-m15',
          resamplingRule: resampled.rule,
          historyDepth: depth45,
          existingDatasets: existingSnapshot,
        });
        await addDataset(m45Manifest, qa45.bars);
        lastAddedId = m45Manifest.id;
      }

      const elapsed = Date.now() - startedAt;
      setLastPullMs(elapsed);
      setDepthReport(newDepth);
      setProgressText('');
      if (lastAddedId) onSelectDataset(lastAddedId);
      pushToast(
        `Pulled ${instId.toUpperCase()} (${selectedTfs.join(', ')}) from Dukascopy in ${(elapsed / 1000).toFixed(1)}s.`,
        'success'
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setErrorMsg('Pull cancelled by user. Completed windows remain cached on server for resume.');
        pushToast('Dukascopy pull cancelled.', 'warning');
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        pushToast(`Dukascopy pull failed: ${msg}`, 'error');
      }
      setProgressText('');
    } finally {
      abortRef.current = null;
      setPulling(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="term-pane">
        <div className="term-pane-head flex-wrap gap-2">
          <span className="term-pane-title">
            <span className="ir-code">[DKS]</span> DUKASCOPY HISTORICAL FEED (BID + ASK · UTC · CACHED)
          </span>
          <span className="text-[10px] font-mono text-[#A1AAB7]">
            dukascopy-node v1.52.0 · closed-market bars removed · volumes=true
          </span>
        </div>

        <div className="p-3.5 space-y-3">
          <div className="px-3 py-1.5 bg-[#080B10] border border-[#252D39] text-[11px] font-mono text-[#A1AAB7]">
            Data from Dukascopy&apos;s public historical data feed, for personal research. Check Dukascopy&apos;s terms.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-[11px] font-mono">
            <div className="md:col-span-3">
              <label className="block text-[10px] text-[#6EA8FE] mb-1">SEARCH INSTRUMENT</label>
              <div className="flex gap-1">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="e.g. xau, eur, us500"
                  className="term-input w-full"
                />
                <button
                  type="button"
                  disabled={loadingList}
                  onClick={handleSearchInstruments}
                  className="term-btn-secondary px-2 inline-flex items-center"
                  title="Search supported Dukascopy instruments"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="block text-[10px] text-[#6EA8FE] mb-1">INSTRUMENT ID</label>
              {instruments.length > 0 ? (
                <select
                  value={selectedInstrument}
                  onChange={(e) => setSelectedInstrument(e.target.value)}
                  className="term-input w-full"
                >
                  {instruments.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.id} — {inst.description || inst.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={selectedInstrument}
                  onChange={(e) => setSelectedInstrument(e.target.value.toLowerCase())}
                  placeholder="xauusd"
                  className="term-input w-full lowercase"
                />
              )}
            </div>

            <div className="md:col-span-2">
              <label className="block text-[10px] text-[#6EA8FE] mb-1">FROM (UTC)</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="term-input w-full"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[10px] text-[#6EA8FE] mb-1">TO (UTC)</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="term-input w-full"
              />
            </div>
            <div className="md:col-span-2 flex items-end gap-1">
              {!pulling ? (
                <button
                  type="button"
                  onClick={handlePull}
                  className="term-btn-primary w-full py-1.5 inline-flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> PULL &lt;GO&gt;
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="term-btn-secondary w-full py-1.5 border-[#FF9900] text-[#FF9900] inline-flex items-center justify-center gap-1.5"
                >
                  <Square className="w-3 h-3" /> CANCEL
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1C232D] text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[#6C7787] text-[10px]">TIMEFRAMES:</span>
              {ALL_DKS_TFS.map((tf) => {
                const checked = selectedTfs.includes(tf);
                return (
                  <label
                    key={tf}
                    className={`px-2 py-0.5 border cursor-pointer select-none ${
                      checked
                        ? 'border-[#FF9900] bg-[#FF9900]/15 text-[#FFD23F] font-semibold'
                        : 'border-[#252D39] text-[#8B96A5]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleTf(tf)}
                      className="sr-only"
                    />
                    {tf === 'M45' ? 'M45 (derived)' : tf}
                  </label>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-[#A1AAB7]">
              <label className="inline-flex items-center gap-1">
                batchSize
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={batchSize}
                  onChange={(e) => setBatchSize(Math.max(1, Math.min(50, Number(e.target.value) || 10)))}
                  className="term-input w-14 py-0.5 px-1"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                pauseMs
                <input
                  type="number"
                  min={0}
                  max={10000}
                  step={100}
                  value={pauseBetweenBatchesMs}
                  onChange={(e) =>
                    setPauseBetweenBatchesMs(Math.max(0, Math.min(10000, Number(e.target.value) || 0)))
                  }
                  className="term-input w-20 py-0.5 px-1"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                M45:
                <select
                  value={m45Policy}
                  onChange={(e) => setM45Policy(e.target.value as ResampleIncompletePolicy)}
                  className="term-input py-0.5 px-1"
                >
                  <option value="drop_incomplete">drop_incomplete</option>
                  <option value="include_incomplete">include_incomplete</option>
                </select>
              </label>
            </div>
          </div>

          {pulling && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-mono text-[#FF9900]">
                <span>{progressText || 'Starting pull...'}</span>
                <span>{progressPct}%</span>
              </div>
              <div className="w-full h-1.5 bg-[#181D26] overflow-hidden">
                <div className="h-full bg-[#FF9900] transition-all" style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="px-3 py-2 border border-[#FF3D57]/60 bg-[#FF3D57]/10 text-[11px] font-mono text-[#FF8A9B] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </div>

      {depthReport.length > 0 && (
        <div className="term-pane">
          <div className="term-pane-head">
            <span className="term-pane-title">
              <span className="ir-code">[DEPTH]</span> DUKASCOPY HISTORY DEPTH &amp; SPREAD SUMMARY
            </span>
            <span className="text-[10px] font-mono text-[#A1AAB7]">
              {lastPullMs !== null ? `Elapsed ${(lastPullMs / 1000).toFixed(1)}s` : ''}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="term-table font-mono tabular-nums text-[11px]">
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
                    <td className="text-[#FFD23F] font-bold">{d.symbol}</td>
                    <td>{d.timeframe}</td>
                    <td>{d.earliestBarUtc ? formatUtcShort(d.earliestBarUtc) : '—'}</td>
                    <td>{d.latestBarUtc ? formatUtcShort(d.latestBarUtc) : '—'}</td>
                    <td className="text-right">{d.barCount.toLocaleString()}</td>
                    <td className="text-[#FFB300] font-sans text-[11px]">{d.warning || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 border-t border-[#1C232D] flex flex-wrap gap-5 text-[11px] font-mono text-[#A1AAB7]">
            {lastSpreadStats && (
              <span>
                Spread ({lastSpreadStats.unit}): med <strong className="text-[#E6E9EE]">{lastSpreadStats.median}</strong> · p95{' '}
                <strong className="text-[#E6E9EE]">{lastSpreadStats.p95}</strong> · max{' '}
                <strong className="text-[#E6E9EE]">{lastSpreadStats.max}</strong>
              </span>
            )}
            {lastUnpairedCount !== null && (
              <span>
                Unpaired bars:{' '}
                <strong className={lastUnpairedCount > 0 ? 'text-[#FFB300]' : 'text-[#00C853]'}>
                  {lastUnpairedCount}
                </strong>
              </span>
            )}
            {lastWeeklyOpen && (
              <span>
                Weekly-open check:{' '}
                <strong className="text-[#E6E9EE]">
                  {lastWeeklyOpen.entries.length} wk(s)
                  {lastWeeklyOpen.mostCommon ? ` · common ${lastWeeklyOpen.mostCommon}` : ''}
                </strong>
                {lastWeeklyOpen.note ? ` · ${lastWeeklyOpen.note}` : ''}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
