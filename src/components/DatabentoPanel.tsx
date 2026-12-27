import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Database, RefreshCw, ShieldCheck } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { Panel } from './terminal';
import { computeDatasetFingerprint, validateBarsQuality } from '../core/dataEngine';
import {
  DATABENTO_ALLOWED_ROOTS,
  DATABENTO_DATASET,
  DATABENTO_FUTURES_REGISTRY,
  DATABENTO_SCHEMA,
  DatabentoCacheSummary,
  DatabentoDerivedTimeframe,
  DatabentoEstimateResponse,
  DatabentoFuturesSpec,
  DatabentoRollRule,
  DatabentoStatusResponse,
  downloadDatabentoBars,
  fetchDatabentoCacheSummary,
  fetchDatabentoEstimate,
  fetchDatabentoStatus,
  resampleFutures1mBars,
  ROLL_RULE_LABELS,
} from '../core/databentoEngine';
import { makeId, shortHash } from '../core/math';
import { Bar, DatasetManifest, Instrument } from '../types/quant';

interface DatabentoPanelProps {
  onSelectDataset: (datasetId: string) => void;
}

const DERIVED_OPTIONS: DatabentoDerivedTimeframe[] = ['5m', '15m', '1h'];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function defaultStartDateUtc(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 7);
  return d.toISOString().slice(0, 10);
}

function defaultEndDateUtc(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export const DatabentoPanel: React.FC<DatabentoPanelProps> = ({ onSelectDataset }) => {
  const { meta, addDataset, pushToast } = useWorkspace();

  const [status, setStatus] = useState<DatabentoStatusResponse | null>(null);
  const [cacheSummary, setCacheSummary] = useState<DatabentoCacheSummary | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [root, setRoot] = useState<DatabentoFuturesSpec['root']>('MES');
  const [mode, setMode] = useState<'continuous' | 'individual'>('continuous');
  const [rollRule, setRollRule] = useState<DatabentoRollRule>('v');
  const [contractSymbol, setContractSymbol] = useState('MESZ26');
  const [startDateUtc, setStartDateUtc] = useState<string>(defaultStartDateUtc);
  const [endDateUtc, setEndDateUtc] = useState<string>(defaultEndDateUtc);
  const [derivedTfs, setDerivedTfs] = useState<DatabentoDerivedTimeframe[]>(['5m', '15m', '1h']);

  const [estimating, setEstimating] = useState(false);
  const [estimate, setEstimate] = useState<DatabentoEstimateResponse | null>(null);
  const [confirmedCost, setConfirmedCost] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showCache, setShowCache] = useState(false);
  const [lastResultSummary, setLastResultSummary] = useState<string | null>(null);

  const refreshStatus = async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const [st, cs] = await Promise.all([fetchDatabentoStatus(), fetchDatabentoCacheSummary()]);
      setStatus(st);
      setCacheSummary(cs);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    refreshStatus();
  }, []);

  // Invalidate prior estimate whenever request parameters change.
  useEffect(() => {
    setEstimate(null);
    setConfirmedCost(false);
  }, [root, mode, rollRule, contractSymbol, startDateUtc, endDateUtc]);

  const toggleDerivedTf = (tf: DatabentoDerivedTimeframe) => {
    setDerivedTfs((prev) => (prev.includes(tf) ? prev.filter((x) => x !== tf) : [...prev, tf]));
  };

  const resolveOrFallbackInstrument = (selectedRoot: DatabentoFuturesSpec['root']): Instrument => {
    const existing = meta.instruments.find(
      (i) => i.root.toUpperCase() === selectedRoot || i.symbol.toUpperCase() === selectedRoot
    );
    if (existing) return existing;
    const spec = DATABENTO_FUTURES_REGISTRY[selectedRoot];
    return {
      id: `inst-${selectedRoot.toLowerCase()}`,
      symbol: selectedRoot,
      root: selectedRoot,
      name: spec.name,
      exchange: spec.exchange,
      assetClass: 'futures',
      currency: 'USD',
      multiplier: spec.multiplier,
      tickSize: spec.tickSize,
      tickValue: Number((spec.multiplier * spec.tickSize).toFixed(4)),
      defaultCommissionPerSide: spec.defaultCommissionPerSide,
      defaultExchangeFeePerSide: spec.defaultExchangeFeePerSide,
      rthStartEt: spec.rthStartEt,
      rthEndEt: spec.rthEndEt,
      rollPolicy: ROLL_RULE_LABELS[rollRule],
      timezone: 'America/New_York',
    };
  };

  const handleEstimate = async () => {
    setEstimating(true);
    setErrorMsg(null);
    setLastResultSummary(null);
    setConfirmedCost(false);
    try {
      const est = await fetchDatabentoEstimate({
        root,
        mode,
        rollRule,
        contractSymbol: mode === 'individual' ? contractSymbol.trim().toUpperCase() : undefined,
        rank: 0,
        startDateUtc,
        endDateUtc,
      });
      setEstimate(est);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setEstimating(false);
    }
  };

  const saveDatasetVariant = async (params: {
    bars: Bar[];
    timeframe: DatabentoDerivedTimeframe;
    inst: Instrument;
    symbol: string;
    isContinuous: boolean;
    rollRuleLabel: string;
    rollEvents: DatasetManifest['rollEvents'];
    downloadedAtUtc: string;
    fileHash: string;
    billableSizeBytes: number;
    estimatedCostUsd: number;
    derivedFrom1m: boolean;
  }): Promise<string> => {
    const { bars, timeframe, inst } = params;
    const validation = validateBarsQuality(bars, timeframe, true);
    const id = makeId('DS');
    const fingerprint = await computeDatasetFingerprint(
      validation.bars,
      `${id}|databento|${DATABENTO_DATASET}|${params.symbol}|${timeframe}|${params.fileHash}`
    );
    const sameSymCount = meta.datasets.filter(
      (d) => d.instrumentId === inst.id && d.timeframe === timeframe
    ).length;

    const manifest: DatasetManifest = {
      id,
      name: `${params.symbol} · ${timeframe} (Databento ${DATABENTO_DATASET})`,
      instrumentId: inst.id,
      symbol: inst.symbol,
      sourceType: 'imported',
      sourceLabel: params.derivedFrom1m
        ? `Databento ${DATABENTO_DATASET} (${params.symbol}) · resampled 1m → ${timeframe} UTC`
        : `Databento ${DATABENTO_DATASET} (${params.symbol}) · ${DATABENTO_SCHEMA} UTC`,
      provider: 'databento',
      datasetCode: DATABENTO_DATASET,
      contractSymbol: params.symbol,
      rollRule: params.rollRuleLabel,
      rollEvents: params.rollEvents,
      downloadedAtUtc: params.downloadedAtUtc,
      fileHash: params.fileHash,
      sourceSchema: DATABENTO_SCHEMA,
      billableSizeBytes: params.billableSizeBytes,
      estimatedCostUsd: params.estimatedCostUsd,
      timeframe,
      timezone: 'UTC',
      dateStartUtc: validation.bars[0].timestampUtc,
      dateEndUtc: validation.bars[validation.bars.length - 1].timestampUtc,
      rowCount: validation.bars.length,
      version: sameSymCount + 1,
      fingerprint,
      importedAtUtc: new Date().toISOString(),
      isContinuous: params.isContinuous,
      rollMethodology: params.rollRuleLabel,
      transformLog: [
        `Databento ${DATABENTO_DATASET} ${DATABENTO_SCHEMA} pulled ${params.downloadedAtUtc} · SHA-256 ${shortHash(params.fileHash)}`,
        params.derivedFrom1m
          ? `Deterministically resampled from 1m UTC without crossing contract roll boundaries.`
          : `Native 1m UTC bars; invalid/inverted rows quarantined without silent repair.`,
        ...validation.transformLog,
      ],
      qualityReport: validation.report,
      status: validation.report.qualityScore >= 85 ? 'validated' : 'flagged',
    };

    await addDataset(manifest, validation.bars);
    return id;
  };

  const handleDownload = async () => {
    if (!estimate || !confirmedCost || !estimate.withinLimit) return;
    setDownloading(true);
    setErrorMsg(null);
    setLastResultSummary(null);
    try {
      const res = await downloadDatabentoBars({
        root,
        mode,
        rollRule,
        contractSymbol: mode === 'individual' ? contractSymbol.trim().toUpperCase() : undefined,
        rank: 0,
        startDateUtc,
        endDateUtc,
        confirmed: true,
      });

      if (res.bars.length === 0) {
        setErrorMsg(
          `Download succeeded (${res.chunksDownloaded.length} new chunk(s)), but returned 0 valid 1m bars (${res.quarantinedCount} quarantined).`
        );
        await refreshStatus();
        return;
      }

      const inst = resolveOrFallbackInstrument(root);
      const spec = DATABENTO_FUTURES_REGISTRY[root];
      const savedIds: string[] = [];

      const id1m = await saveDatasetVariant({
        bars: res.bars,
        timeframe: '1m',
        inst,
        symbol: res.symbol,
        isContinuous: res.stypeIn === 'continuous',
        rollRuleLabel: res.rollRuleLabel,
        rollEvents: res.rollEvents,
        downloadedAtUtc: res.downloadedAtUtc,
        fileHash: res.fileHash,
        billableSizeBytes: res.billableSizeBytes,
        estimatedCostUsd: res.chargedCostUsd,
        derivedFrom1m: false,
      });
      savedIds.push(id1m);

      for (const tf of derivedTfs) {
        const resampled = resampleFutures1mBars(res.bars, tf, spec);
        if (resampled.length > 0) {
          const idTf = await saveDatasetVariant({
            bars: resampled,
            timeframe: tf,
            inst,
            symbol: res.symbol,
            isContinuous: res.stypeIn === 'continuous',
            rollRuleLabel: res.rollRuleLabel,
            rollEvents: res.rollEvents,
            downloadedAtUtc: res.downloadedAtUtc,
            fileHash: res.fileHash,
            billableSizeBytes: res.billableSizeBytes,
            estimatedCostUsd: 0,
            derivedFrom1m: true,
          });
          savedIds.push(idTf);
        }
      }

      const msg =
        `Saved ${res.symbol}: ${res.bars.length.toLocaleString()} 1m bars + ${derivedTfs.length} derived timeframe(s) ` +
        `(${res.chunksDownloaded.length} downloaded, ${res.chunksReusedFromCache.length} reused from cache, ` +
        `$${res.chargedCostUsd.toFixed(4)} charged, ${res.rollEvents.length} roll(s), ${res.quarantinedCount} quarantined).`;
      setLastResultSummary(msg);
      pushToast(msg, 'success');
      if (savedIds[0]) onSelectDataset(savedIds[0]);
      setEstimate(null);
      setConfirmedCost(false);
      await refreshStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      pushToast(`Databento download error: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setDownloading(false);
    }
  };

  const canDownload = Boolean(estimate && estimate.withinLimit && confirmedCost && !downloading && !estimating);

  return (
    <Panel
      code="DBNT"
      title={`Databento Historical Futures (${DATABENTO_DATASET} · ${DATABENTO_SCHEMA})`}
      collapsible={false}
      maximizable={false}
      headerRight={
        <div className="flex items-center gap-2 text-[10px] font-num">
          {status ? (
            <span className={status.configured ? 'text-[var(--t-gain)] font-bold' : 'text-[var(--t-warn)] font-bold'}>
              {status.configured ? 'KEY CONFIGURED' : 'KEY MISSING (.env)'}
            </span>
          ) : null}
          <button
            type="button"
            onClick={refreshStatus}
            disabled={loadingStatus}
            className="term-btn-secondary py-0.5 px-1.5 text-[9.5px] flex items-center gap-1"
          >
            <RefreshCw className={`w-3 h-3 ${loadingStatus ? 'animate-spin' : ''}`} />
            STATUS
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-[11px] font-num">
        {/* Status / Server Key Notice */}
        {status && !status.configured && (
          <div className="flex items-start gap-2 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] px-3 py-2 text-[var(--t-warn)]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="text-[10.5px] leading-snug">
              <strong className="font-bold">Server API key not set.</strong> Add{' '}
              <code className="px-1 bg-[var(--t-bg)] border border-[var(--t-border)] text-[var(--t-text)]">
                DATABENTO_API_KEY
              </code>{' '}
              (and optional{' '}
              <code className="px-1 bg-[var(--t-bg)] border border-[var(--t-border)] text-[var(--t-text)]">
                DATABENTO_MAX_COST_USD=5.00
              </code>
              ) to your local server <code className="px-1 bg-[var(--t-bg)]">.env</code> file, then restart. Keys are never accepted in the browser UI.
            </div>
          </div>
        )}

        {statusError && (
          <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-3 py-2 text-[var(--t-loss)] text-[10.5px]">
            {statusError}
          </div>
        )}

        {/* Controls Grid */}
        <div className="grid grid-cols-1 md:grid-cols-6 gap-2 items-end">
          <div>
            <label className="block text-[9.5px] text-[var(--t-muted)] uppercase mb-1">Root (Futures)</label>
            <select
              value={root}
              onChange={(e) => {
                const next = e.target.value as DatabentoFuturesSpec['root'];
                setRoot(next);
                setContractSymbol(`${next}Z26`);
              }}
              className="term-input w-full font-bold"
            >
              {DATABENTO_ALLOWED_ROOTS.map((r) => {
                const s = DATABENTO_FUTURES_REGISTRY[r];
                return (
                  <option key={r} value={r}>
                    {r} — {s.stage1Primary ? 'Primary' : 'Extended'} ({s.exchange})
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-[9.5px] text-[var(--t-muted)] uppercase mb-1">Series Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'continuous' | 'individual')}
              className="term-input w-full"
            >
              <option value="continuous">Unadjusted Continuous</option>
              <option value="individual">Individual Contract</option>
            </select>
          </div>

          {mode === 'continuous' ? (
            <div>
              <label className="block text-[9.5px] text-[var(--t-muted)] uppercase mb-1">Roll Rule</label>
              <select
                value={rollRule}
                onChange={(e) => setRollRule(e.target.value as DatabentoRollRule)}
                className="term-input w-full"
              >
                <option value="v">Volume (.v.0)</option>
                <option value="c">Calendar (.c.0)</option>
                <option value="n">Open Interest (.n.0)</option>
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-[9.5px] text-[var(--t-muted)] uppercase mb-1">Raw Contract</label>
              <input
                value={contractSymbol}
                onChange={(e) => setContractSymbol(e.target.value.toUpperCase())}
                placeholder={`${root}Z26`}
                className="term-input w-full uppercase font-bold"
              />
            </div>
          )}

          <div>
            <label className="block text-[9.5px] text-[var(--t-muted)] uppercase mb-1">Start UTC</label>
            <input
              type="date"
              value={startDateUtc}
              onChange={(e) => setStartDateUtc(e.target.value)}
              className="term-input w-full"
            />
          </div>

          <div>
            <label className="block text-[9.5px] text-[var(--t-muted)] uppercase mb-1">End UTC (incl.)</label>
            <input
              type="date"
              value={endDateUtc}
              onChange={(e) => setEndDateUtc(e.target.value)}
              className="term-input w-full"
            />
          </div>

          <div>
            <button
              type="button"
              onClick={handleEstimate}
              disabled={estimating || downloading}
              className="term-btn-secondary w-full py-1.5 border-[var(--t-accent)] text-[var(--t-accent)] font-bold"
            >
              {estimating ? 'ESTIMATING...' : 'ESTIMATE COST (FREE)'}
            </button>
          </div>
        </div>

        {/* Derived Timeframes & Limits Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--t-border)] pt-2 text-[10.5px]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[var(--t-muted)] uppercase">Build from 1m:</span>
            <span className="text-[var(--t-text)] font-bold">1m (base)</span>
            {DERIVED_OPTIONS.map((tf) => (
              <label key={tf} className="flex items-center gap-1.5 cursor-pointer text-[var(--t-text)]">
                <input
                  type="checkbox"
                  checked={derivedTfs.includes(tf)}
                  onChange={() => toggleDerivedTf(tf)}
                />
                {tf}
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[var(--t-muted)]">
            <span>
              Spend Cap:{' '}
              <strong className="text-[var(--t-text)]">
                ${(status?.spendingLimitUsd ?? 5).toFixed(2)}
              </strong>
            </span>
            <span>
              Recorded Spend:{' '}
              <strong className="text-[var(--t-text)]">
                ${(status?.cumulativeSpendUsd ?? 0).toFixed(4)}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => setShowCache((v) => !v)}
              className="flex items-center gap-1 text-[var(--t-accent)] hover:underline cursor-pointer"
            >
              <Database className="w-3 h-3" />
              Cache: {status?.cachedChunks ?? 0} mo ({formatBytes(status?.cachedBytes ?? 0)})
            </button>
          </div>
        </div>

        {/* Cost & Size Estimate Gate */}
        {estimate && (
          <div
            className={`border p-3 space-y-2.5 bg-[var(--t-panel-alt)] ${
              estimate.withinLimit ? 'border-[var(--t-accent)]' : 'border-[var(--t-loss)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck
                  className={`w-4 h-4 ${
                    estimate.withinLimit ? 'text-[var(--t-gain)]' : 'text-[var(--t-loss)]'
                  }`}
                />
                <span className="font-bold text-[var(--t-text)]">
                  Pre-Flight Estimate · {estimate.symbol} ({estimate.rollRuleLabel})
                </span>
              </div>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 border ${
                  estimate.withinLimit
                    ? 'border-[var(--t-gain)] text-[var(--t-gain)]'
                    : 'border-[var(--t-loss)] text-[var(--t-loss)]'
                }`}
              >
                {estimate.withinLimit ? 'WITHIN SPEND LIMIT' : 'BLOCKED BY SPEND LIMIT'}
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[10.5px]">
              <div className="bg-[var(--t-bg)] border border-[var(--t-border)] px-2.5 py-1.5">
                <div className="text-[9px] text-[var(--t-muted)] uppercase">Uncached Cost</div>
                <div className="text-[13px] font-bold text-[var(--t-text)]">
                  ${estimate.estimatedCostUsd.toFixed(4)}
                </div>
              </div>
              <div className="bg-[var(--t-bg)] border border-[var(--t-border)] px-2.5 py-1.5">
                <div className="text-[9px] text-[var(--t-muted)] uppercase">Billable Size</div>
                <div className="text-[13px] font-bold text-[var(--t-text)]">
                  {formatBytes(estimate.billableSizeBytes)}
                </div>
              </div>
              <div className="bg-[var(--t-bg)] border border-[var(--t-border)] px-2.5 py-1.5">
                <div className="text-[9px] text-[var(--t-muted)] uppercase">Months Cached / New</div>
                <div className="text-[13px] font-bold text-[var(--t-text)]">
                  {estimate.cachedChunks.length} / {estimate.uncachedChunks.length}
                </div>
              </div>
              <div className="bg-[var(--t-bg)] border border-[var(--t-border)] px-2.5 py-1.5">
                <div className="text-[9px] text-[var(--t-muted)] uppercase">Detected Rolls</div>
                <div className="text-[13px] font-bold text-[var(--t-text)]">
                  {estimate.rollEvents.length}
                </div>
              </div>
            </div>

            {estimate.limitReason && (
              <div className="text-[10.5px] text-[var(--t-loss)] font-bold">{estimate.limitReason}</div>
            )}

            {estimate.rollEvents.length > 0 && (
              <div className="border-t border-[var(--t-border)] pt-2">
                <div className="text-[9.5px] text-[var(--t-muted)] uppercase mb-1">
                  Contract Roll Schedule (Unadjusted — gaps isolated during backtests)
                </div>
                <div className="max-h-28 overflow-auto border border-[var(--t-border)] bg-[var(--t-bg)]">
                  <table className="w-full text-[10px]">
                    <thead className="bg-[var(--t-panel)] text-[var(--t-muted)]">
                      <tr>
                        <th className="text-left px-2 py-1">Date (UTC)</th>
                        <th className="text-left px-2 py-1">From</th>
                        <th className="text-left px-2 py-1">To</th>
                      </tr>
                    </thead>
                    <tbody>
                      {estimate.rollEvents.map((ev, i) => (
                        <tr key={`${ev.dateUtc}-${i}`} className="border-t border-[var(--t-border)]">
                          <td className="px-2 py-0.5 text-[var(--t-text)]">{ev.dateUtc}</td>
                          <td className="px-2 py-0.5 text-[var(--t-muted)]">{ev.fromContract}</td>
                          <td className="px-2 py-0.5 text-[var(--t-accent)] font-bold">{ev.toContract}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--t-border)]">
              <label className="flex items-center gap-2 cursor-pointer text-[10.5px] text-[var(--t-text)]">
                <input
                  type="checkbox"
                  checked={confirmedCost}
                  disabled={!estimate.withinLimit}
                  onChange={(e) => setConfirmedCost(e.target.checked)}
                />
                {estimate.uncachedChunks.length > 0
                  ? `I confirm the estimated $${estimate.estimatedCostUsd.toFixed(4)} cost and authorize caching ${estimate.uncachedChunks.length} month(s).`
                  : 'All months are already cached locally ($0.00). Confirm load into workspace.'}
              </label>
              <button
                type="button"
                disabled={!canDownload}
                onClick={handleDownload}
                className="term-btn-primary disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {downloading
                  ? 'DOWNLOADING & RESAMPLING...'
                  : estimate.uncachedChunks.length > 0
                  ? `DOWNLOAD & CACHE ($${estimate.estimatedCostUsd.toFixed(4)})`
                  : 'LOAD FROM CACHE ($0.00)'}
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-3 py-2 text-[var(--t-loss)] text-[10.5px]">
            {errorMsg}
          </div>
        )}

        {lastResultSummary && (
          <div className="flex items-center gap-2 border border-[var(--t-gain)] bg-[var(--t-panel-alt)] px-3 py-2 text-[var(--t-gain)] text-[10.5px]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{lastResultSummary}</span>
          </div>
        )}

        {/* Local Disk Cache Table */}
        {showCache && cacheSummary && (
          <div className="border border-[var(--t-border)] bg-[var(--t-bg)]">
            <div className="px-2.5 py-1.5 bg-[var(--t-panel-alt)] border-b border-[var(--t-border)] text-[9.5px] text-[var(--t-muted)] flex justify-between">
              <span>LOCAL CACHE (.databento-cache/ · Git-ignored)</span>
              <span>{cacheSummary.chunks.length} chunk(s) · {formatBytes(cacheSummary.totalBytes)}</span>
            </div>
            {cacheSummary.chunks.length === 0 ? (
              <div className="px-3 py-2 text-[10px] text-[var(--t-muted)]">No cached monthly chunks yet.</div>
            ) : (
              <div className="max-h-40 overflow-auto">
                <table className="w-full text-[10px]">
                  <thead className="bg-[var(--t-panel)] text-[var(--t-muted)]">
                    <tr>
                      <th className="text-left px-2 py-1">Symbol</th>
                      <th className="text-left px-2 py-1">Month</th>
                      <th className="text-right px-2 py-1">Rows</th>
                      <th className="text-right px-2 py-1">Size</th>
                      <th className="text-right px-2 py-1">Cost</th>
                      <th className="text-left px-2 py-1">SHA-256</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cacheSummary.chunks.map((c) => (
                      <tr key={c.key} className="border-t border-[var(--t-border)]">
                        <td className="px-2 py-0.5 font-bold text-[var(--t-text)]">{c.symbol}</td>
                        <td className="px-2 py-0.5">{c.monthKey}</td>
                        <td className="px-2 py-0.5 text-right">{c.rowCount.toLocaleString()}</td>
                        <td className="px-2 py-0.5 text-right">{formatBytes(c.sizeBytes)}</td>
                        <td className="px-2 py-0.5 text-right">${c.costUsd.toFixed(4)}</td>
                        <td className="px-2 py-0.5 text-[var(--t-muted)]">{shortHash(c.fileHash)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
};
