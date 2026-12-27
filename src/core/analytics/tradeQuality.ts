import { buildHistogram, mean, percentileLinear } from './stats';
import type {
  AnalyticsTradeInput,
  ExcursionStats,
  MaeMfePoint,
  TradeQualitySummary,
} from './types';

function summarizeExcursion(values: readonly number[]): ExcursionStats {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length === 0) {
    return { count: 0, mean: null, median: null, p95: null, max: null };
  }
  return {
    count: clean.length,
    mean: mean(clean),
    median: percentileLinear(clean, 0.5),
    p95: percentileLinear(clean, 0.95),
    max: [...clean].reduce((a, b) => Math.max(a, b), -Infinity),
  };
}

/**
 * Per-trade MAE/MFE quality analysis, excursion distributions, and holding duration distribution.
 *
 * Formulas:
 * - MAE (Maximum Adverse Excursion): worst unrealized move against the position during the trade (>= 0 magnitude).
 * - MFE (Maximum Favorable Excursion): best unrealized move in favor of the position during the trade (>= 0 magnitude).
 * - Capture Ratio (efficiency): mfeCurrency > 0 ? netPnl / mfeCurrency : null
 *   (measures how much of the peak favorable excursion was retained at exit).
 */
export function computeTradeQuality(
  trades: readonly AnalyticsTradeInput[],
  binCount = 8
): TradeQualitySummary {
  const points: MaeMfePoint[] = trades.map((t) => {
    const outcome: MaeMfePoint['outcome'] =
      t.netPnl > 0 ? 'win' : t.netPnl < 0 ? 'loss' : 'breakeven';
    const captureRatio =
      Number.isFinite(t.mfeCurrency) && t.mfeCurrency > 0
        ? t.netPnl / t.mfeCurrency
        : null;
    return {
      tradeId: t.id,
      outcome,
      maeCurrency: t.maeCurrency,
      mfeCurrency: t.mfeCurrency,
      maePoints: t.maePoints,
      mfePoints: t.mfePoints,
      netPnl: t.netPnl,
      rMultiple: t.rMultiple,
      captureRatio,
    };
  });

  const maeVals = points.map((p) => p.maeCurrency);
  const mfeVals = points.map((p) => p.mfeCurrency);
  const durVals = trades
    .map((t) => t.holdingMinutes)
    .filter((v) => Number.isFinite(v) && v >= 0);

  return {
    tradeCount: trades.length,
    points,
    maeCurrencyStats: summarizeExcursion(maeVals),
    mfeCurrencyStats: summarizeExcursion(mfeVals),
    maeHistogram: buildHistogram(maeVals, binCount, 2),
    mfeHistogram: buildHistogram(mfeVals, binCount, 2),
    durationMinutesStats: {
      count: durVals.length,
      mean: mean(durVals),
      median: percentileLinear(durVals, 0.5),
      min: durVals.length > 0 ? [...durVals].reduce((a, b) => Math.min(a, b), Infinity) : null,
      max: durVals.length > 0 ? [...durVals].reduce((a, b) => Math.max(a, b), -Infinity) : null,
      p95: percentileLinear(durVals, 0.95),
    },
    durationHistogram: buildHistogram(durVals, binCount, 0),
  };
}
