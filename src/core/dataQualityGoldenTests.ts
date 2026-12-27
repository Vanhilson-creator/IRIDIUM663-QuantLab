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
  classifyCmeSessionGap,
  getCmeHolidayInfo,
  getTzOffsetMinutes,
  isUsEasternDst,
  localWallTimeToUtcIso,
} from './cmeCalendar';
import { getCmeTradeDate } from './analytics/dailyReturns';
import { validateBarsQuality } from './dataEngine';

function makeResult(params: {
  id: string;
  name: string;
  description: string;
  expectedSummary: string;
  actualSummary: string;
  passed: boolean;
  details?: string[];
}): GoldenTestResult {
  return {
    id: params.id,
    name: params.name,
    blueprintRef: 'STAGE-2-DATA-QUALITY',
    description: params.description,
    expectedSummary: params.expectedSummary,
    actualSummary: params.actualSummary,
    expectedNetPnl: null,
    actualNetPnl: null,
    diffCents: 0,
    passed: params.passed,
    details: params.details ?? [params.actualSummary],
  };
}

function mkBar(iso: string, o: number, h: number, l: number, c: number, v: number): Bar {
  return {
    timestampUtc: iso,
    timeSec: Math.floor(Date.parse(iso) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    sessionId: 'RTH',
    contractCode: 'MESZ26',
  };
}

function testExactNewYorkAndChicagoDst(): GoldenTestResult {
  // Early March (before 2nd Sunday 2026-03-08): MUST be EST (-05:00), NOT EDT (-04:00)
  const mar2OpenUtc = localWallTimeToUtcIso('2026-03-02', '09:30:00', 'America/New_York');
  // Day after spring-forward (2026-03-09): MUST be EDT (-04:00)
  const mar9OpenUtc = localWallTimeToUtcIso('2026-03-09', '09:30:00', 'America/New_York');
  // Late November (after 1st Sunday 2026-11-01): MUST be EST (-05:00), NOT EDT (-04:00)
  const nov10OpenUtc = localWallTimeToUtcIso('2026-11-10', '09:30:00', 'America/New_York');
  // Chicago CDT in summer vs CST in winter
  const chicagoSummerUtc = localWallTimeToUtcIso('2026-07-01', '08:30:00', 'America/Chicago');
  const chicagoWinterUtc = localWallTimeToUtcIso('2026-01-15', '08:30:00', 'America/Chicago');

  const ok =
    mar2OpenUtc === '2026-03-02T14:30:00.000Z' &&
    mar9OpenUtc === '2026-03-09T13:30:00.000Z' &&
    nov10OpenUtc === '2026-11-10T14:30:00.000Z' &&
    chicagoSummerUtc === '2026-07-01T13:30:00.000Z' &&
    chicagoWinterUtc === '2026-01-15T14:30:00.000Z' &&
    !isUsEasternDst(mar2OpenUtc) &&
    isUsEasternDst(mar9OpenUtc) &&
    !isUsEasternDst(nov10OpenUtc) &&
    getTzOffsetMinutes(Date.parse(mar9OpenUtc), 'America/New_York') === -240 &&
    getTzOffsetMinutes(Date.parse(nov10OpenUtc), 'America/New_York') === -300;

  return makeResult({
    id: 'GT-DQ-01',
    name: 'Exact New York & Chicago DST transitions (no month approximation)',
    description: 'Verifies exact UTC conversion for early March EST, post-spring-forward EDT, late November EST, and Chicago CDT/CST.',
    passed: ok,
    expectedSummary: 'Mar2=14:30Z, Mar9=13:30Z, Nov10=14:30Z, CHI summer=13:30Z, CHI winter=14:30Z',
    actualSummary: `Mar2=${mar2OpenUtc.slice(11, 16)}Z, Mar9=${mar9OpenUtc.slice(11, 16)}Z, Nov10=${nov10OpenUtc.slice(11, 16)}Z, CHI=${chicagoSummerUtc.slice(11, 16)}Z/${chicagoWinterUtc.slice(11, 16)}Z`,
  });
}

function testCmeTradeDatesAndHolidays(): GoldenTestResult {
  // Friday 16:59 EDT (20:59Z) -> Friday 2026-09-18 trade date
  // Friday 17:00 EDT (21:00Z) -> Monday 2026-09-21 trade date
  // Sunday 18:00 EST (23:00Z) -> Monday 2026-11-02 trade date (post fall-back!)
  const friBefore = getCmeTradeDate('2026-09-18T20:59:00Z');
  const friAfter = getCmeTradeDate('2026-09-18T21:00:00Z');
  const sunPostFallback = getCmeTradeDate('2026-11-01T23:00:00Z');

  // 2026 CME holidays & early closes
  const newYears = getCmeHolidayInfo('2026-01-01');
  const goodFriday = getCmeHolidayInfo('2026-04-03');
  const christmas = getCmeHolidayInfo('2026-12-25');
  const thanksgiving = getCmeHolidayInfo('2026-11-26');
  const blackFriday = getCmeHolidayInfo('2026-11-27');
  const july3 = getCmeHolidayInfo('2026-07-03'); // 2026-07-04 is Saturday -> July 3 observed 13:00 ET early halt
  const regularDay = getCmeHolidayInfo('2026-09-15');

  const ok =
    friBefore === '2026-09-18' &&
    friAfter === '2026-09-21' &&
    sunPostFallback === '2026-11-02' &&
    newYears.isClosed &&
    goodFriday.isClosed &&
    christmas.isClosed &&
    thanksgiving.isEarlyClose &&
    thanksgiving.earlyCloseHourEt === 13 &&
    blackFriday.isEarlyClose &&
    blackFriday.earlyCloseMinuteEt === 15 &&
    july3.isEarlyClose &&
    !regularDay.isClosed &&
    !regularDay.isEarlyClose;

  return makeResult({
    id: 'GT-DQ-02',
    name: 'CME trade dates, holidays & early closes (DST-aware)',
    description: 'Verifies Fri 17:00 ET rollover, Sun fall-back reopen, Good Friday (Computus), full holidays, and early-close halts.',
    passed: ok,
    expectedSummary: 'Fri->Mon rollover, Good Friday 2026-04-03 closed, Thanksgiving/BlackFri/Jul3 early closes',
    actualSummary: `friBefore=${friBefore} friAfter=${friAfter} sun=${sunPostFallback} gf=${goodFriday.isClosed} tg=${thanksgiving.isEarlyClose} bf=${blackFriday.isEarlyClose} j3=${july3.isEarlyClose}`,
  });
}

function testFlagOnlyQualityAndQuietMinutes(): GoldenTestResult {
  // 1-minute series containing:
  // - a zero-volume minute (informational ONLY, NOT error/warning/penalty)
  // - a 2-minute quiet gap (no trades, NOT error/penalty)
  // - an invalid OHLC bar (high < low -> MUST be flagged & NOT silently repaired/clamped!)
  const bars: Bar[] = [
    mkBar('2026-09-14T13:30:00Z', 5800, 5801, 5799, 5800.5, 100),
    mkBar('2026-09-14T13:31:00Z', 5800.5, 5800.5, 5800.5, 5800.5, 0), // zero volume
    mkBar('2026-09-14T13:33:00Z', 5800.5, 5801.5, 5800, 5801, 80), // quiet 2m gap (13:32 absent)
    mkBar('2026-09-14T13:34:00Z', 5801, 5799, 5802, 5801, 90), // INVALID OHLC (H=5799 < L=5802)
  ];

  const { bars: outBars, report } = validateBarsQuality(bars, '1m', false);
  const badBarAfter = outBars[3];

  // Ensure: zero-volume & quiet gap do NOT emit warnings/errors, AND bad OHLC was NOT silently repaired!
  const zeroVolWarnings = report.issues.filter((i) => i.type === 'zero_volume').length;
  const ok =
    report.zeroVolumeCount === 1 &&
    report.quietMinuteGapsCount === 1 &&
    report.missingIntervalCount === 0 &&
    zeroVolWarnings === 0 &&
    report.invalidOhlcCount === 1 &&
    badBarAfter.high === 5799 &&
    badBarAfter.low === 5802 &&
    outBars[1].qualityFlags?.includes('zero_volume') === true &&
    outBars[3].qualityFlags?.includes('invalid_ohlc') === true &&
    outBars.length === 4; // No rows filled or deleted when sortAndDedupe=false

  // Clean-only control series with zero-volume + quiet gap must score 100/100!
  const cleanRes = validateBarsQuality(bars.slice(0, 3), '1m', false);
  const cleanPerfect = cleanRes.report.qualityScore === 100 && cleanRes.report.issues.length === 0;

  return makeResult({
    id: 'GT-DQ-03',
    name: 'Flag-only quality reporting (quiet 1m & zero-vol not errors; no silent repair)',
    description: 'Confirms quiet minutes and zero-volume bars are informational only (100/100 score), while bad OHLC is flagged verbatim without clamping or filling.',
    passed: ok && cleanPerfect,
    expectedSummary: 'zeroVol=1 quiet=1 miss=0 badOhlc=1 (preserved H=5799,L=5802), clean control=100/100',
    actualSummary: `zv=${report.zeroVolumeCount} q=${report.quietMinuteGapsCount} miss=${report.missingIntervalCount} bad=${report.invalidOhlcCount} H=${badBarAfter.high} L=${badBarAfter.low} ctrl=${cleanRes.report.qualityScore}`,
  });
}

function testCmeGapClassifications(): GoldenTestResult {
  const dailyHalt = classifyCmeSessionGap('2026-09-14T20:55:00Z', '2026-09-14T22:00:00Z', '5m'); // 16:55->18:00 EDT
  const weekend = classifyCmeSessionGap('2026-09-18T20:55:00Z', '2026-09-20T22:00:00Z', '5m'); // Fri 16:55->Sun 18:00 EDT
  const goodFriday = classifyCmeSessionGap('2026-04-02T20:55:00Z', '2026-04-05T22:00:00Z', '5m'); // Thu->Sun across Good Friday
  const earlyClose = classifyCmeSessionGap('2026-11-26T18:00:00Z', '2026-11-26T23:00:00Z', '5m'); // Thanksgiving 13:00->18:00 EST
  const rthGap = classifyCmeSessionGap('2026-09-14T14:00:00Z', '2026-09-14T14:25:00Z', '5m'); // 25m missing during active RTH

  const barsWithMixedGaps: Bar[] = [
    mkBar('2026-09-14T14:00:00Z', 5800, 5801, 5799, 5800, 100),
    mkBar('2026-09-14T14:25:00Z', 5800, 5802, 5799, 5801, 100), // unexpected 25m RTH gap
    mkBar('2026-09-14T20:55:00Z', 5805, 5806, 5804, 5805, 100), // unexpected jump to close? actually >1.5*5m
    mkBar('2026-09-14T22:00:00Z', 5805, 5806, 5804, 5805, 100), // daily maintenance halt
  ];
  const { report } = validateBarsQuality(barsWithMixedGaps, '5m', false);

  const ok =
    dailyHalt.classification === 'cme_daily_halt' &&
    weekend.classification === 'cme_weekend' &&
    goodFriday.classification === 'cme_holiday' &&
    earlyClose.classification === 'cme_early_close' &&
    rthGap.classification === 'unexpected_gap' &&
    report.cmeMaintenanceGapsCount === 1 &&
    (report.unexpectedGaps?.length ?? 0) === 2 &&
    report.missingIntervalCount === 2;

  return makeResult({
    id: 'GT-DQ-04',
    name: 'CME gap classification (halts, weekends, holidays, early closes vs real gaps)',
    description: 'Separates expected CME schedule breaks from unexpected active-session gaps.',
    passed: ok,
    expectedSummary: 'halt/weekend/holiday/early_close classified; active RTH gap flagged unexpected',
    actualSummary: `halt=${dailyHalt.classification} wknd=${weekend.classification} gf=${goodFriday.classification} ec=${earlyClose.classification} rth=${rthGap.classification} maint=${report.cmeMaintenanceGapsCount}`,
  });
}

function testProvenancePersistedToBacktest(): GoldenTestResult {
  const bars: Bar[] = [
    mkBar('2026-09-14T13:30:00Z', 5800, 5801, 5799, 5800, 100),
    mkBar('2026-09-14T13:31:00Z', 5800, 5802, 5800, 5801, 100),
    mkBar('2026-09-14T13:32:00Z', 5801, 5803, 5800, 5802, 100),
  ];

  const inst: Instrument = {
    id: 'inst-mes-prov',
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

  const dataset: DatasetManifest = {
    id: 'ds-prov-test',
    name: 'MES.v.0 Provenance Test',
    instrumentId: inst.id,
    symbol: 'MES',
    sourceType: 'imported',
    sourceLabel: 'Databento GLBX.MDP3 fixture',
    provider: 'databento',
    datasetCode: 'GLBX.MDP3',
    contractSymbol: 'MES.v.0',
    rollRule: 'Unadjusted Continuous · Volume Roll (.v.0)',
    rollEvents: [{ dateUtc: '2026-09-14T13:31:00Z', fromContract: 'MESU26', toContract: 'MESZ26', rule: 'volume' }],
    downloadedAtUtc: '2026-12-24T01:00:00.000Z',
    fileHash: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
    timeframe: '1m',
    timezone: 'UTC',
    dateStartUtc: bars[0].timestampUtc,
    dateEndUtc: bars[2].timestampUtc,
    rowCount: 3,
    version: 1,
    fingerprint: 'fp-1234',
    importedAtUtc: '2026-12-24T01:00:00.000Z',
    isContinuous: true,
    rollMethodology: 'Volume Roll',
    transformLog: [],
    qualityReport: validateBarsQuality(bars, '1m', false).report,
    status: 'validated',
  };

  const version: StrategyVersion = {
    id: 'ver-prov-1',
    strategyId: 'strat-prov',
    version: '1.0.0',
    interfaceVersion: '1.0',
    warmupBars: 0,
    codeHash: 'code-hash',
    parametersSchema: [],
    defaultParams: {},
    assumptions: 'Provenance test',
    changelog: 'init',
    createdAtUtc: bars[0].timestampUtc,
    code: 'return null;',
  };

  const strategy: Strategy = {
    id: 'strat-prov',
    name: 'Provenance Check',
    category: 'custom',
    description: 'Verifies provenance copy to run summary',
    author: 'IRIDIUM663 Test',
    instruments: [inst.id],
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
    instrumentId: inst.id,
    startDateUtc: bars[0].timestampUtc,
    endDateUtc: bars[2].timestampUtc,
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
  };

  const { summary } = runBacktest({ strategy, version, dataset, bars, instrument: inst, config });
  const ok =
    summary.provider === 'databento' &&
    summary.datasetCode === 'GLBX.MDP3' &&
    summary.contractSymbol === 'MES.v.0' &&
    summary.rollRule === dataset.rollRule &&
    summary.rollEventsCount === 1 &&
    summary.downloadedAtUtc === dataset.downloadedAtUtc &&
    summary.fileHash === dataset.fileHash;

  return makeResult({
    id: 'GT-DQ-05',
    name: 'Dataset provenance persisted onto every BacktestRunSummary',
    description: 'Verifies provider, datasetCode, contractSymbol, rollRule, rollEventsCount, downloadedAtUtc, and fileHash are saved with backtest runs.',
    passed: ok,
    expectedSummary: 'All 7 provenance fields match source DatasetManifest verbatim',
    actualSummary: `prov=${summary.provider} ds=${summary.datasetCode} sym=${summary.contractSymbol} rolls=${summary.rollEventsCount} hash=${summary.fileHash?.slice(0, 8)}`,
  });
}

export function runDataQualityGoldenTests(): GoldenTestResult[] {
  return [
    testExactNewYorkAndChicagoDst(),
    testCmeTradeDatesAndHolidays(),
    testFlagOnlyQualityAndQuietMinutes(),
    testCmeGapClassifications(),
    testProvenancePersistedToBacktest(),
  ];
}
