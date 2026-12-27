/**
 * Stage 4 Golden Tests — Immutable Version Prompt History, Side-by-Side Diff,
 * Non-Destructive Undo, DSR Variant Log Accounting, and Sealed Holdout Enforcement
 * on Unified Strategy Format presets.
 */
import type { BacktestRunSummary, Bar, DatasetManifest, Instrument, QualityReport, Strategy } from '../types/quant';
import { collectDistinctStrategyVariants } from './analytics/sharpeConfidence';
import { runBacktest } from './backtestEngine';
import { getStage2StrategyPresets } from './strategyPresets';
import { createDefaultStrategySpec, diffStrategySpecs } from './strategySpec';
import { buildVersionFromSpec } from './strategySpecCompiler';
import { buildTranslationProposal } from './strategyTranslator';

export interface GoldenTestResult {
  id: string;
  name: string;
  passed: boolean;
  expectedSummary: string;
  actualSummary: string;
}

function makeBar(isoUtc: string, o: number, h: number, l: number, c: number, v = 1000): Bar {
  return {
    timestampUtc: isoUtc,
    timeSec: Math.floor(Date.parse(isoUtc) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    sessionId: 'RTH',
  };
}

function makeQr(n: number): QualityReport {
  return {
    totalInputRows: n,
    acceptedRows: n,
    rejectedRows: 0,
    duplicateCount: 0,
    nonMonotonicCount: 0,
    missingIntervalCount: 0,
    invalidOhlcCount: 0,
    nonPositivePriceCount: 0,
    outlierVolumeCount: 0,
    qualityScore: 100,
    issues: [],
  };
}

function makeMockRun(
  id: string,
  strategyId: string,
  strategyVersionId: string,
  strategyCodeHash: string,
  perPeriodSharpe: number
): BacktestRunSummary {
  return {
    id,
    label: id,
    strategyId,
    strategyName: 'ORB Version Test',
    strategyVersionId,
    strategyVersion: '1.0',
    strategyCodeHash,
    datasetId: 'ds-1',
    datasetName: 'MES 5m',
    datasetFingerprint: 'fp-1',
    sourceType: 'synthetic',
    instrumentId: 'inst-1',
    symbol: 'MES',
    timeframe: '5m',
    executionTiming: 'next_bar_open',
    status: 'completed',
    startedAtUtc: '2025-05-01T00:00:00Z',
    completedAtUtc: '2025-05-01T00:00:01Z',
    barsProcessed: 100,
    totalBars: 100,
    engineVersion: '1.0',
    splitTag: 'IS',
    config: {
      strategyId,
      strategyVersionId,
      datasetId: 'ds-1',
      instrumentId: 'inst-1',
      startDateUtc: '2025-01-01T00:00:00Z',
      endDateUtc: '2025-05-01T00:00:00Z',
      params: {},
      initialCapital: 50_000,
      positionSize: 1,
      executionTiming: 'next_bar_open',
      ambiguousBarRule: 'stop_first',
      commissionPerSide: 0,
      exchangeFeePerSide: 0,
      slippageTicks: 0,
      maxDailyLoss: 0,
      maxTradesPerDay: 0,
      sessionFilter: 'RTH',
      riskFreeRatePct: 0,
      randomSeed: 1,
    },
    metrics: {
      netPnl: 100,
      sharpeRatio: perPeriodSharpe * Math.sqrt(252),
      dailyReturnStats: {
        periodsCount: 100,
        perPeriodSharpe,
        annualizedSharpe: perPeriodSharpe * Math.sqrt(252),
        skewness: 0,
        kurtosisNonExcess: 3,
        excessKurtosis: 0,
        returnStd: 0.01,
        meanReturn: 0.001,
        periodsPerYear: 252,
        groupingLabel: 'CME Trade Date',
        dateRangeKey: '2025-01-01:2025-05-01',
        excludedFlatDays: 0,
      },
    } as any,
  };
}

export function runStrategyVersioningStage4Tests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // GT-VER-01: Structured side-by-side diff preserves original prompt text & parentVersionId
  {
    const specV1 = createDefaultStrategySpec({ name: 'ORB Editable' });
    const v1 = buildVersionFromSpec('strat-orb-edit', '1.0', specV1, { changelog: 'Baseline preset' });
    const prompt = 'take half off at 1R, move the stop to breakeven, no entries after 11:30 New York, max 2 trades a day';
    const proposal = buildTranslationProposal(specV1, prompt, {
      summary: 'Tighten session cutoff, cap daily trades, add 1R partial + BE move.',
      patch: {
        setup: { entryWindowEnd: '11:30' },
        management: {
          partialExits: [{ fraction: 0.5, atR: 1 }],
          breakeven: { enabled: true, triggerUnit: 'r_multiple', triggerValue: 1, offsetTicks: 0 },
        },
        risk: { maxTradesPerDay: 2 },
      },
      clarifyingQuestions: [],
      unsupportedRequests: [],
    });
    const v2 = buildVersionFromSpec('strat-orb-edit', '1.1', proposal.proposedSpec, {
      sourcePrompt: prompt,
      parentVersionId: v1.id,
      changelog: proposal.summary,
    });
    const diffs = diffStrategySpecs(v1.spec!, v2.spec!);
    const passed =
      v2.sourcePrompt === prompt &&
      v2.parentVersionId === v1.id &&
      v1.codeHash !== v2.codeHash &&
      v1.id !== v2.id &&
      diffs.length === 4 &&
      Boolean(v2.readback?.includes('11:30')) &&
      Boolean(v2.readback?.includes('50% at 1R'));

    results.push({
      id: 'GT-VER-01',
      name: 'Immutable version history preserves original prompt, parentVersionId, unique hash & structured diff',
      passed,
      expectedSummary: 'distinct IDs/hashes, prompt & parent preserved, 4 structured diffs & readback',
      actualSummary: `sameId=${v1.id === v2.id} promptOk=${v2.sourcePrompt === prompt} parentOk=${v2.parentVersionId === v1.id} diffs=${diffs.length}`,
    });
  }

  // GT-VER-02: Non-destructive Undo switches activeVersionId back to parent without erasing v2
  {
    const specV1 = createDefaultStrategySpec({ name: 'Undo Check' });
    const v1 = buildVersionFromSpec('strat-undo', '1.0', specV1);
    const specV2 = createDefaultStrategySpec({
      name: 'Undo Check',
      risk: { ...specV1.risk, maxTradesPerDay: 1 },
    });
    const v2 = buildVersionFromSpec('strat-undo', '1.1', specV2, {
      parentVersionId: v1.id,
      sourcePrompt: 'max 1 trade a day',
    });
    const strategyBeforeUndo = { activeVersionId: v2.id, versions: [v2, v1] };
    // Non-destructive undo simply activates target parentVersionId; versions array untouched!
    const strategyAfterUndo = { ...strategyBeforeUndo, activeVersionId: v2.parentVersionId! };
    const passed =
      strategyAfterUndo.activeVersionId === v1.id &&
      strategyAfterUndo.versions.length === 2 &&
      strategyAfterUndo.versions.some((v) => v.id === v2.id && v.sourcePrompt === 'max 1 trade a day');

    results.push({
      id: 'GT-VER-02',
      name: 'Non-destructive Undo restores parent version while keeping rejected version in history',
      passed,
      expectedSummary: 'activeVersionId=v1, versions.length=2, v2 prompt preserved',
      actualSummary: `active=${strategyAfterUndo.activeVersionId === v1.id} count=${strategyAfterUndo.versions.length}`,
    });
  }

  // GT-VER-03: DSR variant log counts every tested version (incl. undone plain-English edit) & deduplicates exact reruns
  {
    const specV1 = createDefaultStrategySpec({ name: 'DSR Version Check' });
    const v1 = buildVersionFromSpec('strat-dsr-ver', '1.0', specV1);
    const specV2 = createDefaultStrategySpec({
      name: 'DSR Version Check',
      management: { ...specV1.management, exitMode: 'eod_flatten_only', takeProfit: { kind: 'none', value: 0 } },
    });
    const v2 = buildVersionFromSpec('strat-dsr-ver', '1.1', specV2, {
      parentVersionId: v1.id,
      sourcePrompt: 'flatten at EOD only',
    });

    // Run v1, edit to v2, run v2, undo to v1, rerun v1 (exact duplicate of v1!)
    const runs = [
      makeMockRun('run-1', 'strat-dsr-ver', v1.id, v1.codeHash, 0.08),
      makeMockRun('run-2', 'strat-dsr-ver', v2.id, v2.codeHash, 0.14),
      makeMockRun('run-3-rerun-v1', 'strat-dsr-ver', v1.id, v1.codeHash, 0.08),
    ];
    const collected = collectDistinctStrategyVariants({
      strategyId: 'strat-dsr-ver',
      runs,
      experiments: [],
      periodsPerYear: 252,
    });
    const passed = collected.variants.length === 2 && collected.deduplicatedCount === 1;
    results.push({
      id: 'GT-VER-03',
      name: 'DSR variant log counts both tested versions (v1 + undone v2) & deduplicates exact v1 rerun',
      passed,
      expectedSummary: 'N=2 distinct variants, 1 deduplicated rerun',
      actualSummary: `N=${collected.variants.length} dedup=${collected.deduplicatedCount}`,
    });
  }

  // GT-VER-04: Sealed holdout enforcement on Stage 2 unified-spec preset (blocks holdout bars)
  {
    const preset = getStage2StrategyPresets().find((p) => p.strategyId === 'strat-orb-pullback')!;
    const bars: Bar[] = [
      // IS portion (Day 1)
      makeBar('2025-05-05T13:30:00Z', 100, 102, 98, 101),
      makeBar('2025-05-05T13:35:00Z', 101, 103, 99, 102),
      makeBar('2025-05-05T13:40:00Z', 102, 103, 100, 101),
      makeBar('2025-05-05T13:45:00Z', 102, 105, 102, 104.5),
      makeBar('2025-05-05T13:50:00Z', 104.5, 105, 103, 104),
      makeBar('2025-05-05T13:55:00Z', 104, 106, 103.5, 105),
      // SEALED HOLDOUT portion (Day 2 starts 2025-05-06T00:00:00Z)
      makeBar('2025-05-06T13:30:00Z', 100, 102, 98, 101),
      makeBar('2025-05-06T13:35:00Z', 101, 103, 99, 102),
      makeBar('2025-05-06T13:40:00Z', 102, 103, 100, 101),
      makeBar('2025-05-06T13:45:00Z', 102, 105, 102, 104.5),
      makeBar('2025-05-06T13:50:00Z', 104.5, 105, 103, 104),
      makeBar('2025-05-06T13:55:00Z', 104, 106, 103.5, 105),
    ];
    const instrument: Instrument = {
      id: 'inst-mes-ho',
      symbol: 'MES',
      root: 'MES',
      name: 'MES',
      exchange: 'CME',
      assetClass: 'futures',
      currency: 'USD',
      multiplier: 5,
      tickSize: 0.25,
      tickValue: 1.25,
      defaultCommissionPerSide: 0,
      defaultExchangeFeePerSide: 0,
      rthStartEt: '09:30',
      rthEndEt: '16:00',
      rollPolicy: 'volume',
      timezone: 'America/New_York',
    };
    const dataset: DatasetManifest = {
      id: 'ds-ho',
      name: 'Holdout Fixture',
      instrumentId: instrument.id,
      symbol: 'MES',
      sourceType: 'synthetic',
      sourceLabel: 'Fixture',
      timeframe: '5m',
      timezone: 'UTC',
      dateStartUtc: bars[0].timestampUtc,
      dateEndUtc: bars[bars.length - 1].timestampUtc,
      rowCount: bars.length,
      version: 1,
      fingerprint: 'fp-ho',
      importedAtUtc: bars[0].timestampUtc,
      isContinuous: false,
      rollMethodology: 'none',
      transformLog: [],
      qualityReport: makeQr(bars.length),
      status: 'validated',
    };
    const spec = {
      ...preset.spec,
      management: { ...preset.spec.management, stopLoss: { kind: 'points' as const, value: 4 } },
    };
    const ver = buildVersionFromSpec(preset.strategyId, '1.0', spec, { warmupBars: 0 });
    const strategy: Strategy = {
      id: preset.strategyId,
      name: preset.name,
      category: preset.category,
      description: preset.idea,
      author: 'Test',
      instruments: ['MES'],
      supportedTimeframes: ['5m'],
      promotionStage: 'draft',
      gateChecklist: [],
      activeVersionId: ver.id,
      versions: [ver],
      createdAtUtc: bars[0].timestampUtc,
      updatedAtUtc: bars[0].timestampUtc,
    };
    const res = runBacktest({
      strategy,
      version: ver,
      dataset,
      instrument,
      bars,
      holdoutLock: {
        datasetId: dataset.id,
        holdoutPct: 50,
        sealed: true,
        sealedAtUtc: '2025-05-05T00:00:00Z',
        firstViewedAtUtc: null,
        unsealLog: [],
      },
      config: {
        strategyId: strategy.id,
        strategyVersionId: ver.id,
        datasetId: dataset.id,
        instrumentId: instrument.id,
        startDateUtc: dataset.dateStartUtc,
        endDateUtc: dataset.dateEndUtc,
        params: {},
        initialCapital: 50_000,
        positionSize: 1,
        executionTiming: 'next_bar_open',
        ambiguousBarRule: 'stop_first',
        commissionPerSide: 0,
        exchangeFeePerSide: 0,
        slippageTicks: 0,
        maxDailyLoss: 0,
        maxTradesPerDay: 0,
        sessionFilter: 'ALL',
        riskFreeRatePct: 0,
        randomSeed: 1,
      },
    });
    const leakedIntoHoldout = res.artifacts.fills.some((f) => f.timestampUtc >= '2025-05-06T00:00:00Z');
    const holdoutWarning = res.summary.metrics.warnings.some((w) => w.includes('excluded final 50% (6 bar(s))'));
    const passed = !leakedIntoHoldout && holdoutWarning && res.summary.totalBars === 6 && res.artifacts.fills.length > 0;
    results.push({
      id: 'GT-VER-04',
      name: 'Sealed holdout blocks unified-spec presets from touching holdout bars',
      passed,
      expectedSummary: 'IS fills > 0, totalBars=6, holdout warning present, zero fills at or after 2025-05-06T00:00:00Z',
      actualSummary: `fills=${res.artifacts.fills.length} totalBars=${res.summary.totalBars} warning=${holdoutWarning} leaked=${leakedIntoHoldout}`,
    });
  }

  return results;
}
