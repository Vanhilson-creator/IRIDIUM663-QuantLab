import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Database, RefreshCw, ShieldAlert } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { Panel } from './terminal';
import { computeDatasetFingerprint, validateBarsQuality } from '../core/dataEngine';
import {
  ALPACA_SUPPORTED_ADJUSTMENTS,
  ALPACA_SUPPORTED_FEEDS,
  ALPACA_SUPPORTED_TIMEFRAMES,
  AlpacaCacheSummary,
  AlpacaDownloadProgressEvent,
  AlpacaDownloadResponse,
  AlpacaStatusResponse,
  buildAlpacaDatasetManifestNote,
} from '../core/alpacaEngine';
import { makeId, shortHash } from '../core/math';
import type {
  AlpacaAdjustment,
  AlpacaFeed,
  DatasetManifest,
  Instrument,
  SessionType,
  Timeframe,
} from '../types/quant';

interface AlpacaPanelProps {
  onSelectDataset: (datasetId: string) => void;
}

const QUICK_SYMBOLS = ['AAPL', 'MSFT', 'NVDA', 'SPY', 'QQQ', 'IWM'];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function defaultStart(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 30);
  return d.toISOString().slice(0, 10);
}

function defaultEnd(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function inferIsEtf(symbol: string, name?: string): boolean {
  const s = symbol.toUpperCase();
  if (['SPY', 'QQQ', 'IWM', 'DIA', 'VTI', 'VOO', 'XLK', 'XLF', 'XLE', 'GLD', 'TLT', 'HYG'].includes(s)) {
    return true;
  }
  return Boolean(name && /\b(ETF|ETN|FUND|TRUST|INDEX)\b/i.test(name));
}

export const AlpacaPanel: React.FC<AlpacaPanelProps> = ({ onSelectDataset }) => {
  const {
    meta,
    addDataset,
    updateInstrument,
    pushToast,
    autoCollectors,
    addAutoCollector,
    toggleAutoCollector,
    removeAutoCollector,
    runCollectorNow,
    collectorBusyId,
  } = useWorkspace();

  const [status, setStatus] = useState<AlpacaStatusResponse | null>(null);
  const [cacheSummary, setCacheSummary] = useState<AlpacaCacheSummary | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  const [symbol, setSymbol] = useState('SPY');
  const [startDate, setStartDate] = useState<string>(defaultStart);
  const [endDate, setEndDate] = useState<string>(defaultEnd);
  const [timeframe, setTimeframe] = useState<Extract<Timeframe, '1m' | '5m' | '15m' | '1h' | '1d'>>('15m');
  const [feed, setFeed] = useState<AlpacaFeed>('sip');
  const [adjustment, setAdjustment] = useState<AlpacaAdjustment>('raw');
  const [session, setSession] = useState<SessionType>('RTH');
  const [forceRefresh, setForceRefresh] = useState(false);
  const [cadenceMin, setCadenceMin] = useState<number>(15);

  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<AlpacaDownloadProgressEvent[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<AlpacaDownloadResponse | null>(null);
  const [savedDatasetId, setSavedDatasetId] = useState<string | null>(null);
  const [showCache, setShowCache] = useState(false);

  const alpacaCollectors = autoCollectors.filter((c) => c.provider === 'alpaca');

  const handleArmAutoPull = () => {
    const cleanSym = symbol.trim().toUpperCase();
    if (!cleanSym) return;
    const job = addAutoCollector({
      symbol: cleanSym,
      interval: timeframe,
      range: timeframe === '1d' ? '1y' : '1mo',
      cadenceMin,
      provider: 'alpaca',
      alpacaFeed: feed,
      alpacaAdjustment: adjustment,
      equitySession: session,
    });
    void runCollectorNow(job.id, false);
  };

  const refreshStatus = async () => {
    setLoadingStatus(true);
    setStatusError(null);
    try {
      const [stRes, csRes] = await Promise.all([
        fetch('/api/alpaca/status'),
        fetch('/api/alpaca/cache'),
      ]);
      if (!stRes.ok) throw new Error(`Status HTTP ${stRes.status}`);
      if (!csRes.ok) throw new Error(`Cache HTTP ${csRes.status}`);
      setStatus((await stRes.json()) as AlpacaStatusResponse);
      setCacheSummary((await csRes.json()) as AlpacaCacheSummary);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    void refreshStatus();
  }, []);

  const ensureEquityInstrument = (res: AlpacaDownloadResponse): Instrument => {
    const cleanSym = res.symbol.toUpperCase();
    const existing = meta.instruments.find(
      (i) => i.symbol.toUpperCase() === cleanSym && (i.assetClass === 'equity' || i.assetClass === 'etf')
    );
    const isEtf = existing ? existing.assetClass === 'etf' : inferIsEtf(cleanSym, res.assetFlags?.name);
    if (existing) {
      if (res.assetFlags) {
        const updated: Instrument = {
          ...existing,
          name: res.assetFlags.name || existing.name,
          exchange: res.assetFlags.exchange || existing.exchange,
          marginable: res.assetFlags.marginable,
          shortable: res.assetFlags.shortable,
          easyToBorrow: res.assetFlags.easyToBorrow,
          fractionable: res.assetFlags.fractionable,
        };
        updateInstrument(updated);
        return updated;
      }
      return existing;
    }

    const inst: Instrument = {
      id: `inst-eq-${cleanSym.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
      symbol: cleanSym,
      root: cleanSym,
      name: res.assetFlags?.name || `${cleanSym} (${isEtf ? 'US ETF' : 'US Equity'})`,
      exchange: res.assetFlags?.exchange || 'ARCA/NASDAQ/NYSE',
      assetClass: isEtf ? 'etf' : 'equity',
      currency: 'USD',
      multiplier: 1,
      tickSize: 0.01,
      tickValue: 0.01,
      defaultCommissionPerSide: 0,
      defaultExchangeFeePerSide: 0,
      rthStartEt: '09:30',
      rthEndEt: '16:00',
      rollPolicy: 'None (cash equity / corporate actions tracked)',
      timezone: 'America/New_York',
      isEtf,
      marginable: res.assetFlags?.marginable ?? true,
      shortable: res.assetFlags?.shortable ?? true,
      easyToBorrow: res.assetFlags?.easyToBorrow ?? true,
      fractionable: res.assetFlags?.fractionable ?? false,
      borrowRateAnnualPct: res.assetFlags?.easyToBorrow === false ? 5.0 : 0,
    };
    updateInstrument(inst);
    return inst;
  };

  const handleDownload = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanSym = symbol.trim().toUpperCase();
    if (!cleanSym) return;
    setDownloading(true);
    setErrorMsg(null);
    setLastResult(null);
    setSavedDatasetId(null);
    setProgress([]);

    try {
      const resp = await fetch('/api/alpaca/download-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: cleanSym,
          startDate,
          endDate,
          timeframe,
          feed,
          adjustment,
          session,
          forceRefresh,
        }),
      });
      if (!resp.ok || !resp.body) {
        const text = await resp.text().catch(() => '');
        throw new Error(text || `Download failed (HTTP ${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalPayload: AlpacaDownloadResponse | null = null;
      let streamErr: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';

        for (const block of blocks) {
          const lines = block.split('\n');
          let evName = 'message';
          let dataRaw = '';
          for (const line of lines) {
            if (line.startsWith('event:')) evName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          try {
            const parsed = JSON.parse(dataRaw);
            if (evName === 'progress') {
              setProgress((prev) => [...prev.slice(-11), parsed as AlpacaDownloadProgressEvent]);
            } else if (evName === 'complete') {
              finalPayload = parsed as AlpacaDownloadResponse;
            } else if (evName === 'error') {
              streamErr = String(parsed.error || 'Alpaca download failed.');
            }
          } catch {
            // ignore malformed SSE fragment
          }
        }
      }

      if (streamErr) throw new Error(streamErr);
      if (!finalPayload) throw new Error('Download stream ended without a dataset payload.');

      setLastResult(finalPayload);

      if (finalPayload.errors.length > 0 && finalPayload.bars.length === 0) {
        throw new Error(finalPayload.errors.join(' '));
      }

      const inst = ensureEquityInstrument(finalPayload);
      const validation = validateBarsQuality(finalPayload.bars, finalPayload.timeframe, false);
      const dsId = makeId('DS-EQ');
      const fingerprint = await computeDatasetFingerprint(
        validation.bars,
        `${dsId}|alpaca|${finalPayload.feed}|${finalPayload.adjustment}|${finalPayload.session}|${finalPayload.fileHash}`
      );
      const versionCount = meta.datasets.filter(
        (d) => d.instrumentId === inst.id && d.timeframe === finalPayload.timeframe
      ).length;
      const metaNote = buildAlpacaDatasetManifestNote({
        alpacaFeed: finalPayload.feed,
        alpacaAdjustment: finalPayload.adjustment,
        equitySession: finalPayload.session,
      });

      const manifest: DatasetManifest = {
        id: dsId,
        name: `${finalPayload.symbol} · ${finalPayload.timeframe} (Alpaca ${finalPayload.feed.toUpperCase()} · ${finalPayload.session})`,
        instrumentId: inst.id,
        symbol: finalPayload.symbol,
        sourceType: 'imported',
        sourceLabel: `Alpaca Market Data · ${metaNote}`,
        provider: 'alpaca',
        alpacaFeed: finalPayload.feed,
        alpacaAdjustment: finalPayload.adjustment,
        equitySession: finalPayload.session,
        corporateActions: finalPayload.corporateActions,
        equityAssetFlags: finalPayload.assetFlags ?? undefined,
        downloadedAtUtc: finalPayload.downloadedAtUtc,
        fileHash: finalPayload.fileHash,
        sourceSchema: `stocks/bars ${finalPayload.timeframe}`,
        timeframe: finalPayload.timeframe,
        timezone: 'UTC',
        dateStartUtc: validation.bars[0].timestampUtc,
        dateEndUtc: validation.bars[validation.bars.length - 1].timestampUtc,
        rowCount: validation.bars.length,
        version: versionCount + 1,
        fingerprint,
        importedAtUtc: new Date().toISOString(),
        isContinuous: false,
        rollMethodology: `Corporate actions tracked (${finalPayload.corporateActions.length} event(s)); request adj=${finalPayload.adjustment}`,
        transformLog: [
          `Alpaca ${metaNote} · cache=${finalPayload.fromCache ? 'HIT' : 'MISS'} · SHA-256 ${shortHash(finalPayload.fileHash)}`,
          `Corporate actions stored: ${finalPayload.corporateActions.length} (splits & dividends).`,
          ...finalPayload.warnings,
          ...validation.transformLog,
        ],
        qualityReport: validation.report,
        status: finalPayload.errors.length > 0 ? 'flagged' : finalPayload.warnings.length > 0 ? 'flagged' : 'validated',
      };

      await addDataset(manifest, validation.bars);
      setSavedDatasetId(dsId);
      pushToast(
        `SAVED ${finalPayload.symbol} ${finalPayload.timeframe} (${validation.bars.length.toLocaleString()} bars · ${finalPayload.feed.toUpperCase()} · adj=${finalPayload.adjustment})`,
        'success'
      );
      void refreshStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      pushToast(`ALPACA ERROR: ${msg}`, 'error');
    } finally {
      setDownloading(false);
    }
  };

  const latestProgress = progress[progress.length - 1];

  return (
    <div className="space-y-2.5">
      <Panel
        code="ALPACA"
        title="US Equities & ETFs Historical Bars (Server-Side Proxy · Cached · Corporate Actions)"
        collapsible={false}
        maximizable={false}
        headerRight={
          <div className="flex items-center gap-2 text-[10px] font-num">
            {status && (
              <span
                className="font-bold"
                style={{ color: status.configured ? 'var(--t-gain)' : 'var(--t-warn)' }}
              >
                {status.configured ? 'KEYS CONFIGURED' : 'KEYS MISSING'}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowCache((v) => !v)}
              className="term-btn-secondary py-0.5 px-2 text-[9.5px] flex items-center gap-1"
            >
              <Database className="w-3 h-3" />
              CACHE ({cacheSummary?.entryCount ?? 0})
            </button>
            <button
              type="button"
              disabled={loadingStatus}
              onClick={() => void refreshStatus()}
              className="term-btn-secondary py-0.5 px-2 text-[9.5px] flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${loadingStatus ? 'animate-spin' : ''}`} />
              REFRESH
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          {status && !status.configured && (
            <div className="border border-[var(--t-warn)]/60 bg-[var(--t-panel-alt)] px-3 py-2 text-[11px] font-num text-[var(--t-text)] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--t-warn)]" />
              <div>
                <div className="font-bold text-[var(--t-warn)]">Server-side Alpaca API keys required</div>
                <div className="text-[var(--t-muted)] mt-0.5">
                  Add <code className="text-[var(--t-text)]">APCA_API_KEY_ID</code> and{' '}
                  <code className="text-[var(--t-text)]">APCA_API_SECRET_KEY</code> to your server{' '}
                  <code className="text-[var(--t-text)]">.env</code> file (see <code className="text-[var(--t-text)]">.env.example</code>) and restart the server. Keys are never exposed to the browser.
                </div>
              </div>
            </div>
          )}

          {statusError && (
            <div className="border border-[var(--t-loss)] px-3 py-1.5 text-[11px] font-num text-[var(--t-loss)]">
              Status check failed: {statusError}
            </div>
          )}

          <form onSubmit={(e) => void handleDownload(e)} className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-num text-[var(--t-dim)] mr-1">QUICK:</span>
              {QUICK_SYMBOLS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSymbol(s)}
                  className={`px-2 py-0.5 text-[10px] font-num border cursor-pointer ${
                    symbol === s
                      ? 'border-[var(--t-accent)] text-[var(--t-accent)] bg-[var(--t-row-hover)] font-bold'
                      : 'border-[var(--t-border)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2 items-end">
              <div>
                <label className="block text-[9.5px] font-num text-[var(--t-muted)] mb-1">SYMBOL</label>
                <input
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                  placeholder="AAPL / SPY"
                  className="term-input w-full uppercase font-bold"
                  required
                />
              </div>
              <div>
                <label className="block text-[9.5px] font-num text-[var(--t-muted)] mb-1">START (UTC)</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="term-input w-full"
                  required
                />
              </div>
              <div>
                <label className="block text-[9.5px] font-num text-[var(--t-muted)] mb-1">END (UTC)</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="term-input w-full"
                  required
                />
              </div>
              <div>
                <label className="block text-[9.5px] font-num text-[var(--t-muted)] mb-1">TIMEFRAME</label>
                <select
                  value={timeframe}
                  onChange={(e) => setTimeframe(e.target.value as Extract<Timeframe, '1m' | '5m' | '15m' | '1h' | '1d'>)}
                  className="term-input w-full"
                >
                  {ALPACA_SUPPORTED_TIMEFRAMES.map((tf) => (
                    <option key={tf} value={tf}>{tf}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[9.5px] font-num text-[var(--t-muted)] mb-1">FEED</label>
                <select
                  value={feed}
                  onChange={(e) => setFeed(e.target.value as AlpacaFeed)}
                  className="term-input w-full"
                >
                  {ALPACA_SUPPORTED_FEEDS.map((f) => (
                    <option key={f} value={f}>
                      {f === 'sip' ? 'SIP (All US · Backtest)' : f === 'delayed_sip' ? 'Delayed SIP (15m)' : 'IEX (Single Exch)'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[9.5px] font-num text-[var(--t-muted)] mb-1">ADJUSTMENT</label>
                <select
                  value={adjustment}
                  onChange={(e) => setAdjustment(e.target.value as AlpacaAdjustment)}
                  className="term-input w-full"
                >
                  {ALPACA_SUPPORTED_ADJUSTMENTS.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[9.5px] font-num text-[var(--t-muted)] mb-1">SESSION</label>
                <select
                  value={session}
                  onChange={(e) => setSession(e.target.value as SessionType)}
                  className="term-input w-full"
                >
                  <option value="RTH">Regular (09:30–16:00 ET)</option>
                  <option value="ETH">Extended (04:00–20:00 ET)</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-3 text-[10.5px] font-num text-[var(--t-muted)]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={forceRefresh}
                    onChange={(e) => setForceRefresh(e.target.checked)}
                  />
                  <span>Force refresh cache</span>
                </label>
                <span className="text-[var(--t-dim)]">
                  Recommended for backtests: <strong className="text-[var(--t-cyan)]">SIP</strong> +{' '}
                  <strong className="text-[var(--t-cyan)]">raw</strong> (corporate actions fetched separately).
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={cadenceMin}
                  onChange={(e) => setCadenceMin(Number(e.target.value) || 15)}
                  className="term-input text-[10px] py-1"
                  title="Background auto-pull interval"
                >
                  <option value={5}>Every 5m</option>
                  <option value={15}>Every 15m</option>
                  <option value={30}>Every 30m</option>
                  <option value={60}>Every 1h</option>
                  <option value={1440}>Every 1d</option>
                </select>
                <button
                  type="button"
                  onClick={handleArmAutoPull}
                  className="term-btn-secondary py-1 px-2.5 text-[10px] font-bold"
                  title="Pull this ticker now and auto-refresh in the background"
                >
                  AUTO-PULL {symbol || 'TICKER'}
                </button>
                <button type="submit" disabled={downloading} className="term-btn-primary">
                  {downloading ? 'DOWNLOADING...' : `DOWNLOAD ${symbol || 'SYMBOL'}`}
                </button>
              </div>
            </div>
          </form>

          {alpacaCollectors.length > 0 && (
            <div className="border border-[#818CF8]/40 bg-[var(--t-panel-alt)] p-2 space-y-1.5 text-[10px] font-num">
              <div className="font-bold text-[#818CF8] uppercase">
                Active Alpaca Auto-Pull Schedules ({alpacaCollectors.length})
              </div>
              <div className="divide-y divide-[var(--t-rule)]">
                {alpacaCollectors.map((job) => (
                  <div key={job.id} className="py-1 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[var(--t-text)]">{job.symbol}</span>
                      <span className="text-[var(--t-cyan)]">{job.interval} · {(job.alpacaFeed ?? 'sip').toUpperCase()} · {job.equitySession ?? 'RTH'}</span>
                      <span className="text-[var(--t-dim)]">every {job.cadenceMin}m · {job.totalBars} bars</span>
                      {job.lastError && <span className="text-[var(--t-loss)]">{job.lastError}</span>}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={collectorBusyId === job.id}
                        onClick={() => void runCollectorNow(job.id, false)}
                        className="term-btn-secondary py-0.5 px-2 text-[9px]"
                      >
                        {collectorBusyId === job.id ? 'PULLING...' : 'PULL NOW'}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleAutoCollector(job.id)}
                        className="term-btn-secondary py-0.5 px-2 text-[9px]"
                      >
                        {job.enabled ? 'PAUSE' : 'RESUME'}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeAutoCollector(job.id)}
                        className="text-[var(--t-dim)] hover:text-[var(--t-loss)] px-1 text-[9px] cursor-pointer"
                      >
                        DEL
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {feed === 'iex' && (
            <div className="border border-[var(--t-warn)]/50 bg-[var(--t-panel-alt)] px-2.5 py-1.5 text-[10.5px] font-num text-[var(--t-warn)] flex items-center gap-2">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>IEX covers only one US exchange (~2–3% of consolidated volume). Use SIP for historical backtests.</span>
            </div>
          )}

          <div className="border border-[var(--t-rule)] bg-[var(--t-bg)] px-2.5 py-1.5 text-[10px] font-num text-[var(--t-dim)]">
            Survivorship bias notice: picking symbols from today&apos;s market list excludes delisted or merged tickers. Historical OHLCV bars cannot verify exact LULD halt seconds, historical point-in-time borrow rates, or true NBBO bid/ask spreads.
          </div>

          {/* Live progress log */}
          {progress.length > 0 && (
            <div className="border border-[var(--t-border)] bg-[var(--t-bg)] p-2 space-y-1 font-num text-[10.5px]">
              <div className="flex items-center justify-between text-[var(--t-accent)] font-bold">
                <span>PROGRESS: {latestProgress?.phase.toUpperCase()}</span>
                {latestProgress?.rateLimit && (
                  <span className="text-[var(--t-cyan)]">
                    API Quota: {latestProgress.rateLimit.remaining ?? '?'}/{latestProgress.rateLimit.limit ?? '?'}
                  </span>
                )}
              </div>
              <div className="max-h-28 overflow-y-auto space-y-0.5 text-[var(--t-muted)]">
                {progress.map((p, idx) => (
                  <div key={idx} className={p.phase === 'rate_limit_wait' ? 'text-[var(--t-warn)]' : ''}>
                    {p.message}
                  </div>
                ))}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-3 py-2 text-[11px] font-num text-[var(--t-loss)]">
              {errorMsg}
            </div>
          )}

          {lastResult && (
            <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 space-y-2 font-num text-[10.5px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[var(--t-text)] font-bold">
                  <CheckCircle2 className="w-4 h-4 text-[var(--t-cyan)] shrink-0" />
                  <span>
                    {lastResult.symbol} {lastResult.timeframe} · {lastResult.bars.length.toLocaleString()} bars ·{' '}
                    {lastResult.feed.toUpperCase()} · adj={lastResult.adjustment} · {lastResult.session} ·{' '}
                    {lastResult.fromCache ? 'CACHE HIT' : 'FRESH DOWNLOAD'}
                  </span>
                </div>
                {savedDatasetId && (
                  <button
                    type="button"
                    onClick={() => onSelectDataset(savedDatasetId)}
                    className="term-btn-secondary py-0.5 px-2 text-[10px]"
                  >
                    INSPECT DATASET
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                {lastResult.checks.map((c) => (
                  <div
                    key={c.id}
                    className="border border-[var(--t-rule)] bg-[var(--t-bg)] px-2 py-1 flex items-center justify-between gap-2"
                  >
                    <span className="text-[var(--t-text)] truncate">{c.label}</span>
                    <span
                      className="font-bold uppercase text-[9.5px] shrink-0"
                      style={{
                        color:
                          c.status === 'passed'
                            ? 'var(--t-gain)'
                            : c.status === 'warn'
                            ? 'var(--t-warn)'
                            : 'var(--t-loss)',
                      }}
                    >
                      {c.status}
                    </span>
                  </div>
                ))}
              </div>

              {lastResult.warnings.length > 0 && (
                <ul className="space-y-0.5 text-[10px] text-[var(--t-warn)] list-disc pl-4">
                  {lastResult.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {showCache && cacheSummary && (
            <div className="border border-[var(--t-border)] bg-[var(--t-bg)] overflow-x-auto">
              <div className="px-2.5 py-1 bg-[var(--t-titlebar)] border-b border-[var(--t-border)] text-[10px] font-num flex justify-between">
                <span className="font-bold text-[var(--t-accent)]">LOCAL DISK CACHE (.alpaca-cache/)</span>
                <span className="text-[var(--t-muted)]">
                  {cacheSummary.entryCount} entries · {formatBytes(cacheSummary.totalSizeBytes)}
                </span>
              </div>
              {cacheSummary.entries.length === 0 ? (
                <div className="p-3 text-[10.5px] font-num text-[var(--t-dim)]">No cached Alpaca downloads yet.</div>
              ) : (
                <table className="term-table tabular-nums">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>TF</th>
                      <th>Range</th>
                      <th>Feed</th>
                      <th>Adj</th>
                      <th className="text-right">Bars</th>
                      <th className="text-right">CA</th>
                      <th className="text-right">Size</th>
                      <th className="text-right">Hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cacheSummary.entries.map((entry) => (
                      <tr key={entry.key}>
                        <td className="font-bold text-[var(--t-accent)]">{entry.symbol}</td>
                        <td>{entry.timeframe}</td>
                        <td>{entry.startDate} → {entry.endDate}</td>
                        <td className="uppercase text-[var(--t-cyan)]">{entry.feed}</td>
                        <td>{entry.adjustment}</td>
                        <td className="text-right">{entry.barCount.toLocaleString()}</td>
                        <td className="text-right">{entry.actionCount}</td>
                        <td className="text-right">{formatBytes(entry.sizeBytes)}</td>
                        <td className="text-right text-[var(--t-dim)]">{shortHash(entry.fileHash).slice(0, 8)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
};
