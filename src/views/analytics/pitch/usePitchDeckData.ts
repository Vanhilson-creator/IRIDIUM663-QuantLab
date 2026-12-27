import { useMemo } from 'react';
import {
  buildPitchQaItems,
  collectDistinctStrategyVariants,
  computeConcentrationTests,
  computeCostStressGrid,
  computeDailyReturnStats,
  computeDrawdownAnalysis,
  computeDsr,
  computeFullRegimeBreakdown,
  computeMonthlyReturnsMatrix,
  computeParameterRobustness,
  computePnlReconciliation,
  computePsr,
  computeTimeBreakdowns,
  computeTradeReturnMetrics,
  computeWalkForwardSummary,
  evaluateEvidenceScorecard,
  evaluatePitchExportGate,
  getOrCreateHoldoutLock,
  loadEvidenceThresholds,
  loadPaperChecklist,
  loadSavedConfidence,
  resolvePeriodsPerYear,
  resolvePitchDataSourceLabel,
  resolveRunDateRange,
  type PitchDeckMeta,
  type StandalonePitchDeckPayload,
} from '../../../core/analytics';
import type {
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar as OhlcBar,
  DatasetManifest,
  Experiment,
  Strategy,
} from '../../../types/quant';

export interface UsePitchDeckInput {
  run: BacktestRunSummary;
  strategy?: Strategy;
  dataset?: DatasetManifest;
  artifacts: BacktestRunArtifacts | null;
  bars: OhlcBar[];
  runs: BacktestRunSummary[];
  experiments: Experiment[];
  trialRuns?: BacktestRunSummary[];
  trialExperiments?: Experiment[];
  isCfd: boolean;
  tickValue: number;
  meta: PitchDeckMeta;
  periodsPerYearInput: number | null;
}

export function usePitchDeckData(input: UsePitchDeckInput) {
  const { run, strategy, dataset, artifacts, bars, runs, experiments, trialRuns, trialExperiments, isCfd, tickValue, meta, periodsPerYearInput } = input;

  return useMemo(() => {
    const trades = artifacts?.trades ?? [];
    const curve = artifacts?.equityCurve ?? [];
    const initialCapital = Math.max(1, run.config.initialCapital);
    const isEquity = Boolean(
      !isCfd &&
        (run.assetClass === 'equity' ||
          run.assetClass === 'etf' ||
          run.alpacaFeed !== undefined ||
          run.equityExecutionSummary !== undefined ||
          dataset?.provider === 'alpaca')
    );
    const resolvedAssetClass = isCfd ? 'cfd' : isEquity ? 'equity' : 'futures';
    const periodsPerYear = resolvePeriodsPerYear(resolvedAssetClass, periodsPerYearInput);

    // Non-blank date range & explicit data source label
    const dateRange = resolveRunDateRange({ run, dataset, equityCurve: curve, bars });
    const dataSourceLabel = resolvePitchDataSourceLabel(run.sourceType, dataset);

    // Closed-trade vs open-position P&L reconciliation (reads canonical engine breakdown when present)
    const pnlReconciliation = computePnlReconciliation({
      initialCapital,
      trades,
      equityCurve: curve,
      reportedNetPnl: run.metrics.netPnl,
      canonical: run.metrics.reconciliation,
    });

    const ddAnalysis = computeDrawdownAnalysis(curve);
    const tradeMetrics = computeTradeReturnMetrics(trades, curve, {
      assetClass: resolvedAssetClass,
      accountSize: initialCapital,
      periodsPerYear: periodsPerYear ?? undefined,
    });

    const monthlyMatrix = computeMonthlyReturnsMatrix(trades, initialCapital);
    const annualReturns = monthlyMatrix.rows.map((r) => ({
      year: String(r.year),
      netPnl: r.ytdPnl,
      ytdPct: r.ytdPct,
      trades: r.tradeCount,
    }));

    // Build P&L distribution histogram (14 buckets)
    const pnls = trades.map((t) => t.netPnl);
    const histogram: Array<{ label: string; count: number; isPositive: boolean }> = [];
    if (pnls.length >= 2) {
      const minP = [...pnls].reduce((a, b) => Math.min(a, b), Infinity);
      const maxP = [...pnls].reduce((a, b) => Math.max(a, b), -Infinity);
      const bins = 14;
      const step = Math.max(1, (maxP - minP) / bins);
      for (let i = 0; i < bins; i++) {
        const lo = minP + i * step;
        const hi = lo + step;
        const count = pnls.filter((p) => (i === bins - 1 ? p >= lo && p <= hi : p >= lo && p < hi)).length;
        const mid = (lo + hi) / 2;
        histogram.push({
          label: `${mid >= 0 ? '+' : '−'}$${Math.abs(mid).toFixed(0)}`,
          count,
          isPositive: mid >= 0,
        });
      }
    }

    // Derive buy-and-hold benchmark map from bars if snapshots lack benchmarkEquity
    const hasNativeBench = curve.some((pt) => typeof pt.benchmarkEquity === 'number' && Number.isFinite(pt.benchmarkEquity));
    const barCloseByTs = new Map<string, number>();
    let firstBenchClose: number | null = null;
    if (!hasNativeBench && bars.length >= 2) {
      const startMs = dateRange.start ? Date.parse(dateRange.start) : -Infinity;
      const endMs = dateRange.end ? Date.parse(`${dateRange.end}T23:59:59Z`) : Infinity;
      for (const b of bars) {
        const ts = Date.parse(b.timestampUtc);
        if (Number.isFinite(ts) && ts >= startMs && ts <= endMs && Number.isFinite(b.close) && b.close > 0) {
          if (firstBenchClose === null) firstBenchClose = b.close;
          barCloseByTs.set(b.timestampUtc, b.close);
        }
      }
    }

    let lastDerivedBench = initialCapital;
    const enrichedCurve = curve.map((pt) => {
      let benchmarkEquity: number | undefined;
      if (typeof pt.benchmarkEquity === 'number' && Number.isFinite(pt.benchmarkEquity)) {
        benchmarkEquity = pt.benchmarkEquity;
      } else if (firstBenchClose !== null && firstBenchClose > 0) {
        const c = barCloseByTs.get(pt.timestampUtc);
        if (c !== undefined) {
          lastDerivedBench = initialCapital * (c / firstBenchClose);
          benchmarkEquity = lastDerivedBench;
        } else {
          benchmarkEquity = lastDerivedBench;
        }
      }
      return {
        timestampUtc: pt.timestampUtc,
        equity: pt.equity,
        drawdownPct: pt.drawdownPct,
        benchmarkEquity,
      };
    });

    const lastBenchPt = [...enrichedCurve].reverse().find((p) => typeof p.benchmarkEquity === 'number');
    const benchmarkReturnPct: number | null =
      typeof run.metrics.benchmarkReturnPct === 'number' && Number.isFinite(run.metrics.benchmarkReturnPct)
        ? run.metrics.benchmarkReturnPct
        : lastBenchPt && typeof lastBenchPt.benchmarkEquity === 'number'
        ? ((lastBenchPt.benchmarkEquity - initialCapital) / initialCapital) * 100
        : null;

    // Equity chart downsampled cleanly for crisp rendering
    const eqStep = Math.max(1, Math.ceil(enrichedCurve.length / 240));
    const equityChartPoints = enrichedCurve
      .filter((_, i) => i % eqStep === 0 || i === enrichedCurve.length - 1)
      .map((pt) => ({
        date: pt.timestampUtc.slice(0, 10),
        timestampUtc: pt.timestampUtc,
        equity: pt.equity,
        returnPct: ((pt.equity - initialCapital) / initialCapital) * 100,
        benchmarkEquity: pt.benchmarkEquity,
        benchmarkReturnPct:
          typeof pt.benchmarkEquity === 'number' ? ((pt.benchmarkEquity - initialCapital) / initialCapital) * 100 : undefined,
        drawdownPct: -Math.abs(pt.drawdownPct),
      }));

    // Canonical daily return series for PSR/DSR (CME trade date for futures, UTC for non-futures)
    const storedDaily = run.metrics.dailyReturnStats;
    const dailyStats =
      storedDaily && (storedDaily.periodsPerYear === periodsPerYear || periodsPerYear === null)
        ? storedDaily
        : computeDailyReturnStats(curve, {
            assetClass: resolvedAssetClass,
            periodsPerYear,
          });
    const tObs = dailyStats.periodsT;
    const sd = dailyStats.returnStd;
    const skew = dailyStats.skewness;
    const kurt = dailyStats.kurtosis;
    const srPer = dailyStats.perPeriodSharpe;

    const psrRes = computePsr({
      sr: srPer ?? NaN,
      srStar: 0,
      t: tObs,
      skew: skew ?? NaN,
      kurt: kurt ?? NaN,
      returnStd: sd ?? undefined,
    });

    const variantPool =
      periodsPerYear !== null
        ? collectDistinctStrategyVariants({
            strategyId: run.strategyId,
            runs: trialRuns ?? runs,
            experiments: trialExperiments ?? experiments,
            periodsPerYear,
            matchDatasetId: run.datasetId,
            matchDateRange: {
              startUtc: run.config.startDateUtc,
              endUtc: run.config.endDateUtc,
              timeframe: run.timeframe,
              symbol: run.symbol,
            },
          })
        : { variants: [], deduplicatedCount: 0, excludedDateMismatchCount: 0, excludedSplitCount: 0 };

    const dsrRes = computeDsr({
      sr: srPer ?? NaN,
      t: tObs,
      skew: skew ?? NaN,
      kurt: kurt ?? NaN,
      variantSharpes: variantPool.variants.map((v) => v.perPeriodSharpe),
      returnStd: sd ?? undefined,
    });

    const savedConf = loadSavedConfidence(run.id);
    const costStress = computeCostStressGrid({ trades, tickValue, isCfd });
    const cell2x = costStress.cells.find(
      (c) => c.feeMultiplier === 2 && c.extraSlippageTicks === 1 && c.spreadMultiplier === 1
    );
    const conc = computeConcentrationTests(trades);
    const exclTop1 = conc.find((c) => c.label === 'Excl. Best 1 Trade');
    const exclTop3 = conc.find((c) => c.label === 'Excl. Best 3 Trades');

    const regimes = computeFullRegimeBreakdown({ trades, bars, timezone: 'UTC' });
    const stratExps = experiments.filter((e) => e.strategyId === run.strategyId);
    const wfExp = stratExps.find((e) => e.walkForwardWindows && e.walkForwardWindows.length > 0);
    const wf = computeWalkForwardSummary(wfExp?.walkForwardWindows ?? []);
    const hasWalkForward = Boolean(wfExp && (wfExp.walkForwardWindows?.length ?? 0) > 0);

    const holdoutLock = getOrCreateHoldoutLock(run.datasetId);
    let holdoutToIsRatio: number | null = holdoutLock.lastHoldoutEval?.holdoutToIsRatio ?? null;
    if (holdoutToIsRatio === null) {
      const oosExp = stratExps.find(
        (e) => e.variants.some((v) => v.splitLabel === 'OOS') && e.variants.some((v) => v.splitLabel === 'IS')
      );
      if (oosExp && !holdoutLock.sealed) {
        const bestIs = [...oosExp.variants]
          .filter((v) => v.splitLabel === 'IS')
          .sort((a, b) => b.netPnl - a.netPnl)[0];
        const oos = oosExp.variants.find((v) => v.splitLabel === 'OOS');
        if (bestIs && oos && bestIs.netPnl > 0) holdoutToIsRatio = oos.netPnl / bestIs.netPnl;
      }
    }

    const optExp = stratExps.find((e) => e.heatmapAxes && e.variants.length > 0);
    let paramStabilityScore: number | null = null;
    let paramClassification: 'PLATEAU' | 'MIXED' | 'SPIKE' | 'INSUFFICIENT' = 'INSUFFICIENT';
    if (optExp?.heatmapAxes) {
      const { xParam, yParam, xValues, yValues } = optExp.heatmapAxes;
      const cellMap = new Map<string, { sum: number; count: number }>();
      for (const v of optExp.variants) {
        if (v.splitLabel !== 'IS') continue;
        const k = `${Number(v.params[xParam])}|${Number(v.params[yParam])}`;
        const cur = cellMap.get(k) || { sum: 0, count: 0 };
        cur.sum += v.tradeCount > 0 ? v.netPnl / v.tradeCount : 0;
        cur.count += 1;
        cellMap.set(k, cur);
      }
      const gridCells = xValues.flatMap((x) =>
        yValues.map((y) => {
          const agg = cellMap.get(`${x}|${y}`);
          return { x, y, value: agg ? agg.sum / agg.count : null, tradeCount: agg?.count ?? 0 };
        })
      );
      const best = [...gridCells]
        .filter((c) => c.value !== null)
        .sort((a, b) => (b.value ?? -1e9) - (a.value ?? -1e9))[0];
      if (best) {
        const rob = computeParameterRobustness({
          xValues,
          yValues,
          cells: gridCells,
          chosenX: best.x,
          chosenY: best.y,
        });
        paramStabilityScore = rob.stabilityScore;
        paramClassification = rob.classification;
      }
    }

    const thresholds = loadEvidenceThresholds();
    const paperChecklist = loadPaperChecklist(run.strategyId);
    const paperLiveExpectancyUsd =
      paperChecklist.liveTradeCount > 0 ? paperChecklist.liveNetPnl / paperChecklist.liveTradeCount : null;

    const psrPct = psrRes.status === 'ok' ? psrRes.psr * 100 : null;
    const dsrPct = dsrRes.status === 'ok' ? dsrRes.dsr * 100 : null;
    const dsrNaReason = dsrRes.status === 'not_applicable' ? dsrRes.reason : null;

    const scorecard = evaluateEvidenceScorecard(
      {
        tradeCount: trades.length,
        expectancyUsd: run.metrics.expectancy,
        bootstrapExpLower95Usd: savedConf?.bsResult?.expectancyUsd.low95 ?? null,
        profitFactor: run.metrics.profitFactor,
        mcP95DrawdownPct: savedConf?.mcResult?.maxDdPctP95 ?? null,
        holdoutLock,
        holdoutToIsRatio,
        walkForwardEfficiency: wf.walkForwardEfficiency,
        oosProfitablePct: wf.pctOosProfitable,
        expectancyAt2xCostsUsd: cell2x ? cell2x.expectancyUsd : null,
        expectancyExclTop3Usd: exclTop3?.expectancyUsd ?? null,
        psrPct,
        dsrPct,
        dsrTrialsN: dsrRes.trialsN,
        dsrNaReason,
        profitableYearsPct: regimes.byYear.pctProfitable,
        yearCount: regimes.byYear.buckets.length,
        paramStabilityScore,
        paramClassification,
        paperChecklist,
      },
      thresholds
    );

    const exportGate = evaluatePitchExportGate({
      sourceType: run.sourceType,
      evidenceLevel: scorecard.level,
      expectancyUsd: trades.length > 0 ? run.metrics.expectancy : null,
      tradeCount: trades.length,
      hasBootstrap: Boolean(savedConf?.bsResult),
      hasMonteCarlo: Boolean(savedConf?.mcResult),
      hasWalkForward,
      hasCostStress: trades.length > 0 && costStress.cells.length > 0,
    });

    const holdoutStatus = holdoutLock.sealed
      ? `SEALED (${holdoutLock.holdoutPct}% reserved)`
      : holdoutLock.firstViewedAtUtc
      ? `UNSEALED ${holdoutLock.firstViewedAtUtc.slice(0, 10)}${holdoutToIsRatio !== null ? ` · Ratio ${holdoutToIsRatio.toFixed(2)}x` : ''}`
      : 'OPEN';

    // Plain-English rules drawn strictly from strategy record + run config (no invented rules)
    const activeVersion = strategy?.versions.find((v) => v.id === run.strategyVersionId);
    const paramSummary = Object.entries(run.config.params)
      .map(([k, v]) => `${k} = ${String(v)}`)
      .join(', ');
    const strategyRulesPlain: Array<{ label: string; value: string }> = [
      {
        label: 'Instrument & Timeframe',
        value: `${run.symbol} (${isCfd ? 'CFD' : isEquity ? 'Equity/ETF' : 'Futures'}) · ${run.timeframe} bars`,
      },
      { label: 'Session Filter', value: run.config.sessionFilter || 'All available sessions' },
      ...(isEquity && run.alpacaFeed
        ? [{ label: 'Alpaca Feed & Adjustment', value: `${run.alpacaFeed.toUpperCase()} · ${(run.alpacaAdjustment || 'raw').toUpperCase()} · ${(run.equitySession || 'rth').toUpperCase()}` }]
        : []),
      ...(isEquity ? [{ label: 'Margin Rule', value: 'Rule 4210 (No $25k PDT rule applied)' }] : []),
      ...(strategy?.description?.trim() ? [{ label: 'Strategy Summary', value: strategy.description.trim() }] : []),
      ...(activeVersion?.assumptions?.trim() ? [{ label: 'Execution Assumptions', value: activeVersion.assumptions.trim() }] : []),
      {
        label: 'Fill & Ambiguous Bar Rule',
        value: `Orders fill at ${run.config.executionTiming.replace(/_/g, ' ')}; intra-bar ties resolve ${run.config.ambiguousBarRule.replace(/_/g, ' ')}.`,
      },
      {
        label: 'Position Sizing & Limits',
        value: `Base size ${run.config.positionSize} unit(s)${run.config.maxDailyLoss > 0 ? ` · Max daily loss $${run.config.maxDailyLoss}` : ''}${run.config.maxTradesPerDay > 0 ? ` · Max ${run.config.maxTradesPerDay} trades/day` : ''}.`,
      },
      {
        label: 'Modeled Trading Costs',
        value: isEquity
          ? `$${run.config.commissionPerSide}/side commission · SEC/TAF/CAT reg fees · borrow cost & dividends/CIL accounted.`
          : `$${run.config.commissionPerSide}/side commission · $${run.config.exchangeFeePerSide}/side exchange fee · ${run.config.slippageTicks} tick(s)/side slippage.`,
      },
      ...(paramSummary ? [{ label: 'Frozen Parameters', value: paramSummary }] : []),
    ];

    // Honest failure modes derived from measured checks & known limitations
    const failureModes: Array<{ title: string; detail: string; status: string }> = [];
    if (run.sourceType === 'synthetic') {
      failureModes.push({
        title: 'Synthetic Data Fixture',
        detail: 'Results are generated on synthetic prices and do not reflect real market liquidity, gaps, or microstructure.',
        status: 'FAIL',
      });
    }
    if (trades.length < 30) {
      failureModes.push({
        title: 'Small Sample Size',
        detail: `Only ${trades.length} closed trade(s) recorded. Statistical confidence intervals remain wide below 30 trades.`,
        status: 'WARNING',
      });
    }
    if (!holdoutLock.sealed && holdoutLock.firstViewedAtUtc) {
      failureModes.push({
        title: 'Holdout Segment Unsealed',
        detail: `Holdout was viewed on ${holdoutLock.firstViewedAtUtc.slice(0, 10)}; any subsequent tuning introduces selection bias.`,
        status: 'WARNING',
      });
    }
    for (const c of scorecard.checks) {
      if (c.status === 'FAIL' || c.status === 'WARNING') {
        failureModes.push({
          title: c.label,
          detail: `Measured ${c.measured} vs threshold ${c.threshold}.`,
          status: c.status,
        });
      }
    }
    if (pnlReconciliation.hasOpenPosition) {
      failureModes.push({
        title: 'Open Position at Window End',
        detail: `An open position (${pnlReconciliation.openPositionQty} unit(s), unrealized ${pnlReconciliation.openPositionPnl >= 0 ? '+' : '−'}$${Math.abs(pnlReconciliation.openPositionPnl).toFixed(2)}) remains marked-to-market at the end date.`,
        status: 'INFO',
      });
    }

    const qaItems = buildPitchQaItems({
      tradeCount: trades.length,
      sharpeRatio: run.metrics.sharpeRatio,
      psrPct,
      dsrPct,
      dsrTrialsN: dsrRes.trialsN,
      deduplicatedReruns: variantPool.deduplicatedCount,
      wfe: wf.walkForwardEfficiency,
      oosProfitablePct: wf.pctOosProfitable,
      holdoutSealed: holdoutLock.sealed,
      holdoutContaminatedAtUtc: holdoutLock.firstViewedAtUtc,
      holdoutToIsRatio,
      expectancyUsd: run.metrics.expectancy,
      expectancy2xCostsUsd: cell2x ? cell2x.expectancyUsd : null,
      breakEvenExtraTicks: costStress.breakEvenExtraSlippageTicks,
      expectancyExclTop3Usd: exclTop3?.expectancyUsd ?? null,
      expectancyExclTop1Usd: exclTop1?.expectancyUsd ?? null,
      maxDrawdownPct: run.metrics.maxDrawdownPct,
      maxDrawdownAbs: run.metrics.maxDrawdownAbs,
      mcP95DdPct: savedConf?.mcResult?.maxDdPctP95 ?? null,
      ulcerIndex: ddAnalysis.ulcerIndex,
      profitableYearsPct: regimes.byYear.pctProfitable,
      yearCount: regimes.byYear.buckets.length,
      paperWeeks: paperChecklist.weeksCompleted,
      paperTrades: paperChecklist.liveTradeCount,
      paperLiveExpectancyUsd,
    });

    const monthlyBars = computeTimeBreakdowns(trades, 'UTC').monthlyReturns.map((m) => ({
      label: `${m.year}-${String(m.month).padStart(2, '0')}`,
      netPnl: m.netPnl,
    }));

    const stressSummaryRows = [
      { feeMult: 1, slip: 0, label: 'Baseline (1x fees, +0t slip)' },
      { feeMult: 1.5, slip: 1, label: 'Moderate (1.5x fees, +1t slip)' },
      { feeMult: 2, slip: 1, label: 'Elevated (2x fees, +1t slip)' },
      { feeMult: 2, slip: 2, label: 'Severe (2x fees, +2t slip)' },
      { feeMult: 3, slip: 3, label: 'Extreme (3x fees, +3t slip)' },
    ]
      .map((cfg) => {
        const match = costStress.cells.find(
          (c) => c.feeMultiplier === cfg.feeMult && c.extraSlippageTicks === cfg.slip && c.spreadMultiplier === 1
        );
        return match ? { label: cfg.label, expectancyUsd: match.expectancyUsd, netPnl: match.netPnl } : null;
      })
      .filter((x): x is { label: string; expectancyUsd: number; netPnl: number } => Boolean(x));

    const buildExportPayload = (allocationSample: StandalonePitchDeckPayload['allocationSample']): StandalonePitchDeckPayload => ({
      runId: run.id,
      strategyName: run.strategyName,
      strategyVersion: run.strategyVersion,
      category: strategy?.category ?? 'systematic',
      symbol: run.symbol,
      timeframe: run.timeframe,
      dateStart: dateRange.start,
      dateEnd: dateRange.end,
      datasetName: run.datasetName,
      dataSourceLabel,
      sourceType: run.sourceType,
      datasetFingerprint: run.datasetFingerprint,
      codeHash: run.strategyCodeHash,
      engineVersion: run.engineVersion,
      parameters: JSON.stringify(run.config.params),
      feesSummary: `comm=$${run.config.commissionPerSide}/side · exch=$${run.config.exchangeFeePerSide}/side · slip=${run.config.slippageTicks}t`,
      executionTiming: run.config.executionTiming,
      ambiguousBarRule: run.config.ambiguousBarRule,
      seed: run.config.randomSeed || 663,
      initialCapital,
      meta,
      pnlReconciliation,
      benchmarkReturnPct,
      strategyRulesPlain,
      failureModes: failureModes.slice(0, 8),
      metrics: {
        netPnl: run.metrics.netPnl,
        returnPct: run.metrics.returnPct,
        cagrPct: tradeMetrics.cagr !== null ? tradeMetrics.cagr * 100 : null,
        sharpeRatio: run.metrics.sharpeRatio,
        sortinoRatio: run.metrics.sortinoRatio,
        calmarRatio: tradeMetrics.calmar,
        maxDrawdownPct: run.metrics.maxDrawdownPct,
        maxDrawdownAbs: run.metrics.maxDrawdownAbs,
        profitFactor: run.metrics.profitFactor,
        winRatePct: run.metrics.winRatePct,
        payoffRatio: run.metrics.payoffRatio,
        expectancyUsd: run.metrics.expectancy,
        tradeCount: trades.length,
        exposurePct: run.metrics.exposurePct,
        recoveryFactorLabel: run.metrics.recoveryFactorLabel,
        sqn: tradeMetrics.sqn.uncapped,
        skewness: tradeMetrics.skewness,
        excessKurtosis: tradeMetrics.excessKurtosis,
        tailRatio: tradeMetrics.tailRatio,
        ulcerIndex: ddAnalysis.ulcerIndex,
      },
      rigor: {
        psrPct,
        dsrPct,
        dsrTrialsN: dsrRes.trialsN,
        dsrSr0: dsrRes.status === 'ok' ? dsrRes.sr0 : null,
        dsrV: dsrRes.status === 'ok' ? dsrRes.varianceV : null,
        dsrT: dsrRes.status === 'ok' ? dsrRes.periodsT : tObs,
        deduplicatedReruns: variantPool.deduplicatedCount,
        bsExpLow95: savedConf?.bsResult?.expectancyUsd.low95 ?? null,
        bsExpHigh95: savedConf?.bsResult?.expectancyUsd.high95 ?? null,
        mcP95DdPct: savedConf?.mcResult?.maxDdPctP95 ?? null,
        wfe: wf.walkForwardEfficiency,
        oosProfitablePct: wf.pctOosProfitable,
        paramClassification,
        paramStabilityScore,
        holdoutStatus,
      },
      equityPoints: enrichedCurve,
      monthlyMatrix,
      histogram,
      concentration: conc.map((c) => ({
        label: c.label,
        expectancyUsd: c.expectancyUsd,
        netPnl: c.remainingNetPnl,
        tradeCount: c.remainingCount,
      })),
      stressRows: stressSummaryRows,
      allocationSample,
      scorecard,
      qaItems,
    });

    return {
      trades,
      curve,
      initialCapital,
      periodsPerYear,
      dateRange,
      dataSourceLabel,
      pnlReconciliation,
      benchmarkReturnPct,
      exportGate,
      strategyRulesPlain,
      failureModes,
      ddAnalysis,
      tradeMetrics,
      monthlyMatrix,
      annualReturns,
      monthlyBars,
      histogram,
      equityChartPoints,
      psrRes,
      dsrRes,
      psrPct,
      dsrPct,
      variantPool,
      savedConf,
      costStress,
      stressSummaryRows,
      conc,
      regimes,
      wf,
      hasWalkForward,
      holdoutLock,
      holdoutToIsRatio,
      holdoutStatus,
      paramStabilityScore,
      paramClassification,
      paperChecklist,
      paperLiveExpectancyUsd,
      scorecard,
      qaItems,
      buildExportPayload,
    };
  }, [run, strategy, dataset, artifacts, bars, runs, experiments, isCfd, tickValue, meta, periodsPerYearInput]);
}

export type PitchDeckData = ReturnType<typeof usePitchDeckData>;
