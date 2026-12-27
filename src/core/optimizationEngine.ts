import {
  BacktestConfig,
  Bar,
  DatasetManifest,
  Experiment,
  Instrument,
  MonteCarloResult,
  OptimizationVariant,
  Strategy,
  StrategyVersion,
  Trade,
  WalkForwardWindow,
} from '../types/quant';
import { runBacktest } from './backtestEngine';
import { filterBarsExcludingHoldout, type HoldoutLockState } from './analytics/holdoutLock';
import { createRng, makeId, percentile } from './math';

export interface OptimizationRequest {
  name: string;
  hypothesis: string;
  strategy: Strategy;
  version: StrategyVersion;
  dataset: DatasetManifest;
  instrument: Instrument;
  bars: Bar[];
  baseConfig: BacktestConfig;
  mode: 'grid' | 'random' | 'walk_forward';
  objective: 'composite' | 'sharpe' | 'net_pnl' | 'calmar';
  trainPct: number;
  valPct: number;
  paramRanges: Array<{
    key: string;
    min: number;
    max: number;
    step: number;
  }>;
  maxRandomSamples?: number;
  wfWindows?: number;
  seed: number;
  /** Sealed holdout lock enforced across IS, VAL, OOS, walk-forward, and Monte Carlo. */
  holdoutLock?: HoldoutLockState | null;
}

function scoreVariant(
  objective: OptimizationRequest['objective'],
  netPnl: number,
  sharpe: number | null,
  maxDdPct: number,
  tradeCount: number
): number {
  if (tradeCount === 0) return -9999;
  const calmar = maxDdPct > 0.05 ? netPnl / (maxDdPct * 100) : netPnl > 0 ? 5 : -5;
  const s = sharpe ?? 0;
  switch (objective) {
    case 'net_pnl':
      return netPnl;
    case 'sharpe':
      return s;
    case 'calmar':
      return calmar;
    case 'composite':
    default: {
      // Multi-objective: reward risk-adjusted return & sample size, penalize drawdown
      const samplePenalty = tradeCount < 15 ? 0.5 : tradeCount < 30 ? 0.8 : 1.0;
      return (s * 0.55 + Math.max(-3, Math.min(5, calmar * 0.3)) + (netPnl > 0 ? 0.4 : -0.4)) * samplePenalty;
    }
  }
}

function generateParamValues(min: number, max: number, step: number): number[] {
  const vals: number[] = [];
  if (step <= 0 || max < min) return [min];
  let cur = min;
  let guard = 0;
  while (cur <= max + 1e-9 && guard < 12) {
    vals.push(Number(cur.toFixed(4)));
    cur += step;
    guard++;
  }
  return vals;
}

function cartesianProduct(ranges: Array<{ key: string; values: number[] }>): Array<Record<string, number>> {
  let acc: Array<Record<string, number>> = [{}];
  for (const r of ranges) {
    const next: Array<Record<string, number>> = [];
    for (const combo of acc) {
      for (const v of r.values) {
        next.push({ ...combo, [r.key]: v });
      }
    }
    acc = next;
    if (acc.length > 144) break; // Hardware-conscious bound (Blueprint §8.3)
  }
  return acc.slice(0, 81);
}

export function runMonteCarloResampling(
  trades: Trade[],
  initialCapital: number,
  iterations = 300,
  seed = 663,
  ruinThresholdPct = 20
): MonteCarloResult {
  const rng = createRng(seed);
  const tradePnls = trades.map((t) => t.netPnl);
  const steps = tradePnls.length;
  const fanBuckets = 25;
  const sampleIndices = Array.from({ length: Math.min(steps + 1, fanBuckets) }, (_, idx) =>
    Math.round((idx / Math.max(1, Math.min(steps + 1, fanBuckets) - 1)) * steps)
  );

  const equityAtSamplePoint: number[][] = sampleIndices.map(() => []);
  const finalEquities: number[] = [];
  const maxDrawdownsPct: number[] = [];
  let ruinCount = 0;

  if (steps === 0) {
    return {
      iterations,
      seed,
      ruinThresholdPct,
      ruinProbabilityPct: 0,
      medianFinalEquity: initialCapital,
      p5FinalEquity: initialCapital,
      p95FinalEquity: initialCapital,
      medianMaxDrawdownPct: 0,
      p95MaxDrawdownPct: 0,
      worstMaxDrawdownPct: 0,
      fanSeries: [{ step: 0, p5: initialCapital, p25: initialCapital, p50: initialCapital, p75: initialCapital, p95: initialCapital }],
      drawdownHistogram: [],
      assumptions: ['Zero closed trades supplied for resampling.'],
    };
  }

  for (let it = 0; it < iterations; it++) {
    let eq = initialCapital;
    let peak = initialCapital;
    let maxDdPct = 0;
    let ruined = false;
    let samplePtr = 0;

    if (sampleIndices[samplePtr] === 0) {
      equityAtSamplePoint[samplePtr].push(eq);
      samplePtr++;
    }

    for (let s = 1; s <= steps; s++) {
      // Bootstrap resampling with replacement preserves marginal trade distribution
      const pick = Math.floor(rng() * steps);
      eq += tradePnls[pick];
      if (eq > peak) peak = eq;
      const ddPct = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
      if (eq <= initialCapital * (1 - ruinThresholdPct / 100)) ruined = true;

      while (samplePtr < sampleIndices.length && sampleIndices[samplePtr] === s) {
        equityAtSamplePoint[samplePtr].push(eq);
        samplePtr++;
      }
    }

    finalEquities.push(eq);
    maxDrawdownsPct.push(maxDdPct);
    if (ruined) ruinCount++;
  }

  const fanSeries = sampleIndices.map((step, idx) => {
    const arr = equityAtSamplePoint[idx];
    return {
      step,
      p5: Number(percentile(arr, 5).toFixed(2)),
      p25: Number(percentile(arr, 25).toFixed(2)),
      p50: Number(percentile(arr, 50).toFixed(2)),
      p75: Number(percentile(arr, 75).toFixed(2)),
      p95: Number(percentile(arr, 95).toFixed(2)),
    };
  });

  // Drawdown histogram
  const ddMax = [1, ...maxDrawdownsPct].reduce((a, b) => Math.max(a, b), -Infinity);
  const ddBins = 10;
  const binW = ddMax / ddBins;
  const counts = Array(ddBins).fill(0);
  for (const d of maxDrawdownsPct) {
    const idx = Math.min(ddBins - 1, Math.floor(d / binW));
    counts[idx]++;
  }
  const drawdownHistogram = counts.map((count, i) => ({
    bucket: `${(i * binW).toFixed(1)}–${((i + 1) * binW).toFixed(1)}%`,
    count,
  }));

  return {
    iterations,
    seed,
    ruinThresholdPct,
    ruinProbabilityPct: Number(((ruinCount / iterations) * 100).toFixed(2)),
    medianFinalEquity: Number(percentile(finalEquities, 50).toFixed(2)),
    p5FinalEquity: Number(percentile(finalEquities, 5).toFixed(2)),
    p95FinalEquity: Number(percentile(finalEquities, 95).toFixed(2)),
    medianMaxDrawdownPct: Number(percentile(maxDrawdownsPct, 50).toFixed(2)),
    p95MaxDrawdownPct: Number(percentile(maxDrawdownsPct, 95).toFixed(2)),
    worstMaxDrawdownPct: Number([...maxDrawdownsPct].reduce((a, b) => Math.max(a, b), -Infinity).toFixed(2)),
    fanSeries,
    drawdownHistogram,
    assumptions: [
      `Bootstrap resampling with replacement across ${steps} observed net trade P&Ls (${iterations} paths, seed=${seed}).`,
      'Assumes i.i.d. trade sequence — does NOT preserve volatility clustering or serial autocorrelation.',
      `Ruin defined as equity touching ≤ ${100 - ruinThresholdPct}% of initial capital ($${(initialCapital * (1 - ruinThresholdPct / 100)).toFixed(0)}).`,
    ],
  };
}

export function runOptimizationExperiment(req: OptimizationRequest): Experiment {
  const {
    strategy,
    version,
    dataset,
    instrument,
    bars: rawBars,
    baseConfig,
    mode,
    objective,
    trainPct,
    valPct,
    paramRanges,
    seed,
    holdoutLock,
  } = req;

  // Always enforce sealed holdout inside the optimization engine (IS, VAL, OOS, WF, and MC)
  const bars = holdoutLock?.sealed ? filterBarsExcludingHoldout(rawBars, holdoutLock) : rawBars;
  const holdoutExcludedBars = rawBars.length - bars.length;

  const testPct = Math.max(0, 100 - trainPct - valPct);
  const n = bars.length;
  const isEnd = Math.floor((n * trainPct) / 100);
  const valEnd = Math.floor((n * (trainPct + valPct)) / 100);

  const isBars = bars.slice(0, Math.max(30, isEnd));
  const valBars = bars.slice(Math.max(30, isEnd), Math.max(isEnd + 20, valEnd));
  const oosBars = bars.slice(Math.max(isEnd + 20, valEnd));
  const isDateStartUtc = isBars[0]?.timestampUtc;
  const isDateEndUtc = isBars[isBars.length - 1]?.timestampUtc;

  // Build candidate parameter sets
  const expanded = paramRanges.map((r) => ({
    key: r.key,
    values: generateParamValues(r.min, r.max, r.step),
  }));

  let candidates: Array<Record<string, number>> = [];
  if (mode === 'random') {
    const rng = createRng(seed);
    const count = Math.min(40, req.maxRandomSamples ?? 24);
    for (let i = 0; i < count; i++) {
      const combo: Record<string, number> = {};
      for (const r of expanded) {
        combo[r.key] = r.values[Math.floor(rng() * r.values.length)];
      }
      candidates.push(combo);
    }
  } else {
    candidates = cartesianProduct(expanded);
  }

  if (candidates.length === 0) {
    candidates = [{}];
  }

  const variants: OptimizationVariant[] = [];
  let bestIsParams: Record<string, number | boolean | string> = { ...baseConfig.params };
  let bestIsScore = -Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const params = { ...baseConfig.params, ...candidates[i] };
    const isRes = runBacktest({
      strategy,
      version,
      dataset,
      instrument,
      bars: isBars,
      config: { ...baseConfig, params, startDateUtc: '', endDateUtc: '' },
      splitTag: 'IS',
    });
    const score = scoreVariant(
      objective,
      isRes.summary.metrics.netPnl,
      isRes.summary.metrics.sharpeRatio,
      isRes.summary.metrics.maxDrawdownPct,
      isRes.summary.metrics.tradeCount
    );
    variants.push({
      id: `V-${i + 1}-IS`,
      params: candidates[i],
      splitLabel: 'IS',
      netPnl: isRes.summary.metrics.netPnl,
      sharpeRatio: isRes.summary.metrics.sharpeRatio,
      maxDrawdownPct: isRes.summary.metrics.maxDrawdownPct,
      profitFactor: isRes.summary.metrics.profitFactor,
      tradeCount: isRes.summary.metrics.tradeCount,
      winRatePct: isRes.summary.metrics.winRatePct,
      compositeScore: Number(score.toFixed(3)),
      dailySharpe: isRes.summary.metrics.dailyReturnStats?.perPeriodSharpe ?? null,
      dailySharpeAnnualized: isRes.summary.metrics.dailyReturnStats?.annualizedSharpe ?? null,
      dailyReturnPeriodsT: isRes.summary.metrics.dailyReturnStats?.periodsT ?? 0,
      dailySkewness: isRes.summary.metrics.dailyReturnStats?.skewness ?? null,
      dailyKurtosis: isRes.summary.metrics.dailyReturnStats?.kurtosis ?? null,
    });
    if (score > bestIsScore) {
      bestIsScore = score;
      bestIsParams = params;
    }
  }

  // Evaluate selected top IS candidate chronologically on Validation & Out-of-Sample slices
  if (valBars.length >= 25) {
    const valRes = runBacktest({
      strategy,
      version,
      dataset,
      instrument,
      bars: valBars,
      config: { ...baseConfig, params: bestIsParams, startDateUtc: '', endDateUtc: '' },
      splitTag: 'VAL',
    });
    variants.push({
      id: 'TOP-VAL',
      params: bestIsParams,
      splitLabel: 'VAL',
      netPnl: valRes.summary.metrics.netPnl,
      sharpeRatio: valRes.summary.metrics.sharpeRatio,
      maxDrawdownPct: valRes.summary.metrics.maxDrawdownPct,
      profitFactor: valRes.summary.metrics.profitFactor,
      tradeCount: valRes.summary.metrics.tradeCount,
      winRatePct: valRes.summary.metrics.winRatePct,
      compositeScore: Number(
        scoreVariant(
          objective,
          valRes.summary.metrics.netPnl,
          valRes.summary.metrics.sharpeRatio,
          valRes.summary.metrics.maxDrawdownPct,
          valRes.summary.metrics.tradeCount
        ).toFixed(3)
      ),
      dailySharpe: valRes.summary.metrics.dailyReturnStats?.perPeriodSharpe ?? null,
      dailySharpeAnnualized: valRes.summary.metrics.dailyReturnStats?.annualizedSharpe ?? null,
      dailyReturnPeriodsT: valRes.summary.metrics.dailyReturnStats?.periodsT ?? 0,
      dailySkewness: valRes.summary.metrics.dailyReturnStats?.skewness ?? null,
      dailyKurtosis: valRes.summary.metrics.dailyReturnStats?.kurtosis ?? null,
    });
  }

  let bestOosTrades: Trade[] = [];
  if (oosBars.length >= 25) {
    const oosRes = runBacktest({
      strategy,
      version,
      dataset,
      instrument,
      bars: oosBars,
      config: { ...baseConfig, params: bestIsParams, startDateUtc: '', endDateUtc: '' },
      splitTag: 'OOS',
    });
    bestOosTrades = oosRes.artifacts.trades;
    variants.push({
      id: 'TOP-OOS',
      params: bestIsParams,
      splitLabel: 'OOS',
      netPnl: oosRes.summary.metrics.netPnl,
      sharpeRatio: oosRes.summary.metrics.sharpeRatio,
      maxDrawdownPct: oosRes.summary.metrics.maxDrawdownPct,
      profitFactor: oosRes.summary.metrics.profitFactor,
      tradeCount: oosRes.summary.metrics.tradeCount,
      winRatePct: oosRes.summary.metrics.winRatePct,
      compositeScore: Number(
        scoreVariant(
          objective,
          oosRes.summary.metrics.netPnl,
          oosRes.summary.metrics.sharpeRatio,
          oosRes.summary.metrics.maxDrawdownPct,
          oosRes.summary.metrics.tradeCount
        ).toFixed(3)
      ),
      dailySharpe: oosRes.summary.metrics.dailyReturnStats?.perPeriodSharpe ?? null,
      dailySharpeAnnualized: oosRes.summary.metrics.dailyReturnStats?.annualizedSharpe ?? null,
      dailyReturnPeriodsT: oosRes.summary.metrics.dailyReturnStats?.periodsT ?? 0,
      dailySkewness: oosRes.summary.metrics.dailyReturnStats?.skewness ?? null,
      dailyKurtosis: oosRes.summary.metrics.dailyReturnStats?.kurtosis ?? null,
    });
  }

  // Build 2D stability heatmap if >= 2 parameter axes
  let heatmapAxes: Experiment['heatmapAxes'];
  if (expanded.length >= 2) {
    const xAxis = expanded[0];
    const yAxis = expanded[1];
    const cells: NonNullable<Experiment['heatmapAxes']>['cells'] = [];
    for (const yv of yAxis.values) {
      for (const xv of xAxis.values) {
        const match = variants.find(
          (v) =>
            v.splitLabel === 'IS' &&
            Number(v.params[xAxis.key]) === xv &&
            Number(v.params[yAxis.key]) === yv
        );
        cells.push({
          x: xv,
          y: yv,
          value: match ? match.sharpeRatio ?? match.netPnl / 1000 : null,
          tradeCount: match ? match.tradeCount : 0,
        });
      }
    }
    heatmapAxes = {
      xParam: xAxis.key,
      yParam: yAxis.key,
      xValues: xAxis.values,
      yValues: yAxis.values,
      metric: 'sharpe',
      cells,
    };
  }

  // Walk-forward analysis if requested (or when mode === 'walk_forward')
  let walkForwardWindows: WalkForwardWindow[] | undefined;
  let stitchedOosEquity: Array<{ timestampUtc: string; equity: number }> | undefined;
  if (mode === 'walk_forward' || bars.length >= 240) {
    const numWin = Math.max(2, Math.min(5, req.wfWindows ?? 3));
    const windowSize = Math.floor(bars.length / (numWin + 1));
    walkForwardWindows = [];
    stitchedOosEquity = [];
    let runningEq = baseConfig.initialCapital;
    const wfCandidates = candidates.slice(0, 12);

    for (let w = 0; w < numWin; w++) {
      const isStartIdx = w * windowSize;
      const isEndIdx = isStartIdx + windowSize;
      const oosStartIdx = isEndIdx;
      const oosEndIdx = Math.min(bars.length, oosStartIdx + windowSize);
      const wIsBars = bars.slice(isStartIdx, isEndIdx);
      const wOosBars = bars.slice(oosStartIdx, oosEndIdx);
      if (wIsBars.length < 30 || wOosBars.length < 20) continue;

      let bestWScore = -Infinity;
      let bestWParams: Record<string, number | boolean | string> = { ...baseConfig.params };
      let bestWIsPnl = 0;
      let bestWIsSharpe: number | null = null;

      for (const c of wfCandidates) {
        const p = { ...baseConfig.params, ...c };
        const res = runBacktest({
          strategy,
          version,
          dataset,
          instrument,
          bars: wIsBars,
          config: { ...baseConfig, params: p, startDateUtc: '', endDateUtc: '' },
        });
        const sc = scoreVariant(
          objective,
          res.summary.metrics.netPnl,
          res.summary.metrics.sharpeRatio,
          res.summary.metrics.maxDrawdownPct,
          res.summary.metrics.tradeCount
        );
        if (sc > bestWScore) {
          bestWScore = sc;
          bestWParams = p;
          bestWIsPnl = res.summary.metrics.netPnl;
          bestWIsSharpe = res.summary.metrics.sharpeRatio;
        }
      }

      const oosRes = runBacktest({
        strategy,
        version,
        dataset,
        instrument,
        bars: wOosBars,
        config: { ...baseConfig, params: bestWParams, startDateUtc: '', endDateUtc: '' },
      });
      const baseStartEq = runningEq;
      for (const pt of oosRes.artifacts.equityCurve) {
        stitchedOosEquity.push({
          timestampUtc: pt.timestampUtc,
          equity: Number((baseStartEq + (pt.equity - baseConfig.initialCapital)).toFixed(2)),
        });
      }
      runningEq = baseStartEq + oosRes.summary.metrics.netPnl;
      const eff =
        Math.abs(bestWIsPnl) > 1 ? oosRes.summary.metrics.netPnl / bestWIsPnl : null;

      walkForwardWindows.push({
        windowIndex: w + 1,
        isStartUtc: wIsBars[0].timestampUtc,
        isEndUtc: wIsBars[wIsBars.length - 1].timestampUtc,
        oosStartUtc: wOosBars[0].timestampUtc,
        oosEndUtc: wOosBars[wOosBars.length - 1].timestampUtc,
        bestParams: bestWParams,
        isNetPnl: bestWIsPnl,
        isSharpe: bestWIsSharpe,
        oosNetPnl: oosRes.summary.metrics.netPnl,
        oosSharpe: oosRes.summary.metrics.sharpeRatio,
        oosTradeCount: oosRes.summary.metrics.tradeCount,
        efficiencyRatio: eff !== null ? Number(eff.toFixed(2)) : null,
      });
    }
  }

  // Monte Carlo resampling from full run of best IS params (or OOS if enough trades)
  const fullBest = runBacktest({
    strategy,
    version,
    dataset,
    instrument,
    bars,
    config: { ...baseConfig, params: bestIsParams, startDateUtc: '', endDateUtc: '' },
  });
  const mcSourceTrades = bestOosTrades.length >= 10 ? bestOosTrades : fullBest.artifacts.trades;
  const monteCarlo = runMonteCarloResampling(mcSourceTrades, baseConfig.initialCapital, 300, seed, 20);

  return {
    id: makeId('EXP'),
    name: req.name || `${strategy.name} · ${mode.toUpperCase()} Study`,
    hypothesis: req.hypothesis || 'Evaluate parameter stability across chronological IS/VAL/OOS windows.',
    strategyId: strategy.id,
    strategyVersionId: version.id,
    datasetId: dataset.id,
    mode,
    objective,
    trainPct,
    valPct,
    testPct,
    totalVariantsAttempted: candidates.length,
    seed,
    createdAtUtc: new Date().toISOString(),
    variants,
    heatmapAxes,
    walkForwardWindows,
    stitchedOosEquity,
    monteCarlo,
    isDateStartUtc,
    isDateEndUtc,
    holdoutExcludedBars,
    notes: `All ${candidates.length} attempted variants recorded to guard against selection bias. Chronological split: ${trainPct}% IS / ${valPct}% VAL / ${testPct}% OOS (no random shuffling).${holdoutExcludedBars > 0 ? ` Holdout Lock excluded ${holdoutExcludedBars} tail bar(s).` : ''}`,
  };
}
