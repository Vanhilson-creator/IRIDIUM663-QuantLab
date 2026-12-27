/**
 * Stage 1 Golden Tests — Unified Strategy Format, Safety Validator, Exit Mode,
 * and Optional Deterministic Backtest Engine Hooks.
 */
import type { Bar, DatasetManifest, Instrument, QualityReport, Strategy, StrategyVersion } from '../types/quant';
import { runBacktest } from './backtestEngine';
import {
  buildSpecReadback,
  createDefaultStrategySpec,
  detectUnsupportedCapabilities,
  diffStrategySpecs,
  hashStrategySpec,
  validateStrategySpec,
} from './strategySpec';
import { buildVersionFromSpec } from './strategySpecCompiler';

export interface GoldenTestResult {
  id: string;
  name: string;
  passed: boolean;
  expectedSummary: string;
  actualSummary: string;
}

function makeBar(isoUtc: string, o: number, h: number, l: number, c: number, v = 1000, sessionId: 'RTH' | 'ETH' = 'RTH'): Bar {
  return {
    timestampUtc: isoUtc,
    timeSec: Math.floor(Date.parse(isoUtc) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    sessionId,
  };
}

function makeQualityReport(count: number): QualityReport {
  return {
    totalInputRows: count,
    acceptedRows: count,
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

function makeFuturesFixture(bars: Bar[]): { instrument: Instrument; dataset: DatasetManifest; strategy: Strategy } {
  const instrument: Instrument = {
    id: 'inst-mes-spec',
    symbol: 'MES',
    root: 'MES',
    name: 'Micro E-mini S&P 500',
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
    id: 'ds-mes-spec',
    name: 'MES Spec Fixture',
    instrumentId: instrument.id,
    symbol: 'MES',
    sourceType: 'synthetic',
    sourceLabel: 'Hand-made fixture',
    timeframe: '5m',
    timezone: 'UTC',
    dateStartUtc: bars[0].timestampUtc,
    dateEndUtc: bars[bars.length - 1].timestampUtc,
    rowCount: bars.length,
    version: 1,
    fingerprint: 'fixture-spec-hash',
    importedAtUtc: bars[0].timestampUtc,
    isContinuous: false,
    rollMethodology: 'none',
    transformLog: [],
    qualityReport: makeQualityReport(bars.length),
    status: 'validated',
  };
  const strategy: Strategy = {
    id: 'strat-spec-test',
    name: 'Spec Test Strategy',
    category: 'custom',
    description: 'Unit test strategy',
    author: 'Test',
    instruments: ['MES'],
    supportedTimeframes: ['5m'],
    promotionStage: 'draft',
    gateChecklist: [],
    activeVersionId: '',
    versions: [],
    createdAtUtc: bars[0].timestampUtc,
    updatedAtUtc: bars[0].timestampUtc,
  };
  return { instrument, dataset, strategy };
}

function baseConfig(strategy: Strategy, version: StrategyVersion, dataset: DatasetManifest, instrument: Instrument) {
  return {
    strategyId: strategy.id,
    strategyVersionId: version.id,
    datasetId: dataset.id,
    instrumentId: instrument.id,
    startDateUtc: dataset.dateStartUtc,
    endDateUtc: dataset.dateEndUtc,
    params: {},
    initialCapital: 50_000,
    positionSize: 1,
    executionTiming: 'next_bar_open' as const,
    ambiguousBarRule: 'stop_first' as const,
    commissionPerSide: 0,
    exchangeFeePerSide: 0,
    slippageTicks: 0,
    maxDailyLoss: 0,
    maxTradesPerDay: 0,
    sessionFilter: 'ALL' as const,
    riskFreeRatePct: 0,
    randomSeed: 1,
  };
}

export function runStrategySpecStage1Tests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // GT-SPEC-01: Default spec validation, readback, diff & canonical hash
  {
    const spec = createDefaultStrategySpec({ name: 'Baseline Spec' });
    const v = validateStrategySpec(spec);
    const readback = buildSpecReadback(spec);
    const h1 = hashStrategySpec(spec);
    const h2 = hashStrategySpec({ ...spec, setup: { ...spec.setup } });
    const modified = createDefaultStrategySpec({
      name: 'Baseline Spec',
      management: { ...spec.management, exitMode: 'eod_flatten_only', takeProfit: { kind: 'none', value: 0 } },
    });
    const diffs = diffStrategySpecs(spec, modified);
    const passed =
      v.valid &&
      v.errors.length === 0 &&
      h1 === h2 &&
      readback.includes('Setup:') &&
      readback.includes('Entry:') &&
      readback.includes('Management:') &&
      readback.includes('Exit mode:') &&
      readback.includes('Risk:') &&
      readback.includes('Costs:') &&
      diffs.some((d) => d.path === 'management.exitMode') &&
      diffs.some((d) => d.path === 'management.takeProfit');
    results.push({
      id: 'GT-SPEC-01',
      name: 'UnifiedStrategySpec default validation, readback, diff & canonical hash',
      passed,
      expectedSummary: 'valid=true, stable hash, full 5-section readback, exitMode & target diffs detected',
      actualSummary: `valid=${v.valid} hashEq=${h1 === h2} diffs=${diffs.map((d) => d.path).join(',')}`,
    });
  }

  // GT-SPEC-02: Safety validator catches conflicts & enforces stop/no-stop confirmation
  {
    const noStopUnconfirmed = createDefaultStrategySpec({
      management: {
        ...createDefaultStrategySpec().management,
        stopLoss: { kind: 'none', value: 0 },
        noStopConfirmed: false,
        takeProfit: { kind: 'points', value: 10 },
      },
    });
    const noStopConfirmedOk = createDefaultStrategySpec({
      management: {
        ...createDefaultStrategySpec().management,
        stopLoss: { kind: 'none', value: 0 },
        noStopConfirmed: true,
        exitMode: 'target_only',
        takeProfit: { kind: 'points', value: 10 },
      },
    });
    const eodConflict = createDefaultStrategySpec({
      management: {
        ...createDefaultStrategySpec().management,
        exitMode: 'eod_flatten_only',
        takeProfit: { kind: 'r_multiple', value: 2 },
      },
    });
    const targetOnlyNoTarget = createDefaultStrategySpec({
      management: {
        ...createDefaultStrategySpec().management,
        exitMode: 'target_only',
        takeProfit: { kind: 'none', value: 0 },
      },
    });
    const badWindow = createDefaultStrategySpec({
      setup: { ...createDefaultStrategySpec().setup, entryWindowStart: '14:00', entryWindowEnd: '10:00' },
    });
    const badPartials = createDefaultStrategySpec({
      management: {
        ...createDefaultStrategySpec().management,
        partialExits: [
          { fraction: 0.6, atR: 1 },
          { fraction: 0.6, atR: 1.5 },
        ],
      },
    });
    const badRWithoutStop = createDefaultStrategySpec({
      management: {
        ...createDefaultStrategySpec().management,
        stopLoss: { kind: 'none', value: 0 },
        noStopConfirmed: true,
        takeProfit: { kind: 'r_multiple', value: 2 },
      },
    });
    const badBeAboveTp = createDefaultStrategySpec({
      management: {
        ...createDefaultStrategySpec().management,
        takeProfit: { kind: 'r_multiple', value: 1.5 },
        breakeven: { enabled: true, triggerUnit: 'r_multiple', triggerValue: 2.0, offsetTicks: 0 },
      },
    });
    const badCosts = createDefaultStrategySpec({
      costs: { ...createDefaultStrategySpec().costs, slippageTicks: -1 },
    });

    const r1 = validateStrategySpec(noStopUnconfirmed);
    const r2 = validateStrategySpec(noStopConfirmedOk);
    const r3 = validateStrategySpec(eodConflict);
    const r4 = validateStrategySpec(targetOnlyNoTarget);
    const r5 = validateStrategySpec(badWindow);
    const r6 = validateStrategySpec(badPartials);
    const r7 = validateStrategySpec(badRWithoutStop);
    const r8 = validateStrategySpec(badBeAboveTp);
    const r9 = validateStrategySpec(badCosts);

    const passed =
      !r1.valid && r1.requiresNoStopConfirmation &&
      r2.valid && r2.warnings.length > 0 &&
      !r3.valid &&
      !r4.valid &&
      !r5.valid &&
      !r6.valid &&
      !r7.valid &&
      !r8.valid &&
      !r9.valid;

    results.push({
      id: 'GT-SPEC-02',
      name: 'Safety validator blocks conflicts & enforces stop or explicit no-stop confirmation',
      passed,
      expectedSummary: 'unconfirmed/conflicts invalid; confirmed no-stop valid with warning',
      actualSummary: `noStop=${r1.valid}/${r1.requiresNoStopConfirmation} confirmed=${r2.valid} eod=${r3.valid} tgt=${r4.valid} win=${r5.valid} part=${r6.valid} rNoStop=${r7.valid} be=${r8.valid} cost=${r9.valid}`,
    });
  }

  // GT-SPEC-03: Exit Mode (target_only vs eod_flatten_only vs target_or_eod) on hand-made bars
  {
    // Day 1 (Tue 2025-05-06 EDT = UTC-4): entry triggers, close stays below +10 target, hits 15:55 ET (19:55 UTC)
    // Day 2 (Wed 2025-05-07 EDT): hits +10 target at 14:00 UTC
    const bars: Bar[] = [
      makeBar('2025-05-06T14:00:00Z', 100, 100.5, 99.5, 100), // warmup/entry trigger bar 0
      makeBar('2025-05-06T14:05:00Z', 100, 102, 99.5, 101),   // fill @ 100 open
      makeBar('2025-05-06T19:55:00Z', 102, 103, 101.5, 102),  // 15:55 ET EOD flatten bar
      makeBar('2025-05-06T20:00:00Z', 102, 103, 101.5, 102.5),// next open fill for EOD flatten
      makeBar('2025-05-07T14:00:00Z', 103, 111, 102.5, 110),  // hits target 110!
    ];
    const { instrument, dataset, strategy } = makeFuturesFixture(bars);

    const makeSpec = (exitMode: 'target_only' | 'eod_flatten_only' | 'target_or_eod') =>
      createDefaultStrategySpec({
        name: `ExitMode ${exitMode}`,
        management: {
          ...createDefaultStrategySpec().management,
          exitMode,
          stopLoss: { kind: 'points', value: 5 },
          takeProfit: exitMode === 'eod_flatten_only' ? { kind: 'none', value: 0 } : { kind: 'points', value: 10 },
        },
      });

    const runWithMode = (exitMode: 'target_only' | 'eod_flatten_only' | 'target_or_eod') => {
      const spec = makeSpec(exitMode);
      const ver = buildVersionFromSpec(strategy.id, '1.0', spec);
      // Force one buy signal on bar 0 + honor EOD flatten from spec via compiled wrapper
      let sent = false;
      const specFn = (ctx: any) => {
        if (!sent && ctx.barIndex === 0) {
          sent = true;
          return {
            action: 'buy' as const,
            quantity: 1,
            stopLossPoints: 5,
            takeProfitPoints: exitMode === 'eod_flatten_only' ? undefined : 10,
            tag: 'ENTRY',
          };
        }
        if (exitMode !== 'target_only' && ctx.positionQty !== 0 && ctx.bar.timestampUtc === '2025-05-06T19:55:00Z') {
          return { action: 'flat' as const, tag: 'EOD_FLATTEN', reason: 'EOD flatten' };
        }
        return null;
      };
      return runBacktest({
        strategy,
        version: { ...ver, warmupBars: 0 },
        dataset,
        instrument,
        bars,
        compiledFnOverride: specFn,
        config: baseConfig(strategy, { ...ver, warmupBars: 0 }, dataset, instrument),
      });
    };

    const resTargetOnly = runWithMode('target_only');
    const resEodOnly = runWithMode('eod_flatten_only');
    const resBoth = runWithMode('target_or_eod');

    const tOnly = resTargetOnly.artifacts.trades[0];
    const eodOnly = resEodOnly.artifacts.trades[0];
    const both = resBoth.artifacts.trades[0];

    const passed =
      tOnly?.exitPrice === 110 && tOnly.exitTimeUtc === '2025-05-07T14:00:00Z' &&
      eodOnly?.exitPrice === 102 && eodOnly.exitReason.includes('EOD') &&
      both?.exitPrice === 102 && both.exitReason.includes('EOD');

    results.push({
      id: 'GT-SPEC-03',
      name: 'Exit Mode selector: target_only holds overnight vs eod_flatten_only & target_or_eod',
      passed,
      expectedSummary: 'target_only exits @110 Day2; eod_flatten_only & target_or_eod flatten @102 Day1',
      actualSummary: `tOnly=${tOnly?.exitPrice}@${tOnly?.exitTimeUtc} eod=${eodOnly?.exitPrice} both=${both?.exitPrice}`,
    });
  }

  // GT-SPEC-04: Optional engine hooks — consecutive-loss stop, trailing stop, partial exit, BE offset, maxHoldingBars
  {
    const bars: Bar[] = [
      makeBar('2025-05-06T14:00:00Z', 100, 100, 100, 100), // signal 0
      makeBar('2025-05-06T14:05:00Z', 100, 105, 99.5, 104), // fill 2 cts @100, hits +4 partial (1 ct @104), arms trailing (dist 2 -> 103) & BE+1t (100.25)
      makeBar('2025-05-06T14:10:00Z', 104, 104, 102.5, 103), // hits trailing stop @103 (NOT same bar as arm!)
      makeBar('2025-05-06T14:15:00Z', 100, 100, 95, 96), // losing trade signal bar
      makeBar('2025-05-06T14:20:00Z', 100, 100, 95, 96), // fills @100, stops out @98 (-$10) -> loss #1
      makeBar('2025-05-06T14:25:00Z', 100, 100, 100, 100), // try re-entry (should be blocked if maxConsecutiveLosses=1)
      makeBar('2025-05-06T14:30:00Z', 100, 102, 99, 101),
    ];
    const { instrument, dataset, strategy } = makeFuturesFixture(bars);
    const ver = buildVersionFromSpec(strategy.id, '1.1', createDefaultStrategySpec());

    // Sub-check A: Partial exit + trailing stop effective next bar
    const resMgmt = runBacktest({
      strategy,
      version: { ...ver, warmupBars: 0 },
      dataset,
      instrument,
      bars: bars.slice(0, 3),
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0
          ? {
              action: 'buy',
              quantity: 2,
              stopLossPoints: 4,
              breakevenTriggerPoints: 4,
              breakevenOffsetTicks: 1,
              trailingStopPoints: 2,
              trailingActivatePoints: 4,
              partialExitTargets: [{ triggerPoints: 4, fraction: 0.5, tag: 'PARTIAL_1R' }],
              tag: 'LONG_MGMT',
            }
          : null,
      config: baseConfig(strategy, { ...ver, warmupBars: 0 }, { ...dataset, dateEndUtc: bars[2].timestampUtc, rowCount: 3, qualityReport: makeQualityReport(3) }, instrument),
    });

    const partialTrade = resMgmt.artifacts.trades.find((t) => t.exitReason.includes('PARTIAL_1R'));
    const runnerTrade = resMgmt.artifacts.trades.find((t) => !t.exitReason.includes('PARTIAL_1R'));

    // Sub-check B: Consecutive-loss lockout (day scope)
    const consBars = [
      makeBar('2025-05-06T14:00:00Z', 100, 100, 100, 100),
      makeBar('2025-05-06T14:05:00Z', 100, 100.5, 97, 98), // fills @100, stops out @98 -> consec loss = 1
      makeBar('2025-05-06T14:10:00Z', 100, 100, 100, 100), // signal 2 (same day -> blocked!)
      makeBar('2025-05-06T14:15:00Z', 100, 105, 99, 104),
      makeBar('2025-05-07T14:00:00Z', 100, 100, 100, 100), // signal 3 (next day -> allowed!)
      makeBar('2025-05-07T14:05:00Z', 100, 105, 99, 104), // fills @100, exits @104 target
    ];
    const resCons = runBacktest({
      strategy,
      version: { ...ver, warmupBars: 0 },
      dataset: { ...dataset, dateStartUtc: consBars[0].timestampUtc, dateEndUtc: consBars[5].timestampUtc, rowCount: 6, qualityReport: makeQualityReport(6) },
      instrument,
      bars: consBars,
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0 || ctx.barIndex === 2 || ctx.barIndex === 4
          ? { action: 'buy', quantity: 1, stopLossPoints: 2, takeProfitPoints: 4, tag: `TRY_${ctx.barIndex}` }
          : null,
      config: {
        ...baseConfig(strategy, { ...ver, warmupBars: 0 }, { ...dataset, dateStartUtc: consBars[0].timestampUtc, dateEndUtc: consBars[5].timestampUtc, rowCount: 6, qualityReport: makeQualityReport(6) }, instrument),
        maxConsecutiveLosses: 1,
        consecutiveLossScope: 'day',
      },
    });

    // Sub-check C: maxHoldingBars
    const holdBars = [
      makeBar('2025-05-06T14:00:00Z', 100, 100, 100, 100),
      makeBar('2025-05-06T14:05:00Z', 100, 101, 99, 100.5), // entry bar index 1
      makeBar('2025-05-06T14:10:00Z', 100.5, 101, 100, 100.75), // held 1
      makeBar('2025-05-06T14:15:00Z', 100.75, 101.5, 100, 101.25), // held 2 -> TIME_EXIT @101.25
    ];
    const resHold = runBacktest({
      strategy,
      version: { ...ver, warmupBars: 0 },
      dataset: { ...dataset, dateEndUtc: holdBars[3].timestampUtc, rowCount: 4, qualityReport: makeQualityReport(4) },
      instrument,
      bars: holdBars,
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0 ? { action: 'buy', quantity: 1, stopLossPoints: 10, maxHoldingBars: 2, tag: 'HOLD_TEST' } : null,
      config: baseConfig(strategy, { ...ver, warmupBars: 0 }, { ...dataset, dateEndUtc: holdBars[3].timestampUtc, rowCount: 4, qualityReport: makeQualityReport(4) }, instrument),
    });

    const passed =
      partialTrade?.quantity === 1 && partialTrade.exitPrice === 104 &&
      runnerTrade?.quantity === 1 && runnerTrade.exitPrice === 103 &&
      resCons.artifacts.trades.length === 2 &&
      resCons.artifacts.orderEvents.some((e) => e.reason.includes('Max consecutive losses')) &&
      resHold.artifacts.trades[0]?.exitPrice === 101.25 &&
      resHold.artifacts.trades[0]?.exitReason.includes('Time exit');

    results.push({
      id: 'GT-SPEC-04',
      name: 'Optional deterministic hooks: partial exit, next-bar trailing stop, consecutive-loss lockout, maxHoldingBars',
      passed,
      expectedSummary: 'partial 1ct@104 + runner 1ct@103, consecLoss blocks same-day & resets next day (2 trades), maxHold exits @101.25',
      actualSummary: `part=${partialTrade?.quantity}@${partialTrade?.exitPrice} run=${runnerTrade?.quantity}@${runnerTrade?.exitPrice} consTrades=${resCons.artifacts.trades.length} hold=${resHold.artifacts.trades[0]?.exitPrice}`,
    });
  }

  // GT-SPEC-05: Honest unsupported capabilities detector
  {
    const hits = detectUnsupportedCapabilities(
      'Enter long when order book imbalance flips positive with rising CVD volume delta, bullish news sentiment, and high IV rank on options.'
    );
    const ids = new Set(hits.map((h) => h.id));
    const passed =
      ids.has('order_book_dom') &&
      ids.has('tape_footprint_delta') &&
      ids.has('news_sentiment_nlp') &&
      ids.has('options_greeks');
    results.push({
      id: 'GT-SPEC-05',
      name: 'Unsupported capabilities detector flags DOM, CVD, news sentiment & options honestly',
      passed,
      expectedSummary: 'detects order_book_dom, tape_footprint_delta, news_sentiment_nlp, options_greeks',
      actualSummary: `detected=${Array.from(ids).join(',')}`,
    });
  }

  return results;
}
