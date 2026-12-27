import {
  downsideDeviation,
  mean,
  sampleStd,
} from './stats';
import type {
  AnalyticsEquityInput,
  AnalyticsTradeInput,
  TradeFrequencyResult,
} from './types';

/**
 * Compound Annual Growth Rate (CAGR).
 * Formula: CAGR = ((accountSize + netProfit) / accountSize)^(1 / years) - 1
 * Returns decimal (e.g. 0.12 = 12%). Requires explicit accountSize > 0 (NO default),
 * years > 0, and endingEquity > 0.
 */
export function computeCagr(
  netProfit: number,
  accountSize: number | null | undefined,
  years: number
): number | null {
  if (
    accountSize === undefined ||
    accountSize === null ||
    !Number.isFinite(accountSize) ||
    accountSize <= 0
  ) {
    return null;
  }
  if (!Number.isFinite(years) || years <= 0) return null;
  const endingEquity = accountSize + netProfit;
  if (endingEquity <= 0) return null;
  return Math.pow(endingEquity / accountSize, 1 / years) - 1;
}

/**
 * Annualized volatility of periodic simple returns.
 * Formula: AnnVol = sampleStd(r) * sqrt(periodsPerYear)
 */
export function computeAnnualizedVolatility(
  periodReturns: readonly number[],
  periodsPerYear: number | null
): number | null {
  if (periodsPerYear === null || !Number.isFinite(periodsPerYear) || periodsPerYear <= 0) {
    return null;
  }
  const s = sampleStd(periodReturns);
  return s === null ? null : s * Math.sqrt(periodsPerYear);
}

/**
 * Annualized Sharpe Ratio.
 * Formula: Sharpe = ((mean(r) - rf) / sampleStd(r)) * sqrt(periodsPerYear)
 * where rf is risk-free return per period (default 0).
 */
export function computeSharpe(
  periodReturns: readonly number[],
  periodsPerYear: number | null,
  riskFreePerPeriod = 0
): number | null {
  if (periodsPerYear === null || !Number.isFinite(periodsPerYear) || periodsPerYear <= 0) {
    return null;
  }
  const m = mean(periodReturns);
  const s = sampleStd(periodReturns);
  if (m === null || s === null || s <= 0) return null;
  return ((m - riskFreePerPeriod) / s) * Math.sqrt(periodsPerYear);
}

/**
 * Annualized Sortino Ratio using target downside deviation (target default = 0).
 * Formula:
 *   DD = sqrt( (1 / N) * sum_{i=1..N}( min(0, r_i - target)^2 ) )
 *   Sortino = ((mean(r) - target) / DD) * sqrt(periodsPerYear)
 */
export function computeSortino(
  periodReturns: readonly number[],
  periodsPerYear: number | null,
  target = 0
): number | null {
  if (periodsPerYear === null || !Number.isFinite(periodsPerYear) || periodsPerYear <= 0) {
    return null;
  }
  const m = mean(periodReturns);
  const dd = downsideDeviation(periodReturns, target);
  if (m === null || dd === null || dd <= 0) return null;
  return ((m - target) / dd) * Math.sqrt(periodsPerYear);
}

/**
 * Calmar Ratio.
 * Formula: Calmar = CAGR / maxDrawdownFraction
 * where both CAGR and maxDrawdownFraction are decimals (e.g. 0.12 / 0.06 = 2.0).
 */
export function computeCalmar(
  cagr: number | null,
  maxDrawdownPct: number | null
): number | null {
  if (cagr === null || maxDrawdownPct === null || maxDrawdownPct <= 0) return null;
  return cagr / (maxDrawdownPct / 100);
}

/**
 * Recovery Factor.
 * Formula: RecoveryFactor = netProfit / maxDrawdownAbs
 */
export function computeRecoveryFactor(
  netProfit: number,
  maxDrawdownAbs: number | null
): number | null {
  if (maxDrawdownAbs === null || maxDrawdownAbs <= 0) return null;
  return netProfit / maxDrawdownAbs;
}

/**
 * Market exposure (time in market as fraction 0 to 1).
 * Formula: Exposure = count(positionQty != 0) / totalSnapshots
 */
export function computeExposure(
  equityCurve: readonly AnalyticsEquityInput[]
): number | null {
  if (equityCurve.length === 0) return null;
  let inMarket = 0;
  for (let i = 0; i < equityCurve.length; i++) {
    if (equityCurve[i].positionQty !== 0) inMarket += 1;
  }
  return inMarket / equityCurve.length;
}

/**
 * Trade frequency over observed calendar span.
 * Formula: perDay = N / spanDays; perWeek = perDay * 7;
 *          perMonth = perDay * 30.4375; perYear = perDay * 365.25
 */
export function computeTradeFrequency(
  tradeCount: number,
  spanDays: number
): TradeFrequencyResult {
  if (tradeCount === 0 || !Number.isFinite(spanDays) || spanDays <= 0) {
    return {
      spanDays: Math.max(0, spanDays),
      perDay: null,
      perWeek: null,
      perMonth: null,
      perYear: null,
    };
  }
  const perDay = tradeCount / spanDays;
  return {
    spanDays,
    perDay,
    perWeek: perDay * 7,
    perMonth: perDay * 30.4375,
    perYear: perDay * 365.25,
  };
}

/**
 * Computes observed calendar span in days across equity curve or trades.
 */
export function getObservedSpanDays(
  trades: readonly AnalyticsTradeInput[],
  equityCurve: readonly AnalyticsEquityInput[]
): number {
  const stamps: number[] = [];
  if (equityCurve.length >= 2) {
    stamps.push(
      Date.parse(equityCurve[0].timestampUtc),
      Date.parse(equityCurve[equityCurve.length - 1].timestampUtc)
    );
  } else if (trades.length >= 1) {
    stamps.push(
      Date.parse(trades[0].entryTimeUtc),
      Date.parse(trades[trades.length - 1].exitTimeUtc)
    );
  }
  const valid = stamps.filter((v) => Number.isFinite(v));
  if (valid.length < 2) return 0;
  const spanMs = [...valid].reduce((a, b) => Math.max(a, b), -Infinity) - [...valid].reduce((a, b) => Math.min(a, b), Infinity);
  return spanMs > 0 ? spanMs / 86_400_000 : 0;
}
