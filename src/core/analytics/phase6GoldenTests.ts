/**
 * Phase 6 Golden Tests for Evidence Scorecard and Strategy Tear Sheet HTML Export.
 */
import type { BacktestConfig, Bar, DatasetManifest, GoldenTestResult, Instrument, Strategy, StrategyVersion } from '../../types/quant';
import { runBacktest } from '../backtestEngine';
import { runOptimizationExperiment } from '../optimizationEngine';
import { fastHashHex } from '../math';
import { computeDailyReturnStats, getCmeTradeDate } from './dailyReturns';
import {
  DEFAULT_EVIDENCE_THRESHOLDS,
  DEFAULT_PAPER_CHECKLIST,
  evaluateEvidenceScorecard,
  SCORECARD_CRITERIA_LABEL,
  SCORECARD_DISCLAIMER,
  type ScorecardInputs,
} from './evidenceScorecard';
import { buildOnePageTearSheetHtml } from './tearSheetExport';
import { collectDistinctStrategyVariants, computeDsr, computePsr } from './sharpeConfidence';
import {
  computeHoldoutSplit,
  createDefaultHoldoutLock,
  recordHoldoutEvaluation,
  unsealHoldoutLock,
} from './holdoutLock';
import { summarizePaperDeskSessions } from './confidenceStore';
import {
  buildPitchQaItems,
  buildStandalonePitchDeckHtml,
  computeInvestorAllocationModel,
  computeMonthlyReturnsMatrix,
  computePnlReconciliation,
  DEFAULT_PITCH_META,
  evaluatePitchExportGate,
  resolveRunDateRange,
} from './pitchDeckBuilder';
import { buildStrategySummary } from './strategySummaryBuilder';
import { computeTradeReturnMetrics } from './tradeMetrics';
import { computeDrawdownAnalysis } from './drawdown';
import { computeConcentrationTests, computeCostStressGrid } from './robustnessTests';
import { runPropFirmSimulation, type PropFirmConfig } from '../propSimEngine';

function makeResult(
  id: string,
  name: string,
  expectedSummary: string,
  actualSummary: string,
  passed: boolean
): GoldenTestResult {
  return {
    id,
    name,
    blueprintRef: 'TASK5-P6',
    description: '',
    expectedSummary,
    actualSummary,
    expectedNetPnl: 0,
    actualNetPnl: 0,
    diffCents: 0,
    passed,
    details: [passed ? 'exact match' : `${expectedSummary} != ${actualSummary}`],
  };
}

const STRONG_INPUTS: ScorecardInputs = {
  tradeCount: 150,
  expectancyUsd: 42,
  bootstrapExpLower95Usd: 12,
  profitFactor: 1.65,
  mcP95DrawdownPct: 9.5,
  holdoutLock: { sealed: false, firstViewedAtUtc: null },
  holdoutToIsRatio: 0.85,
  walkForwardEfficiency: 0.72,
  oosProfitablePct: 80,
  expectancyAt2xCostsUsd: 24,
  expectancyExclTop3Usd: 31,
  psrPct: 98.4,
  dsrPct: 94.2,
  dsrTrialsN: 12,
  profitableYearsPct: 75,
  yearCount: 4,
  paramStabilityScore: 0.82,
  paramClassification: 'PLATEAU',
  paperChecklist: {
    weeksCompleted: 10,
    liveTradeCount: 28,
    liveNetPnl: 980,
    notes: 'Live fills tracked within 0.4 ticks of backtest.',
    updatedAtUtc: '2026-12-01T00:00:00Z',
  },
};

export function runPhase6GoldenTests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // GT-AN-22: Evidence Scorecard Strong level
  {
    const res = evaluateEvidenceScorecard(STRONG_INPUTS, DEFAULT_EVIDENCE_THRESHOLDS);
    const passed =
      res.level === 'Strong' &&
      res.counts.fail === 0 &&
      res.counts.pass === res.counts.total &&
      res.criteriaLabel === SCORECARD_CRITERIA_LABEL &&
      res.disclaimer === SCORECARD_DISCLAIMER;
    results.push(
      makeResult(
        'GT-AN-22',
        'Evidence Scorecard Strong level & required labels',
        'level=Strong pass=15/15 fail=0 exact labels',
        `level=${res.level} pass=${res.counts.pass}/${res.counts.total} fail=${res.counts.fail}`,
        passed
      )
    );
  }

  // GT-AN-23: Evidence Scorecard Insufficient level (small sample fail)
  {
    const res = evaluateEvidenceScorecard(
      { ...STRONG_INPUTS, tradeCount: 18, paperChecklist: DEFAULT_PAPER_CHECKLIST },
      DEFAULT_EVIDENCE_THRESHOLDS
    );
    const sampleCheck = res.checks.find((c) => c.id === 'sample_size');
    const passed = res.level === 'Insufficient' && sampleCheck?.status === 'FAIL';
    results.push(
      makeResult(
        'GT-AN-23',
        'Evidence Scorecard Insufficient when sample size fails',
        'level=Insufficient sample=FAIL',
        `level=${res.level} sample=${sampleCheck?.status}`,
        passed
      )
    );
  }

  // GT-AN-24: Preliminary level + editable thresholds flip PASS/FAIL + contaminated holdout warning
  {
    const resPending = evaluateEvidenceScorecard(
      {
        ...STRONG_INPUTS,
        holdoutLock: { sealed: false, firstViewedAtUtc: '2026-11-15T12:00:00Z' },
        paperChecklist: { ...DEFAULT_PAPER_CHECKLIST, weeksCompleted: 2 },
      },
      DEFAULT_EVIDENCE_THRESHOLDS
    );
    const resStrict = evaluateEvidenceScorecard(STRONG_INPUTS, {
      ...DEFAULT_EVIDENCE_THRESHOLDS,
      minProfitFactorPass: 2.0,
      minProfitFactorWarn: 1.8,
    });
    const holdoutCheck = resPending.checks.find((c) => c.id === 'holdout');
    const pfStrict = resStrict.checks.find((c) => c.id === 'profit_factor');
    const passed =
      resPending.level === 'Preliminary' &&
      holdoutCheck?.status === 'WARNING' &&
      holdoutCheck?.detail.includes('2026-11-15') &&
      pfStrict?.status === 'FAIL';
    results.push(
      makeResult(
        'GT-AN-24',
        'Preliminary level, holdout contamination warning & editable threshold',
        'level=Preliminary holdout=WARNING pfStrict=FAIL',
        `level=${resPending.level} holdout=${holdoutCheck?.status} pfStrict=${pfStrict?.status}`,
        passed
      )
    );
  }

  // GT-AN-25: One-page Strategy Tear Sheet HTML export checks
  {
    const sc = evaluateEvidenceScorecard(STRONG_INPUTS, DEFAULT_EVIDENCE_THRESHOLDS);
    const html = buildOnePageTearSheetHtml({
      runId: 'RUN-001',
      strategyName: 'ORB B+2',
      strategyVersion: 'v1.0',
      symbol: 'MES',
      timeframe: '5m',
      datasetName: 'MES 5m',
      datasetFingerprint: 'abcdef1234567890abcdef',
      codeHash: '1234567890abcdef1234',
      parameters: '{"orbMin":15}',
      feesSummary: 'comm=$0.62/side slip=1t',
      seed: 663,
      engineVersion: 'IRIDIUM663-ENGINE-1.1.0',
      netPnl: 6300,
      returnPct: 12.6,
      sharpeRatio: 1.82,
      maxDrawdownPct: 4.5,
      profitFactor: 1.65,
      winRatePct: 54.0,
      tradeCount: 150,
      expectancyUsd: 42,
      equityPoints: [
        { equity: 50000, drawdownPct: 0 },
        { equity: 51200, drawdownPct: 0 },
        { equity: 50800, drawdownPct: -0.78 },
        { equity: 56300, drawdownPct: 0 },
      ],
      monthlyBars: [
        { label: '2026-01', netPnl: 1200 },
        { label: '2026-02', netPnl: -400 },
        { label: '2026-03', netPnl: 1800 },
      ],
      scorecard: sc,
      generatedAtUtc: '2026-12-23T06:00:00Z',
    });
    const hasForbidden = /\b(safe|guaranteed|proven|approved)\b/i.test(html);
    const passed =
      html.includes(SCORECARD_DISCLAIMER) &&
      html.includes('abcdef1234567890') &&
      html.includes('1234567890abcdef') &&
      html.includes('2026-12-23') &&
      html.includes('<svg') &&
      html.includes('EVIDENCE: Strong') &&
      !hasForbidden;
    results.push(
      makeResult(
        'GT-AN-25',
        'One-page Strategy Tear Sheet HTML (SVG charts, scorecard, provenance, disclaimer)',
        'disclaimer=true svg=true hashes=true date=true forbidden=false',
        `forbidden=${hasForbidden} hasSvg=${html.includes('<svg')} hasDisclaimer=${html.includes(SCORECARD_DISCLAIMER)}`,
        passed
      )
    );
  }

  // GT-AN-26: DSR deduplicatedCount, Holdout eval ratio, and Paper Desk summary
  {
    const baseRun = {
      strategyId: 'S1',
      strategyVersionId: 'V1',
      symbol: 'MES',
      timeframe: '5m' as const,
      status: 'completed' as const,
      config: { startDateUtc: '2025-01-01', endDateUtc: '2025-03-01', params: { x: 1 } },
      metrics: { sharpeRatio: 1.5 },
    };
    const pool = collectDistinctStrategyVariants({
      strategyId: 'S1',
      runs: [
        { ...baseRun, id: 'R1', label: 'A' },
        { ...baseRun, id: 'R2', label: 'A rerun' },
        { ...baseRun, id: 'R3', label: 'B', config: { ...baseRun.config, params: { x: 2 } }, metrics: { sharpeRatio: 0.8 } },
      ] as any,
      experiments: [],
      periodsPerYear: 250,
    });
    const lock = recordHoldoutEvaluation(createDefaultHoldoutLock('D1', 20), {
      strategyId: 'S1',
      strategyVersion: 'v1',
      holdoutBars: 200,
      holdoutTradeCount: 25,
      holdoutNetPnl: 600,
      holdoutExpectancyUsd: 24,
      isNetPnl: 1000,
    });
    const paperSum = summarizePaperDeskSessions([
      { id: '1', strategyId: 'S1', loggedAtUtc: '2026-12-01T12:00:00Z', source: 'replay', tradesClosed: 5, netPnl: 200 },
      { id: '2', strategyId: 'S1', loggedAtUtc: '2026-12-10T12:00:00Z', source: 'shadow', tradesClosed: 7, netPnl: -50 },
    ]);
    const passed =
      pool.variants.length === 2 &&
      pool.deduplicatedCount === 1 &&
      lock.lastHoldoutEval?.holdoutToIsRatio === 0.6 &&
      paperSum.distinctWeeks === 2 &&
      paperSum.totalTrades === 12 &&
      paperSum.totalNetPnl === 150;
    results.push(
      makeResult(
        'GT-AN-26',
        'DSR audit deduplication count, Holdout eval snapshot & Paper Desk summary',
        'n=2 dedup=1 ratio=0.60 weeks=2 trades=12 net=150',
        `n=${pool.variants.length} dedup=${pool.deduplicatedCount} ratio=${lock.lastHoldoutEval?.holdoutToIsRatio} weeks=${paperSum.distinctWeeks} trades=${paperSum.totalTrades} net=${paperSum.totalNetPnl}`,
        passed
      )
    );
  }

  // GT-AN-27: Investor Pitch allocation/fee HWM math, monthly matrix, standalone HTML export & copy guard
  {
    const eqPts = [
      { timestampUtc: '2025-01-01T00:00:00Z', equity: 50000 },
      { timestampUtc: '2025-06-30T00:00:00Z', equity: 60000 },
      { timestampUtc: '2025-12-31T00:00:00Z', equity: 60000 },
      { timestampUtc: '2026-06-30T00:00:00Z', equity: 55000 },
      { timestampUtc: '2026-12-31T00:00:00Z', equity: 60000 },
    ];
    const zeroFee = computeInvestorAllocationModel({
      allocationUsd: 100000,
      baseInitialCapital: 50000,
      riskScale: 1.5,
      mgmtFeeAnnualPct: 0,
      perfFeePct: 0,
      highWaterMark: true,
      equityPoints: eqPts,
    });
    const withFee = computeInvestorAllocationModel({
      allocationUsd: 100000,
      baseInitialCapital: 50000,
      riskScale: 1.5,
      mgmtFeeAnnualPct: 2,
      perfFeePct: 20,
      highWaterMark: true,
      equityPoints: eqPts,
    });
    const matrix = computeMonthlyReturnsMatrix(
      [
        { exitTimeUtc: '2025-01-15T15:00:00Z', netPnl: 1200 },
        { exitTimeUtc: '2025-01-20T15:00:00Z', netPnl: -200 },
        { exitTimeUtc: '2025-02-10T15:00:00Z', netPnl: -500 },
        { exitTimeUtc: '2026-03-05T15:00:00Z', netPnl: 900 },
      ],
      50000
    );
    const qa = buildPitchQaItems({
      tradeCount: 150,
      sharpeRatio: 1.8,
      psrPct: 98.1,
      dsrPct: 93.4,
      dsrTrialsN: 12,
      deduplicatedReruns: 2,
      wfe: 0.72,
      oosProfitablePct: 80,
      holdoutSealed: true,
      holdoutContaminatedAtUtc: null,
      holdoutToIsRatio: null,
      expectancyUsd: 42,
      expectancy2xCostsUsd: 24,
      breakEvenExtraTicks: 3.2,
      expectancyExclTop3Usd: 31,
      expectancyExclTop1Usd: 38,
      maxDrawdownPct: 4.5,
      maxDrawdownAbs: 2250,
      mcP95DdPct: 8.4,
      ulcerIndex: 1.6,
      profitableYearsPct: 100,
      yearCount: 2,
      paperWeeks: 4,
      paperTrades: 12,
      paperLiveExpectancyUsd: 35,
    });
    const sc = evaluateEvidenceScorecard(STRONG_INPUTS, DEFAULT_EVIDENCE_THRESHOLDS);
    const deckHtml = buildStandalonePitchDeckHtml({
      runId: 'RUN-PITCH-01',
      strategyName: 'ORB B+2',
      strategyVersion: 'v1.0',
      category: 'breakout',
      symbol: 'MES',
      timeframe: '5m',
      dateStart: '2025-01-01',
      dateEnd: '2026-12-31',
      datasetName: 'MES 5m',
      datasetFingerprint: 'abcdef1234567890abcdef',
      codeHash: '1234567890abcdef1234',
      engineVersion: 'IRIDIUM663-ENGINE-1.1.0',
      parameters: '{"orbMin":15}',
      feesSummary: 'comm=$0.62/side slip=1t',
      executionTiming: 'next_bar_open',
      ambiguousBarRule: 'stop_first',
      seed: 663,
      initialCapital: 50000,
      meta: DEFAULT_PITCH_META,
      metrics: {
        netPnl: 10000,
        returnPct: 20,
        cagrPct: 9.5,
        sharpeRatio: 1.8,
        sortinoRatio: 2.3,
        calmarRatio: 2.1,
        maxDrawdownPct: 4.5,
        maxDrawdownAbs: 2250,
        profitFactor: 1.65,
        winRatePct: 54,
        payoffRatio: 1.4,
        expectancyUsd: 42,
        tradeCount: 150,
        exposurePct: 18,
        recoveryFactorLabel: '4.44x',
        sqn: 2.5,
        skewness: 0.4,
        excessKurtosis: 1.1,
        tailRatio: 1.3,
        ulcerIndex: 1.6,
      },
      rigor: {
        psrPct: 98.1,
        dsrPct: 93.4,
        dsrTrialsN: 12,
        dsrSr0: 0.08,
        dsrV: 0.002,
        dsrT: 500,
        deduplicatedReruns: 2,
        bsExpLow95: 12,
        bsExpHigh95: 72,
        mcP95DdPct: 8.4,
        wfe: 0.72,
        oosProfitablePct: 80,
        paramClassification: 'PLATEAU',
        paramStabilityScore: 0.82,
        holdoutStatus: 'SEALED (20% reserved)',
      },
      equityPoints: eqPts.map((e) => ({ ...e, drawdownPct: 0 })),
      monthlyMatrix: matrix,
      histogram: [{ label: '+$50', count: 10, isPositive: true }],
      concentration: [{ label: 'Full Sample', expectancyUsd: 42, netPnl: 6300, tradeCount: 150 }],
      stressRows: [{ label: 'Baseline', expectancyUsd: 42, netPnl: 6300 }],
      allocationSample: withFee,
      scorecard: sc,
      qaItems: qa,
      generatedAtUtc: '2026-12-23T08:00:00Z',
    });

    const forbiddenRe = /\b(safe|guaranteed|proven|approved)\b/i;
    const qaForbidden = qa.some((q) => forbiddenRe.test(q.question) || forbiddenRe.test(q.answer));
    const htmlForbidden = forbiddenRe.test(deckHtml);
    const passed =
      Math.abs(zeroFee.grossEndingEquity - 130000) < 1e-4 &&
      withFee.netEndingEquity < zeroFee.grossEndingEquity &&
      withFee.totalFees > 0 &&
      matrix.rows.length === 2 &&
      matrix.totalActiveMonths === 3 &&
      matrix.profitableMonths === 2 &&
      matrix.bestMonth?.label === 'Jan 2025' &&
      matrix.bestMonth?.netPnl === 1000 &&
      matrix.worstMonth?.label === 'Feb 2025' &&
      deckHtml.includes('<svg') &&
      deckHtml.includes(SCORECARD_DISCLAIMER) &&
      deckHtml.includes('@media print') &&
      !qaForbidden &&
      !htmlForbidden;

    results.push(
      makeResult(
        'GT-AN-27',
        'Investor Pitch deck allocation/HWM fees, monthly matrix, HTML export & copy guard',
        'gross=130000 fees>0 months=2/3 best=Jan2025(1000) forbidden=false',
        `gross=${zeroFee.grossEndingEquity.toFixed(0)} fees=${withFee.totalFees.toFixed(0)} months=${matrix.profitableMonths}/${matrix.totalActiveMonths} best=${matrix.bestMonth?.label}(${matrix.bestMonth?.netPnl}) forbidden=${qaForbidden || htmlForbidden}`,
        passed
      )
    );
  }

  // Helper fixture for real-engine Phase 5.1 integration tests
  const p51Inst: Instrument = {
    id: 'p51-mes',
    symbol: 'MES',
    root: 'MES',
    name: 'Micro E-mini S&P 500 (P5.1)',
    exchange: 'CME',
    assetClass: 'futures',
    currency: 'USD',
    multiplier: 5,
    tickSize: 0.25,
    tickValue: 1.25,
    defaultCommissionPerSide: 0.62,
    defaultExchangeFeePerSide: 0.38,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    rollPolicy: 'Fixed single contract',
    timezone: 'America/New_York',
  };

  const makeMultiDayBars = (numWeekdays: number): Bar[] => {
    const out: Bar[] = [];
    let dMs = Date.UTC(2026, 0, 5); // Mon 2026-01-05 (EST, UTC-5)
    let price = 5000;
    let made = 0;
    let dayIdx = 0;
    while (made < numWeekdays) {
      const dow = new Date(dMs).getUTCDay();
      if (dow !== 0 && dow !== 6) {
        // Deterministic wave so returns vary across days (nonzero std, non-degenerate Sharpe)
        const move = dayIdx % 3 === 0 ? 12 : dayIdx % 3 === 1 ? -6 : 9;
        const times = [
          { h: 15, m: 0, sess: 'RTH' as const, p: price },
          { h: 18, m: 0, sess: 'RTH' as const, p: price + move * 0.6 },
          { h: 20, m: 30, sess: 'RTH' as const, p: price + move },
          { h: 23, m: 0, sess: 'ETH' as const, p: price + move + 0.5 }, // 18:00 EST -> next CME trade date
        ];
        for (const t of times) {
          const ts = new Date(dMs + t.h * 3_600_000 + t.m * 60_000).toISOString();
          const o = Math.round(t.p * 4) / 4;
          const c = Math.round((t.p + 1.0) * 4) / 4;
          out.push({
            timestampUtc: ts,
            timeSec: Math.floor(Date.parse(ts) / 1000),
            open: o,
            high: c + 1.5,
            low: o - 1.5,
            close: c,
            volume: 1000,
            sessionId: t.sess,
            contractCode: 'MESH26',
          });
        }
        price += move * 0.5;
        made++;
        dayIdx++;
      }
      dMs += 86_400_000;
    }
    return out;
  };

  const makeP51Dataset = (id: string, bars: Bar[]): DatasetManifest => ({
    id,
    name: `P5.1 Fixture ${id}`,
    instrumentId: p51Inst.id,
    symbol: 'MES',
    sourceType: 'imported',
    sourceLabel: 'Phase 5.1 integration test fixture',
    timeframe: '1h',
    timezone: 'UTC',
    dateStartUtc: bars[0].timestampUtc,
    dateEndUtc: bars[bars.length - 1].timestampUtc,
    rowCount: bars.length,
    version: 1,
    fingerprint: fastHashHex(id),
    importedAtUtc: '2026-12-24T00:00:00.000Z',
    isContinuous: false,
    rollMethodology: 'None',
    transformLog: [],
    qualityReport: {
      totalInputRows: bars.length,
      acceptedRows: bars.length,
      rejectedRows: 0,
      duplicateCount: 0,
      nonMonotonicCount: 0,
      missingIntervalCount: 0,
      invalidOhlcCount: 0,
      nonPositivePriceCount: 0,
      outlierVolumeCount: 0,
      qualityScore: 100,
      issues: [],
    },
    status: 'validated',
  });

  const makeP51Strategy = (): { strategy: Strategy; version: StrategyVersion } => {
    const code = `
      const lb = Number(ctx.params.lookback ?? 3);
      const hold = Number(ctx.params.holdBars ?? 2);
      if (ctx.barIndex < lb) return null;
      const mod = ctx.barIndex % (lb + hold + 1);
      if (ctx.positionQty === 0 && mod === 0) return { action: 'buy', quantity: 1, tag: 'P51_ENTRY' };
      if (ctx.positionQty > 0 && mod >= hold) return { action: 'flat', tag: 'P51_EXIT' };
      return null;
    `;
    const version: StrategyVersion = {
      id: 'p51-v1',
      strategyId: 'p51-s1',
      version: '1.0.0',
      code,
      codeHash: fastHashHex(code),
      interfaceVersion: 'IRIDIUM-STRAT-API-1.1',
      parametersSchema: [
        { key: 'lookback', label: 'Lookback', type: 'integer', defaultValue: 3, min: 1, max: 10, step: 1, description: 'Entry spacing' },
        { key: 'holdBars', label: 'Hold Bars', type: 'integer', defaultValue: 2, min: 1, max: 5, step: 1, description: 'Bars held' },
      ],
      defaultParams: { lookback: 3, holdBars: 2 },
      warmupBars: 2,
      assumptions: 'Phase 5.1 integration test strategy',
      createdAtUtc: '2026-12-24T00:00:00.000Z',
      changelog: 'Phase 5.1 test',
    };
    const strategy: Strategy = {
      id: 'p51-s1',
      name: 'P5.1 Integration Strategy',
      category: 'custom',
      description: 'Deterministic strategy for Phase 5.1 integration verification',
      author: 'Verification Harness',
      instruments: ['MES'],
      supportedTimeframes: ['1h'],
      promotionStage: 'draft',
      gateChecklist: [],
      activeVersionId: version.id,
      versions: [version],
      createdAtUtc: '2026-12-24T00:00:00.000Z',
      updatedAtUtc: '2026-12-24T00:00:00.000Z',
    };
    return { strategy, version };
  };

  const makeP51Cfg = (datasetId: string, overrides: Partial<BacktestConfig> = {}): BacktestConfig => ({
    strategyId: 'p51-s1',
    strategyVersionId: 'p51-v1',
    datasetId,
    instrumentId: p51Inst.id,
    startDateUtc: '',
    endDateUtc: '',
    params: { lookback: 3, holdBars: 2 },
    initialCapital: 50_000,
    positionSize: 1,
    executionTiming: 'next_bar_open',
    ambiguousBarRule: 'stop_first',
    commissionPerSide: 0.62,
    exchangeFeePerSide: 0.38,
    slippageTicks: 1,
    maxDailyLoss: 0,
    maxTradesPerDay: 0,
    sessionFilter: 'ALL',
    riskFreeRatePct: 0,
    randomSeed: 663,
    ...overrides,
  });

  // GT-AN-28: Real-engine futures backtest -> CME trade date dailyReturnStats -> PSR
  {
    const bars = makeMultiDayBars(25);
    const ds = makeP51Dataset('p51-ds-28', bars);
    const { strategy, version } = makeP51Strategy();
    const res = runBacktest({
      runId: 'P51-RUN-28',
      label: 'P51 CME PSR Integration',
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      bars,
      config: makeP51Cfg(ds.id),
    });
    const stored = res.summary.metrics.dailyReturnStats;
    const recomputed = computeDailyReturnStats(res.artifacts.equityCurve, {
      assetClass: 'futures',
      periodsPerYear: 250,
    });
    const psr = stored
      ? computePsr({
          sr: stored.perPeriodSharpe ?? NaN,
          srStar: 0,
          t: stored.periodsT,
          skew: stored.skewness ?? NaN,
          kurt: stored.kurtosis ?? NaN,
          returnStd: stored.returnStd ?? undefined,
        })
      : { status: 'not_applicable' as const, reason: 'missing dailyReturnStats' };

    const cmeRulesOk =
      getCmeTradeDate('2026-01-09T22:00:00Z') === '2026-01-12' && // Fri 17:00 EST -> Mon
      getCmeTradeDate('2026-07-10T21:00:00Z') === '2026-07-13' && // Fri 17:00 EDT -> Mon
      getCmeTradeDate('2026-01-06T22:00:00Z') === '2026-01-07' && // Tue 17:00 EST -> Wed
      getCmeTradeDate('2026-07-07T20:59:00Z') === '2026-07-07' && // Tue 16:59 EDT -> same day
      getCmeTradeDate('2026-07-07T21:00:00Z') === '2026-07-08';   // Tue 17:00 EDT -> Wed

    const eqMatch =
      Boolean(stored) &&
      stored!.grouping === 'cme_trade_date' &&
      stored!.periodsT === recomputed.periodsT &&
      stored!.perPeriodSharpe === recomputed.perPeriodSharpe &&
      stored!.skewness === recomputed.skewness &&
      stored!.kurtosis === recomputed.kurtosis;

    const psrOk = psr.status === 'ok' && Number.isFinite(psr.psr) && psr.psr >= 0 && psr.psr <= 1;
    const passed =
      res.summary.status === 'completed' &&
      res.artifacts.trades.length > 0 &&
      cmeRulesOk &&
      eqMatch &&
      psrOk;
    results.push(
      makeResult(
        'GT-AN-28',
        'Real-engine futures backtest -> CME trade date daily returns -> PSR',
        'status=completed trades>0 cme=ok match=true psr=ok(0..1)',
        `status=${res.summary.status} trades=${res.artifacts.trades.length} cme=${cmeRulesOk} group=${stored?.grouping} T=${stored?.periodsT} psr=${psr.status === 'ok' ? psr.psr.toFixed(4) : psr.reason}`,
        passed
      )
    );
  }

  // GT-AN-29: Real-engine optimization -> stored dailySharpe -> IS-only dedup pool -> DSR
  {
    const bars = makeMultiDayBars(90);
    const ds = makeP51Dataset('p51-ds-29', bars);
    const { strategy, version } = makeP51Strategy();
    const exp = runOptimizationExperiment({
      name: 'P51 Opt Integration',
      hypothesis: 'Real engine DSR variant pool check',
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      bars,
      baseConfig: makeP51Cfg(ds.id),
      mode: 'grid',
      objective: 'sharpe',
      trainPct: 60,
      valPct: 20,
      paramRanges: [
        { key: 'lookback', min: 2, max: 3, step: 1 },
        { key: 'holdBars', min: 1, max: 2, step: 1 },
      ],
      wfWindows: 2,
      seed: 663,
    });
    const isVariants = exp.variants.filter((v) => v.splitLabel === 'IS');
    const allHaveDaily = isVariants.length === 4 && isVariants.every((v) => v.dailySharpe !== undefined && v.dailyReturnPeriodsT !== undefined);

    const dupRun = {
      id: 'P51-DUP',
      label: 'Dup IS',
      strategyId: strategy.id,
      strategyVersionId: version.id,
      datasetId: ds.id,
      symbol: p51Inst.symbol,
      timeframe: ds.timeframe,
      status: 'completed' as const,
      splitTag: 'IS' as const,
      config: makeP51Cfg(ds.id, {
        params: { ...isVariants[0].params },
        startDateUtc: exp.isDateStartUtc ?? '',
        endDateUtc: exp.isDateEndUtc ?? '',
      }),
      metrics: {
        sharpeRatio: 9.9,
        dailyReturnStats: {
          grouping: 'cme_trade_date' as const,
          periodsT: isVariants[0].dailyReturnPeriodsT ?? 0,
          meanReturn: 0.001,
          returnStd: 0.01,
          perPeriodSharpe: isVariants[0].dailySharpe ?? null,
          annualizedSharpe: isVariants[0].dailySharpeAnnualized ?? null,
          skewness: isVariants[0].dailySkewness ?? null,
          kurtosis: isVariants[0].dailyKurtosis ?? null,
          periodsPerYear: 250,
          dateStart: exp.isDateStartUtc?.slice(0, 10) ?? null,
          dateEnd: exp.isDateEndUtc?.slice(0, 10) ?? null,
          dateRangeKey:
            exp.isDateStartUtc && exp.isDateEndUtc
              ? `${exp.isDateStartUtc.slice(0, 10)}:${exp.isDateEndUtc.slice(0, 10)}`
              : null,
        },
      },
    };
    const valRun = { ...dupRun, id: 'P51-VAL', splitTag: 'VAL' as const, config: { ...dupRun.config, params: { lookback: 9, holdBars: 9 } } };
    const oosRun = { ...dupRun, id: 'P51-OOS', splitTag: 'OOS' as const, config: { ...dupRun.config, params: { lookback: 8, holdBars: 8 } } };
    const otherDsRun = { ...dupRun, id: 'P51-OTHER', datasetId: 'other-ds', config: { ...dupRun.config, datasetId: 'other-ds', params: { lookback: 7, holdBars: 7 } } };

    const pool = collectDistinctStrategyVariants({
      strategyId: strategy.id,
      runs: [dupRun, valRun, oosRun, otherDsRun] as any,
      experiments: [exp],
      periodsPerYear: 250,
      matchDatasetId: ds.id,
      matchDateRange:
        exp.isDateStartUtc && exp.isDateEndUtc
          ? { startUtc: exp.isDateStartUtc, endUtc: exp.isDateEndUtc, timeframe: ds.timeframe, symbol: p51Inst.symbol }
          : undefined,
    });

    const lead = isVariants[0];
    const dsr = computeDsr({
      sr: lead.dailySharpe ?? NaN,
      t: lead.dailyReturnPeriodsT ?? 0,
      skew: lead.dailySkewness ?? NaN,
      kurt: lead.dailyKurtosis ?? NaN,
      variantSharpes: pool.variants.map((v) => v.perPeriodSharpe),
    });

    const passed =
      allHaveDaily &&
      Boolean(exp.isDateStartUtc && exp.isDateEndUtc) &&
      pool.variants.length === 4 &&
      pool.deduplicatedCount === 1 &&
      pool.excludedSplitCount >= 2 &&
      pool.excludedDateMismatchCount >= 1 &&
      dsr.trialsN === 4 &&
      (dsr.status === 'ok' ? Number.isFinite(dsr.dsr) : dsr.reason.length > 0);

    results.push(
      makeResult(
        'GT-AN-29',
        'Real-engine optimization -> stored dailySharpe -> IS-only dedup DSR',
        'N=4 dedup=1 exclSplit>=2 exclDs>=1 dsrTrialsN=4',
        `N=${pool.variants.length} dedup=${pool.deduplicatedCount} exclSplit=${pool.excludedSplitCount} exclDs=${pool.excludedDateMismatchCount} dsr=${dsr.status}(${dsr.trialsN})`,
        passed
      )
    );
  }

  // GT-AN-30: Real-engine Holdout Lock enforcement (backtest, date-in-tail block, opt/WF, logged unseal)
  {
    const bars = makeMultiDayBars(60);
    const ds = makeP51Dataset('p51-ds-30', bars);
    const { strategy, version } = makeP51Strategy();
    const lock = createDefaultHoldoutLock(ds.id, 20, '2026-12-24T00:00:00.000Z');
    const split = computeHoldoutSplit(bars.length, 20);
    const tailStartTs = bars[split.holdoutStartIndex].timestampUtc;
    const tailEndTs = bars[bars.length - 1].timestampUtc;

    // 1. Sealed backtest trims tail bars
    const sealedBt = runBacktest({
      runId: 'P51-HLD-BT',
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      bars,
      holdoutLock: lock,
      config: makeP51Cfg(ds.id),
    });

    // 2. Sealed backtest targeting ONLY tail bars is blocked
    const blockedBt = runBacktest({
      runId: 'P51-HLD-BLK',
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      bars,
      holdoutLock: lock,
      config: makeP51Cfg(ds.id, { startDateUtc: tailStartTs, endDateUtc: tailEndTs }),
    });

    // 3. Sealed optimization & walk-forward never touch tail bars
    const sealedOpt = runOptimizationExperiment({
      name: 'P51 Sealed Opt',
      hypothesis: 'Holdout lock enforcement',
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      bars,
      holdoutLock: lock,
      baseConfig: makeP51Cfg(ds.id),
      mode: 'grid',
      objective: 'sharpe',
      trainPct: 60,
      valPct: 20,
      paramRanges: [{ key: 'lookback', min: 2, max: 3, step: 1 }],
      wfWindows: 2,
      seed: 663,
    });
    const wfBeforeTail = (sealedOpt.walkForwardWindows ?? []).every(
      (w) => Date.parse(w.oosEndUtc) < Date.parse(tailStartTs)
    );

    // 4. Explicit logged unseal allows holdout tail evaluation
    const unsealed = unsealHoldoutLock(lock, {
      strategyVersion: version.version,
      params: version.defaultParams,
      note: 'GT-AN-30 explicit unseal test',
      nowIso: '2026-12-24T01:00:00.000Z',
    });
    const evalBt = runBacktest({
      runId: 'P51-HLD-EVAL',
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      bars: bars.slice(split.holdoutStartIndex),
      holdoutLock: unsealed,
      allowHoldoutEvaluation: true,
      splitTag: 'OOS',
      config: makeP51Cfg(ds.id, { startDateUtc: tailStartTs, endDateUtc: tailEndTs }),
    });

    const passed =
      sealedBt.summary.totalBars === split.isBarCount &&
      blockedBt.summary.status === 'failed' &&
      blockedBt.artifacts.decisionLog.some((d) => d.action === 'HOLDOUT_BLOCKED') &&
      sealedOpt.holdoutExcludedBars === split.holdoutBarCount &&
      wfBeforeTail &&
      unsealed.unsealLog.length === 1 &&
      Boolean(unsealed.firstViewedAtUtc) &&
      evalBt.summary.status === 'completed' &&
      evalBt.summary.totalBars === split.holdoutBarCount;

    results.push(
      makeResult(
        'GT-AN-30',
        'Real-engine Holdout Lock enforcement (backtest, opt/WF, logged unseal)',
        `isBars=${split.isBarCount} blocked=failed excl=${split.holdoutBarCount} wfOk=true eval=completed(${split.holdoutBarCount})`,
        `isBars=${sealedBt.summary.totalBars} blocked=${blockedBt.summary.status}(${blockedBt.artifacts.decisionLog.some((d) => d.action === 'HOLDOUT_BLOCKED')}) excl=${sealedOpt.holdoutExcludedBars} wfOk=${wfBeforeTail} log=${unsealed.unsealLog.length} eval=${evalBt.summary.status}(${evalBt.summary.totalBars})`,
        passed
      )
    );
  }

  // GT-AN-31: Strategy Summary parity with core analytics, 0-trade honesty, sealed holdout masking & tear sheet export
  {
    const bars = makeMultiDayBars(40);
    const ds = makeP51Dataset('p51-ds-31', bars);
    const { strategy, version } = makeP51Strategy();
    const unsealedLock = unsealHoldoutLock(
      createDefaultHoldoutLock(ds.id, 20, '2026-12-24T00:00:00.000Z'),
      {
        strategyVersion: version.version,
        params: version.defaultParams,
        note: 'GT-AN-31 parity run',
        nowIso: '2026-12-24T00:10:00.000Z',
      }
    );
    const propCfg: PropFirmConfig = {
      accountSize: 50_000,
      profitTarget: 3_000,
      maxDrawdown: 2_000,
      dailyLossLimit: 1_000,
      drawdownMode: 'trailing_eod',
      maxTradingDays: 40,
      paths: 200,
      seed: 6631,
    };

    const runRes = runBacktest({
      runId: 'GT31-RUN',
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      bars,
      holdoutLock: unsealedLock,
      allowHoldoutEvaluation: true,
      config: makeP51Cfg(ds.id),
    });

    const summary = buildStrategySummary({
      run: runRes.summary,
      artifacts: runRes.artifacts,
      bars,
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      runs: [runRes.summary],
      experiments: [],
      isCfd: false,
      tickValue: p51Inst.tickValue,
      periodsPerYearInput: 250,
      timezone: 'UTC',
      holdoutLock: unsealedLock,
      thresholds: DEFAULT_EVIDENCE_THRESHOLDS,
      paperChecklist: DEFAULT_PAPER_CHECKLIST,
      propConfig: propCfg,
    });

    const directMetrics = computeTradeReturnMetrics(
      runRes.artifacts.trades,
      runRes.artifacts.equityCurve,
      {
        assetClass: 'futures',
        accountSize: runRes.summary.config.initialCapital,
        periodsPerYear: 250,
        riskFreeRatePerPeriod: 0,
        sortinoTargetPerPeriod: 0,
      }
    );
    const directDd = computeDrawdownAnalysis(runRes.artifacts.equityCurve);
    const directDaily = runRes.summary.metrics.dailyReturnStats ?? computeDailyReturnStats(
      runRes.artifacts.equityCurve,
      { assetClass: 'futures', periodsPerYear: 250 }
    );
    const directPsr = computePsr({
      sr: directDaily.perPeriodSharpe ?? NaN,
      srStar: 0,
      t: directDaily.periodsT,
      skew: directDaily.skewness ?? NaN,
      kurt: directDaily.kurtosis ?? NaN,
      returnStd: directDaily.returnStd ?? undefined,
    });
    const directCost = computeCostStressGrid({
      trades: runRes.artifacts.trades,
      tickValue: p51Inst.tickValue,
      isCfd: false,
      baseSpreadCostPerTrade: 0,
    });
    const directConc = computeConcentrationTests(runRes.artifacts.trades);
    const directProp = runPropFirmSimulation(runRes.artifacts.trades, propCfg);

    const eqOpt = (a: number | null, b: number | null) =>
      a === null && b === null ? true : a !== null && b !== null && Math.abs(a - b) < 1e-9;

    const parityOk =
      runRes.artifacts.trades.length > 0 &&
      Math.abs(summary.metrics.netProfit - directMetrics.netProfit) < 1e-9 &&
      eqOpt(summary.metrics.expectancyUsd, directMetrics.expectancyUsd) &&
      eqOpt(summary.metrics.profitFactor, directMetrics.profitFactor) &&
      eqOpt(summary.metrics.winRate, directMetrics.winRate) &&
      eqOpt(summary.metrics.sharpe, directMetrics.sharpe) &&
      eqOpt(summary.drawdown.maxDrawdown?.depthPct ?? null, directDd.maxDrawdown?.depthPct ?? null) &&
      summary.robustness.psr.status === directPsr.status &&
      (summary.robustness.psr.status === 'ok' && directPsr.status === 'ok'
        ? Math.abs(summary.robustness.psr.psr - directPsr.psr) < 1e-9
        : true) &&
      eqOpt(
        summary.robustness.costStress.breakEvenExtraSlippageTicks,
        directCost.breakEvenExtraSlippageTicks
      ) &&
      summary.robustness.concentration.length === directConc.length &&
      summary.propCheck.result?.passRatePct === directProp?.passRatePct;

    // 2. Sealed holdout masking
    const sealedLock = createDefaultHoldoutLock(ds.id, 20, '2026-12-24T00:00:00.000Z');
    const sealedSummary = buildStrategySummary({
      run: runRes.summary,
      artifacts: runRes.artifacts,
      bars,
      strategy,
      version,
      dataset: ds,
      instrument: p51Inst,
      runs: [runRes.summary],
      experiments: [],
      isCfd: false,
      tickValue: p51Inst.tickValue,
      periodsPerYearInput: 250,
      timezone: 'UTC',
      holdoutLock: sealedLock,
      thresholds: DEFAULT_EVIDENCE_THRESHOLDS,
      paperChecklist: DEFAULT_PAPER_CHECKLIST,
      propConfig: propCfg,
    });
    const sealedOk =
      sealedSummary.equity.holdoutSealed === true &&
      sealedSummary.equity.holdoutHiddenPoints > 0 &&
      sealedSummary.equity.points.every((p) => p.segment === 'IS') &&
      sealedSummary.robustness.holdoutToIsRatio === null;

    // 3. Zero-trade honesty check
    const noTradeStrategy: Strategy = {
      ...strategy,
      id: 'p51-notrade',
      name: 'No Trade Fixture',
    };
    const noTradeVersion: StrategyVersion = {
      ...version,
      id: 'p51-notrade-v1',
      code: 'return null;',
    };
    const zeroRes = runBacktest({
      runId: 'GT31-ZERO',
      strategy: noTradeStrategy,
      version: noTradeVersion,
      dataset: ds,
      instrument: p51Inst,
      bars,
      holdoutLock: sealedLock,
      config: makeP51Cfg(ds.id, { strategyId: noTradeStrategy.id, strategyVersionId: noTradeVersion.id }),
    });
    const zeroSummary = buildStrategySummary({
      run: zeroRes.summary,
      artifacts: zeroRes.artifacts,
      bars,
      strategy: noTradeStrategy,
      version: noTradeVersion,
      dataset: ds,
      instrument: p51Inst,
      runs: [zeroRes.summary],
      experiments: [],
      isCfd: false,
      tickValue: p51Inst.tickValue,
      periodsPerYearInput: 250,
      timezone: 'UTC',
      holdoutLock: sealedLock,
      thresholds: DEFAULT_EVIDENCE_THRESHOLDS,
      paperChecklist: DEFAULT_PAPER_CHECKLIST,
      propConfig: propCfg,
    });
    const zeroOk =
      zeroSummary.hasTrades === false &&
      zeroSummary.warnings.some((w) => w.id === 'no_trades') &&
      zeroSummary.metrics.profitFactor === null &&
      zeroSummary.metrics.expectancyUsd === null &&
      zeroSummary.metrics.winRate === null &&
      zeroSummary.propCheck.result === null &&
      Boolean(zeroSummary.propCheck.unavailableReason) &&
      zeroSummary.nextTests.length > 0;

    // 4. Extended tear sheet export includes Strategy Summary sections & zero forbidden words
    const html = buildOnePageTearSheetHtml({
      runId: summary.header.runId,
      strategyName: summary.header.strategyName,
      strategyVersion: summary.header.strategyVersion,
      symbol: summary.header.instrumentSymbol,
      timeframe: summary.header.timeframe,
      datasetName: summary.header.datasetName,
      datasetFingerprint: summary.header.datasetFingerprint,
      codeHash: summary.header.codeHash,
      parameters: 'lookback=3',
      feesSummary: '$0.62/side',
      seed: 663,
      engineVersion: summary.header.engineVersion,
      netPnl: summary.metrics.netProfit,
      returnPct: 0,
      sharpeRatio: summary.metrics.sharpe,
      maxDrawdownPct: summary.drawdown.maxDrawdown?.depthPct ?? 0,
      profitFactor: summary.metrics.profitFactor,
      winRatePct: (summary.metrics.winRate ?? 0) * 100,
      tradeCount: summary.metrics.tradeCount,
      expectancyUsd: summary.metrics.expectancyUsd ?? 0,
      equityPoints: sealedSummary.equity.points.map((p) => ({ equity: p.equity, drawdownPct: Math.abs(p.drawdownPct) })),
      monthlyBars: [],
      scorecard: sealedSummary.verdict.scorecard,
      warnings: sealedSummary.warnings.map((w) => ({ label: w.label, detail: w.detail, severity: w.severity })),
      holdoutSealed: true,
      holdoutLabel: '20% HIDDEN',
      robustnessSummary: [{ label: 'PSR', value: 'Not available' }],
      propSummary: [{ label: 'Prop Check', value: 'Not available' }],
      strategyCard: { rules: [{ label: 'Entry Rule', value: 'Test' }], parameters: [], fees: [] },
      nextTests: sealedSummary.nextTests.map((n) => ({ priority: n.priority, status: n.status, title: n.title, action: n.action })),
    });
    const exportOk =
      html.includes('SEALED') &&
      html.includes('Robustness Summary') &&
      html.includes('What to Test Next') &&
      !/\b(safe|guaranteed|proven|approved)\b/i.test(html);

    const passed = parityOk && sealedOk && zeroOk && exportOk;
    results.push(
      makeResult(
        'GT-AN-31',
        'Strategy Summary parity with analytics, 0-trade honesty, sealed holdout & tear sheet',
        'parity=true sealed=true zero=true export=true',
        `parity=${parityOk} sealed=${sealedOk}(hidden=${sealedSummary.equity.holdoutHiddenPoints}) zero=${zeroOk} export=${exportOk}`,
        passed
      )
    );
  }

  // GT-AN-32: Pitch Deck export gate, draft watermark on all slides, no invented terms, P&L reconciliation & blank date fix
  {
    // 1. Export gate blocks synthetic, Insufficient, non-positive expectancy, and missing key tests
    const basePassGate = {
      sourceType: 'imported',
      evidenceLevel: 'Preliminary' as const,
      expectancyUsd: 42.5,
      tradeCount: 55,
      hasBootstrap: true,
      hasMonteCarlo: true,
      hasWalkForward: true,
      hasCostStress: true,
    };
    const gPass = evaluatePitchExportGate(basePassGate);
    const gSynth = evaluatePitchExportGate({ ...basePassGate, sourceType: 'synthetic' });
    const gInsuff = evaluatePitchExportGate({ ...basePassGate, evidenceLevel: 'Insufficient' });
    const gNegExp = evaluatePitchExportGate({ ...basePassGate, expectancyUsd: -5 });
    const gZeroTr = evaluatePitchExportGate({ ...basePassGate, tradeCount: 0, expectancyUsd: null });
    const gNoTests = evaluatePitchExportGate({
      ...basePassGate,
      hasBootstrap: false,
      hasMonteCarlo: false,
      hasWalkForward: false,
      hasCostStress: false,
    });
    const gateOk =
      gPass.canExportInvestor &&
      gPass.blockers.length === 0 &&
      !gSynth.canExportInvestor &&
      gSynth.blockers.some((b) => b.toLowerCase().includes('synthetic')) &&
      !gInsuff.canExportInvestor &&
      gInsuff.blockers.some((b) => b.includes('Insufficient')) &&
      !gNegExp.canExportInvestor &&
      gNegExp.blockers.some((b) => b.toLowerCase().includes('not positive')) &&
      !gZeroTr.canExportInvestor &&
      !gNoTests.canExportInvestor &&
      gNoTests.blockers.some((b) => b.includes('Bootstrap') && b.includes('Monte Carlo') && b.includes('Walk-forward') && b.includes('Cost stress'));

    // 2. P&L reconciliation: synthetic open position snapshot + real-engine run output
    const openRecon = computePnlReconciliation({
      initialCapital: 100_000,
      trades: [{ netPnl: 1200 }, { netPnl: -300 }], // closed = +900
      equityCurve: [
        { equity: 100_900, realisedPnl: 900, unrealisedPnl: 0, positionQty: 0 },
        { equity: 101_350, realisedPnl: 900, unrealisedPnl: 450, positionQty: 1 },
      ],
    });
    const openReconOk =
      openRecon.closedTradePnl === 900 &&
      openRecon.openPositionPnl === 450 &&
      openRecon.totalAccountPnl === 1350 &&
      openRecon.isReconciled &&
      openRecon.hasOpenPosition;

    const bars32 = makeMultiDayBars(25);
    const ds32 = makeP51Dataset('p51-ds-32', bars32);
    const { strategy: s32, version: v32 } = makeP51Strategy();
    const res32 = runBacktest({
      runId: 'GT32-REAL',
      strategy: s32,
      version: v32,
      dataset: ds32,
      instrument: p51Inst,
      bars: bars32,
      config: makeP51Cfg(ds32.id),
    });
    const realRecon = computePnlReconciliation({
      initialCapital: res32.summary.config.initialCapital,
      trades: res32.artifacts.trades,
      equityCurve: res32.artifacts.equityCurve,
      reportedNetPnl: res32.summary.metrics.netPnl,
    });
    const realReconOk =
      Math.abs(realRecon.closedTradePnl + realRecon.openPositionPnl - realRecon.totalAccountPnl) < 0.02 &&
      realRecon.isReconciled;

    // 3. Blank config dates resolve from dataset/equity/bars
    const resolvedRange = resolveRunDateRange({
      run: { config: { ...res32.summary.config, startDateUtc: '', endDateUtc: '' } },
      dataset: ds32,
      equityCurve: res32.artifacts.equityCurve,
      bars: bars32,
    });
    const dateOk = resolvedRange.start.length === 10 && resolvedRange.end.length === 10 && resolvedRange.label.includes(' to ');

    // 4. HTML export: draft watermark on all 12 slides, 16:9 + 1-per-page print CSS, zero invented terms, Investor has zero watermarks
    const sc32 = evaluateEvidenceScorecard(
      {
        tradeCount: 55,
        expectancyUsd: 42.5,
        bootstrapExpLower95Usd: 10,
        profitFactor: 1.4,
        mcP95DrawdownPct: 12,
        holdoutLock: createDefaultHoldoutLock(ds32.id),
        holdoutToIsRatio: null,
        walkForwardEfficiency: 0.7,
        oosProfitablePct: 75,
        expectancyAt2xCostsUsd: 15,
        expectancyExclTop3Usd: 12,
        psrPct: 92,
        dsrPct: 80,
        dsrTrialsN: 4,
        dsrNaReason: null,
        profitableYearsPct: 100,
        yearCount: 1,
        paramStabilityScore: 0.7,
        paramClassification: 'PLATEAU',
        paperChecklist: DEFAULT_PAPER_CHECKLIST,
      },
      DEFAULT_EVIDENCE_THRESHOLDS
    );
    const payload32 = {
      runId: res32.summary.id,
      strategyName: s32.name,
      strategyVersion: v32.version,
      category: s32.category,
      symbol: p51Inst.symbol,
      timeframe: '1h',
      dateStart: resolvedRange.start,
      dateEnd: resolvedRange.end,
      datasetName: ds32.name,
      dataSourceLabel: 'Historical market data',
      sourceType: 'imported',
      datasetFingerprint: res32.summary.datasetFingerprint,
      codeHash: res32.summary.strategyCodeHash,
      engineVersion: res32.summary.engineVersion,
      parameters: '{}',
      feesSummary: '$0.62/side',
      executionTiming: 'next_bar_open',
      ambiguousBarRule: 'stop_first',
      seed: 663,
      initialCapital: res32.summary.config.initialCapital,
      meta: { ...DEFAULT_PITCH_META },
      pnlReconciliation: realRecon,
      benchmarkReturnPct: 2.5,
      metrics: {
        netPnl: res32.summary.metrics.netPnl,
        returnPct: res32.summary.metrics.returnPct,
        cagrPct: null,
        sharpeRatio: 1.2,
        sortinoRatio: 1.6,
        calmarRatio: null,
        maxDrawdownPct: 5,
        maxDrawdownAbs: 2500,
        profitFactor: 1.4,
        winRatePct: 54,
        payoffRatio: 1.2,
        expectancyUsd: 42.5,
        tradeCount: 55,
        exposurePct: 20,
        recoveryFactorLabel: '2.0',
        sqn: 1.5,
        skewness: 0.1,
        excessKurtosis: 0.5,
        tailRatio: 1.2,
        ulcerIndex: 2.1,
      },
      rigor: {
        psrPct: 92,
        dsrPct: 80,
        dsrTrialsN: 4,
        dsrSr0: 0.05,
        dsrV: 0.001,
        dsrT: 200,
        deduplicatedReruns: 1,
        bsExpLow95: 10,
        bsExpHigh95: 75,
        mcP95DdPct: 12,
        wfe: 0.7,
        oosProfitablePct: 75,
        paramClassification: 'PLATEAU',
        paramStabilityScore: 0.7,
        holdoutStatus: 'SEALED (20% reserved)',
      },
      equityPoints: res32.artifacts.equityCurve.slice(0, 20).map((pt) => ({
        timestampUtc: pt.timestampUtc,
        equity: pt.equity,
        drawdownPct: pt.drawdownPct,
        benchmarkEquity: pt.equity * 0.99,
      })),
      monthlyMatrix: computeMonthlyReturnsMatrix(res32.artifacts.trades, 50_000),
      histogram: [{ label: '+$50', count: 5, isPositive: true }],
      concentration: [{ label: 'All Trades', expectancyUsd: 42.5, netPnl: 2337, tradeCount: 55 }],
      stressRows: [{ label: 'Baseline', expectancyUsd: 42.5, netPnl: 2337 }],
      allocationSample: computeInvestorAllocationModel({
        allocationUsd: 100_000,
        baseInitialCapital: 50_000,
        riskScale: 1,
        mgmtFeeAnnualPct: 0,
        perfFeePct: 0,
        highWaterMark: true,
        equityPoints: [],
      }),
      scorecard: sc32,
      qaItems: buildPitchQaItems({
        tradeCount: 55,
        sharpeRatio: 1.2,
        psrPct: 92,
        dsrPct: 80,
        dsrTrialsN: 4,
        deduplicatedReruns: 1,
        wfe: 0.7,
        oosProfitablePct: 75,
        holdoutSealed: true,
        holdoutContaminatedAtUtc: null,
        holdoutToIsRatio: null,
        expectancyUsd: 42.5,
        expectancy2xCostsUsd: 15,
        breakEvenExtraTicks: 2,
        expectancyExclTop3Usd: 12,
        expectancyExclTop1Usd: 30,
        maxDrawdownPct: 5,
        maxDrawdownAbs: 2500,
        mcP95DdPct: 12,
        ulcerIndex: 2.1,
        profitableYearsPct: 100,
        yearCount: 1,
        paperWeeks: 0,
        paperTrades: 0,
        paperLiveExpectancyUsd: null,
      }),
    };
    const draftHtml = buildStandalonePitchDeckHtml(payload32, 'internal_draft');
    const investorHtml = buildStandalonePitchDeckHtml(payload32, 'investor');
    const wmCountDraft = (draftHtml.match(/<div class="wm">/g) ?? []).length;
    const wmCountInv = (investorHtml.match(/<div class="wm">/g) ?? []).length;
    const htmlOk =
      wmCountDraft === 12 &&
      wmCountInv === 0 &&
      draftHtml.includes('aspect-ratio:16/9') &&
      draftHtml.includes('13.333in 7.5in landscape') &&
      draftHtml.includes(SCORECARD_DISCLAIMER) &&
      draftHtml.includes('Data source: Historical market data') &&
      draftHtml.includes('Closed-Trade P&amp;L') &&
      draftHtml.includes('Open-Position P&amp;L') &&
      !draftHtml.includes('Quarterly / per mandate agreement') &&
      !draftHtml.includes('Segregated institutional brokerage account') &&
      !/\b(safe|guaranteed|proven|approved)\b/i.test(draftHtml) &&
      !/\b(safe|guaranteed|proven|approved)\b/i.test(investorHtml);

    const passed = gateOk && openReconOk && realReconOk && dateOk && htmlOk;
    results.push(
      makeResult(
        'GT-AN-32',
        'Pitch Deck export gate, P&L reconciliation, blank date fix, draft watermark & disclosures',
        'gate=true openRecon=true realRecon=true date=true html=true',
        `gate=${gateOk} openRecon=${openReconOk} realRecon=${realReconOk} date=${dateOk} html=${htmlOk}(wmDraft=${wmCountDraft},wmInv=${wmCountInv})`,
        passed
      )
    );
  }

  return results;
}
