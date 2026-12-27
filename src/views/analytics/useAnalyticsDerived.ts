import { useMemo } from 'react';
import { ChartSignalMarker } from '../../components/CandlestickChart';
import { buildBreakdowns, buildTradePnlHistogram } from '../../core/analyticsEngine';
import {
  computeBlockBootstrap,
  computeOverfittingStats,
  computeRegimeAttribution,
  computeRollingEdge,
  computeSessionHeatmap,
  computeSlippageSweep,
  computeStopFrontier,
  extractDailyReturnsFromEquity,
} from '../../core/quantDiagnostics';
import { runStressMatrix } from '../../core/stressEngine';
import { computeTradeAttribution, PropDrawdownMode, runPropFirmSimulation } from '../../core/propSimEngine';
import { buildPnlCalendar, computeTagExpectancy, TradeJournalMap } from '../../core/pnlCalendar';
import { runPositionSizingSweep } from '../../core/sizingSweep';
import {
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar as OhlcBar,
  Instrument,
  Trade,
} from '../../types/quant';
import { fmtPx } from './analyticsShared';

export interface UseAnalyticsDerivedParams {
  run: BacktestRunSummary | undefined;
  compareRun: BacktestRunSummary | undefined;
  runInst: Instrument | undefined;
  artifacts: BacktestRunArtifacts | null;
  compareArtifacts: BacktestRunArtifacts | null;
  datasetBars: OhlcBar[];
  replayTrade: Trade | null;
  isCfd: boolean;
  unitPointValue: number;
  targetRiskPct: number;
  stopRiskDollars: number;
  sizingMaxDdPct: number;
  mapWindowBars: number;
  journal: TradeJournalMap;
  propAccount: number;
  propTarget: number;
  propMaxDd: number;
  propDailyLoss: number;
  propDdMode: PropDrawdownMode;
  propMaxDays: number;
  propPaths: number;
  experimentTrialsCount: number;
}

export function useAnalyticsDerived(p: UseAnalyticsDerivedParams) {
  const {
    run,
    compareRun,
    runInst,
    artifacts,
    compareArtifacts,
    datasetBars,
    replayTrade,
    isCfd,
    unitPointValue,
    targetRiskPct,
    stopRiskDollars,
    sizingMaxDdPct,
    mapWindowBars,
    journal,
    propAccount,
    propTarget,
    propMaxDd,
    propDailyLoss,
    propDdMode,
    propMaxDays,
    propPaths,
    experimentTrialsCount,
  } = p;

  const totalSwap = useMemo(
    () => (artifacts?.trades || []).reduce((acc, t) => acc + (t.swap ?? 0), 0),
    [artifacts]
  );
  const breakdowns = useMemo(
    () => (artifacts ? buildBreakdowns(artifacts.trades) : null),
    [artifacts]
  );
  const pnlHistogram = useMemo(
    () => (artifacts ? buildTradePnlHistogram(artifacts.trades, 12) : []),
    [artifacts]
  );

  const eqChartData = useMemo(() => {
    const ec = artifacts?.equityCurve || [];
    const stride = Math.max(1, Math.floor(ec.length / 240));
    return ec
      .filter((_, idx) => idx % stride === 0 || idx === ec.length - 1)
      .map((pt) => ({
        label: pt.timestampUtc.slice(5, 10),
        equity: pt.equity,
        benchmark: pt.benchmarkEquity,
        drawdownPct: -pt.drawdownPct,
      }));
  }, [artifacts]);

  const compareSeries = useMemo(() => {
    if (!artifacts || !compareArtifacts || !run || !compareRun) return [];
    const baseA = run.config.initialCapital;
    const baseB = compareRun.config.initialCapital;
    const mapB = new Map<string, number>();
    for (const pt of compareArtifacts.equityCurve) {
      mapB.set(pt.timestampUtc.slice(0, 10), ((pt.equity - baseB) / baseB) * 100);
    }
    const dayMapA = new Map<string, number>();
    for (const pt of artifacts.equityCurve) {
      dayMapA.set(pt.timestampUtc.slice(0, 10), ((pt.equity - baseA) / baseA) * 100);
    }
    const days = Array.from(new Set([...dayMapA.keys(), ...mapB.keys()])).sort();
    let lastA = 0;
    let lastB = 0;
    return days.map((d) => {
      if (dayMapA.has(d)) lastA = dayMapA.get(d)!;
      if (mapB.has(d)) lastB = mapB.get(d)!;
      return { day: d.slice(5), runA: Number(lastA.toFixed(2)), runB: Number(lastB.toFixed(2)) };
    });
  }, [artifacts, compareArtifacts, run, compareRun]);

  const institutionalDiag = useMemo(() => {
    if (!run || !artifacts) return null;
    const dailyRets = extractDailyReturnsFromEquity(artifacts.equityCurve);
    const totalTrials = Math.max(8, experimentTrialsCount);
    return {
      overfit: computeOverfittingStats(dailyRets, run.metrics.sharpeRatio, totalTrials),
      blockBoot: computeBlockBootstrap(artifacts.trades, run.config.initialCapital, 4, 350, 663),
      frontier: computeStopFrontier(artifacts.trades),
      regimes: computeRegimeAttribution(artifacts.trades, datasetBars),
    };
  }, [run, artifacts, datasetBars, experimentTrialsCount]);

  const replayWindow = useMemo<{ bars: OhlcBar[]; markers: ChartSignalMarker[] } | null>(() => {
    if (!replayTrade || datasetBars.length === 0) return null;
    const entrySec = Math.floor(new Date(replayTrade.entryTimeUtc).getTime() / 1000);
    const exitSec = Math.floor(new Date(replayTrade.exitTimeUtc).getTime() / 1000);
    let eIdx = 0;
    let xIdx = datasetBars.length - 1;
    let bestE = Infinity;
    let bestX = Infinity;
    for (let i = 0; i < datasetBars.length; i++) {
      const de = Math.abs(datasetBars[i].timeSec - entrySec);
      const dx = Math.abs(datasetBars[i].timeSec - exitSec);
      if (de < bestE) {
        bestE = de;
        eIdx = i;
      }
      if (dx < bestX) {
        bestX = dx;
        xIdx = i;
      }
    }
    const start = Math.max(0, Math.min(eIdx, xIdx) - 24);
    const end = Math.min(datasetBars.length, Math.max(eIdx, xIdx) + 18);
    const slice = datasetBars.slice(start, end);
    return {
      bars: slice,
      markers: [
        {
          timeSec: datasetBars[eIdx].timeSec,
          type: replayTrade.side === 'long' ? 'long_entry' : 'short_entry',
          price: replayTrade.entryPrice,
          label: `IN ${fmtPx(replayTrade.entryPrice)}`,
        },
        {
          timeSec: datasetBars[xIdx].timeSec,
          type: 'exit',
          price: replayTrade.exitPrice,
          label: `OUT ${replayTrade.netPnl >= 0 ? '+' : ''}${replayTrade.netPnl.toFixed(0)}`,
        },
      ],
    };
  }, [replayTrade, datasetBars]);

  const stressRows = useMemo(
    () => (run ? runStressMatrix(run, artifacts, unitPointValue) : []),
    [run, artifacts, unitPointValue]
  );

  const slippageSweep = useMemo(
    () =>
      run && artifacts
        ? computeSlippageSweep(artifacts.trades, unitPointValue, run.config.initialCapital)
        : { rows: [], breakEvenExtraTicks: 0 },
    [run, artifacts, unitPointValue]
  );

  const rollingEdge = useMemo(
    () => (artifacts ? computeRollingEdge(artifacts.trades, 20) : { windowSize: 0, series: [] }),
    [artifacts]
  );

  const sessionHeatmap = useMemo(
    () => (artifacts ? computeSessionHeatmap(artifacts.trades) : null),
    [artifacts]
  );

  const tradeAttribution = useMemo(
    () => (artifacts ? computeTradeAttribution(artifacts.trades) : null),
    [artifacts]
  );

  const propResult = useMemo(
    () =>
      artifacts
        ? runPropFirmSimulation(artifacts.trades, {
            accountSize: propAccount,
            profitTarget: propTarget,
            maxDrawdown: propMaxDd,
            dailyLossLimit: propDailyLoss,
            drawdownMode: propDdMode,
            maxTradingDays: propMaxDays,
            paths: propPaths,
            seed: 6631,
          })
        : null,
    [artifacts, propAccount, propTarget, propMaxDd, propDailyLoss, propDdMode, propMaxDays, propPaths]
  );

  const pnlCalendar = useMemo(
    () => (artifacts ? buildPnlCalendar(artifacts.trades) : null),
    [artifacts]
  );

  const tagExpectancy = useMemo(
    () => (run && artifacts ? computeTagExpectancy(run.id, artifacts.trades, journal) : []),
    [run, artifacts, journal]
  );

  const sizingSweep = useMemo(
    () =>
      run && artifacts
        ? runPositionSizingSweep(artifacts.trades, run.config.initialCapital, sizingMaxDdPct)
        : null,
    [run, artifacts, sizingMaxDdPct]
  );

  const sizingStats = useMemo(() => {
    if (!run) {
      return {
        fullKellyPct: 0,
        halfKellyPct: 0,
        slippageBreakEvenTicks: 0,
        fixedFractionalContracts: 0,
        riskBudgetDollars: 0,
        ruinApproxPct: null as number | null,
      };
    }
    const m = run.metrics;
    const pWin = m.winRatePct / 100;
    const q = 1 - pWin;
    const b = m.payoffRatio !== null && Number.isFinite(m.payoffRatio) ? m.payoffRatio : 0;
    const fullKellyPct = b > 0 ? (pWin - q / b) * 100 : 0;
    const halfKellyPct = Math.max(0, fullKellyPct * 0.5);
    const totalContractsTraded = (artifacts?.trades || []).reduce((acc, t) => acc + t.quantity * 2, 0);
    const slippageBreakEvenTicks =
      totalContractsTraded > 0 && m.netPnl > 0 ? m.netPnl / (totalContractsTraded * unitPointValue) : 0;
    const riskBudgetDollars = run.config.initialCapital * (Math.max(0.1, targetRiskPct) / 100);
    const rawUnits = stopRiskDollars > 0 ? riskBudgetDollars / stopRiskDollars : 0;
    let fixedFractionalContracts = Math.max(0, Math.floor(rawUnits));
    if (isCfd && rawUnits > 0) {
      const step = runInst?.volumeStep ?? 0.01;
      const minVol = runInst?.volumeMin ?? 0.01;
      const stepped = Math.floor(rawUnits / step) * step;
      fixedFractionalContracts = stepped >= minVol ? Number(stepped.toFixed(4)) : 0;
    }
    const edge =
      m.expectancy > 0 && m.avgLoss !== 0 ? Math.min(0.95, Math.max(0, m.expectancy / Math.abs(m.avgLoss))) : 0;
    const unitsToRuin = riskBudgetDollars > 0 ? Math.max(1, (run.config.initialCapital * 0.2) / riskBudgetDollars) : 10;
    const ruinApproxPct =
      m.tradeCount < 10
        ? null
        : m.expectancy <= 0
        ? 100
        : Math.min(100, Math.pow((1 - edge) / (1 + edge), unitsToRuin) * 100);
    return {
      fullKellyPct,
      halfKellyPct,
      slippageBreakEvenTicks,
      fixedFractionalContracts,
      riskBudgetDollars,
      ruinApproxPct,
    };
  }, [run, artifacts, runInst, isCfd, unitPointValue, targetRiskPct, stopRiskDollars]);

  const fullChartOverlay = useMemo<{ bars: OhlcBar[]; markers: ChartSignalMarker[] }>(() => {
    if (datasetBars.length === 0 || !artifacts) return { bars: [], markers: [] };
    const slice = datasetBars.slice(Math.max(0, datasetBars.length - mapWindowBars));
    if (slice.length === 0) return { bars: [], markers: [] };
    const minSec = slice[0].timeSec;
    const maxSec = slice[slice.length - 1].timeSec;
    const markers: ChartSignalMarker[] = [];
    for (const t of artifacts.trades) {
      const eSec = Math.floor(new Date(t.entryTimeUtc).getTime() / 1000);
      const xSec = Math.floor(new Date(t.exitTimeUtc).getTime() / 1000);
      const snap = (target: number) => {
        let best = slice[0].timeSec;
        let bestDiff = Infinity;
        for (const b of slice) {
          const d = Math.abs(b.timeSec - target);
          if (d < bestDiff) {
            bestDiff = d;
            best = b.timeSec;
          }
        }
        return best;
      };
      if (eSec >= minSec && eSec <= maxSec) {
        markers.push({
          timeSec: snap(eSec),
          type: t.side === 'long' ? 'long_entry' : 'short_entry',
          price: t.entryPrice,
          label: `${t.side === 'long' ? 'L' : 'S'} ${t.entryPrice.toFixed(1)}`,
        });
      }
      if (xSec >= minSec && xSec <= maxSec) {
        markers.push({
          timeSec: snap(xSec),
          type: 'exit',
          price: t.exitPrice,
          label: `${t.netPnl >= 0 ? '+' : ''}${Math.round(t.netPnl)}`,
        });
      }
    }
    return { bars: slice, markers };
  }, [datasetBars, artifacts, mapWindowBars]);

  return {
    totalSwap,
    breakdowns,
    pnlHistogram,
    eqChartData,
    compareSeries,
    institutionalDiag,
    replayWindow,
    stressRows,
    slippageSweep,
    rollingEdge,
    sessionHeatmap,
    tradeAttribution,
    propResult,
    pnlCalendar,
    tagExpectancy,
    sizingSweep,
    sizingStats,
    fullChartOverlay,
  };
}
