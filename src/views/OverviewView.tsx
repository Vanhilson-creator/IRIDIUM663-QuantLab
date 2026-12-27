import React, { useEffect, useMemo, useState } from 'react';
import { mergeById } from '../core/deskScope';
import { useWorkspace } from '../context/WorkspaceContext';
import { CandlestickChart, ChartSignalMarker } from '../components/CandlestickChart';
import {
  computeOverfittingStats,
  extractDailyReturnsFromEquity,
  fetchRealMarketDataset,
} from '../core/quantDiagnostics';
import { BacktestRunArtifacts, Bar, Timeframe } from '../types/quant';
import { OverviewWatchlistPanel, WatchRow } from './overview/OverviewWatchlistPanel';
import { OverviewRiskTicket } from './overview/OverviewRiskTicket';
import { OverviewEquityPanel } from './overview/OverviewEquityPanel';
import { OverviewLeaderboardPanel } from './overview/OverviewLeaderboardPanel';
import { OverviewBlotterPanel } from './overview/OverviewBlotterPanel';
import { ResizableSplit } from '../components/terminal';

function buildWatchRow(
  dsId: string,
  symbol: string,
  timeframe: string,
  sourceType: 'synthetic' | 'imported',
  qaScore: number,
  bars: Bar[]
): WatchRow {
  if (bars.length === 0) {
    return {
      datasetId: dsId,
      symbol,
      timeframe,
      sourceType,
      lastClose: 0,
      changePct: 0,
      realizedVolPct: 0,
      barCount: 0,
      qaScore,
      spark: [],
    };
  }
  const last = bars[bars.length - 1];
  const refIdx = Math.max(0, bars.length - Math.min(bars.length, timeframe === '1d' ? 2 : 26));
  const ref = bars[refIdx];
  const changePct = ref.close > 0 ? ((last.close - ref.close) / ref.close) * 100 : 0;

  const tail = bars.slice(-96);
  const logRets: number[] = [];
  for (let i = 1; i < tail.length; i++) {
    if (tail[i].close > 0 && tail[i - 1].close > 0) {
      logRets.push(Math.log(tail[i].close / tail[i - 1].close));
    }
  }
  const m = logRets.length > 0 ? logRets.reduce((a, b) => a + b, 0) / logRets.length : 0;
  const v =
    logRets.length > 1
      ? logRets.reduce((a, r) => a + (r - m) * (r - m), 0) / (logRets.length - 1)
      : 0;
  const bpy =
    timeframe === '1d' ? 252 : timeframe === '1h' ? 252 * 6.5 : timeframe === '15m' ? 252 * 26 : 252 * 78;
  const realizedVolPct = Math.sqrt(v * bpy) * 100;

  const stride = Math.max(1, Math.floor(tail.length / 28));
  const spark = tail.filter((_, idx) => idx % stride === 0 || idx === tail.length - 1).map((b) => b.close);

  return {
    datasetId: dsId,
    symbol,
    timeframe,
    sourceType,
    lastClose: last.close,
    changePct,
    realizedVolPct,
    barCount: bars.length,
    qaScore,
    spark,
  };
}

export const OverviewView: React.FC = () => {
  const {
    meta,
    activeDatasetId,
    setActiveDatasetId,
    addDataset,
    getBars,
    getArtifacts,
    setNavScreen,
    setSelectedRunId,
    goldenResults,
    runGoldenVerification,
    pushToast,
  } = useWorkspace();

  const [activeBars, setActiveBars] = useState<Bar[]>([]);
  const [watchRows, setWatchRows] = useState<WatchRow[]>([]);
  const [artifactsMap, setArtifactsMap] = useState<Record<string, BacktestRunArtifacts>>({});
  const [curveMode, setCurveMode] = useState<'return' | 'drawdown'>('return');
  const [overlayRunId, setOverlayRunId] = useState<string>('');
  const [blotterTab, setBlotterTab] = useState<'fetch' | 'lifecycle' | 'datasets'>('fetch');

  const [liveSym, setLiveSym] = useState('ES=F');
  const [liveTf, setLiveTf] = useState<Timeframe>('15m');
  const [liveRange, setLiveRange] = useState<'5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y'>('60d');
  const [fetching, setFetching] = useState(false);

  const activeDs = meta.datasets.find((d) => d.id === activeDatasetId) || meta.datasets[0];

  useEffect(() => {
    if (!activeDs) {
      setActiveBars([]);
      return;
    }
    let mounted = true;
    getBars(activeDs.id).then((bars) => {
      if (mounted) setActiveBars(bars);
    });
    return () => {
      mounted = false;
    };
  }, [activeDs, getBars]);

  useEffect(() => {
    let mounted = true;
    Promise.all(
      meta.datasets.map(async (ds) => {
        const bars = await getBars(ds.id);
        return buildWatchRow(
          ds.id,
          ds.symbol,
          ds.timeframe,
          ds.sourceType,
          ds.qualityReport.qualityScore,
          bars
        );
      })
    ).then((rows) => {
      if (mounted) setWatchRows(rows);
    });
    return () => {
      mounted = false;
    };
  }, [meta.datasets, getBars]);

  const recentRuns = useMemo(() => meta.runs.slice(0, 6), [meta.runs]);
  useEffect(() => {
    let mounted = true;
    Promise.all(
      recentRuns.map(async (r) => {
        const art = await getArtifacts(r.id);
        return [r.id, art] as const;
      })
    ).then((entries) => {
      if (!mounted) return;
      const next: Record<string, BacktestRunArtifacts> = {};
      for (const [id, art] of entries) {
        if (art) next[id] = art;
      }
      setArtifactsMap(next);
    });
    return () => {
      mounted = false;
    };
  }, [recentRuns, getArtifacts]);

  const matchingRuns = useMemo(
    () => meta.runs.filter((r) => r.datasetId === activeDs?.id),
    [meta.runs, activeDs?.id]
  );

  useEffect(() => {
    if (matchingRuns.length > 0 && !matchingRuns.some((r) => r.id === overlayRunId)) {
      setOverlayRunId(matchingRuns[0].id);
    } else if (matchingRuns.length === 0 && overlayRunId) {
      setOverlayRunId('');
    }
  }, [matchingRuns, overlayRunId]);

  const activeSignals: ChartSignalMarker[] = useMemo(() => {
    if (!overlayRunId || !artifactsMap[overlayRunId]) return [];
    return artifactsMap[overlayRunId].signals.map((s) => ({
      timeSec: s.timeSec,
      type: s.type,
      price: s.price,
      label: s.label,
    }));
  }, [overlayRunId, artifactsMap]);

  const { comparisonData, curveRuns } = useMemo(() => {
    const valid = recentRuns.filter((r) => artifactsMap[r.id]?.equityCurve?.length);
    const daySet = new Set<string>();
    const maps: Array<{ id: string; retMap: Map<string, number>; ddMap: Map<string, number> }> = [];
    for (const r of valid) {
      const art = artifactsMap[r.id];
      const base = r.config.initialCapital || 50_000;
      const retMap = new Map<string, number>();
      const ddMap = new Map<string, number>();
      for (const pt of art.equityCurve) {
        const d = pt.timestampUtc.slice(0, 10);
        daySet.add(d);
        retMap.set(d, Number((((pt.equity - base) / base) * 100).toFixed(2)));
        ddMap.set(d, Number((-pt.drawdownPct).toFixed(2)));
      }
      maps.push({ id: r.id, retMap, ddMap });
    }
    const days = Array.from(daySet).sort();
    const lastRet: Record<string, number> = {};
    const lastDd: Record<string, number> = {};
    for (const m of maps) {
      lastRet[m.id] = 0;
      lastDd[m.id] = 0;
    }
    const rows = days.map((d) => {
      const row: Record<string, string | number> = { day: d.slice(5) };
      for (const m of maps) {
        if (m.retMap.has(d)) lastRet[m.id] = m.retMap.get(d)!;
        if (m.ddMap.has(d)) lastDd[m.id] = m.ddMap.get(d)!;
        row[`ret_${m.id}`] = lastRet[m.id];
        row[`dd_${m.id}`] = lastDd[m.id];
      }
      return row;
    });
    return { comparisonData: rows, curveRuns: valid };
  }, [recentRuns, artifactsMap]);

  const bestRun = useMemo(() => {
    if (meta.runs.length === 0) return null;
    return [...meta.runs].sort((a, b) => b.metrics.netPnl - a.metrics.netPnl)[0];
  }, [meta.runs]);

  const bestRunDiag = useMemo(() => {
    if (!bestRun || !artifactsMap[bestRun.id]) return null;
    const rets = extractDailyReturnsFromEquity(artifactsMap[bestRun.id].equityCurve);
    const trials = Math.max(
      8,
      mergeById(meta.runs, meta.retiredTrials?.runs).length +
        mergeById(meta.experiments, meta.retiredTrials?.experiments).reduce((acc, e) => acc + e.variants.length, 0)
    );
    return computeOverfittingStats(rets, bestRun.metrics.sharpeRatio, trials);
  }, [bestRun, artifactsMap, meta.runs, meta.experiments, meta.retiredTrials]);

  const goldenPassed = goldenResults.filter((g) => g.passed).length;
  const reconciledRuns = meta.runs.filter((r) => r.metrics.reconciled).length;
  const maxAbsPnl = useMemo(() => [1, ...meta.runs.map((r) => Math.abs(r.metrics.netPnl))].reduce((a, b) => Math.max(a, b), -Infinity), [meta.runs]);
  const chartSlice = useMemo(() => activeBars.slice(-460), [activeBars]);

  const handleOpenRun = (runId: string) => {
    setSelectedRunId(runId);
    setNavScreen('analytics');
  };

  const handleFetchLive = async (e?: React.FormEvent, symOverride?: string, tfOverride?: Timeframe) => {
    if (e) e.preventDefault();
    const sym = (symOverride || liveSym).trim().toUpperCase();
    const tf = tfOverride || liveTf;
    if (!sym) return;
    setFetching(true);
    try {
      const { manifest, bars, exchangeName } = await fetchRealMarketDataset({
        symbol: sym,
        interval: tf,
        range: tf === '1d' ? '1y' : liveRange,
        instruments: meta.instruments,
        existingDatasets: meta.datasets,
      });
      await addDataset(manifest, bars);
      setActiveDatasetId(manifest.id);
      pushToast(`IMPORTED ${sym} (${bars.length} ${tf} bars · ${exchangeName})`, 'success');
    } catch (err) {
      pushToast(`HISTORICAL FETCH ERROR (${sym}): ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setFetching(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5 min-h-full p-1.5">
      {/* TOP WORKSPACE ROW: Resizable [Chart] | ([Watchlist] + [Risk]) */}
      <ResizableSplit
        storageKey="iridium663_split_overview_top"
        direction="horizontal"
        defaultRatio={0.66}
        minRatio={0.44}
        maxRatio={0.8}
        handleLabel="Resize chart and watchlist panels"
        first={
          <div className="bg-[var(--t-bg)] border border-[var(--t-border)] min-w-0 flex-1 flex flex-col">
            {activeDs ? (
              <CandlestickChart
                bars={chartSlice}
                symbol={activeDs.symbol}
                timeframe={activeDs.timeframe}
                timezone="UTC"
                sourceLabel={`${chartSlice.length}/${activeBars.length.toLocaleString()} BARS`}
                signals={activeSignals}
                height={365}
                defaultEma
                defaultVwap
                headerRight={
                  matchingRuns.length > 0 ? (
                    <select
                      value={overlayRunId}
                      onChange={(e) => setOverlayRunId(e.target.value)}
                      className="term-input py-0 px-1.5 text-[10px] h-[20px] max-w-[140px]"
                    >
                      <option value="">NO OVERLAY</option>
                      {matchingRuns.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.id}
                        </option>
                      ))}
                    </select>
                  ) : null
                }
              />
            ) : (
              <div className="h-[365px] flex flex-col items-center justify-center gap-2 p-6 text-center">
                <div className="text-[12px] font-bold text-[var(--t-accent)] uppercase tracking-wider">
                  No Market Dataset Loaded
                </div>
                <div className="text-[11px] text-[var(--t-muted)] max-w-md">
                  Import historical bars (Databento, Dukascopy, Yahoo, or CSV) in Market Data to inspect price action and run backtests.
                </div>
                <button
                  type="button"
                  onClick={() => setNavScreen('data')}
                  className="term-btn-primary mt-1"
                >
                  Open Market Data (F2)
                </button>
              </div>
            )}
          </div>
        }
        second={
          <div className="flex flex-col gap-1.5 min-w-0 flex-1">
            <OverviewWatchlistPanel
              rows={watchRows}
              activeDatasetId={activeDs?.id}
              onSelectDataset={setActiveDatasetId}
              onOpenData={() => setNavScreen('data')}
            />
            <OverviewRiskTicket
              bestRun={bestRun}
              bestRunDiag={bestRunDiag}
              goldenPassed={goldenPassed}
              goldenTotal={goldenResults.length}
              reconciledRuns={reconciledRuns}
              totalRuns={meta.runs.length}
              onReverify={() => runGoldenVerification()}
              onOpenAnalytics={handleOpenRun}
            />
          </div>
        }
      />

      {/* BOTTOM LAUNCHPAD ROW: [EQ] 42% + [RANK] 33% + [BLOT] 25% */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-1.5 flex-1">
        <OverviewEquityPanel
          curveMode={curveMode}
          setCurveMode={setCurveMode}
          curveRuns={curveRuns}
          comparisonData={comparisonData}
          onOpenRun={handleOpenRun}
        />
        <OverviewLeaderboardPanel
          runs={meta.runs}
          maxAbsPnl={maxAbsPnl}
          onOpenBacktests={() => setNavScreen('backtests')}
          onOpenRun={handleOpenRun}
        />
        <OverviewBlotterPanel
          blotterTab={blotterTab}
          setBlotterTab={setBlotterTab}
          liveSym={liveSym}
          setLiveSym={setLiveSym}
          liveTf={liveTf}
          setLiveTf={setLiveTf}
          liveRange={liveRange}
          setLiveRange={setLiveRange}
          fetching={fetching}
          onFetchLive={(e, sym, tf) => void handleFetchLive(e, sym, tf)}
          strategies={meta.strategies}
          datasets={meta.datasets}
          onOpenStrategies={() => setNavScreen('strategies')}
          onSelectDataset={setActiveDatasetId}
        />
      </div>
    </div>
  );
};
