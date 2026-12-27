import {
  computeAnnualizedVolatility,
  computeCagr,
  computeCalmar,
  computeDrawdownAnalysis,
  computeExpectancyR,
  computeExpectancyUsd,
  computeExposure,
  computeMaxStreaks,
  computeNetProfit,
  computeProfitFactor,
  computeRecoveryFactor,
  computeRollingTradeMetrics,
  computeSharpe,
  computeSideSplit,
  computeSortino,
  computeSqn,
  computeTailRatio,
  computeTimeBreakdowns,
  computeTradeFrequency,
  computeTradeQuality,
  computeTradeReturnMetrics,
  computeUlcerIndex,
  computeWinLossStats,
  computeWinRate,
  downsideDeviation,
  resolvePeriodsPerYear,
  sampleExcessKurtosis,
  sampleSkewness,
} from './index';
import type { AnalyticsEquityInput, AnalyticsTradeInput } from './types';

export interface AnalyticsGoldenTestResult {
  id: string;
  name: string;
  passed: boolean;
  detail: string;
}

function approxEq(actual: number | null | undefined, expected: number, tol = 1e-6): boolean {
  if (actual === null || actual === undefined || !Number.isFinite(actual)) return false;
  return Math.abs(actual - expected) <= tol;
}

/**
 * Hand-calculated 10-trade fixture spanning 2 years (2024-2025), 2 quarters,
 * distinct weekdays and UTC hours.
 * netPnls: [200, 100, 150, -100, -50, 0, -100, 300, 250, -50]
 *   sum = 700, wins(5) = 1000 (avg 200, max 300), losses(4) = -300 (avg -75, min -100), be(1) = 0
 *   sorted = [-100, -100, -50, -50, 0, 100, 150, 200, 250, 300]
 *   longs  = first 5 (sum 300, winRate 0.6, PF 3.0)
 *   shorts = last 5  (sum 400, winRate 0.4, PF 11/3)
 *   R = netPnl / 100 -> [2, 1, 1.5, -1, -0.5, 0, -1, 3, 2.5, -0.5]
 */
const TRADES_10: AnalyticsTradeInput[] = [
  { id: 'T1',  side: 'long',  entryTimeUtc: '2024-01-08T14:00:00Z', exitTimeUtc: '2024-01-08T15:00:00Z', netPnl:  200, rMultiple:  2.0, maeCurrency:  40, mfeCurrency: 250, maePoints: 4, mfePoints: 25, holdingMinutes:  60, holdingBars: 4 },
  { id: 'T2',  side: 'long',  entryTimeUtc: '2024-01-09T14:30:00Z', exitTimeUtc: '2024-01-09T16:30:00Z', netPnl:  100, rMultiple:  1.0, maeCurrency:  20, mfeCurrency: 200, maePoints: 2, mfePoints: 20, holdingMinutes: 120, holdingBars: 8 },
  { id: 'T3',  side: 'long',  entryTimeUtc: '2024-02-07T15:00:00Z', exitTimeUtc: '2024-02-07T15:30:00Z', netPnl:  150, rMultiple:  1.5, maeCurrency:  30, mfeCurrency: 150, maePoints: 3, mfePoints: 15, holdingMinutes:  30, holdingBars: 2 },
  { id: 'T4',  side: 'long',  entryTimeUtc: '2024-02-08T15:00:00Z', exitTimeUtc: '2024-02-08T16:00:00Z', netPnl: -100, rMultiple: -1.0, maeCurrency: 120, mfeCurrency:  20, maePoints: 12, mfePoints: 2, holdingMinutes:  60, holdingBars: 4 },
  { id: 'T5',  side: 'long',  entryTimeUtc: '2024-04-05T16:00:00Z', exitTimeUtc: '2024-04-05T17:30:00Z', netPnl:  -50, rMultiple: -0.5, maeCurrency:  80, mfeCurrency:  40, maePoints: 8, mfePoints: 4, holdingMinutes:  90, holdingBars: 6 },
  { id: 'T6',  side: 'short', entryTimeUtc: '2025-01-06T14:00:00Z', exitTimeUtc: '2025-01-06T15:00:00Z', netPnl:    0, rMultiple:  0.0, maeCurrency:  50, mfeCurrency:  50, maePoints: 5, mfePoints: 5, holdingMinutes:  60, holdingBars: 4 },
  { id: 'T7',  side: 'short', entryTimeUtc: '2025-01-06T16:00:00Z', exitTimeUtc: '2025-01-06T16:30:00Z', netPnl: -100, rMultiple: -1.0, maeCurrency: 110, mfeCurrency:  10, maePoints: 11, mfePoints: 1, holdingMinutes:  30, holdingBars: 2 },
  { id: 'T8',  side: 'short', entryTimeUtc: '2025-01-07T14:00:00Z', exitTimeUtc: '2025-01-07T17:00:00Z', netPnl:  300, rMultiple:  3.0, maeCurrency:  30, mfeCurrency: 300, maePoints: 3, mfePoints: 30, holdingMinutes: 180, holdingBars: 12 },
  { id: 'T9',  side: 'short', entryTimeUtc: '2025-02-05T15:00:00Z', exitTimeUtc: '2025-02-05T16:00:00Z', netPnl:  250, rMultiple:  2.5, maeCurrency:  20, mfeCurrency: 250, maePoints: 2, mfePoints: 25, holdingMinutes:  60, holdingBars: 4 },
  { id: 'T10', side: 'short', entryTimeUtc: '2025-02-06T16:00:00Z', exitTimeUtc: '2025-02-06T18:00:00Z', netPnl:  -50, rMultiple: -0.5, maeCurrency:  60, mfeCurrency:  30, maePoints: 6, mfePoints: 3, holdingMinutes: 120, holdingBars: 8 },
];

const EQ_7: AnalyticsEquityInput[] = [
  { timestampUtc: '2025-01-01T00:00:00Z', equity: 1000, positionQty: 0 },
  { timestampUtc: '2025-01-02T00:00:00Z', equity: 1200, positionQty: 1 },
  { timestampUtc: '2025-01-03T00:00:00Z', equity:  960, positionQty: 1 },
  { timestampUtc: '2025-01-04T00:00:00Z', equity: 1200, positionQty: 0 },
  { timestampUtc: '2025-01-05T00:00:00Z', equity: 1500, positionQty: 1 },
  { timestampUtc: '2025-01-06T00:00:00Z', equity: 1200, positionQty: 1 },
  { timestampUtc: '2025-01-07T00:00:00Z', equity: 1350, positionQty: 0 },
];

export function runAnalyticsGoldenTests(): AnalyticsGoldenTestResult[] {
  const results: AnalyticsGoldenTestResult[] = [];
  const check = (id: string, name: string, ok: boolean, detail: string) => {
    results.push({ id, name, passed: ok, detail });
  };

  // GT-AN-01: Core trade metrics on 10-trade fixture
  const wl = computeWinLossStats(TRADES_10);
  const streaks = computeMaxStreaks(TRADES_10);
  check(
    'GT-AN-01',
    'Net profit, win rate, expectancy, PF, payoff, extremes & streaks (n=10)',
    computeNetProfit(TRADES_10) === 700 &&
      approxEq(computeWinRate(TRADES_10), 0.5) &&
      approxEq(computeExpectancyUsd(TRADES_10), 70) &&
      approxEq(computeExpectancyR(TRADES_10), 0.7) &&
      approxEq(computeProfitFactor(TRADES_10), 10 / 3) &&
      approxEq(wl.payoffRatio, 8 / 3) &&
      wl.avgWin === 200 &&
      wl.avgLoss === -75 &&
      wl.largestWin === 300 &&
      wl.largestLoss === -100 &&
      wl.breakevenTrades === 1 &&
      streaks.maxConsecutiveWins === 3 &&
      streaks.maxConsecutiveLosses === 2,
    `net=${computeNetProfit(TRADES_10)} pf=${computeProfitFactor(TRADES_10)?.toFixed(4)} exp=${computeExpectancyUsd(TRADES_10)} streaks=${streaks.maxConsecutiveWins}W/${streaks.maxConsecutiveLosses}L`
  );

  // GT-AN-02: CAGR requires accountSize (no default); Calmar = CAGR / maxDD fraction
  const cagrNoAcct = computeCagr(2100, null, 2);
  const cagrExact = computeCagr(2100, 10000, 2); // (12100/10000)^0.5 - 1 = 0.10
  const calmarExact = computeCalmar(cagrExact, 20); // 0.10 / 0.20 = 0.50
  check(
    'GT-AN-02',
    'CAGR (no default when accountSize missing) & Calmar',
    cagrNoAcct === null && approxEq(cagrExact, 0.1) && approxEq(calmarExact, 0.5),
    `cagrNoAcct=${cagrNoAcct} cagr=${cagrExact?.toFixed(6)} calmar=${calmarExact?.toFixed(6)}`
  );

  // GT-AN-03: Volatility, Sharpe, Sortino (target=0), and CFD periodsPerYear guard
  const ret4 = [0.1, -0.1, 0.05, 0.15];
  // mean = 0.05; sum(d^2) = 0.035; sampleStd = sqrt(0.035/3) = 0.1080123450
  // annVol(4) = 0.2160246899; Sharpe(4) = (0.05/0.1080123450)*2 = 0.9258200998
  // DD(0) = sqrt(0.01/4) = 0.05; Sortino(4) = (0.05/0.05)*2 = 2.0
  check(
    'GT-AN-03',
    'Ann. volatility, Sharpe, Sortino & CFD periodsPerYear guard',
    approxEq(computeAnnualizedVolatility(ret4, 4), 2 * Math.sqrt(0.035 / 3)) &&
      approxEq(computeSharpe(ret4, 4, 0), (0.05 / Math.sqrt(0.035 / 3)) * 2) &&
      approxEq(downsideDeviation(ret4, 0), 0.05) &&
      approxEq(computeSortino(ret4, 4, 0), 2.0) &&
      resolvePeriodsPerYear('futures', undefined) === 252 &&
      resolvePeriodsPerYear('cfd', undefined) === null &&
      resolvePeriodsPerYear('cfd', 260) === 260,
    `vol=${computeAnnualizedVolatility(ret4, 4)?.toFixed(6)} sharpe=${computeSharpe(ret4, 4)?.toFixed(6)} sortino=${computeSortino(ret4, 4)?.toFixed(6)}`
  );

  // GT-AN-04: SQN uncapped vs N capped at 100
  const sqn10 = computeSqn(TRADES_10);
  // Hand calc: mean=0.7, sampleStd=sqrt(20.1/9), SQN = 0.7 * sqrt(90/20.1) = 1.4812291521
  const trades144: AnalyticsTradeInput[] = Array.from({ length: 144 }, (_, i) => ({
    ...TRADES_10[0],
    id: `S${i}`,
    rMultiple: i % 2 === 0 ? 2 : 0,
  }));
  const sqn144 = computeSqn(trades144);
  check(
    'GT-AN-04',
    'SQN uncapped and capped at N=100',
    approxEq(sqn10.uncapped, 0.7 * Math.sqrt(90 / 20.1)) &&
      approxEq(sqn10.capped100, sqn10.uncapped!) &&
      approxEq(sqn144.uncapped, Math.sqrt(143)) &&
      approxEq(sqn144.capped100, (10 / 12) * Math.sqrt(143)) &&
      sqn144.cappedN === 100,
    `sqn10=${sqn10.uncapped?.toFixed(6)} sqn144=${sqn144.uncapped?.toFixed(4)} capped=${sqn144.capped100?.toFixed(4)}`
  );

  // GT-AN-05: Tail ratio, adjusted sample skewness G1, excess kurtosis G2
  // Tail ratio on TRADES_10: Q(0.95)=277.5, Q(0.05)=-100 -> 2.775
  // G1 on [1,2,3,10]: 7.2 * sqrt(3/50) = 1.7636326148
  // G2 on [1,2,3,10]: (10/3)*5.0184 - 13.5 = 3.228 EXACT
  const x4 = [1, 2, 3, 10];
  check(
    'GT-AN-05',
    'Tail ratio, sample skewness (G1) & excess kurtosis (G2)',
    approxEq(computeTailRatio(TRADES_10), 2.775) &&
      approxEq(sampleSkewness(x4), 7.2 * Math.sqrt(3 / 50)) &&
      approxEq(sampleExcessKurtosis(x4), 3.228) &&
      sampleSkewness([1, 2]) === null &&
      sampleExcessKurtosis([1, 2, 3]) === null,
    `tail=${computeTailRatio(TRADES_10)} g1=${sampleSkewness(x4)?.toFixed(6)} g2=${sampleExcessKurtosis(x4)?.toFixed(6)}`
  );

  // GT-AN-06: Long vs Short split
  const longS = computeSideSplit(TRADES_10, 'long');
  const shortS = computeSideSplit(TRADES_10, 'short');
  check(
    'GT-AN-06',
    'Long vs short split metrics',
    longS.tradeCount === 5 &&
      longS.netProfit === 300 &&
      approxEq(longS.winRate, 0.6) &&
      approxEq(longS.profitFactor, 3.0) &&
      shortS.tradeCount === 5 &&
      shortS.netProfit === 400 &&
      approxEq(shortS.winRate, 0.4) &&
      approxEq(shortS.profitFactor, 11 / 3),
    `long=${longS.netProfit}(PF=${longS.profitFactor}) short=${shortS.netProfit}(PF=${shortS.profitFactor?.toFixed(4)})`
  );

  // GT-AN-07: Drawdown analysis, top-5, time under water, Ulcer index, exposure, recovery factor
  const dd = computeDrawdownAnalysis(EQ_7);
  const exp = computeExposure(EQ_7);
  const rf = computeRecoveryFactor(600, dd.maxDrawdown?.depthAbs ?? null);
  const freq = computeTradeFrequency(10, 20); // 0.5/day, 3.5/week
  check(
    'GT-AN-07',
    'Drawdown episodes, TUW, Ulcer index, exposure, recovery factor & frequency',
    dd.maxDrawdown?.depthAbs === 300 &&
      approxEq(dd.maxDrawdown.depthPct, 20) &&
      dd.maxDrawdown.recovered === false &&
      dd.maxDrawdown.durationBars === 2 &&
      dd.top5Drawdowns.length === 2 &&
      dd.top5Drawdowns[1].depthAbs === 240 &&
      dd.top5Drawdowns[1].recovered === true &&
      dd.timeUnderWaterBars === 3 &&
      approxEq(dd.timeUnderWaterPct, (3 / 7) * 100) &&
      approxEq(computeUlcerIndex([0, 0, 20, 0, 0, 20, 10]), 30 / Math.sqrt(7)) &&
      approxEq(exp, 4 / 7) &&
      approxEq(rf, 2.0) &&
      approxEq(freq.perDay, 0.5) &&
      approxEq(freq.perWeek, 3.5),
    `maxDD=${dd.maxDrawdown?.depthAbs}(${dd.maxDrawdown?.depthPct}%) UI=${dd.ulcerIndex?.toFixed(4)} TUW=${dd.timeUnderWaterBars}/7`
  );

  // GT-AN-08: Trade quality (MAE/MFE & duration distributions)
  const tq = computeTradeQuality(TRADES_10, 5);
  // maeCurrency: [40,20,30,120,80,50,110,30,20,60] -> sum=560, mean=56, max=120
  // mfeCurrency: [250,200,150,20,40,50,10,300,250,30] -> sum=1300, mean=130, max=300
  // holdingMin:  [60,120,30,60,90,60,30,180,60,120] -> sum=810, mean=81, min=30, max=180
  // T1 captureRatio: 200/250 = 0.8
  check(
    'GT-AN-08',
    'MAE/MFE stats, capture ratio & holding duration distribution',
    approxEq(tq.maeCurrencyStats.mean, 56) &&
      tq.maeCurrencyStats.max === 120 &&
      approxEq(tq.mfeCurrencyStats.mean, 130) &&
      tq.mfeCurrencyStats.max === 300 &&
      approxEq(tq.durationMinutesStats.mean, 81) &&
      tq.durationMinutesStats.min === 30 &&
      tq.durationMinutesStats.max === 180 &&
      approxEq(tq.points[0].captureRatio, 0.8) &&
      tq.maeHistogram.reduce((a, b) => a + b.count, 0) === 10 &&
      tq.durationHistogram.reduce((a, b) => a + b.count, 0) === 10,
    `maeMean=${tq.maeCurrencyStats.mean} mfeMean=${tq.mfeCurrencyStats.mean} durMean=${tq.durationMinutesStats.mean}`
  );

  // GT-AN-09: Time breakdowns (year, quarter, month, weekday, hour, best/worst)
  const tb = computeTimeBreakdowns(TRADES_10, 'UTC', 10000);
  // Years: 2024 net=300 (T1..T5), 2025 net=400 (T6..T10)
  // Best month: 2024-01 net=300 (T1+T2=300); Worst month: 2024-04 net=-50 (T5)
  // Best day: 2025-01-07 net=300 (T8); Worst day: 2024-02-08 (-100) and 2025-01-06 (-100)
  check(
    'GT-AN-09',
    'Monthly, quarterly, yearly, weekday, hour & best/worst period breakdowns',
    tb.byYear.length === 2 &&
      tb.byYear[0].netPnl === 300 &&
      tb.byYear[1].netPnl === 400 &&
      tb.byQuarter.length === 3 &&
      tb.monthlyReturns.length === 5 &&
      approxEq(tb.monthlyReturns[0].returnPct, 3.0) &&
      tb.bestWorst.bestMonth?.netPnl === 300 &&
      tb.bestWorst.worstMonth?.key === '2024-04' &&
      tb.bestWorst.worstMonth?.netPnl === -50 &&
      tb.bestWorst.bestDay?.key === '2025-01-07' &&
      tb.bestWorst.worstDay?.netPnl === -100 &&
      tb.byDayOfWeek.every((b) => b.lowSample === true),
    `years=${tb.byYear.map((y) => `${y.key}:${y.netPnl}`).join(',')} bestMo=${tb.bestWorst.bestMonth?.key}(${tb.bestWorst.bestMonth?.netPnl}) worstMo=${tb.bestWorst.worstMonth?.key}(${tb.bestWorst.worstMonth?.netPnl})`
  );

  // GT-AN-10: Rolling trade metrics (window=3) + aggregator missing-data guard
  const roll = computeRollingTradeMetrics(TRADES_10, 3);
  const agg = computeTradeReturnMetrics(TRADES_10, EQ_7, { assetClass: 'cfd' });
  check(
    'GT-AN-10',
    'Rolling expectancy/winRate/Sharpe (W=3) & CFD aggregator missing-setting guards',
    roll.length === 8 &&
      approxEq(roll[0].expectancyUsd, 150) &&
      approxEq(roll[0].expectancyR, 1.5) &&
      approxEq(roll[0].winRate, 1.0) &&
      approxEq(roll[0].tradeSharpe, 3.0) &&
      approxEq(roll[1].expectancyUsd, 50) &&
      approxEq(roll[1].expectancyR, 0.5) &&
      approxEq(roll[1].winRate, 2 / 3) &&
      agg.cagr === null &&
      agg.sharpe === null &&
      agg.periodsPerYearUsed === null &&
      Boolean(agg.insufficientReasons.cagr) &&
      Boolean(agg.insufficientReasons.periodsPerYear),
    `rollLen=${roll.length} r0=(${roll[0]?.expectancyUsd},${roll[0]?.tradeSharpe}) aggCagr=${agg.cagr} aggSharpe=${agg.sharpe}`
  );

  return results;
}
