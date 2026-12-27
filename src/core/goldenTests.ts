import { BacktestConfig, Bar, DatasetManifest, GoldenTestResult, Instrument, Strategy, StrategyVersion } from '../types/quant';
import { calcCfdRequiredMargin, runBacktest } from './backtestEngine';
import {
  analyzeCfdDataQuality,
  convertServerTimeToUtc,
  parseMt5Csv,
  resampleM15ToM45,
  spreadPointsToPrice,
} from './cfdDataEngine';
import {
  dukascopyTimestampToUtc,
  mergeDukascopyBidAsk,
  resolveEffectiveCfdSpread,
  splitIntoMonthlyWindows,
} from './dukascopyEngine';
import { validateBarsQuality } from './dataEngine';
import { fastHashHex } from './math';
import { createSeedStrategies } from './strategies';

function makeBar(ts: string, o: number, h: number, l: number, c: number, vol = 1000, sessionId: 'RTH' | 'ETH' = 'RTH'): Bar {
  return {
    timestampUtc: ts,
    timeSec: Math.floor(Date.parse(ts) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: vol,
    sessionId,
    contractCode: 'MESZ26',
  };
}

const MES_INST: Instrument = {
  id: 'golden-mes',
  symbol: 'MES',
  root: 'MES',
  name: 'Micro E-mini S&P 500 (Golden Fixture)',
  exchange: 'CME',
  assetClass: 'futures',
  currency: 'USD',
  multiplier: 5,
  tickSize: 0.25,
  tickValue: 1.25,
  defaultCommissionPerSide: 1.0,
  defaultExchangeFeePerSide: 0.5,
  rthStartEt: '09:30',
  rthEndEt: '16:00',
  rollPolicy: 'Fixed single contract',
  timezone: 'America/New_York',
};

const BASE_DS: DatasetManifest = {
  id: 'golden-ds',
  name: 'Golden Test Fixture',
  instrumentId: 'golden-mes',
  symbol: 'MES',
  sourceType: 'imported',
  sourceLabel: 'Hand-verified reference fixture',
  timeframe: '15m',
  timezone: 'UTC',
  dateStartUtc: '2026-10-01T14:00:00.000Z',
  dateEndUtc: '2026-10-01T18:00:00.000Z',
  rowCount: 5,
  version: 1,
  fingerprint: fastHashHex('golden-fixture-v1'),
  importedAtUtc: '2026-12-20T00:00:00.000Z',
  isContinuous: false,
  rollMethodology: 'None',
  transformLog: [],
  qualityReport: {
    totalInputRows: 5,
    acceptedRows: 5,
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
};

function makeStubStrategy(): { strategy: Strategy; version: StrategyVersion } {
  const version: StrategyVersion = {
    id: 'gv1',
    strategyId: 'gs1',
    version: '1.0.0',
    code: 'return null;',
    codeHash: fastHashHex('golden'),
    interfaceVersion: 'IRIDIUM-STRAT-API-1.1',
    parametersSchema: [],
    defaultParams: {},
    warmupBars: 0,
    assumptions: 'Deterministic golden test fixture',
    createdAtUtc: '2026-12-20T00:00:00.000Z',
    changelog: 'Golden fixture',
  };
  const strategy: Strategy = {
    id: 'gs1',
    name: 'Golden Fixture',
    category: 'custom',
    description: 'Golden accounting verification fixture',
    author: 'Verification Harness',
    instruments: ['MES'],
    supportedTimeframes: ['15m'],
    promotionStage: 'draft',
    gateChecklist: [],
    activeVersionId: 'gv1',
    versions: [version],
    createdAtUtc: '2026-12-20T00:00:00.000Z',
    updatedAtUtc: '2026-12-20T00:00:00.000Z',
  };
  return { strategy, version };
}

function baseCfg(overrides: Partial<BacktestConfig> = {}): BacktestConfig {
  return {
    strategyId: 'gs1',
    strategyVersionId: 'gv1',
    datasetId: 'golden-ds',
    instrumentId: 'golden-mes',
    startDateUtc: '',
    endDateUtc: '',
    params: {},
    initialCapital: 10_000,
    positionSize: 1,
    executionTiming: 'next_bar_open',
    ambiguousBarRule: 'stop_first',
    commissionPerSide: 1.0,
    exchangeFeePerSide: 0.5,
    slippageTicks: 0,
    maxDailyLoss: 0,
    maxTradesPerDay: 0,
    sessionFilter: 'ALL',
    riskFreeRatePct: 0,
    randomSeed: 42,
    ...overrides,
  };
}

/**
 * Executes all 12 Blueprint §12.1 + Extended Order-Type Golden Test Scenarios against the live
 * production backtesting engine and verifies exact reconciliation to the cent.
 */
export function runAllGoldenTests(): GoldenTestResult[] {
  const { strategy, version } = makeStubStrategy();
  const results: GoldenTestResult[] = [];

  // 1. Long trade: entry, stop, target, fees & net P&L
  // Entry at bar 1 open = 5000.00 (1 MES, mult $5). Target = 5010.00 hit on bar 2.
  // Gross = (5010 - 5000) * $5 = $50.00. Fees = 2 * ($1.00 + $0.50) = $3.00. Net = $47.00.
  {
    const bars = [
      makeBar('2026-10-01T14:00:00.000Z', 4999, 5001, 4998, 5000),
      makeBar('2026-10-01T14:15:00.000Z', 5000, 5004, 4997, 5003),
      makeBar('2026-10-01T14:30:00.000Z', 5003, 5012, 5002, 5011),
      makeBar('2026-10-01T14:45:00.000Z', 5011, 5012, 5009, 5010),
    ];
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg(),
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0 ? { action: 'buy', stopLossPrice: 4995, takeProfitPrice: 5010, tag: 'G1' } : null,
    });
    const actual = res.summary.metrics.netPnl;
    const expected = 47.0;
    const diffCents = Math.round((actual - expected) * 100);
    results.push({
      id: 'GT-01',
      name: 'Long trade: entry, target, fees & net P&L',
      blueprintRef: '§12.1 #1',
      description: '1 MES long @ 5000.00, target filled @ 5010.00, $1.50 fee/side.',
      expectedSummary: 'Net $47.00 · Gross $50.00 · Fees $3.00',
      actualSummary: `Net $${actual.toFixed(2)} · Gross $${res.summary.metrics.grossPnl.toFixed(2)} · Fees $${res.summary.metrics.totalFees.toFixed(2)}`,
      expectedNetPnl: expected,
      actualNetPnl: actual,
      diffCents,
      passed: Math.abs(diffCents) === 0 && res.summary.metrics.reconciled,
      details: [`Reconciled: ${res.summary.metrics.reconciled}`, `Trades: ${res.summary.metrics.tradeCount}`],
    });
  }

  // 2. Short trade: mirrored P&L & stop/target
  // Short 1 MES @ 5010.00, target @ 5000.00 -> Gross $50.00, Fees $3.00, Net $47.00.
  {
    const bars = [
      makeBar('2026-10-01T14:00:00.000Z', 5012, 5013, 5009, 5010),
      makeBar('2026-10-01T14:15:00.000Z', 5010, 5012, 5005, 5006),
      makeBar('2026-10-01T14:30:00.000Z', 5006, 5007, 4998, 4999),
    ];
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg(),
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0 ? { action: 'sell', stopLossPrice: 5015, takeProfitPrice: 5000, tag: 'G2' } : null,
    });
    const actual = res.summary.metrics.netPnl;
    const expected = 47.0;
    const diffCents = Math.round((actual - expected) * 100);
    results.push({
      id: 'GT-02',
      name: 'Short trade: mirrored P&L & stop/target',
      blueprintRef: '§12.1 #2',
      description: '1 MES short @ 5010.00, target filled @ 5000.00, $1.50 fee/side.',
      expectedSummary: 'Net $47.00 · Gross $50.00 · Fees $3.00',
      actualSummary: `Net $${actual.toFixed(2)} · Gross $${res.summary.metrics.grossPnl.toFixed(2)} · Fees $${res.summary.metrics.totalFees.toFixed(2)}`,
      expectedNetPnl: expected,
      actualNetPnl: actual,
      diffCents,
      passed: Math.abs(diffCents) === 0 && res.summary.metrics.reconciled,
      details: [`Side: ${res.artifacts.trades[0]?.side}`, `Reconciled: ${res.summary.metrics.reconciled}`],
    });
  }

  // 3. Partial fill & partial exit
  // Long 2 MES @ 5000.00; partial exit 1 @ 5004.00 (+$20 gross, -$3 fee = +$17); exit remaining 1 @ 5008.00 (+$40 gross, -$3 fee = +$37). Total = +$54.00.
  {
    const bars = [
      makeBar('2026-10-01T14:00:00.000Z', 4999, 5001, 4998, 5000),
      makeBar('2026-10-01T14:15:00.000Z', 5000, 5005, 4999, 5004),
      makeBar('2026-10-01T14:30:00.000Z', 5004, 5009, 5003, 5008),
      makeBar('2026-10-01T14:45:00.000Z', 5008, 5009, 5007, 5008),
    ];
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg({ positionSize: 2 }),
      compiledFnOverride: (ctx) => {
        if (ctx.barIndex === 0) return { action: 'buy', quantity: 2, tag: 'G3_IN' };
        if (ctx.barIndex === 1) return { action: 'partial_exit', quantity: 1, tag: 'G3_P1' };
        if (ctx.barIndex === 2) return { action: 'flat', tag: 'G3_OUT' };
        return null;
      },
    });
    const actual = res.summary.metrics.netPnl;
    const expected = 54.0;
    const diffCents = Math.round((actual - expected) * 100);
    results.push({
      id: 'GT-03',
      name: 'Partial exit & pro-rata fee reconciliation',
      blueprintRef: '§12.1 #3',
      description: 'Buy 2 @ 5000, scale out 1 @ 5004 (+$20), close 1 @ 5008 (+$40), 4 sides × $1.50 = $6 fees.',
      expectedSummary: 'Net $54.00 across 2 closed trade legs',
      actualSummary: `Net $${actual.toFixed(2)} across ${res.summary.metrics.tradeCount} legs`,
      expectedNetPnl: expected,
      actualNetPnl: actual,
      diffCents,
      passed: Math.abs(diffCents) === 0 && res.summary.metrics.tradeCount === 2 && res.summary.metrics.reconciled,
      details: [`Total fees: $${res.summary.metrics.totalFees.toFixed(2)}`, `Fills: ${res.artifacts.fills.length}`],
    });
  }

  // 4. Gap-through stop fills at worse open price
  // Long 1 @ 5000.00, stop @ 4995.00. Next bar opens gapped down @ 4988.00!
  // Must fill at 4988.00 (NOT optimistic 4995.00): Gross = -12 * $5 = -$60.00, Fees = $3.00, Net = -$63.00.
  {
    const bars = [
      makeBar('2026-10-01T14:00:00.000Z', 4999, 5001, 4998, 5000),
      makeBar('2026-10-01T14:15:00.000Z', 5000, 5002, 4999, 5001),
      makeBar('2026-10-01T14:30:00.000Z', 4988, 4991, 4987, 4990),
    ];
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg(),
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0 ? { action: 'buy', stopLossPrice: 4995, tag: 'G4' } : null,
    });
    const actual = res.summary.metrics.netPnl;
    const expected = -63.0;
    const diffCents = Math.round((actual - expected) * 100);
    results.push({
      id: 'GT-04',
      name: 'Gap-through stop fill rule',
      blueprintRef: '§12.1 #4',
      description: 'Long @ 5000, stop @ 4995; bar opens gapped down @ 4988. Must fill at open (4988).',
      expectedSummary: 'Exit @ 4988.00 · Net -$63.00',
      actualSummary: `Exit @ ${res.artifacts.trades[0]?.exitPrice.toFixed(2)} · Net $${actual.toFixed(2)}`,
      expectedNetPnl: expected,
      actualNetPnl: actual,
      diffCents,
      passed: Math.abs(diffCents) === 0 && res.artifacts.trades[0]?.exitPrice === 4988,
      details: [`Exit reason: ${res.artifacts.trades[0]?.exitReason}`],
    });
  }

  // 5. Same-bar stop & target touch (conservative stop-first)
  // Long 1 @ 5000, stop @ 4995, target @ 5005. Bar 2 touches 4994 AND 5007.
  // Conservative default MUST take stop (-$25 gross, -$3 fees = -$28.00) and flag ambiguousBar!
  {
    const bars = [
      makeBar('2026-10-01T14:00:00.000Z', 4999, 5001, 4998, 5000),
      makeBar('2026-10-01T14:15:00.000Z', 5000, 5002, 4998, 5001),
      makeBar('2026-10-01T14:30:00.000Z', 5001, 5007, 4994, 5004),
    ];
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg({ ambiguousBarRule: 'stop_first' }),
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0 ? { action: 'buy', stopLossPrice: 4995, takeProfitPrice: 5005, tag: 'G5' } : null,
    });
    const actual = res.summary.metrics.netPnl;
    const expected = -28.0;
    const diffCents = Math.round((actual - expected) * 100);
    results.push({
      id: 'GT-05',
      name: 'Same-bar stop & target ambiguity (stop-first)',
      blueprintRef: '§12.1 #5',
      description: 'Bar 2 hits both 4995 stop and 5005 target. Conservative rule must fill stop first and flag ambiguity.',
      expectedSummary: 'Net -$28.00 · ambiguousBars = 1',
      actualSummary: `Net $${actual.toFixed(2)} · ambiguousBars = ${res.summary.metrics.ambiguousBarsCount}`,
      expectedNetPnl: expected,
      actualNetPnl: actual,
      diffCents,
      passed: Math.abs(diffCents) === 0 && res.summary.metrics.ambiguousBarsCount === 1,
      details: [`Rule: stop_first`, `Ambiguous flag: ${res.artifacts.trades[0]?.ambiguousBar}`],
    });
  }

  // 6. Overnight session & DST transition handling
  {
    const bars = [
      makeBar('2026-11-01T05:45:00.000Z', 5000, 5001, 4999, 5000, 500, 'ETH'), // EDT before fall-back
      makeBar('2026-11-01T06:15:00.000Z', 5000, 5003, 4999, 5002, 500, 'ETH'), // EST after fall-back
      makeBar('2026-11-02T14:30:00.000Z', 5002, 5005, 5001, 5004, 1500, 'RTH'),
    ];
    const resAll = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg({ sessionFilter: 'ALL' }),
      compiledFnOverride: (ctx) => {
        if (ctx.barIndex === 0) return { action: 'buy', tag: 'G6_IN' };
        if (ctx.barIndex === 1) return { action: 'flat', tag: 'G6_OUT' };
        return null;
      },
    });
    const resRth = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg({ sessionFilter: 'RTH' }),
      compiledFnOverride: () => null,
    });
    const passed = resAll.summary.totalBars === 3 && resRth.summary.totalBars === 1 && resAll.summary.metrics.reconciled;
    results.push({
      id: 'GT-06',
      name: 'Overnight session & DST transition',
      blueprintRef: '§12.1 #6',
      description: 'Processes UTC bars across US DST fall-back (2026-11-01) and filters RTH vs ETH sessions explicitly.',
      expectedSummary: 'ALL=3 bars · RTH=1 bar',
      actualSummary: `ALL=${resAll.summary.totalBars} bars · RTH=${resRth.summary.totalBars} bar`,
      expectedNetPnl: null,
      actualNetPnl: resAll.summary.metrics.netPnl,
      diffCents: 0,
      passed,
      details: [`ETH->RTH reconciled: ${resAll.summary.metrics.reconciled}`],
    });
  }

  // 7. Contract rollover & instrument specification change (MES $5 -> ES $50)
  // Bar 1 open 5000 (MES $5), rolled at Bar 2 open 5002 (+$10 - $3 fees = +$7 net), reopened @ 5002 (ES $50), closed @ 5004 (+$100 - $3 = +$97 net). Total = +$104.00.
  {
    const bars = [
      makeBar('2026-09-18T14:00:00.000Z', 4999, 5001, 4998, 5000),
      makeBar('2026-09-18T14:15:00.000Z', 5000, 5003, 4999, 5002),
      makeBar('2026-09-18T14:30:00.000Z', 5002, 5005, 5001, 5004),
      makeBar('2026-09-18T14:45:00.000Z', 5004, 5005, 5003, 5004),
    ];
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg({
        rollSchedule: [
          {
            barIndex: 2,
            timestampUtc: bars[2].timestampUtc,
            fromContract: 'MES',
            toContract: 'ES',
            oldPrice: 5002,
            newPrice: 5002,
            priceDiff: 0,
            multiplier: 50,
            tickSize: 0.25,
            rule: 'spec_change_roll',
          },
        ],
      }),
      compiledFnOverride: (ctx) => {
        if (ctx.barIndex === 0) return { action: 'buy', tag: 'G7_IN' };
        if (ctx.barIndex === 2) return { action: 'flat', tag: 'G7_OUT' };
        return null;
      },
    });
    const actual = res.summary.metrics.netPnl;
    const expected = 104.0;
    const diffCents = Math.round((actual - expected) * 100);
    results.push({
      id: 'GT-07',
      name: 'Contract rollover & multiplier spec change',
      blueprintRef: '§12.1 #7',
      description: 'Rolls position from $5/pt to $50/pt contract mid-run and verifies exact two-leg P&L reconciliation.',
      expectedSummary: 'Leg1 +$7.00 + Leg2 +$97.00 = $104.00',
      actualSummary: `Net $${actual.toFixed(2)} across ${res.summary.metrics.tradeCount} legs`,
      expectedNetPnl: expected,
      actualNetPnl: actual,
      diffCents,
      passed: Math.abs(diffCents) === 0 && res.summary.metrics.reconciled,
      details: [`Reconciled: ${res.summary.metrics.reconciled}`],
    });
  }

  // 8. Daily loss limit triggered; no further entries accepted
  {
    const bars = [
      makeBar('2026-10-01T14:00:00.000Z', 5000, 5001, 4999, 5000),
      makeBar('2026-10-01T14:15:00.000Z', 5000, 5001, 4980, 4982),
      makeBar('2026-10-01T14:30:00.000Z', 4982, 4985, 4980, 4984),
      makeBar('2026-10-01T14:45:00.000Z', 4984, 4988, 4983, 4987),
    ];
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg({ maxDailyLoss: 50 }),
      compiledFnOverride: (ctx) => {
        if (ctx.barIndex === 0) return { action: 'buy', tag: 'G8_1' };
        if (ctx.barIndex === 2) return { action: 'buy', tag: 'G8_BLOCKED' };
        return null;
      },
    });
    const rejectedCount = res.artifacts.orderEvents.filter((o) => o.eventType === 'rejected').length;
    results.push({
      id: 'GT-08',
      name: 'Daily loss limit risk halt',
      blueprintRef: '§12.1 #8',
      description: 'Max daily loss $50 triggers forced liquidation and rejects subsequent entry attempts same session.',
      expectedSummary: 'Halts >= 1 · Blocked entries >= 1',
      actualSummary: `Halts = ${res.summary.metrics.dailyLossHaltCount} · Rejected = ${rejectedCount}`,
      expectedNetPnl: null,
      actualNetPnl: res.summary.metrics.netPnl,
      diffCents: 0,
      passed: res.summary.metrics.dailyLossHaltCount >= 1 && rejectedCount >= 1,
      details: [`Trades closed: ${res.summary.metrics.tradeCount}`],
    });
  }

  // 9. Missing or duplicate bar detection
  {
    const badBars = [
      makeBar('2026-10-01T14:00:00.000Z', 5000, 5002, 4999, 5001),
      makeBar('2026-10-01T14:00:00.000Z', 5000, 5002, 4999, 5001), // Duplicate
      makeBar('2026-10-01T15:30:00.000Z', 5001, 4999, 5002, 5000), // Missing interval + invalid OHLC
    ];
    const { report } = validateBarsQuality(badBars, '15m', false);
    const passed =
      report.duplicateCount === 1 &&
      report.missingIntervalCount === 1 &&
      report.invalidOhlcCount === 1;
    results.push({
      id: 'GT-09',
      name: 'Duplicate, missing & invalid OHLC detection',
      blueprintRef: '§12.1 #9',
      description: 'Data quality validator flags duplicate timestamps, session gaps, and invalid OHLC without silent repair.',
      expectedSummary: 'Dup=1 · Gaps=1 · InvalidOHLC=1',
      actualSummary: `Dup=${report.duplicateCount} · Gaps=${report.missingIntervalCount} · InvalidOHLC=${report.invalidOhlcCount}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [`Quality score: ${report.qualityScore}/100`],
    });
  }

  // 10. Cancelled backtest preserves partial artifacts cleanly
  {
    const bars = Array.from({ length: 12 }, (_, idx) =>
      makeBar(new Date(Date.UTC(2026, 9, 1, 14, idx * 15)).toISOString(), 5000 + idx, 5002 + idx, 4999 + idx, 5001 + idx)
    );
    let count = 0;
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg(),
      compiledFnOverride: () => null,
      shouldCancel: () => {
        count++;
        return count > 5;
      },
    });
    const passed =
      res.summary.status === 'cancelled' &&
      res.summary.barsProcessed === 5 &&
      res.artifacts.equityCurve.length === 5 &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-10',
      name: 'Cancelled backtest & partial artifact safety',
      blueprintRef: '§12.1 #10',
      description: 'Cooperative abort mid-run cleanly sets status="cancelled" and preserves exact processed snapshots.',
      expectedSummary: 'Status=cancelled · barsProcessed=5',
      actualSummary: `Status=${res.summary.status} · barsProcessed=${res.summary.barsProcessed}`,
      expectedNetPnl: null,
      actualNetPnl: res.summary.metrics.netPnl,
      diffCents: 0,
      passed,
      details: [`Partial equity snapshots: ${res.artifacts.equityCurve.length}`],
    });
  }

  // 11. Limit entry fill & unfilled TIF expiration
  // Sub-scenario A: Buy limit @ 4996.00 (TIF=2) fills intrabar on bar 1 (low=4995.00), target @ 5006.00 hits bar 2 -> +$50 gross - $3 fees = +$47.00.
  // Sub-scenario B: Buy limit @ 4990.00 (TIF=2) never touched -> emits 'expired' after 2 bars, 0 trades, $0.00 net.
  {
    const barsFill = [
      makeBar('2026-10-01T14:00:00.000Z', 4999, 5001, 4998, 5000),
      makeBar('2026-10-01T14:15:00.000Z', 5000, 5001, 4995, 4999), // touches 4996 limit
      makeBar('2026-10-01T14:30:00.000Z', 4999, 5008, 4998, 5007), // hits 5006 target
    ];
    const resFill = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars: barsFill,
      config: baseCfg(),
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0
          ? { action: 'buy', orderType: 'limit', limitOrStopPrice: 4996, timeInForceBars: 2, takeProfitPrice: 5006, tag: 'G11_LIM' }
          : null,
    });
    const barsExp = [
      makeBar('2026-10-01T14:00:00.000Z', 4999, 5001, 4998, 5000),
      makeBar('2026-10-01T14:15:00.000Z', 5000, 5002, 4999, 5001),
      makeBar('2026-10-01T14:30:00.000Z', 5001, 5003, 5000, 5002),
      makeBar('2026-10-01T14:45:00.000Z', 5002, 5004, 5001, 5003),
    ];
    const resExp = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars: barsExp,
      config: baseCfg(),
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0
          ? { action: 'buy', orderType: 'limit', limitOrStopPrice: 4990, timeInForceBars: 2, tag: 'G11_EXP' }
          : null,
    });
    const actual = resFill.summary.metrics.netPnl;
    const expected = 47.0;
    const diffCents = Math.round((actual - expected) * 100);
    const expiredCount = resExp.artifacts.orderEvents.filter((o) => o.eventType === 'expired').length;
    const workingCount = resFill.artifacts.orderEvents.filter((o) => o.eventType === 'working').length;
    results.push({
      id: 'GT-11',
      name: 'Limit entry fill & TIF expiration',
      blueprintRef: '§7.2 Ext',
      description: 'Buy limit @ 4996 fills intrabar (+$47 net to 5006 target); unfilled limit @ 4990 expires cleanly after 2 bars.',
      expectedSummary: 'Fill Net $47.00 · Unfilled Expired=1',
      actualSummary: `Fill Net $${actual.toFixed(2)} · Expired=${expiredCount}`,
      expectedNetPnl: expected,
      actualNetPnl: actual,
      diffCents,
      passed:
        Math.abs(diffCents) === 0 &&
        resFill.artifacts.trades[0]?.entryPrice === 4996 &&
        resFill.summary.metrics.reconciled &&
        workingCount >= 1 &&
        expiredCount === 1 &&
        resExp.summary.metrics.tradeCount === 0,
      details: [`Working events: ${workingCount}`, `Expired events: ${expiredCount}`],
    });
  }

  // 12. Stop entry breakout & gap-through fill rule
  // Buy stop @ 5005.00 (TIF=3). Bar 1 gaps up opening at 5008.00 -> MUST fill at worse open 5008.00 (not optimistic 5005.00).
  // Target @ 5018.00 hit on bar 2 -> Gross = (5018 - 5008) * $5 = $50.00, Fees = $3.00, Net = $47.00.
  {
    const bars = [
      makeBar('2026-10-01T14:00:00.000Z', 4999, 5002, 4998, 5001),
      makeBar('2026-10-01T14:15:00.000Z', 5008, 5011, 5007, 5010), // gaps above 5005 buy stop
      makeBar('2026-10-01T14:30:00.000Z', 5010, 5020, 5009, 5019), // hits 5018 target
    ];
    const res = runBacktest({
      strategy, version, dataset: BASE_DS, instrument: MES_INST, bars,
      config: baseCfg(),
      compiledFnOverride: (ctx) =>
        ctx.barIndex === 0
          ? { action: 'buy', orderType: 'stop', limitOrStopPrice: 5005, timeInForceBars: 3, takeProfitPrice: 5018, tag: 'G12_STP' }
          : null,
    });
    const actual = res.summary.metrics.netPnl;
    const expected = 47.0;
    const diffCents = Math.round((actual - expected) * 100);
    results.push({
      id: 'GT-12',
      name: 'Stop entry breakout & gap-through fill',
      blueprintRef: '§7.2 Ext',
      description: 'Buy stop @ 5005 with bar opening gapped up @ 5008 must fill at 5008 open; target 5018 -> Net $47.00.',
      expectedSummary: 'Entry @ 5008.00 · Net $47.00',
      actualSummary: `Entry @ ${res.artifacts.trades[0]?.entryPrice.toFixed(2)} · Net $${actual.toFixed(2)}`,
      expectedNetPnl: expected,
      actualNetPnl: actual,
      diffCents,
      passed:
        Math.abs(diffCents) === 0 &&
        res.artifacts.trades[0]?.entryPrice === 5008 &&
        res.summary.metrics.reconciled,
      details: [`Fill price: ${res.artifacts.trades[0]?.entryPrice}`, `Reconciled: ${res.summary.metrics.reconciled}`],
    });
  }

  // ---------- ORB B+2 GOLDEN TESTS (GT-ORB-01 .. GT-ORB-11) ----------
  const orbB2Strat = createSeedStrategies().find((s) => s.id === 'strat-orb-b2')!;
  const orbB2Ver = orbB2Strat.versions[0];
  const orbB2Ds: DatasetManifest = { ...BASE_DS, id: 'golden-ds-orb-b2', timeframe: '5m' };

  const orbCfg = (variation: 'B2_OPEN' | 'B2_CLOSE') =>
    baseCfg({
      strategyId: orbB2Strat.id,
      strategyVersionId: orbB2Ver.id,
      datasetId: orbB2Ds.id,
      positionSize: 10,
      executionTiming: variation === 'B2_OPEN' ? 'next_bar_open' : 'close_of_bar_fill',
      ambiguousBarRule: 'stop_first',
      slippageTicks: 0,
      commissionPerSide: 1.0,
      exchangeFeePerSide: 0.5,
      params: {
        orbMinutes: 15,
        entryVariation: variation,
        stopPoints: 8,
        targetPoints: 15,
        breakevenFraction: 0.5,
        quantity: 10,
        lastEntryEt: '15:00',
        eodFlatEt: '15:45',
      },
    });

  const rangeBars = (): Bar[] => [
    makeBar('2026-10-01T13:30:00.000Z', 5000, 5004, 4998, 5002),
    makeBar('2026-10-01T13:35:00.000Z', 5002, 5006, 5000, 5004),
    makeBar('2026-10-01T13:40:00.000Z', 5004, 5005, 4999, 5001),
  ];

  const longSeq = (): Bar[] => [
    makeBar('2026-10-01T13:45:00.000Z', 5001, 5009, 5000, 5007), // B
    makeBar('2026-10-01T13:50:00.000Z', 5007, 5010, 5006, 5009), // B+1
    makeBar('2026-10-01T13:55:00.000Z', 5009, 5013, 5008, 5012), // B+2
  ];

  const shortSeq = (): Bar[] => [
    makeBar('2026-10-01T13:45:00.000Z', 4999, 5000, 4991, 4993), // B
    makeBar('2026-10-01T13:50:00.000Z', 4993, 4995, 4990, 4991), // B+1
    makeBar('2026-10-01T13:55:00.000Z', 4991, 4992, 4986, 4987), // B+2
  ];

  const eqMoney = (a: number | undefined, b: number) => a !== undefined && Math.abs(Math.round(a * 100) - Math.round(b * 100)) === 0;
  const exitFillTag = (fills: Array<{ side: string; tag: string }>, entrySide: 'long' | 'short') => {
    const exitSide = entrySide === 'long' ? 'sell' : 'buy';
    return fills.find((f) => f.side === exitSide)?.tag || '';
  };

  // GT-ORB-01 (V1 long, target)
  {
    const bars = [
      ...rangeBars(),
      ...longSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 5012, 5015, 5010, 5014),
      makeBar('2026-10-01T14:05:00.000Z', 5014, 5025, 5013, 5024),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_OPEN') });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      t.side === 'long' &&
      t.entryPrice === 5009 &&
      t.exitPrice === 5024 &&
      eqMoney(t.grossPnl, 750) &&
      eqMoney(t.totalFees, 30) &&
      eqMoney(t.netPnl, 720) &&
      res.summary.executionTiming === 'next_bar_open' &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-01',
      name: 'ORB B+2 V1 long target',
      blueprintRef: 'TASK 1',
      description: 'B2_OPEN long @ 5009, target @ 5024 -> gross +$750, fees $30, net +$720.',
      expectedSummary: 'Exit 5024.00 · Gross $750.00 · Fees $30.00 · Net $720.00',
      actualSummary: `Exit ${t?.exitPrice.toFixed(2)} · Gross $${t?.grossPnl.toFixed(2)} · Fees $${t?.totalFees.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: 720,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - 720) * 100),
      passed,
      details: [`Timing: ${res.summary.executionTiming}`, `Entry: ${t?.entryPrice}`],
    });
  }

  // GT-ORB-02 (V1 long, breakeven exit)
  {
    const bars = [
      ...rangeBars(),
      ...longSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 5012, 5018, 5010, 5016),
      makeBar('2026-10-01T14:05:00.000Z', 5016, 5017, 5008, 5009),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_OPEN') });
    const t = res.artifacts.trades[0];
    const beArmed = res.artifacts.decisionLog.some((d) => d.action === 'BE_ARMED');
    const tag = exitFillTag(res.artifacts.fills, 'long');
    const passed =
      res.artifacts.trades.length === 1 &&
      t.entryPrice === 5009 &&
      t.exitPrice === 5009 &&
      beArmed &&
      tag === 'BE_STOP' &&
      t.exitReason === 'BE_STOP' &&
      eqMoney(t.grossPnl, 0) &&
      eqMoney(t.netPnl, -30) &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-02',
      name: 'ORB B+2 V1 long breakeven exit',
      blueprintRef: 'TASK 1',
      description: 'BE armed @ 14:00Z (high 5018 >= 5016.50); next bar hits 5009 -> BE_STOP, net -$30.',
      expectedSummary: 'Exit 5009.00 BE_STOP · Gross $0.00 · Net -$30.00',
      actualSummary: `Exit ${t?.exitPrice.toFixed(2)} ${tag} · Gross $${t?.grossPnl.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: -30,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - -30) * 100),
      passed,
      details: [`BE_ARMED logged: ${beArmed}`, `Fill tag: ${tag}`],
    });
  }

  // GT-ORB-03 (V1 long, stop before BE)
  {
    const bars = [
      ...rangeBars(),
      ...longSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 5009, 5011, 5000, 5001),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_OPEN') });
    const t = res.artifacts.trades[0];
    const beArmed = res.artifacts.decisionLog.some((d) => d.action === 'BE_ARMED');
    const passed =
      res.artifacts.trades.length === 1 &&
      t.exitPrice === 5001 &&
      eqMoney(t.grossPnl, -400) &&
      eqMoney(t.netPnl, -430) &&
      !beArmed &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-03',
      name: 'ORB B+2 V1 long stop before BE',
      blueprintRef: 'TASK 1',
      description: 'Stops out @ 5001 before reaching BE trigger 5016.50 -> gross -$400, net -$430.',
      expectedSummary: 'Exit 5001.00 · Gross -$400.00 · Net -$430.00 · BE not armed',
      actualSummary: `Exit ${t?.exitPrice.toFixed(2)} · Gross $${t?.grossPnl.toFixed(2)} · Net $${t?.netPnl.toFixed(2)} · BE armed=${beArmed}`,
      expectedNetPnl: -430,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - -430) * 100),
      passed,
      details: [`BE_ARMED logged: ${beArmed}`],
    });
  }

  // GT-ORB-04 (V1 long, same bar stop and target, stop-first)
  {
    const bars = [
      ...rangeBars(),
      ...longSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 5012, 5025, 5000, 5010),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_OPEN') });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      t.exitPrice === 5001 &&
      eqMoney(t.netPnl, -430) &&
      t.ambiguousBar &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-04',
      name: 'ORB B+2 V1 long same-bar stop & target (stop-first)',
      blueprintRef: 'TASK 1',
      description: 'Bar touches both 5001 stop and 5024 target -> stop_first exits @ 5001, net -$430.',
      expectedSummary: 'Exit 5001.00 · Net -$430.00',
      actualSummary: `Exit ${t?.exitPrice.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: -430,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - -430) * 100),
      passed,
      details: [`Ambiguous bar flagged: ${t?.ambiguousBar}`],
    });
  }

  // GT-ORB-05 (V1 long, BE arms NEXT bar, then gap-through)
  {
    const bars = [
      ...rangeBars(),
      ...longSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 5012, 5018, 5005, 5006),
      makeBar('2026-10-01T14:05:00.000Z', 5006, 5008, 5004, 5005),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_OPEN') });
    const t = res.artifacts.trades[0];
    const beArmed = res.artifacts.decisionLog.some((d) => d.action === 'BE_ARMED');
    const tag = exitFillTag(res.artifacts.fills, 'long');
    const passed =
      res.artifacts.trades.length === 1 &&
      beArmed &&
      t.exitTimeUtc === '2026-10-01T14:05:00.000Z' &&
      t.exitPrice === 5006 &&
      tag === 'BE_STOP' &&
      t.exitReason === 'BE_STOP' &&
      eqMoney(t.grossPnl, -150) &&
      eqMoney(t.netPnl, -180) &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-05',
      name: 'ORB B+2 V1 long BE next-bar & gap-through',
      blueprintRef: 'TASK 1',
      description: '14:00Z arms BE while original stop 5001 holds; 14:05Z opens 5006 below 5009 -> BE_STOP @ 5006, net -$180.',
      expectedSummary: 'Exit 5006.00 BE_STOP · Gross -$150.00 · Net -$180.00',
      actualSummary: `Exit ${t?.exitPrice.toFixed(2)} ${tag} · Gross $${t?.grossPnl.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: -180,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - -180) * 100),
      passed,
      details: [`Exit time: ${t?.exitTimeUtc}`, `BE_ARMED logged: ${beArmed}`],
    });
  }

  // GT-ORB-06 (V2 long, target)
  {
    const bars = [
      ...rangeBars(),
      ...longSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 5012, 5028, 5010, 5027),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_CLOSE') });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      t.entryPrice === 5012 &&
      t.entryTimeUtc === '2026-10-01T13:55:00.000Z' &&
      t.exitPrice === 5027 &&
      eqMoney(t.grossPnl, 750) &&
      eqMoney(t.netPnl, 720) &&
      res.summary.executionTiming === 'close_of_bar_fill' &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-06',
      name: 'ORB B+2 V2 long target',
      blueprintRef: 'TASK 1',
      description: 'B2_CLOSE long @ B+2 close 5012, target @ 5027 -> gross +$750, net +$720.',
      expectedSummary: 'Entry 5012.00 · Exit 5027.00 · Gross $750.00 · Net $720.00',
      actualSummary: `Entry ${t?.entryPrice.toFixed(2)} · Exit ${t?.exitPrice.toFixed(2)} · Gross $${t?.grossPnl.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: 720,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - 720) * 100),
      passed,
      details: [`Timing: ${res.summary.executionTiming}`],
    });
  }

  // GT-ORB-07 (V2 SHORT, target)
  {
    const bars = [
      ...rangeBars(),
      ...shortSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 4987, 4989, 4971, 4972),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_CLOSE') });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      t.side === 'short' &&
      t.entryPrice === 4987 &&
      t.exitPrice === 4972 &&
      eqMoney(t.grossPnl, 750) &&
      eqMoney(t.netPnl, 720) &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-07',
      name: 'ORB B+2 V2 short target',
      blueprintRef: 'TASK 1',
      description: 'B2_CLOSE short @ 4987, target @ 4972 -> gross +$750, net +$720.',
      expectedSummary: 'Entry 4987.00 · Exit 4972.00 · Gross $750.00 · Net $720.00',
      actualSummary: `Entry ${t?.entryPrice.toFixed(2)} · Exit ${t?.exitPrice.toFixed(2)} · Gross $${t?.grossPnl.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: 720,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - 720) * 100),
      passed,
      details: [`Side: ${t?.side}`],
    });
  }

  // GT-ORB-08 (V1 SHORT, breakeven exit)
  {
    const bars = [
      ...rangeBars(),
      ...shortSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 4989, 4990, 4982, 4984),
      makeBar('2026-10-01T14:05:00.000Z', 4984, 4992, 4983, 4991),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_OPEN') });
    const t = res.artifacts.trades[0];
    const beArmed = res.artifacts.decisionLog.some((d) => d.action === 'BE_ARMED');
    const tag = exitFillTag(res.artifacts.fills, 'short');
    const passed =
      res.artifacts.trades.length === 1 &&
      t.side === 'short' &&
      t.entryPrice === 4991 &&
      t.exitPrice === 4991 &&
      beArmed &&
      tag === 'BE_STOP' &&
      t.exitReason === 'BE_STOP' &&
      eqMoney(t.grossPnl, 0) &&
      eqMoney(t.netPnl, -30) &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-08',
      name: 'ORB B+2 V1 short breakeven exit',
      blueprintRef: 'TASK 1',
      description: 'Short @ 4991; 14:00Z low 4982 <= 4983.50 arms BE; 14:05Z hits 4991 -> BE_STOP, net -$30.',
      expectedSummary: 'Entry 4991.00 · Exit 4991.00 BE_STOP · Gross $0.00 · Net -$30.00',
      actualSummary: `Entry ${t?.entryPrice.toFixed(2)} · Exit ${t?.exitPrice.toFixed(2)} ${tag} · Gross $${t?.grossPnl.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: -30,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - -30) * 100),
      passed,
      details: [`BE_ARMED logged: ${beArmed}`, `Fill tag: ${tag}`],
    });
  }

  // GT-ORB-09 (no breakout)
  {
    const baseMs = Date.parse('2026-10-01T13:45:00.000Z');
    const bars = [
      ...rangeBars(),
      ...Array.from({ length: 10 }, (_, k) =>
        makeBar(new Date(baseMs + k * 300_000).toISOString(), 5002, 5005, 4999, 5003)
      ),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_OPEN') });
    results.push({
      id: 'GT-ORB-09',
      name: 'ORB B+2 no breakout',
      blueprintRef: 'TASK 1',
      description: '10 post-range bars stay inside [4998, 5006] -> zero trades.',
      expectedSummary: 'Trades=0',
      actualSummary: `Trades=${res.artifacts.trades.length}`,
      expectedNetPnl: 0,
      actualNetPnl: res.summary.metrics.netPnl,
      diffCents: 0,
      passed: res.artifacts.trades.length === 0,
      details: [],
    });
  }

  // GT-ORB-10 (one trade per day)
  {
    const bars = [
      ...rangeBars(),
      ...longSeq(),
      makeBar('2026-10-01T14:00:00.000Z', 5009, 5011, 5000, 5001),
      makeBar('2026-10-01T14:05:00.000Z', 5001, 5012, 5000, 5010),
      makeBar('2026-10-01T14:10:00.000Z', 5010, 5014, 5009, 5013),
      makeBar('2026-10-01T14:15:00.000Z', 5013, 5016, 5012, 5015),
    ];
    const res = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars, config: orbCfg('B2_OPEN') });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      eqMoney(t?.netPnl, -430) &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-10',
      name: 'ORB B+2 one trade per day',
      blueprintRef: 'TASK 1',
      description: 'After initial -$430 stop-out, later breakouts same day are ignored.',
      expectedSummary: 'Trades=1 · Net -$430.00',
      actualSummary: `Trades=${res.artifacts.trades.length} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: -430,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - -430) * 100),
      passed,
      details: [],
    });
  }

  // GT-ORB-11 (15:00 ET fill cutoff — EDT so UTC = ET + 4h)
  {
    const etToIso = (h: number, m: number) =>
      `2026-10-01T${String(h + 4).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
    const buildFiller = (endTotalMin: number): Bar[] => {
      const out: Bar[] = [];
      for (let tm = 9 * 60 + 45; tm <= endTotalMin; tm += 5) {
        out.push(makeBar(etToIso(Math.floor(tm / 60), tm % 60), 5002, 5005, 4999, 5003));
      }
      return out;
    };

    // Unshifted: B=14:45, B+1=14:50, B+2=14:55, tail=15:00
    const barsUnshifted = [
      ...rangeBars(),
      ...buildFiller(14 * 60 + 40),
      makeBar(etToIso(14, 45), 5003, 5008, 5002, 5007),
      makeBar(etToIso(14, 50), 5007, 5009, 5006, 5008),
      makeBar(etToIso(14, 55), 5008, 5010, 5007, 5009),
      makeBar(etToIso(15, 0), 5009, 5011, 5008, 5010),
    ];
    const rV1 = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars: barsUnshifted, config: orbCfg('B2_OPEN') });
    const rV2 = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars: barsUnshifted, config: orbCfg('B2_CLOSE') });
    const v1Fill = rV1.artifacts.fills[0];
    const v1Ok =
      rV1.artifacts.fills.length === 1 &&
      v1Fill?.side === 'buy' &&
      v1Fill?.quantity === 10 &&
      v1Fill?.price === 5008 &&
      rV1.artifacts.trades.length === 0; // remains open at end of fixture (no exit bar)

    // Shifted +1 slot: B=14:50, B+1=14:55, B+2=15:00, tail=15:05
    const barsShifted = [
      ...rangeBars(),
      ...buildFiller(14 * 60 + 45),
      makeBar(etToIso(14, 50), 5003, 5008, 5002, 5007),
      makeBar(etToIso(14, 55), 5007, 5009, 5006, 5008),
      makeBar(etToIso(15, 0), 5008, 5010, 5007, 5009),
      makeBar(etToIso(15, 5), 5009, 5011, 5008, 5010),
    ];
    const sV1 = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars: barsShifted, config: orbCfg('B2_OPEN') });
    const sV2 = runBacktest({ strategy: orbB2Strat, version: orbB2Ver, dataset: orbB2Ds, instrument: MES_INST, bars: barsShifted, config: orbCfg('B2_CLOSE') });

    const passed =
      v1Ok &&
      rV2.artifacts.fills.length === 0 &&
      sV1.artifacts.fills.length === 0 &&
      sV2.artifacts.fills.length === 0;

    results.push({
      id: 'GT-ORB-11',
      name: 'ORB B+2 15:00 ET fill cutoff',
      blueprintRef: 'TASK 1',
      description: 'Unshifted: V1 fills long 10 @ 5008 (14:55 ET open), V2 blocked (15:00 ET close). Shifted +1 slot: both blocked.',
      expectedSummary: 'Unshifted V1=1 long 10@5008, V2=0 · Shifted V1=0, V2=0',
      actualSummary: `Unshifted V1=${rV1.artifacts.fills.length} ${v1Fill?.side || ''} ${v1Fill?.quantity || 0}@${v1Fill?.price ?? '-'}, V2=${rV2.artifacts.fills.length} · Shifted V1=${sV1.artifacts.fills.length}, V2=${sV2.artifacts.fills.length}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [
        `V1 entry fill timestamp: ${v1Fill?.timestampUtc || 'none'}`,
        `V2 fills: ${rV2.artifacts.fills.length}`,
        `Shifted V1/V2 fills: ${sV1.artifacts.fills.length}/${sV2.artifacts.fills.length}`,
      ],
    });
  }

  // GT-ORB-12 (15:45 ET EOD flatten — EDT so UTC = ET + 4h)
  {
    const etToIso = (h: number, m: number) =>
      `2026-10-01T${String(h + 4).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
    const filler: Bar[] = [];
    for (let tm = 9 * 60 + 45; tm <= 14 * 60 + 40; tm += 5) {
      filler.push(makeBar(etToIso(Math.floor(tm / 60), tm % 60), 5002, 5005, 4999, 5003));
    }
    const postEntry: Bar[] = [];
    // Keep price flat inside stop/target until 15:50 ET open
    for (let tm = 15 * 60; tm <= 15 * 60 + 45; tm += 5) {
      postEntry.push(makeBar(etToIso(Math.floor(tm / 60), tm % 60), 5009, 5011, 5007, 5010));
    }
    postEntry.push(makeBar(etToIso(15, 50), 5012, 5013, 5011, 5012));

    const bars = [
      ...rangeBars(),
      ...filler,
      makeBar(etToIso(14, 45), 5003, 5008, 5002, 5007), // B
      makeBar(etToIso(14, 50), 5007, 5009, 5006, 5008), // B+1 (emits B2_OPEN)
      makeBar(etToIso(14, 55), 5008, 5010, 5007, 5009), // B+2 (fills long @ 5008)
      ...postEntry,
    ];
    const r = runBacktest({
      strategy: orbB2Strat,
      version: orbB2Ver,
      dataset: orbB2Ds,
      instrument: MES_INST,
      bars,
      config: orbCfg('B2_OPEN'),
    });
    const t = r.artifacts.trades[0];
    const exitTag = exitFillTag(r.artifacts.fills, 'long');
    const passed =
      r.artifacts.trades.length === 1 &&
      t?.entryPrice === 5008 &&
      t?.exitPrice === 5012 &&
      exitTag === 'EOD_FLAT' &&
      t?.exitTimeUtc === etToIso(15, 50) &&
      r.summary.metrics.reconciled;
    results.push({
      id: 'GT-ORB-12',
      name: 'ORB B+2 15:45 ET EOD flatten',
      blueprintRef: 'TASK 1',
      description: 'Open long @ 5008 (14:55 ET) held past 15:45 ET emits EOD_FLAT on 15:45 bar, fills at 15:50 open @ 5012.',
      expectedSummary: '1 trade · entry=5008 · exit=5012 @ 15:50 ET · tag=EOD_FLAT',
      actualSummary: `trades=${r.artifacts.trades.length} · entry=${t?.entryPrice ?? '-'} · exit=${t?.exitPrice ?? '-'} @ ${t?.exitTimeUtc?.slice(11, 16) ?? '-'}Z · tag=${exitTag}`,
      expectedNetPnl: t ? 170 : 0,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - 170) * 100),
      passed,
      details: [],
    });
  }

  // ---------- TASK 2: CFD golden tests (GT-CFD-01 .. GT-CFD-07) ----------
  const { strategy: dummyStrat, version: dummyVer } = makeStubStrategy();
  const makeCfdBar = (
    ts: string,
    o: number,
    h: number,
    l: number,
    c: number,
    spread: number
  ): Bar => ({
    timestampUtc: ts,
    timeSec: Math.floor(Date.parse(ts) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 100,
    spread,
    sessionId: 'RTH',
  });

  const makeCfdInst = (overrides: Partial<Instrument>): Instrument => ({
    id: 'golden-cfd',
    symbol: 'XAUUSD',
    root: 'XAUUSD',
    name: 'CFD Golden Fixture',
    exchange: 'OTC',
    assetClass: 'cfd',
    currency: 'USD',
    quoteCurrency: 'USD',
    multiplier: 0,
    tickSize: 0.01,
    tickValue: 0,
    defaultCommissionPerSide: 0,
    defaultExchangeFeePerSide: 0,
    rthStartEt: '00:00',
    rthEndEt: '23:59',
    rollPolicy: 'Spot CFD',
    timezone: 'UTC',
    contractSize: 100,
    pointSize: 0.01,
    volumeMin: 0.01,
    volumeStep: 0.01,
    volumeMax: 100,
    commissionPerLotPerSide: 0,
    swapLongPerLotPerNight: 0,
    swapShortPerLotPerNight: 0,
    rolloverTimeServer: '00:00',
    tripleSwapWeekday: 'Wed',
    leverage: 100,
    stopOutLevelPercent: 50,
    ...overrides,
  });

  const cfdDs = (symbol: string, fingerprint: string): DatasetManifest => ({
    id: `ds-cfd-${symbol.toLowerCase()}`,
    name: `CFD Fixture ${symbol}`,
    instrumentId: `golden-cfd-${symbol.toLowerCase()}`,
    symbol,
    sourceType: 'synthetic',
    sourceLabel: 'Hand-calculated CFD fixture',
    timeframe: '5m',
    timezone: 'UTC',
    dateStartUtc: '2026-10-06T00:00:00.000Z',
    dateEndUtc: '2026-10-10T00:00:00.000Z',
    rowCount: 10,
    version: 1,
    fingerprint,
    importedAtUtc: '2026-10-06T00:00:00.000Z',
    isContinuous: true,
    rollMethodology: 'none',
    transformLog: [],
    qualityReport: {
      totalInputRows: 10,
      acceptedRows: 10,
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

  const cfdCfg = (overrides: Partial<BacktestConfig> = {}): BacktestConfig => ({
    strategyId: 'golden-cfd-strat',
    strategyVersionId: 'golden-cfd-v1',
    datasetId: 'ds-cfd-xauusd',
    instrumentId: 'golden-cfd',
    startDateUtc: '2026-01-01T00:00:00.000Z',
    endDateUtc: '2027-01-01T00:00:00.000Z',
    params: {},
    initialCapital: 100_000,
    positionSize: 0.1,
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
    spreadSource: 'bar',
    spreadMultiplier: 1.0,
    ...overrides,
  });

  // GT-CFD-01: XAUUSD long with bid/ask spread
  {
    const xau = makeCfdInst({
      id: 'golden-cfd-xauusd',
      symbol: 'XAUUSD',
      contractSize: 100,
      pointSize: 0.01,
      tickSize: 0.01,
    });
    const bars = [
      makeCfdBar('2026-10-06T10:00:00.000Z', 1999.0, 2000.5, 1998.5, 2000.0, 0.30),
      makeCfdBar('2026-10-06T10:05:00.000Z', 2000.0, 2011.0, 1999.5, 2010.0, 0.30),
    ];
    const fn = (ctx: any) =>
      ctx.barIndex === 0
        ? { action: 'buy' as const, quantity: 0.1, takeProfitPrice: 2010.0, tag: 'CFD_LONG' }
        : null;
    const res = runBacktest({
      strategy: dummyStrat,
      version: dummyVer,
      dataset: cfdDs('XAUUSD', 'cfd-01'),
      instrument: xau,
      bars,
      config: cfdCfg({ positionSize: 0.1 }),
      compiledFnOverride: fn,
    });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      t.entryPrice === 2000.3 &&
      t.exitPrice === 2010.0 &&
      eqMoney(t.grossPnl, 97.0) &&
      eqMoney(t.netPnl, 97.0) &&
      res.summary.spreadSource === 'bar' &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-CFD-01',
      name: 'CFD XAUUSD long bid/ask spread',
      blueprintRef: 'TASK 2',
      description: '0.10 lot long entry at ask 2000.30 (bid 2000.00 + 0.30), exit at bid 2010.00 -> gross/net +$97.00.',
      expectedSummary: 'Entry 2000.30 · Exit 2010.00 · Gross $97.00 · Net $97.00',
      actualSummary: `Entry ${t?.entryPrice.toFixed(2)} · Exit ${t?.exitPrice.toFixed(2)} · Gross $${t?.grossPnl.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: 97.0,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - 97.0) * 100),
      passed,
      details: [`Spread source: ${res.summary.spreadSource}`],
    });
  }

  // GT-CFD-02: XAUUSD short with ASK target trigger
  {
    const xau = makeCfdInst({
      id: 'golden-cfd-xauusd',
      symbol: 'XAUUSD',
      contractSize: 100,
      pointSize: 0.01,
      tickSize: 0.01,
    });
    const bars = [
      makeCfdBar('2026-10-06T10:00:00.000Z', 2001.0, 2001.5, 1999.5, 2000.0, 0.30),
      makeCfdBar('2026-10-06T10:05:00.000Z', 2000.0, 2000.5, 1990.0, 1990.5, 0.30),
    ];
    const fn = (ctx: any) =>
      ctx.barIndex === 0
        ? { action: 'sell' as const, quantity: 0.1, takeProfitPrice: 1990.3, tag: 'CFD_SHORT' }
        : null;
    const res = runBacktest({
      strategy: dummyStrat,
      version: dummyVer,
      dataset: cfdDs('XAUUSD', 'cfd-02'),
      instrument: xau,
      bars,
      config: cfdCfg({ positionSize: 0.1 }),
      compiledFnOverride: fn,
    });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      t.entryPrice === 2000.0 &&
      t.exitPrice === 1990.3 &&
      eqMoney(t.grossPnl, 97.0) &&
      eqMoney(t.netPnl, 97.0) &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-CFD-02',
      name: 'CFD XAUUSD short ASK target fill',
      blueprintRef: 'TASK 2',
      description: '0.10 lot short entry at bid 2000.00; target triggers when ask hits 1990.30 (bid 1990.00 + 0.30) -> gross +$97.00.',
      expectedSummary: 'Entry 2000.00 · Exit 1990.30 · Gross $97.00',
      actualSummary: `Entry ${t?.entryPrice.toFixed(2)} · Exit ${t?.exitPrice.toFixed(2)} · Gross $${t?.grossPnl.toFixed(2)}`,
      expectedNetPnl: 97.0,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - 97.0) * 100),
      passed,
      details: [],
    });
  }

  // GT-CFD-03: EURUSD long with spread and commission
  {
    const eurusd = makeCfdInst({
      id: 'golden-cfd-eurusd',
      symbol: 'EURUSD',
      root: 'EURUSD',
      contractSize: 100_000,
      pointSize: 0.00001,
      tickSize: 0.00001,
      commissionPerLotPerSide: 3.5,
    });
    const bars = [
      makeCfdBar('2026-10-06T10:00:00.000Z', 1.0999, 1.1001, 1.0998, 1.1000, 0.00012),
      makeCfdBar('2026-10-06T10:05:00.000Z', 1.1000, 1.1012, 1.0999, 1.1010, 0.00012),
    ];
    const fn = (ctx: any) =>
      ctx.barIndex === 0
        ? { action: 'buy' as const, quantity: 1.0, takeProfitPrice: 1.1010, tag: 'EUR_LONG' }
        : null;
    const res = runBacktest({
      strategy: dummyStrat,
      version: dummyVer,
      dataset: cfdDs('EURUSD', 'cfd-03'),
      instrument: eurusd,
      bars,
      config: cfdCfg({ datasetId: 'ds-cfd-eurusd', positionSize: 1.0 }),
      compiledFnOverride: fn,
    });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      Math.abs(t.entryPrice - 1.10012) < 1e-9 &&
      Math.abs(t.exitPrice - 1.1010) < 1e-9 &&
      eqMoney(t.grossPnl, 88.0) &&
      eqMoney(t.commission, 7.0) &&
      eqMoney(t.netPnl, 81.0) &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-CFD-03',
      name: 'CFD EURUSD long with commission',
      blueprintRef: 'TASK 2',
      description: '1.00 lot EURUSD entry ask 1.10012, exit bid 1.10100, comm $3.50/lot/side -> gross +$88, comm $7, net +$81.',
      expectedSummary: 'Gross $88.00 · Comm $7.00 · Net $81.00',
      actualSummary: `Gross $${t?.grossPnl.toFixed(2)} · Comm $${t?.commission.toFixed(2)} · Net $${t?.netPnl.toFixed(2)}`,
      expectedNetPnl: 81.0,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - 81.0) * 100),
      passed,
      details: [`Entry: ${t?.entryPrice}`, `Exit: ${t?.exitPrice}`],
    });
  }

  // GT-CFD-04: Swap with Wednesday-to-Thursday triple rollover
  {
    const eurusd = makeCfdInst({
      id: 'golden-cfd-eurusd-swap',
      symbol: 'EURUSD',
      root: 'EURUSD',
      contractSize: 100_000,
      pointSize: 0.00001,
      tickSize: 0.00001,
      commissionPerLotPerSide: 0,
      swapLongPerLotPerNight: -5.0,
      rolloverTimeServer: '00:00',
      tripleSwapWeekday: 'Wed',
    });
    // 2026-10-06 is Tuesday; 2026-10-09 is Friday (same week)
    const startMs = Date.parse('2026-10-06T09:55:00.000Z');
    const endMs = Date.parse('2026-10-09T10:05:00.000Z');
    const bars: Bar[] = [];
    for (let ms = startMs; ms <= endMs; ms += 300_000) {
      bars.push(makeCfdBar(new Date(ms).toISOString(), 1.1, 1.1, 1.1, 1.1, 0));
    }
    const fn = (ctx: any) => {
      if (ctx.bar.timestampUtc === '2026-10-06T09:55:00.000Z') {
        return { action: 'buy' as const, quantity: 1.0, tag: 'SWAP_OPEN' };
      }
      if (ctx.bar.timestampUtc === '2026-10-09T09:55:00.000Z') {
        return { action: 'flat' as const, tag: 'SWAP_CLOSE' };
      }
      return null;
    };
    const res = runBacktest({
      strategy: dummyStrat,
      version: dummyVer,
      dataset: cfdDs('EURUSD', 'cfd-04'),
      instrument: eurusd,
      bars,
      config: cfdCfg({ datasetId: 'ds-cfd-eurusd', positionSize: 1.0 }),
      compiledFnOverride: fn,
    });
    const t = res.artifacts.trades[0];
    const passed =
      res.artifacts.trades.length === 1 &&
      t.entryTimeUtc === '2026-10-06T10:00:00.000Z' &&
      t.exitTimeUtc === '2026-10-09T10:00:00.000Z' &&
      eqMoney(t.swap, -25.0) &&
      eqMoney(t.netPnl, -25.0) &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-CFD-04',
      name: 'CFD swap with triple Wednesday rollover',
      blueprintRef: 'TASK 2',
      description: 'Tue 10:00 -> Fri 10:00 crosses Tue->Wed (1), Wed->Thu (3), Thu->Fri (1) = 5 nights x -$5.00 = -$25.00.',
      expectedSummary: 'Swap -$25.00 · Net -$25.00',
      actualSummary: `Swap $${(t?.swap ?? 0).toFixed(2)} · Net $${(t?.netPnl ?? 0).toFixed(2)}`,
      expectedNetPnl: -25.0,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - -25.0) * 100),
      passed,
      details: [`Entry: ${t?.entryTimeUtc}`, `Exit: ${t?.exitTimeUtc}`, `Reconciled: ${res.summary.metrics.reconciled}`],
    });
  }

  // GT-CFD-05: Required margin formula
  {
    const xauMargin = calcCfdRequiredMargin(100, 2000.0, 1.0, 100);
    const eurMargin = calcCfdRequiredMargin(100_000, 1.1, 1.0, 100);
    const passed = eqMoney(xauMargin, 2000.0) && eqMoney(eurMargin, 1100.0);
    results.push({
      id: 'GT-CFD-05',
      name: 'CFD required margin calculation',
      blueprintRef: 'TASK 2',
      description: 'XAUUSD 1.00 lot @ 2000 lev 100 = $2,000.00; EURUSD 1.00 lot @ 1.1000 lev 100 = $1,100.00.',
      expectedSummary: 'XAUUSD $2000.00 · EURUSD $1100.00',
      actualSummary: `XAUUSD $${xauMargin.toFixed(2)} · EURUSD $${eurMargin.toFixed(2)}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-CFD-06: Stop-out when margin level <= stopOutLevelPercent
  {
    const xau = makeCfdInst({
      id: 'golden-cfd-xauusd-so',
      symbol: 'XAUUSD',
      contractSize: 100,
      pointSize: 0.01,
      tickSize: 0.01,
      leverage: 100,
      stopOutLevelPercent: 50,
    });
    const bars = [
      makeCfdBar('2026-10-06T10:00:00.000Z', 2000.0, 2000.0, 2000.0, 2000.0, 0),
      makeCfdBar('2026-10-06T10:05:00.000Z', 2000.0, 2000.0, 2000.0, 2000.0, 0),
      makeCfdBar('2026-10-06T10:10:00.000Z', 2000.0, 2000.0, 2000.0, 2000.0, 0),
    ];
    const fn = (ctx: any) =>
      ctx.barIndex === 0
        ? { action: 'buy' as const, quantity: 1.0, tag: 'SO_ENTRY' }
        : null;
    const res = runBacktest({
      strategy: dummyStrat,
      version: dummyVer,
      dataset: cfdDs('XAUUSD', 'cfd-06'),
      instrument: xau,
      bars,
      config: cfdCfg({ initialCapital: 1000, positionSize: 1.0 }),
      compiledFnOverride: fn,
    });
    const t = res.artifacts.trades[0];
    const exitTag = exitFillTag(res.artifacts.fills, 'long');
    const passed =
      res.artifacts.trades.length === 1 &&
      t.exitReason === 'STOP_OUT' &&
      exitTag === 'STOP_OUT' &&
      res.summary.metrics.reconciled;
    results.push({
      id: 'GT-CFD-06',
      name: 'CFD margin stop-out liquidation',
      blueprintRef: 'TASK 2',
      description: 'Equity $1,000, margin $2,000 -> margin level 50% <= 50% stopOutLevelPercent -> force-closed STOP_OUT.',
      expectedSummary: 'Exit tag=STOP_OUT',
      actualSummary: `Trades=${res.artifacts.trades.length} · Reason=${t?.exitReason} · Tag=${exitTag}`,
      expectedNetPnl: 0,
      actualNetPnl: t?.netPnl ?? 0,
      diffCents: Math.round(((t?.netPnl ?? 0) - 0) * 100),
      passed,
      details: [],
    });
  }

  // GT-CFD-07: Volume validation (no silent rounding)
  {
    const xau = makeCfdInst({
      id: 'golden-cfd-xauusd-vol',
      symbol: 'XAUUSD',
      contractSize: 100,
      pointSize: 0.01,
      tickSize: 0.01,
      volumeMin: 0.01,
      volumeStep: 0.01,
      volumeMax: 100,
    });
    const bars = [
      makeCfdBar('2026-10-06T10:00:00.000Z', 2000.0, 2000.0, 2000.0, 2000.0, 0),
      makeCfdBar('2026-10-06T10:05:00.000Z', 2000.0, 2000.0, 2000.0, 2000.0, 0),
      makeCfdBar('2026-10-06T10:10:00.000Z', 2000.0, 2000.0, 2000.0, 2000.0, 0),
      makeCfdBar('2026-10-06T10:15:00.000Z', 2000.0, 2000.0, 2000.0, 2000.0, 0),
    ];
    const fn = (ctx: any) => {
      if (ctx.barIndex === 0) return { action: 'buy' as const, quantity: 0.015, tag: 'BAD_STEP' };
      if (ctx.barIndex === 1) return { action: 'buy' as const, quantity: 0.005, tag: 'BELOW_MIN' };
      if (ctx.barIndex === 2) return { action: 'buy' as const, quantity: 0.02, tag: 'VALID_LOT' };
      return null;
    };
    const res = runBacktest({
      strategy: dummyStrat,
      version: dummyVer,
      dataset: cfdDs('XAUUSD', 'cfd-07'),
      instrument: xau,
      bars,
      config: cfdCfg({ positionSize: 0.01 }),
      compiledFnOverride: fn,
    });
    const rejected = res.artifacts.orderEvents.filter((e) => e.eventType === 'rejected');
    const filled = res.artifacts.fills;
    const rej015 = rejected.some((e) => e.quantity === 0.015 && e.reason.length > 0);
    const rej005 = rejected.some((e) => e.quantity === 0.005 && e.reason.length > 0);
    const acc02 = filled.length === 1 && filled[0].quantity === 0.02;
    const passed = rej015 && rej005 && acc02 && res.summary.metrics.reconciled;
    results.push({
      id: 'GT-CFD-07',
      name: 'CFD lot volume validation',
      blueprintRef: 'TASK 2',
      description: '0.015 (bad step) and 0.005 (below min) rejected with logged reason; 0.02 accepted.',
      expectedSummary: 'Rejected=[0.015, 0.005] · Accepted=[0.02]',
      actualSummary: `Rejected=[${rejected.map((e) => e.quantity).join(', ')}] · Accepted=[${filled.map((f) => f.quantity).join(', ')}]`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: rejected.map((e) => `${e.quantity}: ${e.reason}`),
    });
  }

  // ---------- TASK 3: CFD data provider / resampler / CSV / quality golden tests (GT-DATA-01 .. GT-DATA-07) ----------
  const mkM15 = (ts: string, o: number, h: number, l: number, c: number, tickvol: number, spreadPts: number): Bar => ({
    timestampUtc: ts,
    timeSec: Math.floor(Date.parse(ts) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: tickvol,
    tickVolume: tickvol,
    spreadPoints: spreadPts,
    sessionId: 'RTH',
  });

  // GT-DATA-01: Complete M15 -> M45 bucket
  {
    const m15 = [
      mkM15('2026-10-01T00:00:00.000Z', 100.0, 102.0, 99.0, 101.0, 10, 20),
      mkM15('2026-10-01T00:15:00.000Z', 101.0, 105.0, 100.0, 104.0, 20, 25),
      mkM15('2026-10-01T00:30:00.000Z', 104.0, 104.5, 98.0, 99.0, 30, 30),
    ];
    const res = resampleM15ToM45(m15, 'drop_incomplete');
    const b = res.bars[0];
    const passed =
      res.bars.length === 1 &&
      b.timestampUtc === '2026-10-01T00:00:00.000Z' &&
      b.open === 100.0 &&
      b.high === 105.0 &&
      b.low === 98.0 &&
      b.close === 99.0 &&
      b.tickVolume === 60 &&
      b.spreadPoints === 30;
    results.push({
      id: 'GT-DATA-01',
      name: 'M15->M45 complete UTC bucket resample',
      blueprintRef: 'TASK 3',
      description: 'Three M15 bars (00:00, 00:15, 00:30) aggregate to one M45 bar with sum tickvol and max spread.',
      expectedSummary: '00:00 O100 H105 L98 C99 tickvol=60 spread=30',
      actualSummary: b ? `${b.timestampUtc.slice(11, 16)} O${b.open} H${b.high} L${b.low} C${b.close} tickvol=${b.tickVolume} spread=${b.spreadPoints}` : 'none',
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DATA-02: Incomplete M45 bucket policies
  {
    const m15 = [
      mkM15('2026-10-01T00:00:00.000Z', 100.0, 102.0, 99.0, 101.0, 10, 20),
      mkM15('2026-10-01T00:15:00.000Z', 101.0, 105.0, 100.0, 104.0, 20, 25),
    ];
    const dropped = resampleM15ToM45(m15, 'drop_incomplete');
    const included = resampleM15ToM45(m15, 'include_incomplete');
    const bi = included.bars[0];
    const passed =
      dropped.bars.length === 0 &&
      dropped.incompleteCount === 1 &&
      included.bars.length === 1 &&
      bi.open === 100.0 &&
      bi.high === 105.0 &&
      bi.low === 99.0 &&
      bi.close === 104.0 &&
      bi.tickVolume === 30 &&
      bi.spreadPoints === 25;
    results.push({
      id: 'GT-DATA-02',
      name: 'M15->M45 incomplete bucket policy',
      blueprintRef: 'TASK 3',
      description: '2-bar bucket gives 0 bars (incomplete=1) with drop_incomplete, 1 bar with include_incomplete.',
      expectedSummary: 'drop=0 (inc=1) · include=1 (O100 H105 L99 C104 tv=30 sp=25)',
      actualSummary: `drop=${dropped.bars.length} (inc=${dropped.incompleteCount}) · include=${included.bars.length} (O${bi?.open} H${bi?.high} L${bi?.low} C${bi?.close} tv=${bi?.tickVolume} sp=${bi?.spreadPoints})`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DATA-03: Midnight boundary (no bucket spans midnight UTC)
  {
    const m15 = [
      mkM15('2026-10-01T23:15:00.000Z', 100, 101, 99, 100.5, 10, 10),
      mkM15('2026-10-01T23:30:00.000Z', 100.5, 102, 100, 101, 10, 12),
      mkM15('2026-10-01T23:45:00.000Z', 101, 101.5, 100, 101.2, 10, 11),
      mkM15('2026-10-02T00:00:00.000Z', 101.2, 103, 101, 102, 10, 15),
      mkM15('2026-10-02T00:15:00.000Z', 102, 102.5, 101.5, 102.2, 10, 14),
      mkM15('2026-10-02T00:30:00.000Z', 102.2, 104, 102, 103, 10, 13),
    ];
    const res = resampleM15ToM45(m15, 'drop_incomplete');
    const passed =
      res.bars.length === 2 &&
      res.bars[0].timestampUtc === '2026-10-01T23:15:00.000Z' &&
      res.bars[1].timestampUtc === '2026-10-02T00:00:00.000Z';
    results.push({
      id: 'GT-DATA-03',
      name: 'M15->M45 midnight UTC boundary',
      blueprintRef: 'TASK 3',
      description: '23:15/23:30/23:45 and 00:00/00:15/00:30 form two separate M45 bars labelled 23:15 and 00:00 next day.',
      expectedSummary: '2 bars: 2026-10-01 23:15, 2026-10-02 00:00',
      actualSummary: `${res.bars.length} bars: ${res.bars.map((b) => b.timestampUtc.slice(0, 16)).join(', ')}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DATA-04: Timezone conversion from MT5 server time to UTC
  {
    const tPlus3 = convertServerTimeToUtc('2026-10-01 13:30:00', 3);
    const tZero = convertServerTimeToUtc('2026-10-01 13:30:00', 0);
    const tMinus2 = convertServerTimeToUtc('2026-10-01 13:30:00', -2);
    const passed =
      tPlus3 === '2026-10-01T10:30:00.000Z' &&
      tZero === '2026-10-01T13:30:00.000Z' &&
      tMinus2 === '2026-10-01T15:30:00.000Z';
    results.push({
      id: 'GT-DATA-04',
      name: 'MT5 server time to UTC conversion',
      blueprintRef: 'TASK 3',
      description: 'Subtracts serverUtcOffsetHours: +3 -> 10:30Z, 0 -> 13:30Z, -2 -> 15:30Z.',
      expectedSummary: '10:30Z, 13:30Z, 15:30Z',
      actualSummary: `${tPlus3.slice(11, 16)}Z, ${tZero.slice(11, 16)}Z, ${tMinus2.slice(11, 16)}Z`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DATA-05: Spread points to price conversion
  {
    const xauSpread = spreadPointsToPrice(30, 0.01);
    const eurSpread = spreadPointsToPrice(12, 0.00001);
    const passed = xauSpread === 0.3 && eurSpread === 0.00012;
    results.push({
      id: 'GT-DATA-05',
      name: 'CFD spread points to price units',
      blueprintRef: 'TASK 3',
      description: '30 pts * 0.01 = 0.30 (XAUUSD); 12 pts * 0.00001 = 0.00012 (EURUSD).',
      expectedSummary: 'XAU=0.30 · EUR=0.00012',
      actualSummary: `XAU=${xauSpread.toFixed(2)} · EUR=${eurSpread.toFixed(5)}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DATA-06: MT5 CSV row parsing
  {
    const line = '2026.10.01\t13:30:00\t2000.00\t2001.50\t1999.00\t2000.50\t120\t0\t25';
    const parsed = parseMt5Csv(line, 0, 0);
    const b = parsed.bars[0];
    const passed =
      parsed.delimiter === '\t' &&
      parsed.bars.length === 1 &&
      b.timestampUtc === '2026-10-01T13:30:00.000Z' &&
      b.open === 2000.0 &&
      b.high === 2001.5 &&
      b.low === 1999.0 &&
      b.close === 2000.5 &&
      b.tickVolume === 120 &&
      b.spreadPoints === 25;
    results.push({
      id: 'GT-DATA-06',
      name: 'MT5 Export Bars CSV tab-delimited row',
      blueprintRef: 'TASK 3',
      description: 'Parses tab-separated MT5 bar row with offset 0 preserving exact UTC time, OHLC, tickvol, and spread points.',
      expectedSummary: '2026-10-01 13:30Z O2000 H2001.5 L1999 C2000.5 tv=120 sp=25',
      actualSummary: b ? `${b.timestampUtc.slice(0, 16)}Z O${b.open} H${b.high} L${b.low} C${b.close} tv=${b.tickVolume} sp=${b.spreadPoints}` : 'none',
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DATA-07: Flag-only quality checks (prices unchanged)
  {
    const raw: Bar[] = [
      mkM15('2026-10-01T00:00:00.000Z', 100, 102, 99, 101, 10, 20),
      mkM15('2026-10-01T00:00:00.000Z', 100, 102, 99, 101, 10, 20), // duplicate
      mkM15('2026-10-01T00:15:00.000Z', 101, 100, 99, 103, 10, 20), // high < close
      mkM15('2026-10-01T00:30:00.000Z', 103, 105, 102, 104, 10, 0), // zero spread
    ];
    const qa = analyzeCfdDataQuality(raw, '15m');
    const pricesUnchanged =
      qa.bars[2].high === 100 &&
      qa.bars[2].close === 103 &&
      qa.bars[3].spreadPoints === 0;
    const passed =
      qa.report.duplicateCount === 1 &&
      qa.report.invalidOhlcCount === 1 &&
      qa.report.zeroSpreadCount === 1 &&
      pricesUnchanged;
    results.push({
      id: 'GT-DATA-07',
      name: 'CFD quality flags without silent repair',
      blueprintRef: 'TASK 3',
      description: '1 duplicate, 1 high<close, 1 spread=0 -> exactly 1 flag each and prices remain unchanged.',
      expectedSummary: 'dup=1 · ohlc=1 · zeroSpread=1 · unchanged=true',
      actualSummary: `dup=${qa.report.duplicateCount} · ohlc=${qa.report.invalidOhlcCount} · zeroSpread=${qa.report.zeroSpreadCount} · unchanged=${pricesUnchanged}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // ---------- ADDENDUM TO TASK 3: Dukascopy golden tests (GT-DKS-01 .. GT-DKS-05) ----------

  // GT-DKS-01: Spread derivation (ask close - bid close)
  {
    const xauMerge = mergeDukascopyBidAsk(
      [{ timestamp: 1612137600000, open: 1999.5, high: 2000.5, low: 1999.0, close: 2000.0, volume: 12 }],
      [{ timestamp: 1612137600000, open: 1999.8, high: 2000.8, low: 1999.3, close: 2000.3, volume: 11 }]
    );
    const eurMerge = mergeDukascopyBidAsk(
      [{ timestamp: 1612137600000, open: 1.0999, high: 1.1001, low: 1.0998, close: 1.10000, volume: 50 }],
      [{ timestamp: 1612137600000, open: 1.10002, high: 1.10022, low: 1.09992, close: 1.10012, volume: 48 }]
    );
    const xs = xauMerge.bars[0]?.spread;
    const es = eurMerge.bars[0]?.spread;
    const passed =
      xs === 0.3 &&
      es === 0.00012 &&
      xauMerge.bars[0]?.spreadSource === 'derived_ask_bid_close' &&
      xauMerge.bars[0]?.feedVolume === 12 &&
      xauMerge.bars[0]?.tickVolume === undefined;
    results.push({
      id: 'GT-DKS-01',
      name: 'Dukascopy bid/ask spread derivation',
      blueprintRef: 'TASK 3 ADD',
      description: 'XAU bid 2000.00 / ask 2000.30 -> 0.30; EUR bid 1.10000 / ask 1.10012 -> 0.00012; feedVolume kept separate.',
      expectedSummary: 'XAU=0.30 · EUR=0.00012 · derived_ask_bid_close',
      actualSummary: `XAU=${xs} · EUR=${es} · ${xauMerge.bars[0]?.spreadSource}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DKS-02: Unpaired bar kept with spread=null and flagged 'unpaired'
  {
    const merged = mergeDukascopyBidAsk(
      [{ timestamp: 1612137600000, open: 1999.0, high: 2001.0, low: 1998.5, close: 2000.0, volume: 7 }],
      []
    );
    const qa = analyzeCfdDataQuality(merged.bars, '15m');
    const b = qa.bars[0];
    const passed =
      qa.bars.length === 1 &&
      b.spread === null &&
      b.qualityFlags?.includes('unpaired') === true &&
      qa.report.unpairedCount === 1 &&
      b.open === 1999.0 &&
      b.high === 2001.0 &&
      b.low === 1998.5 &&
      b.close === 2000.0;
    results.push({
      id: 'GT-DKS-02',
      name: 'Dukascopy unpaired bar flagging',
      blueprintRef: 'TASK 3 ADD',
      description: 'BID bar without matching ASK bar is kept unchanged with spread=null, flagged "unpaired", unpairedCount=1.',
      expectedSummary: 'spread=null · flag=unpaired · unpairedCount=1 · prices unchanged',
      actualSummary: `spread=${b?.spread} · flags=${(b?.qualityFlags || []).join(',')} · unpairedCount=${qa.report.unpairedCount}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DKS-03: Epoch ms UTC timestamp conversion
  {
    const iso = dukascopyTimestampToUtc(1612137600000);
    const passed = iso === '2021-02-01T00:00:00.000Z';
    results.push({
      id: 'GT-DKS-03',
      name: 'Dukascopy epoch ms to UTC',
      blueprintRef: 'TASK 3 ADD',
      description: '1612137600000 ms converts to 2021-02-01T00:00:00.000Z.',
      expectedSummary: '2021-02-01T00:00:00.000Z',
      actualSummary: iso,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DKS-04: Monthly window chunking
  {
    const wins = splitIntoMonthlyWindows('2021-01-15', '2021-03-10');
    const passed =
      wins.length === 3 &&
      wins[0].from === '2021-01-15' &&
      wins[0].to === '2021-01-31' &&
      wins[1].from === '2021-02-01' &&
      wins[1].to === '2021-02-28' &&
      wins[2].from === '2021-03-01' &&
      wins[2].to === '2021-03-10';
    results.push({
      id: 'GT-DKS-04',
      name: 'Dukascopy monthly range chunking',
      blueprintRef: 'TASK 3 ADD',
      description: '2021-01-15..2021-03-10 splits into exactly 3 calendar-month windows.',
      expectedSummary: '2021-01-15..31, 2021-02-01..28, 2021-03-01..10',
      actualSummary: wins.map((w) => `${w.from}..${w.to}`).join(', '),
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: [],
    });
  }

  // GT-DKS-05: Effective spread policy
  {
    const s1 = resolveEffectiveCfdSpread(0.00008, {
      spreadSource: 'floor',
      spreadFloor: 0.00012,
      spreadMultiplier: 1.5,
    });
    const s2 = resolveEffectiveCfdSpread(0.00020, {
      spreadSource: 'floor',
      spreadFloor: 0.00012,
      spreadMultiplier: 1.5,
    });
    let threwOnNull = false;
    let errText = '';
    try {
      resolveEffectiveCfdSpread(null, { spreadSource: 'bar', spreadMultiplier: 1.0 });
    } catch (err) {
      threwOnNull = true;
      errText = err instanceof Error ? err.message : String(err);
    }
    const passed =
      Math.abs(s1 - 0.00018) < 1e-12 &&
      Math.abs(s2 - 0.00030) < 1e-12 &&
      threwOnNull &&
      errText.length > 0;
    results.push({
      id: 'GT-DKS-05',
      name: 'Dukascopy spread floor & null guard',
      blueprintRef: 'TASK 3 ADD',
      description: 'max(0.00008, 0.00012)*1.5=0.00018; max(0.00020, 0.00012)*1.5=0.00030; null with no floor throws error.',
      expectedSummary: '0.00018 · 0.00030 · null throws',
      actualSummary: `${s1} · ${s2} · threw=${threwOnNull}`,
      expectedNetPnl: null,
      actualNetPnl: null,
      diffCents: 0,
      passed,
      details: errText ? [errText] : [],
    });
  }

  return results;
}
