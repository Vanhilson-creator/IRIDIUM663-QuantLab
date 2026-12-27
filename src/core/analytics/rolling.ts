import { mean, sampleStd } from './stats';
import type {
  AnalyticsTradeInput,
  RollingReturnSharpePoint,
  RollingTradeMetricPoint,
} from './types';

/**
 * Rolling trade-level metrics over a configurable trailing window W.
 * Emits one point per trade once at least W trades exist (indices W-1 .. N-1).
 *
 * Formulas on slice trades[i - W + 1 .. i]:
 *   expectancyUsd = (1 / W) * sum(netPnl)
 *   expectancyR   = mean(finite rMultiple in slice)
 *   winRate       = count(netPnl > 0) / W
 *   tradeSharpe   = mean(netPnl) / sampleStd(netPnl)  (per-trade, non-annualized; null if std == 0)
 */
export function computeRollingTradeMetrics(
  trades: readonly AnalyticsTradeInput[],
  window: number
): RollingTradeMetricPoint[] {
  const w = Math.floor(window);
  if (w < 2 || trades.length < w) return [];

  const out: RollingTradeMetricPoint[] = [];
  for (let i = w - 1; i < trades.length; i++) {
    const slice = trades.slice(i - w + 1, i + 1);
    const pnls = slice.map((t) => t.netPnl);
    const rs = slice
      .map((t) => t.rMultiple)
      .filter((r): r is number => r !== null && Number.isFinite(r));
    const wins = pnls.reduce((acc, p) => acc + (p > 0 ? 1 : 0), 0);
    const mPnl = mean(pnls)!;
    const sPnl = sampleStd(pnls);

    out.push({
      index: i,
      tradeId: trades[i].id,
      timestampUtc: trades[i].exitTimeUtc,
      window: w,
      expectancyUsd: mPnl,
      expectancyR: mean(rs),
      winRate: wins / w,
      tradeSharpe: sPnl !== null && sPnl > 0 ? mPnl / sPnl : null,
    });
  }
  return out;
}

/**
 * Rolling periodic-return volatility and annualized Sharpe ratio over a trailing window W.
 *
 * Formulas on slice r[i - W + 1 .. i]:
 *   meanReturn = (1 / W) * sum(r)
 *   volatility = sampleStd(r) * sqrt(periodsPerYear)   (null if periodsPerYear is null)
 *   sharpe     = ((meanReturn - rf) / sampleStd(r)) * sqrt(periodsPerYear)
 */
export function computeRollingReturnSharpe(
  periodReturns: readonly number[],
  labels: readonly string[],
  window: number,
  periodsPerYear: number | null,
  riskFreePerPeriod = 0
): RollingReturnSharpePoint[] {
  const w = Math.floor(window);
  if (w < 2 || periodReturns.length < w) return [];
  const annFactor =
    periodsPerYear !== null && Number.isFinite(periodsPerYear) && periodsPerYear > 0
      ? Math.sqrt(periodsPerYear)
      : null;

  const out: RollingReturnSharpePoint[] = [];
  for (let i = w - 1; i < periodReturns.length; i++) {
    const slice = periodReturns.slice(i - w + 1, i + 1);
    const m = mean(slice)!;
    const s = sampleStd(slice);
    out.push({
      index: i,
      label: labels[i] ?? String(i),
      window: w,
      meanReturn: m,
      volatility: s !== null && annFactor !== null ? s * annFactor : null,
      sharpe:
        s !== null && s > 0 && annFactor !== null ? ((m - riskFreePerPeriod) / s) * annFactor : null,
    });
  }
  return out;
}
