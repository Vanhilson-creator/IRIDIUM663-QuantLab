import type {
  AnalyticsEquityInput,
  DrawdownAnalysis,
  DrawdownEvent,
  UnderwaterPoint,
} from './types';

/**
 * Ulcer Index (Peter Martin).
 * Formula: UI = sqrt( (1 / N) * sum_{i=1..N}( ddPct_i^2 ) )
 * where ddPct_i = ((peak_i - equity_i) / peak_i) * 100 (>= 0).
 */
export function computeUlcerIndex(drawdownPcts: readonly number[]): number | null {
  const n = drawdownPcts.length;
  if (n === 0) return null;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = drawdownPcts[i];
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / n);
}

/**
 * Underwater drawdown series from an ordered equity curve.
 * Formula at bar i:
 *   peak_i = max(E_0, ..., E_i)
 *   drawdownAbs_i = peak_i - E_i
 *   drawdownPct_i = peak_i > 0 ? ((peak_i - E_i) / peak_i) * 100 : 0
 */
export function computeUnderwaterSeries(
  equityCurve: readonly AnalyticsEquityInput[]
): UnderwaterPoint[] {
  if (equityCurve.length === 0) return [];
  let peak = equityCurve[0].equity;
  return equityCurve.map((pt, index) => {
    if (pt.equity > peak) peak = pt.equity;
    const drawdownAbs = Math.max(0, peak - pt.equity);
    const drawdownPct = peak > 0 ? (drawdownAbs / peak) * 100 : 0;
    return {
      index,
      timestampUtc: pt.timestampUtc,
      equity: pt.equity,
      peakEquity: peak,
      drawdownAbs,
      drawdownPct,
    };
  });
}

function diffDays(startIso: string, endIso: string): number {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return (e - s) / 86_400_000;
}

/**
 * Extracts all contiguous drawdown episodes (peak -> trough -> recovery or series end).
 * Sorted by depthPct descending, then depthAbs descending, and ranked 1..K.
 *
 * Episode bounds:
 * - start: last peak index where equity == peak before equity falls strictly below peak
 * - trough: index with minimum equity within the underwater interval
 * - recovery: first index after trough where equity >= peak (null if never recovered)
 * - durationBars: (recoveryIndex ?? lastIndex) - startIndex
 * - timeToTroughBars: troughIndex - startIndex
 */
export function computeDrawdownEvents(
  equityCurve: readonly AnalyticsEquityInput[]
): DrawdownEvent[] {
  const series = computeUnderwaterSeries(equityCurve);
  if (series.length === 0) return [];

  const events: Omit<DrawdownEvent, 'rank'>[] = [];
  let inDrawdown = false;
  let startIdx = 0;
  let peakEquity = series[0].peakEquity;
  let troughIdx = 0;
  let troughEquity = series[0].equity;

  for (let i = 1; i < series.length; i++) {
    const pt = series[i];
    if (pt.drawdownAbs > 0) {
      if (!inDrawdown) {
        inDrawdown = true;
        startIdx = i - 1;
        peakEquity = series[startIdx].peakEquity;
        troughIdx = i;
        troughEquity = pt.equity;
      } else if (pt.equity < troughEquity) {
        troughIdx = i;
        troughEquity = pt.equity;
      }
    } else if (inDrawdown) {
      const depthAbs = peakEquity - troughEquity;
      const depthPct = peakEquity > 0 ? (depthAbs / peakEquity) * 100 : 0;
      events.push({
        startUtc: series[startIdx].timestampUtc,
        troughUtc: series[troughIdx].timestampUtc,
        recoveryUtc: pt.timestampUtc,
        startIndex: startIdx,
        troughIndex: troughIdx,
        recoveryIndex: i,
        peakEquity,
        troughEquity,
        depthAbs,
        depthPct,
        durationBars: i - startIdx,
        durationDays: diffDays(series[startIdx].timestampUtc, pt.timestampUtc),
        timeToTroughBars: troughIdx - startIdx,
        recovered: true,
      });
      inDrawdown = false;
    }
  }

  if (inDrawdown) {
    const lastIdx = series.length - 1;
    const depthAbs = peakEquity - troughEquity;
    const depthPct = peakEquity > 0 ? (depthAbs / peakEquity) * 100 : 0;
    events.push({
      startUtc: series[startIdx].timestampUtc,
      troughUtc: series[troughIdx].timestampUtc,
      recoveryUtc: null,
      startIndex: startIdx,
      troughIndex: troughIdx,
      recoveryIndex: null,
      peakEquity,
      troughEquity,
      depthAbs,
      depthPct,
      durationBars: lastIdx - startIdx,
      durationDays: diffDays(series[startIdx].timestampUtc, series[lastIdx].timestampUtc),
      timeToTroughBars: troughIdx - startIdx,
      recovered: false,
    });
  }

  events.sort((a, b) => b.depthPct - a.depthPct || b.depthAbs - a.depthAbs || a.startIndex - b.startIndex);
  return events.map((ev, i) => ({ ...ev, rank: i + 1 }));
}

/**
 * Full drawdown analysis: max drawdown, top 5 drawdowns, time under water, ulcer index, and underwater series.
 *
 * Time under water:
 *   timeUnderWaterBars = count(i where drawdownAbs_i > 0)
 *   timeUnderWaterPct  = (timeUnderWaterBars / totalBars) * 100
 */
export function computeDrawdownAnalysis(
  equityCurve: readonly AnalyticsEquityInput[]
): DrawdownAnalysis {
  const underwaterSeries = computeUnderwaterSeries(equityCurve);
  const events = computeDrawdownEvents(equityCurve);
  const totalBars = underwaterSeries.length;
  const timeUnderWaterBars = underwaterSeries.reduce(
    (acc, pt) => acc + (pt.drawdownAbs > 0 ? 1 : 0),
    0
  );
  const timeUnderWaterPct = totalBars > 0 ? (timeUnderWaterBars / totalBars) * 100 : null;
  const ulcerIndex = computeUlcerIndex(underwaterSeries.map((pt) => pt.drawdownPct));

  return {
    maxDrawdown: events[0] ?? null,
    top5Drawdowns: events.slice(0, 5),
    timeUnderWaterBars,
    timeUnderWaterPct,
    totalBars,
    ulcerIndex,
    underwaterSeries,
  };
}
