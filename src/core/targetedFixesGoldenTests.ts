import {
  computePnlReconciliation,
  computePsr,
  getHoldoutContaminationWarning,
  unsealHoldoutLock,
  type HoldoutLockState,
} from './analytics';
import { runBacktest } from './backtestEngine';
import { runEquityBacktest } from './equityBacktestEngine';
import { runEquityPortfolioBacktest } from './equityPortfolioAndJournal';
import { equityResultToStandardRun } from './equityRunAdapter';
import { generateHtmlReport } from './reportExporter';
import type {
  BacktestConfig,
  Bar,
  CorporateActionEvent,
  DatasetManifest,
  GoldenTestResult,
  Instrument,
  ResearchReport,
  Strategy,
  StrategyVersion,
} from '../types/quant';

function makeResult(
  id: string,
  name: string,
  passed: boolean,
  expectedSummary: string,
  actualSummary: string,
  details?: string[]
): GoldenTestResult {
  return {
    id,
    name,
    blueprintRef: 'TARGETED-FIXES',
    description: name,
    passed,
    expectedSummary,
    actualSummary,
    expectedNetPnl: null,
    actualNetPnl: null,
    diffCents: 0,
    details: details ?? [passed ? `OK: ${actualSummary}` : `Expected ${expectedSummary}, got ${actualSummary}`],
  };
}

function makeDailyBar(isoDate: string, open: number, high: number, low: number, close: number, volume = 500_000): Bar {
  const ts = `${isoDate}T14:30:00.000Z`;
  return {
    timeSec: Math.floor(Date.parse(ts) / 1000),
    timestampUtc: ts,
    open,
    high,
    low,
    close,
    volume,
    sessionId: 'RTH',
  };
}

function makeEquityInstrument(symbol: string): Instrument {
  return {
    id: `INST-EQ-${symbol}`,
    symbol,
    root: symbol,
    name: `${symbol} Equity`,
    exchange: 'ARCA',
    assetClass: 'equity',
    currency: 'USD',
    multiplier: 1,
    tickSize: 0.01,
    tickValue: 0.01,
    defaultCommissionPerSide: 0,
    defaultExchangeFeePerSide: 0,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    rollPolicy: 'None',
    timezone: 'America/New_York',
  };
}

function makeEquityDataset(symbol: string, bars: Bar[], corporateActions: CorporateActionEvent[] = []): DatasetManifest {
  return {
    id: `DS-EQ-${symbol}`,
    name: `${symbol} 1d SIP`,
    symbol,
    instrumentId: `INST-EQ-${symbol}`,
    timeframe: '1d',
    sourceType: 'imported',
    sourceLabel: 'Alpaca SIP (raw)',
    provider: 'alpaca',
    alpacaFeed: 'sip',
    alpacaAdjustment: 'raw',
    equitySession: 'RTH',
    corporateActions,
    rowCount: bars.length,
    dateStartUtc: bars[0]?.timestampUtc ?? '',
    dateEndUtc: bars[bars.length - 1]?.timestampUtc ?? '',
    fingerprint: `fp-${symbol}-${bars.length}`,
    importedAtUtc: '2026-01-01T00:00:00.000Z',
    timezone: 'America/New_York',
    version: 1,
    isContinuous: false,
    rollMethodology: 'none',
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
  };
}

function addDays(baseIso: string, offset: number): string {
  const d = new Date(`${baseIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export function runTargetedFixesGoldenTests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // ---------------------------------------------------------------------------
  // GT-FIX-01: Sealed Holdout Lock in equity single-symbol & portfolio backtests
  // ---------------------------------------------------------------------------
  {
    const baseBars: Bar[] = [];
    for (let i = 0; i < 40; i++) {
      const px = 100 + i * 0.5 + (i % 3 === 0 ? 1 : -0.4);
      baseBars.push(makeDailyBar(addDays('2025-01-02', i), px, px + 1, px - 1, px + 0.2));
    }
    const mutatedTailBars: Bar[] = baseBars.map((b, i) =>
      i >= 32
        ? { ...b, open: b.open * 4, high: b.high * 4, low: b.low * 4, close: b.close * 4 }
        : { ...b }
    );

    const sealedLock: HoldoutLockState = {
      datasetId: 'DS-EQ-HOLD',
      holdoutPct: 20,
      sealed: true,
      sealedAtUtc: '2026-01-01T00:00:00.000Z',
      firstViewedAtUtc: null,
      unsealLog: [],
      lastHoldoutEval: null,
    };

    const singleA = runEquityBacktest({
      symbol: 'HOLD',
      timeframe: '1d',
      bars: baseBars,
      strategyId: 'sma_cross',
      strategyParams: { fastPeriod: 3, slowPeriod: 7 },
      holdoutLock: sealedLock,
      config: { startingCapital: 25_000, allowShort: true },
    });
    const singleB = runEquityBacktest({
      symbol: 'HOLD',
      timeframe: '1d',
      bars: mutatedTailBars,
      strategyId: 'sma_cross',
      strategyParams: { fastPeriod: 3, slowPeriod: 7 },
      holdoutLock: sealedLock,
      config: { startingCapital: 25_000, allowShort: true },
    });

    const singleTailInvariant =
      singleA.status === 'completed' &&
      singleB.status === 'completed' &&
      singleA.holdoutEnforced &&
      singleA.holdoutExcludedCount === 8 &&
      singleA.splitTag === 'IS' &&
      singleA.netPnl === singleB.netPnl &&
      singleA.finalEquity === singleB.finalEquity &&
      singleA.trades.length === singleB.trades.length;

    const blockedSingle = runEquityBacktest({
      symbol: 'HOLD',
      timeframe: '1d',
      bars: baseBars,
      strategyId: 'buy_and_hold',
      startDateUtc: baseBars[33].timestampUtc,
      endDateUtc: baseBars[39].timestampUtc,
      holdoutLock: sealedLock,
    });

    const portA = runEquityPortfolioBacktest({
      legs: [
        { datasetId: 'DS-EQ-A', symbol: 'AAA', timeframe: '1d', bars: baseBars, holdoutLock: sealedLock },
        { datasetId: 'DS-EQ-B', symbol: 'BBB', timeframe: '1d', bars: baseBars, holdoutLock: sealedLock },
      ],
      startingCapital: 50_000,
      strategyId: 'sma_cross',
      strategyParams: { fastPeriod: 3, slowPeriod: 7 },
    });
    const portB = runEquityPortfolioBacktest({
      legs: [
        { datasetId: 'DS-EQ-A', symbol: 'AAA', timeframe: '1d', bars: mutatedTailBars, holdoutLock: sealedLock },
        { datasetId: 'DS-EQ-B', symbol: 'BBB', timeframe: '1d', bars: mutatedTailBars, holdoutLock: sealedLock },
      ],
      startingCapital: 50_000,
      strategyId: 'sma_cross',
      strategyParams: { fastPeriod: 3, slowPeriod: 7 },
    });

    const portBlocked = runEquityPortfolioBacktest({
      legs: [
        { datasetId: 'DS-EQ-A', symbol: 'AAA', timeframe: '1d', bars: baseBars, holdoutLock: sealedLock },
      ],
      startingCapital: 25_000,
      strategyId: 'buy_and_hold',
      startDateUtc: baseBars[33].timestampUtc,
      endDateUtc: baseBars[39].timestampUtc,
    });

    const unsealed = unsealHoldoutLock(sealedLock, {
      strategyVersion: 'v1',
      params: { fastPeriod: 3, slowPeriod: 7 },
      note: 'Final holdout inspection',
      nowIso: '2026-01-15T12:00:00.000Z',
    });
    const contaminationWarn = getHoldoutContaminationWarning(unsealed);

    const passed =
      singleTailInvariant &&
      blockedSingle.status === 'failed' &&
      blockedSingle.blockedByHoldout === true &&
      portA.status === 'completed' &&
      portA.holdoutEnforced &&
      portA.holdoutExcludedCount === 16 &&
      portA.netPnl === portB.netPnl &&
      portA.finalEquity === portB.finalEquity &&
      portBlocked.status === 'failed' &&
      portBlocked.blockedByHoldout === true &&
      unsealed.firstViewedAtUtc === '2026-01-15T12:00:00.000Z' &&
      Boolean(contaminationWarn && contaminationWarn.length > 0);

    results.push(
      makeResult(
        'GT-FIX-01',
        'Equity single-symbol and portfolio sealed holdout lock enforcement',
        passed,
        'Tail mutations produce identical IS outputs; in-holdout date window fails loudly with blockedByHoldout=true; unseal emits contamination warning',
        `singleInv=${singleTailInvariant} singleExcl=${singleA.holdoutExcludedCount} singleBlocked=${blockedSingle.blockedByHoldout} portExcl=${portA.holdoutExcludedCount} portInv=${portA.netPnl === portB.netPnl} portBlocked=${portBlocked.blockedByHoldout} warn=${Boolean(contaminationWarn)}`
      )
    );
  }

  // ---------------------------------------------------------------------------
  // GT-FIX-02: Saved equity run parity across Summary, PSR/DSR, Pitch Deck & Export
  // ---------------------------------------------------------------------------
  {
    const bars: Bar[] = [];
    for (let i = 0; i < 25; i++) {
      const base = i < 12 ? 100 + i * 1.2 : 114 - (i - 12) * 1.1;
      bars.push(makeDailyBar(addDays('2025-02-03', i), base, base + 1.5, base - 1.5, base + 0.3, 1_000_000));
    }
    const actions: CorporateActionEvent[] = [
      {
        id: 'CA-DIV-1',
        symbol: 'SPY',
        type: 'cash_dividend',
        exDate: addDays('2025-02-03', 6),
        rate: 1.25,
        source: 'manual',
      },
    ];
    const eqRes = runEquityBacktest({
      symbol: 'SPY',
      timeframe: '1d',
      bars,
      corporateActions: actions,
      strategyId: 'sma_cross',
      strategyParams: { fastPeriod: 2, slowPeriod: 5 },
      holdoutLock: {
        datasetId: 'DS-EQ-SPY',
        holdoutPct: 20,
        sealed: true,
        sealedAtUtc: '2026-01-01T00:00:00.000Z',
        firstViewedAtUtc: null,
        unsealLog: [],
        lastHoldoutEval: null,
      },
      config: {
        startingCapital: 50_000,
        commissionPerShare: 0.005,
        secFeePerMillion: 27.8,
        tafPerShare: 0.000166,
        catPerShare: 0.000035,
        borrowRateAnnualPct: 5.0,
        allowShort: true,
        targetPositionPct: 0.5,
      },
    });
    const inst = makeEquityInstrument('SPY');
    const ds = makeEquityDataset('SPY', bars, actions);
    const { summary, artifacts } = equityResultToStandardRun({
      result: eqRes,
      dataset: ds,
      instrument: inst,
      strategyId: 'EQ-SMA-CROSS',
      strategyName: 'SMA Cross Equity',
      strategyVersionId: 'VER-EQ-1',
      strategyVersion: 'v1',
      strategyCodeHash: 'hash-eq-sma-1',
    });

    const recon = summary.metrics.reconciliation;
    const dailyStats = summary.metrics.dailyReturnStats;
    const psr = computePsr({
      sr: dailyStats?.perPeriodSharpe ?? NaN,
      srStar: 0,
      t: dailyStats?.periodsT ?? 0,
      skew: dailyStats?.skewness ?? NaN,
      kurt: dailyStats?.kurtosis ?? NaN,
      returnStd: dailyStats?.returnStd ?? undefined,
    });
    const pitchRecon = computePnlReconciliation({
      initialCapital: summary.config.initialCapital,
      trades: artifacts.trades,
      equityCurve: artifacts.equityCurve,
      reportedNetPnl: summary.metrics.netPnl,
      canonical: recon,
    });
    const report: ResearchReport = {
      id: 'RPT-EQ-1',
      title: 'SPY Equity Parity Report',
      runId: summary.id,
      createdAtUtc: '2026-01-01T00:00:00.000Z',
      hypothesisText: 'Test equity report export parity',
      methodologyText: 'Event-driven equity bar simulation',
      assumptionsText: 'Rule 4210 intraday margin',
      limitationsText: 'OHLCV bars only',
      conclusionText: 'Reconciled',
      reproducibilityManifest: {
        engineVersion: summary.engineVersion,
        datasetFingerprint: summary.datasetFingerprint,
        strategyCodeHash: summary.strategyCodeHash,
        strategyVersion: summary.strategyVersion,
        randomSeed: summary.config.randomSeed,
        configSnapshot: summary.config,
      },
    };
    const html = generateHtmlReport(report, summary, artifacts);

    const passed =
      Boolean(recon?.passed && recon.diffCents === 0) &&
      dailyStats?.periodsPerYear === 252 &&
      dailyStats?.grouping === 'utc_date' &&
      summary.holdoutEnforced === true &&
      summary.holdoutExcludedCount === 5 &&
      (psr.status !== 'ok' || Number.isFinite(psr.psr)) &&
      pitchRecon.isReconciled === true &&
      html.includes('SIP') &&
      /raw/i.test(html) &&
      html.includes('RTH') &&
      html.includes('Rule 4210') &&
      /dividends/i.test(html) &&
      /borrow/i.test(html) &&
      html.includes('Equity Historical-Bar Modeling Limitations');

    results.push(
      makeResult(
        'GT-FIX-02',
        'Saved equity run parity across reconciliation, 252d PSR, Pitch Deck & HTML export',
        passed,
        'recon.passed=true (0c diff), 252 periods/yr utc_date, finite PSR, Pitch Deck isReconciled, HTML contains feed/adj/session/Rule 4210/dividends/borrow/limitations',
        `recon=${recon?.passed}(${recon?.diffCents}c) ppy=${dailyStats?.periodsPerYear} grp=${dailyStats?.grouping} psr=${psr.status} pitchRecon=${pitchRecon.isReconciled} htmlOk=${html.includes('Rule 4210') && html.includes('Equity Historical-Bar Modeling Limitations')}`
      )
    );
  }

  // ---------------------------------------------------------------------------
  // GT-FIX-03: Custom/Rule Builder code on split-adjusted bars + adjustable ORB w/ early close
  // ---------------------------------------------------------------------------
  {
    // Part A: 2-for-1 forward split while holding a custom-code strategy with SMA check & partial_exit
    const splitBars: Bar[] = [
      makeDailyBar('2025-03-03', 100, 102, 99, 100, 1_000_000),
      makeDailyBar('2025-03-04', 100, 102, 99, 100, 1_000_000),
      makeDailyBar('2025-03-05', 100, 102, 99, 101, 1_000_000), // entry bar
      makeDailyBar('2025-03-06', 50.5, 52, 50, 51, 2_000_000), // 2:1 split day! raw=51, adj=102
      makeDailyBar('2025-03-07', 51, 53, 50.5, 52, 2_000_000), // partial exit 50%
      makeDailyBar('2025-03-10', 52, 54, 51.5, 53, 2_000_000), // flat
    ];
    const splitActions: CorporateActionEvent[] = [
      { id: 'CA-SPL-1', symbol: 'SPL', type: 'forward_split', exDate: '2025-03-06', oldRate: 1, newRate: 2, rate: 2, source: 'manual' },
    ];
    let sawRawDropFakeSma = false;
    const customCode = `
      const s = ctx.helpers.sma(2);
      if (ctx.barIndex === 2 && ctx.positionQty === 0) {
        return { action: 'buy', tag: 'CUSTOM_ENTRY', stopLossPrice: ctx.bar.close - 5 };
      }
      // On backward-adjusted bars for a 2:1 split, bar 2 is 50.5 and bar 3 is 51 -> SMA(2) = 50.75 (smooth!).
      // If unadjusted raw bars had leaked in, SMA(2) would be (101 + 51)/2 = 76!
      if (ctx.barIndex === 3 && s !== null && Math.abs(s - 50.75) > 0.2) {
        return { action: 'sell', tag: 'FAKE_SPLIT_SHORT' };
      }
      if (ctx.barIndex === 4 && ctx.positionQty > 0) {
        return { action: 'partial_exit', quantity: Math.floor(ctx.positionQty / 2), tag: 'HALF_OUT' };
      }
      if (ctx.barIndex === 5 && ctx.positionQty > 0) {
        return { action: 'flat', tag: 'CUSTOM_FLAT' };
      }
      return null;
    `;
    const customRes = runEquityBacktest({
      symbol: 'SPL',
      timeframe: '1d',
      bars: splitBars,
      corporateActions: splitActions,
      strategyId: 'custom_code',
      strategyCode: customCode,
      config: {
        startingCapital: 20_000,
        minSharePrice: 5.0,
        spreadBps: 0,
        slippageBps: 0,
        secFeePerMillion: 0,
        tafPerShare: 0,
        catPerShare: 0,
        indicatorAdjustmentMode: 'all',
        maxParticipationPct: 0,
      },
    });
    if (customRes.fills.some((f) => f.reason.includes('FAKE_SPLIT_SHORT'))) {
      sawRawDropFakeSma = true;
    }

    // Part B: Adjustable ORB on Black Friday 2025-11-28 (early close 13:00 ET = 18:00 UTC)
    // EST (UTC-5): 09:30 ET = 14:30 UTC, 10:00 ET = 15:00 UTC, 12:45 ET = 17:45 UTC
    const makeBfBar = (hhUtc: number, mmUtc: number, o: number, h: number, l: number, c: number): Bar => {
      const hh = String(hhUtc).padStart(2, '0');
      const mm = String(mmUtc).padStart(2, '0');
      const ts = `2025-11-28T${hh}:${mm}:00.000Z`;
      return { timeSec: Math.floor(Date.parse(ts) / 1000), timestampUtc: ts, open: o, high: h, low: l, close: c, volume: 100_000, sessionId: 'RTH' };
    };
    const orbBars: Bar[] = [
      makeBfBar(14, 30, 100, 102, 99, 101), // 09:30-09:45 ET (OR bar 1)
      makeBfBar(14, 45, 101, 102, 99.5, 100.5), // 09:45-10:00 ET (OR bar 2; OR=[99,102])
      makeBfBar(15, 0, 101.5, 104, 101, 103.5), // breakout above 102 + 0.5 buffer!
      makeBfBar(15, 15, 103.5, 104.5, 103, 104), // fill / hold
      makeBfBar(17, 45, 104, 104.5, 103.5, 104), // 12:45 ET (last bar before 13:00 ET early close!)
      makeBfBar(18, 0, 104, 104, 104, 104), // 13:00 ET early close boundary
    ];
    const orbRes = runEquityBacktest({
      symbol: 'QQQ',
      timeframe: '15m',
      bars: orbBars,
      strategyId: 'orb_breakout',
      strategyParams: {
        orbMinutes: 30,
        orbDirection: 'long_only',
        orbBreakoutOffsetDollars: 0.5,
        orbEntryMode: 'close_beyond',
        orbMaxTradesPerDay: 1,
        orbStopMode: 'opposite_range',
        orbTargetRMultiple: 3.0,
        orbFlattenAtClose: true,
      },
      config: {
        startingCapital: 25_000,
        spreadBps: 0,
        slippageBps: 0,
        secFeePerMillion: 0,
        tafPerShare: 0,
        catPerShare: 0,
        maxParticipationPct: 0,
        flattenBeforeCloseMinutes: 15,
      },
    });

    const earlyCloseFlattened =
      orbRes.earlyCloseDaysSeen >= 1 &&
      orbRes.openPositionQty === 0 &&
      orbRes.trades.length === 1 &&
      orbRes.trades[0].direction === 'long' &&
      /EARLY_CLOSE|CLOSE/i.test(orbRes.trades[0].exitReason);

    const passed =
      customRes.status === 'completed' &&
      !sawRawDropFakeSma &&
      customRes.reconciliation.reconciled &&
      customRes.trades.length >= 1 &&
      customRes.fills.some((f) => f.filledQty > 0 && /HALF_OUT|partial/i.test(f.reason)) &&
      orbRes.status === 'completed' &&
      orbRes.reconciliation.reconciled &&
      earlyCloseFlattened;

    results.push(
      makeResult(
        'GT-FIX-03',
        'Custom/Rule Builder code on split-adjusted bars & adjustable ORB early close',
        passed,
        'No fake split signal on adjusted SMA, partial_exit executes, ORB long_only enters breakout & flattens on Black Friday 13:00 ET early close, both reconciled',
        `customOk=${customRes.status === 'completed' && !sawRawDropFakeSma && customRes.reconciliation.reconciled} partial=${customRes.fills.some((f) => /HALF_OUT|partial/i.test(f.reason))} orbTrades=${orbRes.trades.length} earlyCloseDays=${orbRes.earlyCloseDaysSeen} flattened=${earlyCloseFlattened}`
      )
    );
  }

  // ---------------------------------------------------------------------------
  // GT-FIX-04: Futures roll priced from BOTH contracts at same timestamp (+ moving market)
  // ---------------------------------------------------------------------------
  {
    const t0 = '2026-09-10T14:30:00.000Z';
    const t1 = '2026-09-10T14:35:00.000Z'; // roll timestamp!
    const t2 = '2026-09-10T14:40:00.000Z';

    // MESU26 moves +4 pts from 5000 (t0) to 5004 (t1).
    // At exact timestamp t1, MESZ26 trades at 5054 -> TRUE roll spread = +50.00 (NOT +54.00!).
    // MESZ26 then moves +3 pts to 5057 at t2.
    // Total real market gain (1 MES @ $5/pt) = (4 + 3) * $5 = +$35.00.
    const mesuBars: Bar[] = [
      { timeSec: Math.floor(Date.parse(t0) / 1000), timestampUtc: t0, open: 5000, high: 5001, low: 4999, close: 5000, volume: 1000, sessionId: 'RTH', contractCode: 'MESU26' },
      { timeSec: Math.floor(Date.parse(t1) / 1000), timestampUtc: t1, open: 5004, high: 5005, low: 5003, close: 5004, volume: 500, sessionId: 'RTH', contractCode: 'MESU26' },
    ];
    const meszBars: Bar[] = [
      { timeSec: Math.floor(Date.parse(t1) / 1000), timestampUtc: t1, open: 5054, high: 5055, low: 5053, close: 5054, volume: 1200, sessionId: 'RTH', contractCode: 'MESZ26' },
      { timeSec: Math.floor(Date.parse(t2) / 1000), timestampUtc: t2, open: 5057, high: 5058, low: 5056, close: 5057, volume: 1200, sessionId: 'RTH', contractCode: 'MESZ26' },
    ];
    const continuousBars: Bar[] = [mesuBars[0], meszBars[0], meszBars[1]];

    const inst: Instrument = {
      id: 'INST-MES',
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
      rollPolicy: 'volume_oi',
      timezone: 'America/New_York',
    };
    const ds: DatasetManifest = {
      id: 'DS-MES-ROLL',
      name: 'MES Paired Roll Test',
      symbol: 'MES',
      instrumentId: 'INST-MES',
      timeframe: '5m',
      sourceType: 'imported',
      sourceLabel: 'Paired Roll Fixture',
      rowCount: continuousBars.length,
      dateStartUtc: t0,
      dateEndUtc: t2,
      fingerprint: 'fp-mes-roll',
      importedAtUtc: '2026-09-10T00:00:00.000Z',
      timezone: 'America/New_York',
      version: 1,
      isContinuous: true,
      rollMethodology: 'same_timestamp',
      transformLog: [],
      qualityReport: {
        totalInputRows: continuousBars.length,
        acceptedRows: continuousBars.length,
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
      rollEvents: [
        {
          barIndex: 1,
          dateUtc: t1,
          fromContract: 'MESU26',
          toContract: 'MESZ26',
          rollGap: 50,
          oldPriceAtRoll: 5004,
          newPriceAtRoll: 5054,
          priceBasis: 'same_timestamp',
          rule: 'volume_oi',
        },
      ],
    };
    const strat: Strategy = {
      id: 'STRAT-ROLL-FIX',
      name: 'Roll Hold Test',
      category: 'custom',
      description: 'Buy t0 close, hold across roll t1, exit t2',
      author: 'test',
      instruments: ['MES'],
      supportedTimeframes: ['5m'],
      promotionStage: 'draft',
      gateChecklist: [],
      createdAtUtc: '2026-09-10T00:00:00.000Z',
      updatedAtUtc: '2026-09-10T00:00:00.000Z',
      activeVersionId: 'VER-1',
      versions: [],
    };
    const ver: StrategyVersion = {
      id: 'VER-1',
      strategyId: strat.id,
      version: 'v1',
      interfaceVersion: '1.0',
      code: '',
      codeHash: 'hash-roll-fix',
      changelog: 'Initial test version',
      parametersSchema: [],
      defaultParams: {},
      assumptions: 'Test',
      createdAtUtc: '2026-09-10T00:00:00.000Z',
      warmupBars: 0,
    };
    const cfg: BacktestConfig = {
      strategyId: strat.id,
      strategyVersionId: ver.id,
      datasetId: ds.id,
      instrumentId: inst.id,
      startDateUtc: t0,
      endDateUtc: t2,
      initialCapital: 10_000,
      positionSize: 1,
      commissionPerSide: 0,
      exchangeFeePerSide: 0,
      slippageTicks: 0,
      executionTiming: 'close_of_bar_fill',
      ambiguousBarRule: 'stop_first',
      sessionFilter: 'ALL',
      maxDailyLoss: 0,
      maxTradesPerDay: 0,
      riskFreeRatePct: 0,
      randomSeed: 663,
      params: {},
      requireSameTimestampRollPrices: true,
    };

    let adjustedPrevCloseObserved: number | null = null;
    const runOk = runBacktest({
      strategy: strat,
      version: ver,
      dataset: ds,
      instrument: inst,
      bars: continuousBars,
      config: cfg,
      requireSameTimestampRollPrices: true,
      contractBarsByCode: { MESU26: mesuBars, MESZ26: meszBars },
      compiledFnOverride: (ctx) => {
        if (ctx.barIndex === 0 && ctx.positionQty === 0) return { action: 'buy', tag: 'IN' };
        if (ctx.barIndex === 2) {
          adjustedPrevCloseObserved = ctx.bars[0]?.close ?? null;
          if (ctx.positionQty > 0) return { action: 'flat', tag: 'OUT' };
        }
        return null;
      },
    });

    const rollEntry = runOk.summary.rollSchedule?.[0];
    const leg1 = runOk.artifacts.trades[0];
    const leg2 = runOk.artifacts.trades[1];
    const totalGross = runOk.artifacts.trades.reduce((acc, t) => acc + t.grossPnl, 0);

    const caseAPass =
      runOk.summary.status === 'completed' &&
      rollEntry?.oldPrice === 5004 &&
      rollEntry?.newPrice === 5054 &&
      rollEntry?.priceDiff === 50 &&
      rollEntry?.priceBasis === 'same_timestamp' &&
      leg1?.exitPrice === 5004 &&
      leg1?.grossPnl === 20 &&
      leg2?.entryPrice === 5054 &&
      leg2?.exitPrice === 5057 &&
      leg2?.grossPnl === 15 &&
      totalGross === 35 &&
      adjustedPrevCloseObserved === 5050 &&
      runOk.summary.metrics.reconciliation?.passed === true;

    // Case B1: Missing old contract price at roll timestamp t1
    const runMissingOld = runBacktest({
      strategy: strat,
      version: ver,
      dataset: {
        ...ds,
        rollEvents: [{ barIndex: 1, dateUtc: t1, fromContract: 'MESU26', toContract: 'MESZ26', rollGap: 0, rule: 'volume_oi' }],
      },
      instrument: inst,
      bars: continuousBars,
      config: cfg,
      requireSameTimestampRollPrices: true,
      contractBarsByCode: { MESU26: [mesuBars[0]], MESZ26: meszBars }, // missing MESU26 at t1
      compiledFnOverride: (ctx) => (ctx.barIndex === 0 ? { action: 'buy', tag: 'IN' } : null),
    });

    // Case B2: Missing new contract price at roll timestamp t1
    const runMissingNew = runBacktest({
      strategy: strat,
      version: ver,
      dataset: {
        ...ds,
        rollEvents: [{ barIndex: 1, dateUtc: t1, fromContract: 'MESU26', toContract: 'MESZ26', rollGap: 0, rule: 'volume_oi' }],
      },
      instrument: inst,
      bars: continuousBars,
      config: cfg,
      requireSameTimestampRollPrices: true,
      contractBarsByCode: { MESU26: mesuBars, MESZ26: [meszBars[1]] }, // missing MESZ26 at t1
      compiledFnOverride: (ctx) => (ctx.barIndex === 0 ? { action: 'buy', tag: 'IN' } : null),
    });

    const missingOldHealth = runMissingOld.summary.metrics.healthReport?.items.find((i) => i.id === 'roll_prices');
    const missingNewHealth = runMissingNew.summary.metrics.healthReport?.items.find((i) => i.id === 'roll_prices');
    const caseBPass =
      runMissingOld.summary.status === 'failed' &&
      runMissingOld.artifacts.fills.length === 0 &&
      missingOldHealth?.status === 'failed' &&
      (runMissingOld.summary.errorMessage ?? '').includes('MESU26') &&
      (runMissingOld.summary.errorMessage ?? '').includes(t1) &&
      runMissingNew.summary.status === 'failed' &&
      runMissingNew.artifacts.fills.length === 0 &&
      missingNewHealth?.status === 'failed' &&
      (runMissingNew.summary.errorMessage ?? '').includes('MESZ26') &&
      (runMissingNew.summary.errorMessage ?? '').includes(t1);

    results.push(
      makeResult(
        'GT-FIX-04',
        'Futures roll same-timestamp dual-contract pricing (moving market + missing leg failure)',
        caseAPass && caseBPass,
        'old=5004 new=5054 diff=50 basis=same_timestamp leg1=+$20 leg2=+$15 total=+$35 adjPrevClose=5050 recon=true; missing MESU26 or MESZ26 at t1 fails loudly with 0 fills',
        `caseA=${caseAPass}(old=${rollEntry?.oldPrice} new=${rollEntry?.newPrice} diff=${rollEntry?.priceDiff} leg1=${leg1?.grossPnl} leg2=${leg2?.grossPnl} gross=${totalGross} adjPrev=${adjustedPrevCloseObserved}) caseB=${caseBPass}(missOld=${runMissingOld.summary.status} missNew=${runMissingNew.summary.status})`
      )
    );
  }

  return results;
}
