import {
  BacktestConfig,
  Bar,
  DatasetManifest,
  GoldenTestResult,
  Instrument,
  Strategy,
  StrategyVersion,
} from '../types/quant';
import { runBacktest } from './backtestEngine';
import {
  buildDatabentoCacheKey,
  buildDatabentoSymbol,
  DATABENTO_DATASET,
  DATABENTO_FUTURES_REGISTRY,
  DATABENTO_SCHEMA,
  evaluateSpendingGuard,
  extractRollEventsFromSymbology,
  parseDatabentoOhlcvJsonLines,
  planMonthlyChunks,
  resampleFutures1mBars,
} from './databentoEngine';

const MES_INST: Instrument = {
  id: 'inst-mes-db-test',
  symbol: 'MES',
  root: 'MES',
  name: 'Micro E-mini S&P 500 Futures',
  exchange: 'CME',
  assetClass: 'futures',
  currency: 'USD',
  multiplier: 5,
  tickSize: 0.25,
  tickValue: 1.25,
  defaultCommissionPerSide: 0.62,
  defaultExchangeFeePerSide: 0.35,
  rthStartEt: '09:30',
  rthEndEt: '16:00',
  rollPolicy: 'Volume Roll',
  timezone: 'America/New_York',
};

function makeEmptyQualityReport(rowCount: number): DatasetManifest['qualityReport'] {
  return {
    totalInputRows: rowCount,
    acceptedRows: rowCount,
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

function makeResult(params: {
  id: string;
  name: string;
  description: string;
  expectedSummary: string;
  actualSummary: string;
  passed: boolean;
  expectedNetPnl?: number | null;
  actualNetPnl?: number | null;
  details?: string[];
}): GoldenTestResult {
  const exp = params.expectedNetPnl ?? null;
  const act = params.actualNetPnl ?? null;
  const diffCents = exp !== null && act !== null ? Math.round(Math.abs(act - exp) * 100) : 0;
  return {
    id: params.id,
    name: params.name,
    blueprintRef: 'STAGE-1-DATABENTO',
    description: params.description,
    expectedSummary: params.expectedSummary,
    actualSummary: params.actualSummary,
    expectedNetPnl: exp,
    actualNetPnl: act,
    diffCents,
    passed: params.passed,
    details: params.details ?? [params.actualSummary],
  };
}

function testParserAndQuarantine(): GoldenTestResult {
  const fixture = [
    JSON.stringify({
      hd: { ts_event: '2026-09-14T13:30:00.000000000Z' },
      open: '5800.250000000',
      high: '5802.000000000',
      low: '5799.500000000',
      close: '5801.750000000',
      volume: '1250',
      symbol: 'MESU26',
    }),
    JSON.stringify({
      hd: { ts_event: '1789392660000000000' },
      open: 5801750000000,
      high: 5803000000000,
      low: 5801000000000,
      close: 5802500000000,
      volume: 890,
      symbol: 'MESU26',
    }),
    JSON.stringify({
      hd: { ts_event: '1789392660000000000' },
      open: '5801.75',
      high: '5803.25',
      low: '5801.00',
      close: '5802.75',
      volume: '910',
      symbol: 'MESU26',
    }),
    JSON.stringify({
      hd: { ts_event: '2026-09-14T13:32:00.000000000Z' },
      open: '5802.00',
      high: '5800.00',
      low: '5804.00',
      close: '5802.50',
      volume: '100',
      symbol: 'MESU26',
    }),
    JSON.stringify({
      hd: { ts_event: '2026-09-14T13:33:00.000000000Z' },
      open: '0',
      high: '5802.00',
      low: '5799.00',
      close: '5801.00',
      volume: '50',
      symbol: 'MESU26',
    }),
    '{not valid json',
  ].join('\n');

  const res = parseDatabentoOhlcvJsonLines(fixture, {
    rthStartEt: '09:30',
    rthEndEt: '16:00',
  });

  const ok =
    res.bars.length === 2 &&
    res.quarantined.length === 3 &&
    res.duplicateTimestamps === 1 &&
    res.bars[0].open === 5800.25 &&
    res.bars[0].close === 5801.75 &&
    res.bars[0].sessionId === 'RTH' &&
    res.bars[1].high === 5803.25 &&
    res.bars[1].volume === 910;

  return makeResult({
    id: 'GT-DB-01',
    name: 'Databento NDJSON parser (pretty_px, fixed-point 1e-9, quarantine)',
    description: 'Parses pretty_px and raw 1e-9 integer OHLCV lines, deduplicates timestamps, and quarantines invalid rows without clamping.',
    passed: ok,
    expectedSummary: '2 valid bars, 3 quarantined rows, 1 deduped ts, exact OHLC',
    actualSummary: `${res.bars.length} bars, ${res.quarantined.length} quarantined, ${res.duplicateTimestamps} dupes, close[1]=${res.bars[1]?.close}`,
  });
}

function testSymbologyAndRollAnnotation(): GoldenTestResult {
  const symbologyFixture = {
    result: {
      'MES.v.0': [
        { d0: '2026-09-01', d1: '2026-09-15', s: 'MESU26' },
        { d0: '2026-09-15', d1: '2026-10-01', s: 'MESZ26' },
      ],
    },
  };
  const symRolls = extractRollEventsFromSymbology(symbologyFixture, 'Volume Roll');

  const ndjson = [
    JSON.stringify({
      hd: { ts_event: '2026-09-14T20:59:00Z' },
      open: '5799.00',
      high: '5801.00',
      low: '5798.50',
      close: '5800.00',
      volume: '300',
      symbol: 'MESU26',
    }),
    JSON.stringify({
      hd: { ts_event: '2026-09-14T22:00:00Z' },
      open: '5850.00',
      high: '5851.50',
      low: '5849.00',
      close: '5850.50',
      volume: '450',
      symbol: 'MESZ26',
    }),
  ].join('\n');

  const parsed = parseDatabentoOhlcvJsonLines(ndjson, {
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    rollRuleLabel: 'Volume Roll',
  });

  const barRoll = parsed.rollEvents[0];
  const ok =
    symRolls.length === 1 &&
    symRolls[0].fromContract === 'MESU26' &&
    symRolls[0].toContract === 'MESZ26' &&
    symRolls[0].dateUtc === '2026-09-15' &&
    parsed.rollEvents.length === 1 &&
    barRoll.rollGap === 50 &&
    parsed.bars[1].isRollBoundary === true &&
    parsed.bars[1].rollFromContract === 'MESU26';

  return makeResult({
    id: 'GT-DB-02',
    name: 'Databento symbology roll extraction & roll-gap annotation',
    description: 'Extracts contract transitions from symbology.resolve and annotates bar roll boundaries with exact rollGap.',
    passed: ok,
    expectedSummary: '1 symbology roll + 1 bar roll MESU26->MESZ26 gap=+50.00',
    actualSummary: `sym=${symRolls.length} bar=${parsed.rollEvents.length} gap=${barRoll?.rollGap} flag=${parsed.bars[1]?.isRollBoundary}`,
  });
}

function testRollSafeResampling(): GoldenTestResult {
  const mkBar = (
    iso: string,
    o: number,
    h: number,
    l: number,
    c: number,
    v: number,
    contract: string,
    isRoll = false,
    from?: string
  ): Bar => ({
    timestampUtc: iso,
    timeSec: Math.floor(Date.parse(iso) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    sessionId: 'RTH',
    contractCode: contract,
    ...(isRoll ? { isRollBoundary: true, rollFromContract: from } : {}),
  });

  const bars1m: Bar[] = [
    mkBar('2026-09-14T13:30:00Z', 5800, 5802, 5799, 5801, 100, 'MESU26'),
    mkBar('2026-09-14T13:31:00Z', 5801, 5803, 5800, 5802, 120, 'MESU26'),
    mkBar('2026-09-14T13:32:00Z', 5850, 5852, 5849, 5851, 200, 'MESZ26', true, 'MESU26'),
    mkBar('2026-09-14T13:33:00Z', 5851, 5855, 5850, 5854, 150, 'MESZ26'),
    mkBar('2026-09-14T13:34:00Z', 5854, 5856, 5852, 5853, 180, 'MESZ26'),
    mkBar('2026-09-14T13:35:00Z', 5853, 5857, 5852, 5856, 220, 'MESZ26'),
  ];

  const bars5m = resampleFutures1mBars(bars1m, '5m', DATABENTO_FUTURES_REGISTRY.MES);
  const bars15m = resampleFutures1mBars(bars1m, '15m', DATABENTO_FUTURES_REGISTRY.MES);

  const ok =
    bars5m.length === 3 &&
    bars5m[0].contractCode === 'MESU26' &&
    bars5m[0].high === 5803 &&
    bars5m[0].volume === 220 &&
    bars5m[1].contractCode === 'MESZ26' &&
    bars5m[1].isRollBoundary === true &&
    bars5m[1].rollFromContract === 'MESU26' &&
    bars5m[1].open === 5850 &&
    bars5m[1].high === 5856 &&
    bars5m[1].volume === 530 &&
    bars5m[2].contractCode === 'MESZ26' &&
    bars5m[2].isRollBoundary !== true &&
    bars15m.length === 2 &&
    bars15m[0].contractCode === 'MESU26' &&
    bars15m[1].contractCode === 'MESZ26';

  return makeResult({
    id: 'GT-DB-03',
    name: 'Roll-safe 1m -> 5m/15m resampling (never mixes contracts)',
    description: 'Splits UTC resampling buckets at contract roll boundaries so two raw contracts never merge into one bar.',
    passed: ok,
    expectedSummary: '5m=3 split bars, 15m=2 split bars, roll flag preserved on MESZ26',
    actualSummary: `5m=${bars5m.length} [${bars5m.map((b) => `${b.contractCode}:${b.volume}`).join(',')}], 15m=${bars15m.length}`,
  });
}

function testBacktestRollGapIsolation(): GoldenTestResult {
  const mkBar = (iso: string, price: number, contract: string, isRoll = false, from?: string): Bar => ({
    timestampUtc: iso,
    timeSec: Math.floor(Date.parse(iso) / 1000),
    open: price,
    high: price,
    low: price,
    close: price,
    volume: 100,
    sessionId: 'RTH',
    contractCode: contract,
    ...(isRoll ? { isRollBoundary: true, rollFromContract: from } : {}),
  });

  const bars: Bar[] = [
    mkBar('2026-09-14T13:30:00Z', 5800, 'MESU26'),
    mkBar('2026-09-14T13:31:00Z', 5800, 'MESU26'),
    mkBar('2026-09-14T13:32:00Z', 5850, 'MESZ26', true, 'MESU26'),
    mkBar('2026-09-14T13:33:00Z', 5850, 'MESZ26'),
    mkBar('2026-09-14T13:34:00Z', 5850, 'MESZ26'),
  ];

  const dataset: DatasetManifest = {
    id: 'ds-db-roll-test',
    name: 'MES.v.0 Fixture',
    instrumentId: MES_INST.id,
    symbol: 'MES',
    sourceType: 'imported',
    sourceLabel: 'Fixture',
    provider: 'databento',
    datasetCode: DATABENTO_DATASET,
    timeframe: '1m',
    timezone: 'UTC',
    dateStartUtc: bars[0].timestampUtc,
    dateEndUtc: bars[bars.length - 1].timestampUtc,
    rowCount: bars.length,
    version: 1,
    fingerprint: 'fixture-roll-hash',
    importedAtUtc: bars[0].timestampUtc,
    isContinuous: true,
    rollMethodology: 'Volume Roll',
    transformLog: [],
    qualityReport: makeEmptyQualityReport(bars.length),
    status: 'validated',
  };

  const version: StrategyVersion = {
    id: 'ver-db-roll-1',
    strategyId: 'strat-db-roll',
    version: '1.0.0',
    interfaceVersion: '1.0',
    warmupBars: 0,
    codeHash: 'roll-test-hash',
    parametersSchema: [],
    defaultParams: {},
    assumptions: 'Roll-gap isolation golden test fixture',
    changelog: 'Initial test version',
    createdAtUtc: bars[0].timestampUtc,
    code: `
      if (ctx.barIndex === 0 && ctx.bar.contractCode === 'MESU26' && ctx.positionQty === 0) {
        return { action: 'buy', quantity: 1, stopLossPoints: 10, takeProfitPoints: 20, tag: 'ENTRY' };
      }
      if (ctx.barIndex === 3 && ctx.bar.contractCode === 'MESZ26' && ctx.positionQty > 0) {
        return { action: 'flat', tag: 'EXIT_AFTER_ROLL' };
      }
      return null;
    `,
  };

  const strategy: Strategy = {
    id: 'strat-db-roll',
    name: 'Roll Test Strategy',
    category: 'custom',
    description: 'Verifies roll gap isolation and indicator reset',
    author: 'IRIDIUM663 Test',
    instruments: [MES_INST.id],
    supportedTimeframes: ['1m'],
    promotionStage: 'draft',
    gateChecklist: [],
    activeVersionId: version.id,
    versions: [version],
    createdAtUtc: bars[0].timestampUtc,
    updatedAtUtc: bars[0].timestampUtc,
  };

  const config: BacktestConfig = {
    datasetId: dataset.id,
    strategyId: strategy.id,
    strategyVersionId: version.id,
    instrumentId: MES_INST.id,
    startDateUtc: bars[0].timestampUtc,
    endDateUtc: bars[bars.length - 1].timestampUtc,
    sessionFilter: 'ALL',
    initialCapital: 10_000,
    positionSize: 1,
    commissionPerSide: 0,
    exchangeFeePerSide: 0,
    slippageTicks: 0,
    executionTiming: 'next_bar_open',
    ambiguousBarRule: 'stop_first',
    maxDailyLoss: 0,
    maxTradesPerDay: 0,
    riskFreeRatePct: 0,
    randomSeed: 42,
    params: {},
    isolateContractRolls: true,
  };

  let adjPrevCloseAtRoll: number | null = null;
  let smaAtRoll: number | null = null;
  let barsLenAtRoll = 0;

  const result = runBacktest({
    strategy,
    version,
    dataset,
    bars,
    instrument: MES_INST,
    config,
    compiledFnOverride: (ctx) => {
      if (ctx.barIndex === 2) {
        barsLenAtRoll = ctx.bars.length;
        adjPrevCloseAtRoll = ctx.bars[0]?.close ?? null;
        smaAtRoll = ctx.helpers.sma(3);
      }
      if (ctx.barIndex === 0 && ctx.bar.contractCode === 'MESU26' && ctx.positionQty === 0) {
        return { action: 'buy', quantity: 1, stopLossPoints: 10, takeProfitPoints: 20, tag: 'ENTRY' };
      }
      if (ctx.barIndex === 3 && ctx.bar.contractCode === 'MESZ26' && ctx.positionQty > 0) {
        return { action: 'flat', tag: 'EXIT_AFTER_ROLL' };
      }
      return null;
    },
  });
  const rollLogs = result.artifacts.decisionLog.filter((l) => l.action === 'ROLL_EVENT');
  const rollCloseTrade = result.artifacts.trades.find((t) => t.exitReason.includes('Contract roll close'));
  const postRollTrade = result.artifacts.trades.find((t) => t.exitReason.includes('Flat exit'));
  const grossTotal = result.artifacts.trades.reduce((s, t) => s + t.grossPnl, 0);
  const sameTimestamp = Boolean(
    rollCloseTrade &&
      postRollTrade &&
      rollCloseTrade.exitTimeUtc === bars[2].timestampUtc &&
      postRollTrade.entryTimeUtc === bars[2].timestampUtc
  );

  const ok =
    result.summary.status === 'completed' &&
    rollLogs.length === 1 &&
    Boolean(rollCloseTrade) &&
    rollCloseTrade?.exitPrice === 5800 &&
    Boolean(postRollTrade) &&
    postRollTrade?.entryPrice === 5850 &&
    sameTimestamp &&
    barsLenAtRoll === 3 &&
    adjPrevCloseAtRoll === 5850 &&
    smaAtRoll !== null &&
    Math.abs(smaAtRoll - 5850) < 1e-6 &&
    Math.abs(grossTotal) < 0.01 &&
    Math.abs(result.summary.metrics.netPnl) < 0.01;

  return makeResult({
    id: 'GT-DB-04',
    name: 'Backtest engine handles roll gap with same-timestamp legs & difference-adjusted indicators',
    description: 'Closes old leg at old price and reopens at new price at the same timestamp, keeps fills unadjusted, difference-adjusts prior bars for lookback indicators, and excludes roll gap from P&L.',
    passed: ok,
    expectedSummary: '1 ROLL_EVENT, same-ts ROLL_CLOSE@5800 + ROLL_OPEN@5850, adjBars[0]=5850, sma(3)=5850, P&L=$0.00',
    actualSummary: `rollLogs=${rollLogs.length} sameTs=${sameTimestamp} adjClose0=${adjPrevCloseAtRoll} sma3=${smaAtRoll} gross=$${grossTotal.toFixed(2)} net=$${result.summary.metrics.netPnl.toFixed(2)}`,
    expectedNetPnl: 0,
    actualNetPnl: result.summary.metrics.netPnl,
  });
}

function testTwoRollScheduleWithKnownGaps(): GoldenTestResult {
  const mkBar = (
    ts: string,
    o: number,
    h: number,
    l: number,
    c: number,
    contract: string,
    isRoll = false,
    from?: string
  ): Bar => ({
    timestampUtc: ts,
    timeSec: Math.floor(Date.parse(ts) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 100,
    sessionId: 'RTH',
    contractCode: contract,
    ...(isRoll ? { isRollBoundary: true, rollFromContract: from } : {}),
  });

  // 3 contracts, 2 rolls with known price gaps:
  //   Roll 1 @ bar 2 (13:32Z): MESU26 (5000) -> MESZ26 (5050), priceDiff = +50.00
  //     low=5045 stays above shifted stop 5040 (and would falsely trigger unshifted target 5020!)
  //   Roll 2 @ bar 4 (13:34Z): MESZ26 (5052) -> MESH27 (5022), priceDiff = -30.00
  //     low=5015 stays above shifted stop 5010 (and would falsely trigger unshifted stop 5040!)
  const bars: Bar[] = [
    mkBar('2026-09-14T13:30:00.000Z', 5000, 5000, 5000, 5000, 'MESU26'),
    mkBar('2026-09-14T13:31:00.000Z', 5000, 5000, 5000, 5000, 'MESU26'),
    mkBar('2026-09-14T13:32:00.000Z', 5050, 5050, 5045, 5050, 'MESZ26', true, 'MESU26'),
    mkBar('2026-09-14T13:33:00.000Z', 5050, 5052, 5050, 5052, 'MESZ26'),
    mkBar('2026-09-14T13:34:00.000Z', 5022, 5022, 5015, 5022, 'MESH27', true, 'MESZ26'),
    mkBar('2026-09-14T13:35:00.000Z', 5022, 5026, 5022, 5025, 'MESH27'),
    mkBar('2026-09-14T13:36:00.000Z', 5025, 5025, 5025, 5025, 'MESH27'),
  ];

  const dataset: DatasetManifest = {
    id: 'ds-db-two-rolls',
    name: 'MES.v.0 Two-Roll Fixture',
    instrumentId: MES_INST.id,
    symbol: 'MES',
    sourceType: 'imported',
    sourceLabel: 'Fixture',
    provider: 'databento',
    datasetCode: DATABENTO_DATASET,
    timeframe: '1m',
    timezone: 'UTC',
    dateStartUtc: bars[0].timestampUtc,
    dateEndUtc: bars[bars.length - 1].timestampUtc,
    rowCount: bars.length,
    version: 1,
    fingerprint: 'fixture-two-rolls-hash',
    importedAtUtc: bars[0].timestampUtc,
    isContinuous: true,
    rollMethodology: 'Volume Roll',
    rollEvents: [
      {
        dateUtc: bars[2].timestampUtc,
        barIndex: 2,
        fromContract: 'MESU26',
        toContract: 'MESZ26',
        previousClose: 5000,
        newOpen: 5050,
        rollGap: 50,
        rule: 'volume (v.0)',
      },
      {
        dateUtc: bars[4].timestampUtc,
        barIndex: 4,
        fromContract: 'MESZ26',
        toContract: 'MESH27',
        previousClose: 5052,
        newOpen: 5022,
        rollGap: -30,
        rule: 'volume (v.0)',
      },
    ],
    transformLog: [],
    qualityReport: makeEmptyQualityReport(bars.length),
    status: 'validated',
  };

  const version: StrategyVersion = {
    id: 'ver-db-two-rolls',
    strategyId: 'strat-db-two-rolls',
    version: '1.0.0',
    interfaceVersion: '1.0',
    warmupBars: 0,
    codeHash: 'two-rolls-hash',
    parametersSchema: [],
    defaultParams: {},
    assumptions: 'Two-roll schedule test fixture',
    changelog: 'Initial test version',
    createdAtUtc: bars[0].timestampUtc,
    code: 'return null;',
  };

  const strategy: Strategy = {
    id: 'strat-db-two-rolls',
    name: 'Two-Roll Schedule Strategy',
    category: 'custom',
    description: 'Verifies two rolls with known gaps, dual costs, shifted brackets, and difference-adjusted lookback indicators.',
    author: 'IRIDIUM663 Test',
    instruments: [MES_INST.id],
    supportedTimeframes: ['1m'],
    promotionStage: 'draft',
    gateChecklist: [],
    activeVersionId: version.id,
    versions: [version],
    createdAtUtc: bars[0].timestampUtc,
    updatedAtUtc: bars[0].timestampUtc,
  };

  const config: BacktestConfig = {
    datasetId: dataset.id,
    strategyId: strategy.id,
    strategyVersionId: version.id,
    instrumentId: MES_INST.id,
    startDateUtc: bars[0].timestampUtc,
    endDateUtc: bars[bars.length - 1].timestampUtc,
    sessionFilter: 'ALL',
    initialCapital: 10_000,
    positionSize: 1,
    commissionPerSide: 1.0,
    exchangeFeePerSide: 0.5,
    slippageTicks: 0,
    executionTiming: 'next_bar_open',
    ambiguousBarRule: 'stop_first',
    maxDailyLoss: 0,
    maxTradesPerDay: 0,
    riskFreeRatePct: 0,
    randomSeed: 42,
    params: {},
    isolateContractRolls: true,
  };

  let r1Sma3: number | null = null;
  let r1Bar0Close: number | null = null;
  let r1BarCloseRaw: number | null = null;
  let r2Sma3: number | null = null;
  let r2Bar0Close: number | null = null;
  let r2Bar2Close: number | null = null;
  let r2Bar3Close: number | null = null;
  let r2BarCloseRaw: number | null = null;

  const result = runBacktest({
    strategy,
    version,
    dataset,
    bars,
    instrument: MES_INST,
    config,
    compiledFnOverride: (ctx) => {
      if (ctx.barIndex === 0) {
        return { action: 'buy', quantity: 1, stopLossPoints: 10, takeProfitPoints: 20, tag: 'ENTRY' };
      }
      if (ctx.barIndex === 2) {
        r1Bar0Close = ctx.bars[0]?.close ?? null;
        r1BarCloseRaw = ctx.bar.close;
        r1Sma3 = ctx.helpers.sma(3);
      }
      if (ctx.barIndex === 4) {
        r2Bar0Close = ctx.bars[0]?.close ?? null;
        r2Bar2Close = ctx.bars[2]?.close ?? null;
        r2Bar3Close = ctx.bars[3]?.close ?? null;
        r2BarCloseRaw = ctx.bar.close;
        r2Sma3 = ctx.helpers.sma(3);
      }
      if (ctx.barIndex === 5) {
        return { action: 'flat', tag: 'EXIT_FINAL' };
      }
      return null;
    },
  });

  const trades = result.artifacts.trades;
  const fills = result.artifacts.fills;
  const [leg1, leg2, leg3] = trades;
  const rollLogs = result.artifacts.decisionLog.filter((l) => l.action === 'ROLL_EVENT');
  const rollEvents = result.artifacts.orderEvents.filter((e) => e.tag === 'ROLL_OPEN');

  const roll1SameTs =
    Boolean(leg1 && leg2) &&
    leg1.exitTimeUtc === bars[2].timestampUtc &&
    leg2.entryTimeUtc === bars[2].timestampUtc &&
    leg1.exitPrice === 5000 &&
    leg2.entryPrice === 5050;
  const roll2SameTs =
    Boolean(leg2 && leg3) &&
    leg2.exitTimeUtc === bars[4].timestampUtc &&
    leg3.entryTimeUtc === bars[4].timestampUtc &&
    leg2.exitPrice === 5052 &&
    leg3.entryPrice === 5022;
  const leg3ExitOk = Boolean(leg3) && leg3.exitPrice === 5025;

  const totalGross = trades.reduce((s, t) => s + t.grossPnl, 0);
  const totalFees = fills.reduce((s, f) => s + f.totalFee, 0);
  const totalNet = result.summary.metrics.netPnl;
  // Costs charged on BOTH sides of all 3 legs (6 fills * $1.50 = $9.00)
  const feesOk =
    fills.length === 6 &&
    Math.abs(totalFees - 9.0) < 0.001 &&
    trades.every((t) => Math.abs(t.totalFees - 3.0) < 0.001);
  const pnlOk =
    Math.abs(totalGross - 25.0) < 0.001 &&
    Math.abs(totalNet - 16.0) < 0.001 &&
    result.summary.metrics.reconciled;
  const scheduleOk =
    result.summary.rollSchedule?.length === 2 &&
    result.summary.rollSchedule[0].priceDiff === 50 &&
    result.summary.rollSchedule[1].priceDiff === -30 &&
    rollLogs.length === 2 &&
    rollEvents.length === 2;
  // Difference-adjusted indicators reflect only real price moves (no +50 or -30 gap)
  const expectedR2Sma3 = (5020 + 5022 + 5022) / 3;
  const indicatorsOk =
    r1Bar0Close === 5050 &&
    r1BarCloseRaw === 5050 &&
    r1Sma3 !== null &&
    Math.abs(r1Sma3 - 5050) < 1e-6 &&
    r2Bar0Close === 5020 &&
    r2Bar2Close === 5020 &&
    r2Bar3Close === 5022 &&
    r2BarCloseRaw === 5022 &&
    r2Sma3 !== null &&
    Math.abs(r2Sma3 - expectedR2Sma3) < 1e-6;

  const ok =
    result.summary.status === 'completed' &&
    trades.length === 3 &&
    roll1SameTs &&
    roll2SameTs &&
    leg3ExitOk &&
    feesOk &&
    pnlOk &&
    scheduleOk &&
    indicatorsOk;

  return makeResult({
    id: 'GT-DB-06',
    name: 'Full roll schedule: two rolls with known gaps (+50, -30)',
    description: 'Verifies same-timestamp close/reopen at old/new prices, dual fees on both rolls ($9 total), shifted stop/target brackets (no false trigger), difference-adjusted lookback indicators, and unadjusted fills.',
    passed: ok,
    expectedSummary: '3 legs, 6 fills ($9 fees), gross=$25, net=$16, r1 sma3=5050, r2 sma3=5021.333',
    actualSummary: `legs=${trades.length} fills=${fills.length} fees=$${totalFees.toFixed(2)} gross=$${totalGross.toFixed(2)} net=$${totalNet.toFixed(2)} r1Sma3=${r1Sma3 === null ? 'null' : Number(r1Sma3).toFixed(3)} r2Sma3=${r2Sma3 === null ? 'null' : Number(r2Sma3).toFixed(3)}`,
    expectedNetPnl: 16.0,
    actualNetPnl: totalNet,
    details: [
      `Roll1 same-ts & unadjusted (5000->5050): ${roll1SameTs}`,
      `Roll2 same-ts & unadjusted (5052->5022): ${roll2SameTs}`,
      `Dual costs charged ($9.00 total): ${feesOk}`,
      `Difference-adjusted indicators ok: ${indicatorsOk}`,
      `Schedule recorded (2 rolls): ${scheduleOk}`,
      `Reconciled: ${result.summary.metrics.reconciled}`,
    ],
  });
}

function testSpendingGuardAndChunkPlanner(): GoldenTestResult {
  const unconfirmed = evaluateSpendingGuard({ estimatedCostUsd: 0.25, spendingLimitUsd: 5.0, confirmed: false });
  const overLimit = evaluateSpendingGuard({ estimatedCostUsd: 7.5, spendingLimitUsd: 5.0, confirmed: true });
  const allowed = evaluateSpendingGuard({ estimatedCostUsd: 1.25, spendingLimitUsd: 5.0, confirmed: true });

  const cont = buildDatabentoSymbol({ root: 'MES', mode: 'continuous', rollRule: 'v', rank: 0 });
  const indiv = buildDatabentoSymbol({ root: 'ES', mode: 'individual', contractSymbol: 'ESH26' });
  const chunks = planMonthlyChunks('2026-01-15', '2026-03-10');
  const key = buildDatabentoCacheKey({
    dataset: DATABENTO_DATASET,
    schema: DATABENTO_SCHEMA,
    stypeIn: cont.stypeIn,
    symbol: cont.symbol,
    monthKey: chunks[0].monthKey,
  });

  const ok =
    !unconfirmed.allowed &&
    !overLimit.allowed &&
    allowed.allowed &&
    cont.symbol === 'MES.v.0' &&
    cont.stypeIn === 'continuous' &&
    indiv.symbol === 'ESH26' &&
    indiv.stypeIn === 'raw_symbol' &&
    chunks.length === 3 &&
    chunks[0].monthKey === '2026-01' &&
    chunks[1].monthKey === '2026-02' &&
    chunks[2].monthKey === '2026-03' &&
    chunks[2].endIso === '2026-03-11T00:00:00Z' &&
    /^[a-zA-Z0-9._-]+$/.test(key);

  return makeResult({
    id: 'GT-DB-05',
    name: 'Databento spending guard, symbology builder & monthly cache planner',
    description: 'Enforces confirmation and spending cap, builds continuous/raw symbols, plans UTC monthly cache chunks, and emits safe filenames.',
    passed: ok,
    expectedSummary: 'Blocks unconfirmed & over-limit, allows valid, 3 monthly chunks, safe cache key',
    actualSummary: `unconf=${unconfirmed.allowed} over=${overLimit.allowed} ok=${allowed.allowed} chunks=${chunks.length} key=${key}`,
  });
}

export function runDatabentoGoldenTests(): GoldenTestResult[] {
  return [
    testParserAndQuarantine(),
    testSymbologyAndRollAnnotation(),
    testRollSafeResampling(),
    testBacktestRollGapIsolation(),
    testTwoRollScheduleWithKnownGaps(),
    testSpendingGuardAndChunkPlanner(),
  ];
}
