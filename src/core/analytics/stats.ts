import type { AssetClass } from '../../types/quant';
import type { HistogramBin } from './types';

/**
 * Resolves the annualization factor (periods per year).
 * Rule: default 252 for futures when unset; NO silent default for CFDs (returns null until user sets it).
 */
export function resolvePeriodsPerYear(
  assetClass?: AssetClass,
  userPeriodsPerYear?: number | null
): number | null {
  if (
    userPeriodsPerYear !== undefined &&
    userPeriodsPerYear !== null &&
    Number.isFinite(userPeriodsPerYear) &&
    userPeriodsPerYear > 0
  ) {
    return userPeriodsPerYear;
  }
  if (assetClass === 'cfd') {
    return null;
  }
  if (assetClass === 'futures' || assetClass === 'equity' || assetClass === 'etf' || assetClass === undefined) {
    return 252;
  }
  return null;
}

/**
 * Arithmetic mean.
 * Formula: mean(x) = (1 / n) * sum_{i=1..n}(x_i)
 */
export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return sum / values.length;
}

/**
 * Sample variance (Bessel-corrected).
 * Formula: s^2 = (1 / (n - 1)) * sum_{i=1..n}((x_i - mean)^2)
 */
export function sampleVariance(values: readonly number[]): number | null {
  const n = values.length;
  if (n < 2) return null;
  const m = mean(values)!;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - m;
    sumSq += d * d;
  }
  return sumSq / (n - 1);
}

/**
 * Sample standard deviation (Bessel-corrected).
 * Formula: s = sqrt( (1 / (n - 1)) * sum_{i=1..n}((x_i - mean)^2) )
 */
export function sampleStd(values: readonly number[]): number | null {
  const v = sampleVariance(values);
  return v === null ? null : Math.sqrt(v);
}

/**
 * Downside deviation below a target return (Sortino semi-deviation across ALL N observations).
 * Formula: DD(target) = sqrt( (1 / n) * sum_{i=1..n}(min(0, r_i - target)^2) )
 */
export function downsideDeviation(
  returns: readonly number[],
  target = 0
): number | null {
  const n = returns.length;
  if (n === 0) return null;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const diff = returns[i] - target;
    if (diff < 0) sumSq += diff * diff;
  }
  return Math.sqrt(sumSq / n);
}

/**
 * Linear-interpolated percentile (Type 7, R / Excel PERCENTILE.INC standard).
 * Formula: idx = p * (n - 1), where p in [0, 1];
 *          Q(p) = x_[lo] + (idx - lo) * (x_[hi] - x_[lo])
 */
export function percentileLinear(values: readonly number[], p: number): number | null {
  const n = values.length;
  if (n === 0) return null;
  const clamped = Math.max(0, Math.min(1, p));
  const sorted = [...values].sort((a, b) => a - b);
  if (n === 1) return sorted[0];
  const idx = clamped * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Adjusted Fisher-Pearson sample skewness (G1, matches Excel SKEW / pandas skew()).
 * Formula: G1 = [n / ((n - 1)(n - 2))] * sum_{i=1..n}( ((x_i - mean) / s)^3 )
 * where s is the sample standard deviation (denominator n - 1).
 * Requires n >= 3 and s > 0.
 */
export function sampleSkewness(values: readonly number[]): number | null {
  const n = values.length;
  if (n < 3) return null;
  const m = mean(values)!;
  const s = sampleStd(values);
  if (s === null || s <= 0) return null;
  let sumCubed = 0;
  for (let i = 0; i < n; i++) {
    const z = (values[i] - m) / s;
    sumCubed += z * z * z;
  }
  return (n / ((n - 1) * (n - 2))) * sumCubed;
}

/**
 * Adjusted Fisher sample excess kurtosis (G2, matches Excel KURT / pandas kurt()).
 * Formula:
 *   G2 = [n(n + 1) / ((n - 1)(n - 2)(n - 3))] * sum_{i=1..n}( ((x_i - mean) / s)^4 )
 *        - [3(n - 1)^2 / ((n - 2)(n - 3))]
 * where s is the sample standard deviation (denominator n - 1).
 * Requires n >= 4 and s > 0.
 */
export function sampleExcessKurtosis(values: readonly number[]): number | null {
  const n = values.length;
  if (n < 4) return null;
  const m = mean(values)!;
  const s = sampleStd(values);
  if (s === null || s <= 0) return null;
  let sumFourth = 0;
  for (let i = 0; i < n; i++) {
    const z = (values[i] - m) / s;
    sumFourth += z * z * z * z;
  }
  const term1 = ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * sumFourth;
  const term2 = (3 * (n - 1) * (n - 1)) / ((n - 2) * (n - 3));
  return term1 - term2;
}

/**
 * Deterministic equal-width histogram bins covering [min(values), max(values)].
 * Last bin is closed on the right so max(values) is always counted.
 */
export function buildHistogram(
  values: readonly number[],
  binCount = 8,
  decimals = 2
): HistogramBin[] {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length === 0) return [];
  const k = Math.max(1, Math.floor(binCount));
  let minVal = clean[0];
  let maxVal = clean[0];
  for (let i = 1; i < clean.length; i++) {
    if (clean[i] < minVal) minVal = clean[i];
    if (clean[i] > maxVal) maxVal = clean[i];
  }
  if (maxVal === minVal) {
    return [
      {
        label: minVal.toFixed(decimals),
        min: minVal,
        max: maxVal,
        count: clean.length,
        pct: 100,
      },
    ];
  }
  const width = (maxVal - minVal) / k;
  const counts = new Array<number>(k).fill(0);
  for (let i = 0; i < clean.length; i++) {
    let idx = Math.floor((clean[i] - minVal) / width);
    if (idx >= k) idx = k - 1;
    if (idx < 0) idx = 0;
    counts[idx] += 1;
  }
  return counts.map((count, i) => {
    const lo = minVal + i * width;
    const hi = i === k - 1 ? maxVal : minVal + (i + 1) * width;
    return {
      label: `${lo.toFixed(decimals)}..${hi.toFixed(decimals)}`,
      min: lo,
      max: hi,
      count,
      pct: (count / clean.length) * 100,
    };
  });
}

/**
 * Computes simple period returns from an ordered equity series.
 * Formula: r_t = (E_t - E_{t-1}) / E_{t-1}
 */
export function equityToSimpleReturns(equities: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < equities.length; i++) {
    const prev = equities[i - 1];
    const curr = equities[i];
    if (prev > 0 && Number.isFinite(prev) && Number.isFinite(curr)) {
      out.push((curr - prev) / prev);
    }
  }
  return out;
}
