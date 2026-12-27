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
import { getCmeHolidayInfo } from './cmeCalendar';
import { computePnlReconciliation } from './analytics/pitchDeckBuilder';
import { isRthEastern } from './math';

const MES_INST: Instrument = {
  id: 'inst-mes-rel',
  symbol: 'MES',
  root: 'MES',
  name: 'Micro E-mini S&P 500 Futures',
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
  rollPolicy: 'Volume Roll',
  timezone: 'America/New_York',
};

const XAU_CFD: Instrument = {
  id: 'inst-xau-rel',
  symbol: 'XAUUSD',
  root: 'XAUUSD',
  name: 'Gold CFD',
  exchange: 'OTC',
  assetClass: 'cfd',
  currency: 'USD',
  multiplier: 100,
  tickSize: 0.01,
  tickValue: 1,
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
  volumeMax: 10,
  commissionPerLotPerSide: 3.5,
  swapLongPerLotPerNight: -4.0,
  swapShortPerLotPerNight: 1.0,
  rolloverTimeServer: '00:00',
  tripleSwapWeekday: 'Wed',
  leverage: 100,
  stopOutLevelPercent: 20,
};

function makeBar(
  timestampUtc: string,
  open: number,
  high: number,
  low: number,
  close: number,
  opts: Partial<Bar> = {}
): Bar {
  const sessionId = opts.sessionId ?? (isRthEastern(timestampUtc) ? 'RTH' : 'ETH');
  return {
    timestampUtc,
    timeSec: Math.floor(Date.parse(timestampUtc) / 1000),
    open,
    high,
    low,
    close,
    volume: 100,
    sessionId,
    ...opts,
  };
}

function makeDataset(bars: Bar[], overrides: Partial<DatasetManifest> = {}): DatasetManifest {
  return {
    id: overrides.id || 'ds-rel-test',
    name: overrides.name || 'Reliability Test Fixture',
    instrumentId: overrides.instrumentId || MES_INST.id,
    symbol: overrides.symbol || 'MES',
    sourceType: 'imported',
    sourceLabel: 'Fixture',
    provider: 'databento',
    timeframe: '15m',
    timezone: 'UTC',
    dateStartUtc: bars[0]?.timestampUtc || '2026-09-14T13:30:00.000Z',
    dateEndUtc: bars[bars.length - 1]?.timestampUtc || '2026-09-14T14:00:00.000Z',
    rowCount: bars.length,
    version: 1,
    fingerprint: 'rel-fixture-hash',
    fileHash: 'rel-fixture-filehash',
    importedAtUtc: bars[0]?.timestampUtc || '2026-09-14T13:30:00.000Z',
    isContinuous: false,
    rollMethodology: 'Single Contract',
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
    ...overrides,
  };
}

function makeStrategy(): { strategy: Strategy; version: StrategyVersion } {
  const version: StrategyVersion = {
    id: 'ver-rel-1',
    strategyId: 'strat-rel-1',
    version: '1.0.0',
    interfaceVersion: '1.0',
    warmupBars: 0,
    codeHash: 'rel-code-hash',
    parametersSchema: [],
    defaultParams: {},
    assumptions: 'Reliability test fixture',
    changelog: 'Initial',
    createdAtUtc: '2026-01-01T00:00:00.000Z',
    code: 'return null;',
  };
  const strategy: Strategy = {
    id: 'strat-rel-1',
    name: 'Reliability Test Strategy',
    category: 'custom',
    description: 'End-to-end reliability checks',
    author: 'IRIDIUM663 Test',
    instruments: [MES_INST.id, XAU_CFD.id],
    supportedTimeframes: ['1m', '15m'],
    promotionStage: 'draft',
    gateChecklist: [],
    activeVersionId: version.id,
    versions: [version],
    createdAtUtc: '2026-01-01T00:00:00.000Z',
    updatedAtUtc: '2026-01-01T00:00:00.000Z',
  };
  return { strategy, version };
}

function makeConfig(
  dataset: DatasetManifest,
  strategy: Strategy,
  version: StrategyVersion,
  overrides: Partial<BacktestConfig> = {}
): BacktestConfig {
  return {
    strategyId: strategy.id,
    strategyVersionId: version.id,
    datasetId: dataset.id,
    instrumentId: dataset.instrumentId,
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

function mkRes(params: {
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
  const act = params.actualNetPnl ?? 0;
  return {
    id: params.id,
    name: params.name,
    blueprintRef: 'RELIABILITY',
    description: params.description,
    expectedSummary: params.expectedSummary,
    actualSummary: params.actualSummary,
    expectedNetPnl: exp,
    actualNetPnl: act,
    diffCents: exp !== null ? Math.round((act - exp) * 100) : 0,
    passed: params.passed,
    details: params.details || [],
  };
}

// GT-REL-01: Missing roll contract price must fail the run and explain why
function testMissingRollPriceFailsRun(): GoldenTestResult {
  const { strategy, version } = makeStrategy();
  const bars: Bar[] = [
    makeBar('2026-09-14T13:30:00.000Z', 5000, 5001, 4999, 5000, { contractCode: 'MESU26' }),
    makeBar('2026-09-14T13:45:00.000Z', 5000, 5002, 5000, 5001, { contractCode: 'MESU26' }),
    makeBar('2026-09-14T14:00:00.000Z', 5050, 5052, 5049, 5051, {
      contractCode: 'MESZ26',
      isRollBoundary: true,
      rollFromContract: 'MESU26',
    }),
  ];
  const dataset = makeDataset(bars, {
    isContinuous: true,
    rollEvents: [
      {
        dateUtc: bars[2].timestampUtc,
        barIndex: 2,
        fromContract: 'MESU26',
        toContract: 'MESZ26',
        previousClose: undefined, // explicitly missing old contract price
        newOpen: 5050,
        rule: 'volume (v.0)',
      },
    ],
  });
  const res = runBacktest({
    strategy,
    version,
    dataset,
    instrument: MES_INST,
    bars,
    config: makeConfig(dataset, strategy, version),
    compiledFnOverride: () => null,
  });

  const rollCheck = res.summary.metrics.healthReport?.items.find((i) => i.id === 'roll_prices');
  const passed =
    res.summary.status === 'failed' &&
    Boolean(res.summary.errorMessage?.includes('old contract price')) &&
    rollCheck?.status === 'failed' &&
    res.summary.barsProcessed === 0 &&
    res.artifacts.fills.length === 0;

  return mkRes({
    id: 'GT-REL-01',
    name: 'Missing contract roll price fails run loudly',
    description: 'Verifies that when a roll event lacks a valid old or new contract price, the run fails with an explicit reason instead of silently guessing.',
    expectedSummary: 'status=failed, ROLL_PRICE_MISSING, roll_prices=failed, 0 fills',
    actualSummary: `status=${res.summary.status} err="${res.summary.errorMessage || ''}" rollCheck=${rollCheck?.status}`,
    passed,
  });
}

// GT-REL-02: Data Gate blocks serious errors (duplicate, impossible OHLC, off-tick) & warns on minor ones (jump, session mismatch)
function testDataGateBlockAndWarn(): GoldenTestResult {
  const { strategy, version } = makeStrategy();
  const runCase = (bars: Bar[], opts?: { timeframe?: DatasetManifest['timeframe'] }) => {
    const dataset = makeDataset(bars, { timeframe: opts?.timeframe || '15m' });
    return runBacktest({
      strategy,
      version,
      dataset,
      instrument: MES_INST,
      bars,
      config: makeConfig(dataset, strategy, version),
      compiledFnOverride: () => null,
    });
  };

  const dupRes = runCase([
    makeBar('2026-09-14T14:00:00.000Z', 5000, 5001, 4999, 5000),
    makeBar('2026-09-14T14:00:00.000Z', 5000, 5002, 4999, 5001),
  ]);
  const badOhlcRes = runCase([
    makeBar('2026-09-14T14:00:00.000Z', 5000, 4998, 4999, 5000), // high < open/low/close
  ]);
  const offTickRes = runCase([
    makeBar('2026-09-14T14:00:00.000Z', 5000.13, 5001, 4999, 5000), // not multiple of 0.25
  ]);
  const warnJumpSessionRes = runCase([
    makeBar('2026-09-14T14:00:00.000Z', 5000, 5001, 4999, 5000, { sessionId: 'ETH' }), // mismatch: 10:00 ET is RTH
    makeBar('2026-09-14T14:15:00.000Z', 5000, 5001, 4999, 5000),
    makeBar('2026-09-14T14:30:00.000Z', 5000, 5001, 4999, 5000),
    makeBar('2026-09-14T14:45:00.000Z', 5000, 5001, 4999, 5000),
    makeBar('2026-09-14T15:00:00.000Z', 5400, 5401, 5399, 5400), // unexplained +8% jump (no roll)
  ]);

  const jumpCheck = warnJumpSessionRes.summary.metrics.healthReport?.items.find((i) => i.id === 'dg_jumps');
  const dstCheck = warnJumpSessionRes.summary.metrics.healthReport?.items.find((i) => i.id === 'dg_dst_session');

  const passed =
    dupRes.summary.status === 'failed' &&
    badOhlcRes.summary.status === 'failed' &&
    offTickRes.summary.status === 'failed' &&
    warnJumpSessionRes.summary.status === 'completed' &&
    jumpCheck?.status === 'warn' &&
    dstCheck?.status === 'warn';

  return mkRes({
    id: 'GT-REL-02',
    name: 'Data Gate blocks serious errors and warns on minor issues',
    description: 'Blocks duplicate timestamps, impossible OHLC, and off-tick prices without silent repair; warns without blocking on unexplained jumps and DST/session label mismatches.',
    expectedSummary: 'dup/ohlc/offTick=failed; jump/session=completed+warn',
    actualSummary: `dup=${dupRes.summary.status} ohlc=${badOhlcRes.summary.status} tick=${offTickRes.summary.status} warnRun=${warnJumpSessionRes.summary.status} jump=${jumpCheck?.status} dst=${dstCheck?.status}`,
    passed,
  });
}

// GT-REL-03: Full-equity reconciliation with an open position (futures entry fee + CFD entry fee & swap)
function testOpenPositionReconciliation(): GoldenTestResult {
  const { strategy, version } = makeStrategy();

  // Case A: Futures long 1 MES @ 5000, comm=$1.00, exch=$0.50 ($1.50 entry fee). Still open at close 5004 (+$20 gross).
  //   closedNet = $0, openUnrealised = +$20.00, otherCashItems = -$1.50, finalEquity = $10,018.50.
  const fBars: Bar[] = [
    makeBar('2026-09-14T14:00:00.000Z', 5000, 5001, 4999, 5000),
    makeBar('2026-09-14T14:15:00.000Z', 5000, 5005, 5000, 5004),
  ];
  const fDs = makeDataset(fBars);
  const fRes = runBacktest({
    strategy,
    version,
    dataset: fDs,
    instrument: MES_INST,
    bars: fBars,
    config: makeConfig(fDs, strategy, version, { commissionPerSide: 1.0, exchangeFeePerSide: 0.5, slippageTicks: 0 }),
    compiledFnOverride: (ctx) => (ctx.barIndex === 0 ? { action: 'buy', quantity: 1 } : null),
  });
  const fRecon = fRes.summary.metrics.reconciliation;
  const fPitch = computePnlReconciliation({
    initialCapital: 10_000,
    trades: fRes.artifacts.trades,
    equityCurve: fRes.artifacts.equityCurve,
    canonical: fRecon,
  });

  // Case B: CFD XAUUSD long 0.10 lot across midnight rollover (1 night swap = -$4.00 * 0.10 = -$0.40), entry comm = $3.50 * 0.10 = $0.35
  const cBars: Bar[] = [
    makeBar('2026-09-14T22:00:00.000Z', 2500, 2501, 2499, 2500, { spread: 0.2 }),
    makeBar('2026-09-14T23:00:00.000Z', 2500, 2502, 2499, 2501, { spread: 0.2 }),
    makeBar('2026-09-15T01:00:00.000Z', 2501, 2506, 2500, 2505, { spread: 0.2 }),
  ];
  const cDs = makeDataset(cBars, {
    id: 'ds-rel-cfd',
    instrumentId: XAU_CFD.id,
    symbol: 'XAUUSD',
    timeframe: '1h',
  });
  const cRes = runBacktest({
    strategy,
    version,
    dataset: cDs,
    instrument: XAU_CFD,
    bars: cBars,
    config: makeConfig(cDs, strategy, version, {
      commissionPerSide: 0,
      exchangeFeePerSide: 0,
      positionSize: 0.1,
      spreadSource: 'bar',
    }),
    compiledFnOverride: (ctx) => (ctx.barIndex === 0 ? { action: 'buy', quantity: 0.1 } : null),
  });
  const cRecon = cRes.summary.metrics.reconciliation;

  const passed =
    Boolean(fRecon?.passed) &&
    fRecon!.hasOpenPosition &&
    Math.abs(fRecon!.openEntryFees - -1.5) < 0.001 &&
    Math.abs(fRecon!.openUnrealisedPnl - 20.0) < 0.001 &&
    Math.abs(fRecon!.finalEquity - 10_018.5) < 0.001 &&
    fRecon!.costsChargedOnce &&
    fPitch.isReconciled &&
    Math.abs(fPitch.otherCashItems! - -1.5) < 0.001 &&
    Boolean(cRecon?.passed) &&
    cRecon!.hasOpenPosition &&
    Math.abs(cRecon!.openEntryFees - -0.35) < 0.001 &&
    Math.abs(cRecon!.openSwap - -0.4) < 0.001 &&
    Math.abs(cRecon!.otherCashItems - -0.75) < 0.001 &&
    cRecon!.costsChargedOnce;

  return mkRes({
    id: 'GT-REL-03',
    name: 'Open-position full-equity & cost-once reconciliation (Futures + CFD swap)',
    description: 'Verifies startingCapital + closedNetPnl + openUnrealisedPnl + openEntryFees + openSwap = finalEquity and fill fees equal accounted fees, shared with Pitch Deck.',
    expectedSummary: 'Futures eq=$10018.50 (open fee -$1.50); CFD otherCash=-$0.75 (fee -$0.35 + swap -$0.40)',
    actualSummary: `F eq=$${fRecon?.finalEquity.toFixed(2)} pass=${fRecon?.passed} once=${fRecon?.costsChargedOnce} | C other=$${cRecon?.otherCashItems.toFixed(2)} pass=${cRecon?.passed} once=${cRecon?.costsChargedOnce}`,
    expectedNetPnl: 18.5,
    actualNetPnl: fRes.summary.metrics.netPnl,
    passed,
  });
}

// GT-REL-04: Strict no look-ahead invariance (mutating future bars > k never changes signals/orders/fills/trades <= k)
function testNoLookAheadInvariance(): GoldenTestResult {
  const { strategy, version } = makeStrategy();
  const baseBars: Bar[] = [
    makeBar('2026-09-14T13:30:00.000Z', 5000, 5002, 4999, 5001, { contractCode: 'MESU26' }),
    makeBar('2026-09-14T13:45:00.000Z', 5001, 5004, 5000, 5003, { contractCode: 'MESU26' }),
    makeBar('2026-09-14T14:00:00.000Z', 5053, 5056, 5052, 5055, {
      contractCode: 'MESZ26',
      isRollBoundary: true,
      rollFromContract: 'MESU26',
    }),
    makeBar('2026-09-14T14:15:00.000Z', 5055, 5058, 5054, 5057, { contractCode: 'MESZ26' }),
    makeBar('2026-09-14T14:30:00.000Z', 5057, 5059, 5053, 5054, { contractCode: 'MESZ26' }),
    makeBar('2026-09-14T14:45:00.000Z', 5054, 5055, 5048, 5049, { contractCode: 'MESZ26' }),
    makeBar('2026-09-14T15:00:00.000Z', 5049, 5052, 5047, 5050, { contractCode: 'MESZ26' }),
  ];

  // Cutoff k = 4 (14:30Z). Mutate every bar strictly AFTER k wildly (including a huge fake future move & another contract roll).
  const cutoffBar = baseBars[4];
  const cutoffMs = Date.parse(cutoffBar.timestampUtc);
  const mutatedBars: Bar[] = baseBars.map((b, idx) =>
    idx <= 4
      ? b
      : makeBar(b.timestampUtc, 5900 + idx * 10, 5950 + idx * 10, 5880 + idx * 10, 5920 + idx * 10, {
          contractCode: idx >= 6 ? 'MESH27' : 'MESZ26',
          ...(idx === 6 ? { isRollBoundary: true, rollFromContract: 'MESZ26' } : {}),
        })
  );

  const stratFn = (ctx: Parameters<NonNullable<Parameters<typeof runBacktest>[0]['compiledFnOverride']>>[0]) => {
    const sma3 = ctx.helpers.sma(3);
    if (sma3 === null) return null;
    if (ctx.positionQty === 0 && ctx.bar.close > sma3) {
      return { action: 'buy' as const, quantity: 1, stopLossPoints: 10, takeProfitPoints: 20, tag: 'MA_BUY' };
    }
    if (ctx.positionQty > 0 && ctx.bar.close < sma3) {
      return { action: 'flat' as const, tag: 'MA_EXIT' };
    }
    return null;
  };

  const ds1 = makeDataset(baseBars, { isContinuous: true });
  const ds2 = makeDataset(mutatedBars, { isContinuous: true });
  const r1 = runBacktest({
    strategy,
    version,
    dataset: ds1,
    instrument: MES_INST,
    bars: baseBars,
    config: makeConfig(ds1, strategy, version),
    compiledFnOverride: stratFn,
  });
  const r2 = runBacktest({
    strategy,
    version,
    dataset: ds2,
    instrument: MES_INST,
    bars: mutatedBars,
    config: makeConfig(ds2, strategy, version),
    compiledFnOverride: stratFn,
  });

  const beforeCutoff = (ts: string) => Date.parse(ts) <= cutoffMs;
  const sig1 = JSON.stringify(r1.artifacts.signals.filter((s) => beforeCutoff(s.timestampUtc)));
  const sig2 = JSON.stringify(r2.artifacts.signals.filter((s) => beforeCutoff(s.timestampUtc)));
  const fills1 = JSON.stringify(
    r1.artifacts.fills
      .filter((f) => beforeCutoff(f.timestampUtc))
      .map(({ timestampUtc, side, quantity, price, commission, exchangeFee, slippageCurrency, totalFee, tag }) => ({
        timestampUtc,
        side,
        quantity,
        price,
        commission,
        exchangeFee,
        slippageCurrency,
        totalFee,
        tag,
      }))
  );
  const fills2 = JSON.stringify(
    r2.artifacts.fills
      .filter((f) => beforeCutoff(f.timestampUtc))
      .map(({ timestampUtc, side, quantity, price, commission, exchangeFee, slippageCurrency, totalFee, tag }) => ({
        timestampUtc,
        side,
        quantity,
        price,
        commission,
        exchangeFee,
        slippageCurrency,
        totalFee,
        tag,
      }))
  );
  const tr1 = JSON.stringify(r1.artifacts.trades.filter((t) => beforeCutoff(t.exitTimeUtc)));
  const tr2 = JSON.stringify(r2.artifacts.trades.filter((t) => beforeCutoff(t.exitTimeUtc)));
  const oe1 = JSON.stringify(
    r1.artifacts.orderEvents
      .filter((e) => beforeCutoff(e.eventTimeUtc))
      .map(({ eventTimeUtc, eventType, side, orderType, quantity, price, tag }) => ({
        eventTimeUtc,
        eventType,
        side,
        orderType,
        quantity,
        price,
        tag,
      }))
  );
  const oe2 = JSON.stringify(
    r2.artifacts.orderEvents
      .filter((e) => beforeCutoff(e.eventTimeUtc))
      .map(({ eventTimeUtc, eventType, side, orderType, quantity, price, tag }) => ({
        eventTimeUtc,
        eventType,
        side,
        orderType,
        quantity,
        price,
        tag,
      }))
  );

  const passed =
    r1.summary.status === 'completed' &&
    r2.summary.status === 'completed' &&
    r1.artifacts.fills.some((f) => beforeCutoff(f.timestampUtc)) &&
    sig1 === sig2 &&
    fills1 === fills2 &&
    tr1 === tr2 &&
    oe1 === oe2;

  return mkRes({
    id: 'GT-REL-04',
    name: 'No look-ahead invariance across future-bar & future-roll mutation',
    description: 'Mutating every bar after cutoff k (including a fake future contract roll and +850pt jump) leaves all signals, order events, fills, and trades at <= k bit-for-bit identical.',
    expectedSummary: 'Identical signals, orderEvents, fills, and trades at <= k',
    actualSummary: `sigMatch=${sig1 === sig2} oeMatch=${oe1 === oe2} fillsMatch=${fills1 === fills2} tradesMatch=${tr1 === tr2}`,
    passed,
  });
}

// GT-REL-05: End-to-end hand-calculated gap through stop with exact slippage & fees
function testGapThroughStopEndToEnd(): GoldenTestResult {
  const { strategy, version } = makeStrategy();
  // Long 1 MES:
  //   bar 0 (14:00Z): buy signal
  //   bar 1 (14:15Z): opens 5000.00 -> fills @ 5000.25 (+1 tick slippage), stopLossPoints=4 -> stop @ 4996.25
  //   bar 2 (14:30Z): gaps down to open 4990.00 (below 4996.25!) -> fills @ 4989.75 (-1 tick sell slippage)
  //   Gross = (4989.75 - 5000.25) * $5 = -10.50 * 5 = -$52.50
  //   Explicit fees = 2 sides * ($1.00 comm + $0.50 exch) = $3.00
  //   Net = -$52.50 - $3.00 = -$55.50
  //   Slippage cost recorded = 2 ticks * $1.25 = $2.50 (already baked into fill prices; NOT double-subtracted!)
  const bars: Bar[] = [
    makeBar('2026-09-14T14:00:00.000Z', 5000, 5001, 4999, 5000),
    makeBar('2026-09-14T14:15:00.000Z', 5000, 5001, 4998, 5000),
    makeBar('2026-09-14T14:30:00.000Z', 4990, 4992, 4989, 4991),
  ];
  const dataset = makeDataset(bars);
  const res = runBacktest({
    strategy,
    version,
    dataset,
    instrument: MES_INST,
    bars,
    config: makeConfig(dataset, strategy, version, {
      commissionPerSide: 1.0,
      exchangeFeePerSide: 0.5,
      slippageTicks: 1,
    }),
    compiledFnOverride: (ctx) =>
      ctx.barIndex === 0 ? { action: 'buy', quantity: 1, stopLossPoints: 4, tag: 'GAP_STOP' } : null,
  });

  const t = res.artifacts.trades[0];
  const recon = res.summary.metrics.reconciliation;
  const passed =
    res.summary.status === 'completed' &&
    res.artifacts.trades.length === 1 &&
    t.entryPrice === 5000.25 &&
    t.exitPrice === 4989.75 &&
    Math.abs(t.grossPnl - -52.5) < 0.001 &&
    Math.abs(t.totalFees - 3.0) < 0.001 &&
    Math.abs(t.slippageCost - 2.5) < 0.001 &&
    Math.abs(t.netPnl - -55.5) < 0.001 &&
    Boolean(recon?.passed) &&
    Boolean(recon?.costsChargedOnce);

  return mkRes({
    id: 'GT-REL-05',
    name: 'End-to-end gap through stop (hand-calculated)',
    description: 'Verifies fill at gapped bar open (not bypassed stop price), slippage applied once in fill prices, explicit fees charged once, and exact reconciliation.',
    expectedSummary: 'entry=5000.25 exit=4989.75 gross=-$52.50 fees=$3.00 slip=$2.50 net=-$55.50',
    actualSummary: `entry=${t?.entryPrice} exit=${t?.exitPrice} gross=$${t?.grossPnl.toFixed(2)} fees=$${t?.totalFees.toFixed(2)} slip=$${t?.slippageCost.toFixed(2)} net=$${t?.netPnl.toFixed(2)}`,
    expectedNetPnl: -55.5,
    actualNetPnl: res.summary.metrics.netPnl,
    passed,
  });
}

// GT-REL-06: End-to-end holiday early close (Thanksgiving Day 2026-11-26, 13:00 ET halt)
function testHolidayEarlyCloseEndToEnd(): GoldenTestResult {
  const { strategy, version } = makeStrategy();
  // 2026-11-26 is Thanksgiving (13:00 ET = 18:00 UTC in EST!). Next bar resumes 18:00 ET (23:00 UTC).
  const holidayInfo = getCmeHolidayInfo('2026-11-26');
  const bars: Bar[] = [
    makeBar('2026-11-26T17:30:00.000Z', 5100, 5102, 5099, 5101), // 12:30 ET RTH
    makeBar('2026-11-26T17:45:00.000Z', 5101, 5104, 5100, 5103), // 12:45 ET RTH (last bar before 13:00 ET halt)
    makeBar('2026-11-26T23:00:00.000Z', 5103, 5105, 5102, 5104), // 18:00 ET ETH reopen (5h15m scheduled early-close break!)
    makeBar('2026-11-26T23:15:00.000Z', 5104, 5106, 5103, 5105), // 18:15 ET ETH
  ];
  // Hand calculation:
  //   bar 0 buy signal -> fills bar 1 open 5101.00
  //   bar 2 flat signal -> fills bar 3 open 5104.00
  //   Gross = (5104 - 5101) * $5 = +$15.00; Fees = 2 * $1.50 = $3.00; Net = +$12.00
  const dataset = makeDataset(bars, { name: 'Thanksgiving Early Close Fixture' });
  const res = runBacktest({
    strategy,
    version,
    dataset,
    instrument: MES_INST,
    bars,
    config: makeConfig(dataset, strategy, version, {
      commissionPerSide: 1.0,
      exchangeFeePerSide: 0.5,
      slippageTicks: 0,
    }),
    compiledFnOverride: (ctx) => {
      if (ctx.barIndex === 0) return { action: 'buy', quantity: 1, tag: 'THX_IN' };
      if (ctx.barIndex === 2) return { action: 'flat', tag: 'THX_OUT' };
      return null;
    },
  });

  const gapCheck = res.summary.metrics.healthReport?.items.find((i) => i.id === 'dg_gaps');
  const dstCheck = res.summary.metrics.healthReport?.items.find((i) => i.id === 'dg_dst_session');
  const recon = res.summary.metrics.reconciliation;
  const passed =
    holidayInfo.isEarlyClose &&
    res.summary.status === 'completed' &&
    gapCheck?.status === 'passed' &&
    dstCheck?.status === 'passed' &&
    Math.abs(res.summary.metrics.netPnl - 12.0) < 0.001 &&
    Boolean(recon?.passed) &&
    Boolean(recon?.costsChargedOnce);

  return mkRes({
    id: 'GT-REL-06',
    name: 'End-to-end CME holiday early close (Thanksgiving 13:00 ET halt)',
    description: 'Verifies scheduled 13:00->18:00 ET holiday early-close break passes gap & DST checks with zero false warnings and exact P&L reconciliation.',
    expectedSummary: 'status=completed, gap=passed, dst=passed, net=+$12.00, reconciled=true',
    actualSummary: `status=${res.summary.status} gap=${gapCheck?.status} dst=${dstCheck?.status} net=$${res.summary.metrics.netPnl.toFixed(2)} recon=${recon?.passed}`,
    expectedNetPnl: 12.0,
    actualNetPnl: res.summary.metrics.netPnl,
    passed,
  });
}

export function runReliabilityGoldenTests(): GoldenTestResult[] {
  return [
    testMissingRollPriceFailsRun(),
    testDataGateBlockAndWarn(),
    testOpenPositionReconciliation(),
    testNoLookAheadInvariance(),
    testGapThroughStopEndToEnd(),
    testHolidayEarlyCloseEndToEnd(),
  ];
}
