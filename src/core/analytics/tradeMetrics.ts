import { computeDrawdownAnalysis } from './drawdown';
import {
  computeAnnualizedVolatility,
  computeCagr,
  computeCalmar,
  computeExposure,
  computeRecoveryFactor,
  computeSharpe,
  computeSortino,
  computeTradeFrequency,
  getObservedSpanDays,
} from './returnRatios';
import {
  equityToSimpleReturns,
  mean,
  percentileLinear,
  resolvePeriodsPerYear,
  sampleExcessKurtosis,
  sampleSkewness,
  sampleStd,
} from './stats';
import type {
  AnalyticsEquityInput,
  AnalyticsSettings,
  AnalyticsTradeInput,
  SideSplitMetrics,
  SqnResult,
  TradeReturnMetrics,
} from './types';

export {
  computeAnnualizedVolatility,
  computeCagr,
  computeCalmar,
  computeExposure,
  computeRecoveryFactor,
  computeSharpe,
  computeSortino,
  computeTradeFrequency,
};

/**
 * Net profit.
 * Formula: NetProfit = sum_{i=1..N}(netPnl_i)
 */
export function computeNetProfit(trades: readonly AnalyticsTradeInput[]): number {
  let sum = 0;
  for (let i = 0; i < trades.length; i++) sum += trades[i].netPnl;
  return sum;
}

/**
 * Profit Factor.
 * Formula: PF = sum(netPnl_i > 0) / |sum(netPnl_i < 0)|
 * Returns null if there are no losing trades (denominator = 0).
 */
export function computeProfitFactor(trades: readonly AnalyticsTradeInput[]): number | null {
  let grossWins = 0;
  let grossLossesAbs = 0;
  for (let i = 0; i < trades.length; i++) {
    const p = trades[i].netPnl;
    if (p > 0) grossWins += p;
    else if (p < 0) grossLossesAbs += Math.abs(p);
  }
  if (grossLossesAbs === 0) return null;
  return grossWins / grossLossesAbs;
}

/**
 * Expectancy in USD per trade.
 * Formula: E_usd = (1 / N) * sum_{i=1..N}(netPnl_i)
 * Mathematically identical to (winRate * avgWin) - (lossRate * |avgLoss|).
 */
export function computeExpectancyUsd(trades: readonly AnalyticsTradeInput[]): number | null {
  if (trades.length === 0) return null;
  return computeNetProfit(trades) / trades.length;
}

/**
 * Expectancy in R-multiples per trade (across trades with finite rMultiple).
 * Formula: E_R = (1 / M) * sum_{j=1..M}(rMultiple_j)
 */
export function computeExpectancyR(trades: readonly AnalyticsTradeInput[]): number | null {
  const rs = trades
    .map((t) => t.rMultiple)
    .filter((r): r is number => r !== null && Number.isFinite(r));
  return mean(rs);
}

/**
 * Win rate fraction (0 to 1).
 * Formula: WinRate = count(netPnl > 0) / totalTrades
 */
export function computeWinRate(trades: readonly AnalyticsTradeInput[]): number | null {
  if (trades.length === 0) return null;
  let wins = 0;
  for (let i = 0; i < trades.length; i++) {
    if (trades[i].netPnl > 0) wins += 1;
  }
  return wins / trades.length;
}

/**
 * Win/loss summary averages and extremes (losses reported as negative USD values).
 * Payoff ratio formula: Payoff = avgWin / |avgLoss|
 */
export function computeWinLossStats(trades: readonly AnalyticsTradeInput[]) {
  const wins: number[] = [];
  const losses: number[] = [];
  let breakevenTrades = 0;
  for (let i = 0; i < trades.length; i++) {
    const p = trades[i].netPnl;
    if (p > 0) wins.push(p);
    else if (p < 0) losses.push(p);
    else breakevenTrades += 1;
  }
  const avgWin = mean(wins);
  const avgLoss = mean(losses);
  const largestWin = wins.length > 0 ? [...wins].reduce((a, b) => Math.max(a, b), -Infinity) : null;
  const largestLoss = losses.length > 0 ? [...losses].reduce((a, b) => Math.min(a, b), Infinity) : null;
  const payoffRatio =
    avgWin !== null && avgLoss !== null && avgLoss < 0
      ? avgWin / Math.abs(avgLoss)
      : null;

  return {
    winningTrades: wins.length,
    losingTrades: losses.length,
    breakevenTrades,
    avgWin,
    avgLoss,
    largestWin,
    largestLoss,
    payoffRatio,
  };
}

/**
 * Maximum consecutive winning and losing streaks (breakevens reset both streaks).
 */
export function computeMaxStreaks(trades: readonly AnalyticsTradeInput[]): {
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
} {
  let maxW = 0;
  let maxL = 0;
  let curW = 0;
  let curL = 0;
  for (let i = 0; i < trades.length; i++) {
    const p = trades[i].netPnl;
    if (p > 0) {
      curW += 1;
      curL = 0;
      if (curW > maxW) maxW = curW;
    } else if (p < 0) {
      curL += 1;
      curW = 0;
      if (curL > maxL) maxL = curL;
    } else {
      curW = 0;
      curL = 0;
    }
  }
  return { maxConsecutiveWins: maxW, maxConsecutiveLosses: maxL };
}

/**
 * Van Tharp System Quality Number (SQN).
 * Formula:
 *   uncapped  = sqrt(N) * mean(R) / sampleStd(R)
 *   capped100 = sqrt(min(N, 100)) * mean(R) / sampleStd(R)
 * Requires at least 2 trades with finite rMultiple and sampleStd(R) > 0.
 */
export function computeSqn(trades: readonly AnalyticsTradeInput[]): SqnResult {
  const rs = trades
    .map((t) => t.rMultiple)
    .filter((r): r is number => r !== null && Number.isFinite(r));
  const n = rs.length;
  const cappedN = Math.min(n, 100);
  if (n < 2) {
    return { uncapped: null, capped100: null, nUsed: n, cappedN };
  }
  const m = mean(rs)!;
  const s = sampleStd(rs);
  if (s === null || s <= 0) {
    return { uncapped: null, capped100: null, nUsed: n, cappedN };
  }
  return {
    uncapped: (Math.sqrt(n) * m) / s,
    capped100: (Math.sqrt(cappedN) * m) / s,
    nUsed: n,
    cappedN,
  };
}

/**
 * Tail Ratio of trade P&L.
 * Formula: TailRatio = |Q(0.95)| / |Q(0.05)|
 * Uses linear-interpolated percentiles on netPnl. Requires N >= 2 and |Q(0.05)| > 0.
 */
export function computeTailRatio(trades: readonly AnalyticsTradeInput[]): number | null {
  if (trades.length < 2) return null;
  const pnls = trades.map((t) => t.netPnl);
  const p95 = percentileLinear(pnls, 0.95);
  const p5 = percentileLinear(pnls, 0.05);
  if (p95 === null || p5 === null || Math.abs(p5) === 0) return null;
  return Math.abs(p95) / Math.abs(p5);
}

/**
 * Computes isolated performance summary for long or short trades.
 */
export function computeSideSplit(
  trades: readonly AnalyticsTradeInput[],
  side: 'long' | 'short'
): SideSplitMetrics {
  const subset = trades.filter((t) => t.side === side);
  const wl = computeWinLossStats(subset);
  return {
    side,
    tradeCount: subset.length,
    winningTrades: wl.winningTrades,
    losingTrades: wl.losingTrades,
    breakevenTrades: wl.breakevenTrades,
    netProfit: computeNetProfit(subset),
    winRate: computeWinRate(subset),
    profitFactor: computeProfitFactor(subset),
    expectancyUsd: computeExpectancyUsd(subset),
    expectancyR: computeExpectancyR(subset),
    avgWin: wl.avgWin,
    avgLoss: wl.avgLoss,
    payoffRatio: wl.payoffRatio,
    largestWin: wl.largestWin,
    largestLoss: wl.largestLoss,
  };
}

/**
 * Master aggregator for Phase 3 trade and return metrics.
 * No silent defaults for accountSize (required for CAGR) or CFD periodsPerYear.
 */
export function computeTradeReturnMetrics(
  trades: readonly AnalyticsTradeInput[],
  equityCurve: readonly AnalyticsEquityInput[],
  settings: AnalyticsSettings = {},
  periodReturnsOverride?: readonly number[]
): TradeReturnMetrics {
  const insufficientReasons: Record<string, string> = {};
  const periodsPerYearUsed = resolvePeriodsPerYear(settings.assetClass, settings.periodsPerYear);
  if (periodsPerYearUsed === null) {
    insufficientReasons.periodsPerYear =
      'Set periodsPerYear explicitly for CFD annualization (no silent default).';
  }

  const netProfit = computeNetProfit(trades);
  const spanDays = getObservedSpanDays(trades, equityCurve);
  const years = spanDays > 0 ? spanDays / 365.25 : 0;

  const cagr = computeCagr(netProfit, settings.accountSize, years);
  if (cagr === null) {
    if (!settings.accountSize || settings.accountSize <= 0) {
      insufficientReasons.cagr = 'Account size setting is required to compute CAGR (no default).';
    } else if (years <= 0) {
      insufficientReasons.cagr = 'Requires a positive calendar span between first and last timestamp.';
    } else {
      insufficientReasons.cagr = 'Ending equity must be > 0 for CAGR.';
    }
  }

  const periodReturns =
    periodReturnsOverride ?? equityToSimpleReturns(equityCurve.map((e) => e.equity));
  const dd = computeDrawdownAnalysis(equityCurve);
  const wl = computeWinLossStats(trades);
  const streaks = computeMaxStreaks(trades);
  const sqn = computeSqn(trades);
  const tailRatio = computeTailRatio(trades);
  const pnls = trades.map((t) => t.netPnl);

  if (trades.length < 3) {
    insufficientReasons.skewness = `INSUFFICIENT DATA (n=${trades.length}): requires >= 3 trades.`;
  }
  if (trades.length < 4) {
    insufficientReasons.excessKurtosis = `INSUFFICIENT DATA (n=${trades.length}): requires >= 4 trades.`;
  }
  if (sqn.uncapped === null) {
    insufficientReasons.sqn = 'Requires >= 2 trades with finite R-multiples and non-zero std(R).';
  }
  if (tailRatio === null) {
    insufficientReasons.tailRatio = 'Requires >= 2 trades and non-zero 5th percentile trade P&L.';
  }
  if (periodReturns.length < 2) {
    const msg = `INSUFFICIENT DATA (n=${periodReturns.length}): requires >= 2 periodic returns.`;
    insufficientReasons.sharpe = msg;
    insufficientReasons.annualizedVolatility = msg;
  }

  return {
    tradeCount: trades.length,
    winningTrades: wl.winningTrades,
    losingTrades: wl.losingTrades,
    breakevenTrades: wl.breakevenTrades,
    netProfit,
    cagr,
    annualizedVolatility: computeAnnualizedVolatility(periodReturns, periodsPerYearUsed),
    sharpe: computeSharpe(periodReturns, periodsPerYearUsed, settings.riskFreeRatePerPeriod ?? 0),
    sortino: computeSortino(periodReturns, periodsPerYearUsed, settings.sortinoTargetPerPeriod ?? 0),
    calmar: computeCalmar(cagr, dd.maxDrawdown?.depthPct ?? null),
    profitFactor: computeProfitFactor(trades),
    expectancyUsd: computeExpectancyUsd(trades),
    expectancyR: computeExpectancyR(trades),
    payoffRatio: wl.payoffRatio,
    winRate: computeWinRate(trades),
    avgWin: wl.avgWin,
    avgLoss: wl.avgLoss,
    largestWin: wl.largestWin,
    largestLoss: wl.largestLoss,
    maxConsecutiveWins: streaks.maxConsecutiveWins,
    maxConsecutiveLosses: streaks.maxConsecutiveLosses,
    exposure: computeExposure(equityCurve),
    tradeFrequency: computeTradeFrequency(trades.length, spanDays),
    recoveryFactor: computeRecoveryFactor(netProfit, dd.maxDrawdown?.depthAbs ?? null),
    ulcerIndex: dd.ulcerIndex,
    sqn,
    tailRatio,
    skewness: sampleSkewness(pnls),
    excessKurtosis: sampleExcessKurtosis(pnls),
    periodsPerYearUsed,
    longSplit: computeSideSplit(trades, 'long'),
    shortSplit: computeSideSplit(trades, 'short'),
    insufficientReasons,
  };
}
