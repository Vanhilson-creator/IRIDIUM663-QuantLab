/**
 * Pure Probabilistic Sharpe Ratio (PSR) and Deflated Sharpe Ratio (DSR) calculations
 * per Bailey & López de Prado (2012, 2014).
 *
 * All Sharpe ratios MUST be expressed on the same per-period return frequency (e.g. daily).
 * `kurt` is NON-EXCESS kurtosis (normal distribution = 3.0, i.e. excessKurtosis + 3).
 */
import type { BacktestRunSummary, Experiment } from '../../types/quant';
import { EULER_MASCHERONI, standardNormalCdf, standardNormalInv } from './normal';
import { sampleVariance } from './stats';

export const DSR_TRIALS_DISCLOSURE =
  'N is the raw number of logged variants, not an estimate of independent trials. Correlated variants make this an approximation, and it is unreliable when N is very small. Trials not logged are not counted.';

export interface PsrInput {
  /** Observed per-period Sharpe ratio (NOT annualized). */
  sr: number;
  /** Benchmark per-period Sharpe ratio SR*. */
  srStar: number;
  /** Number of return observations/periods T. */
  t: number;
  /** Return skewness (γ₃). */
  skew: number;
  /** Return non-excess kurtosis (γ₄, normal = 3). */
  kurt: number;
  /** Optional return standard deviation; if provided and === 0, returns not applicable. */
  returnStd?: number;
}

export type PsrResult =
  | {
      status: 'ok';
      zScore: number;
      psr: number;
      sr: number;
      srStar: number;
      t: number;
      denomSq: number;
    }
  | {
      status: 'not_applicable';
      reason: string;
    };

/**
 * Probabilistic Sharpe Ratio:
 *   PSR(SR*) = Φ( (SR - SR*) * sqrt(T - 1) / sqrt(1 - skew * SR + ((kurt - 1) / 4) * SR²) )
 */
export function computePsr(input: PsrInput): PsrResult {
  const { sr, srStar, t, skew, kurt, returnStd } = input;
  if (
    !Number.isFinite(sr) ||
    !Number.isFinite(srStar) ||
    !Number.isFinite(t) ||
    !Number.isFinite(skew) ||
    !Number.isFinite(kurt)
  ) {
    return { status: 'not_applicable', reason: 'One or more PSR inputs are non-finite.' };
  }
  if (returnStd !== undefined && (!Number.isFinite(returnStd) || returnStd === 0)) {
    return { status: 'not_applicable', reason: 'Return standard deviation is zero or non-finite.' };
  }
  if (t < 2) {
    return { status: 'not_applicable', reason: `T = ${t} (requires T ≥ 2 return periods).` };
  }
  const denomSq = 1 - skew * sr + ((kurt - 1) / 4) * sr * sr;
  if (!Number.isFinite(denomSq) || denomSq <= 0) {
    return {
      status: 'not_applicable',
      reason: `Value under square root is ≤ 0 (${denomSq.toFixed(6)}).`,
    };
  }
  const zScore = ((sr - srStar) * Math.sqrt(t - 1)) / Math.sqrt(denomSq);
  const psr = standardNormalCdf(zScore);
  if (!Number.isFinite(zScore) || !Number.isFinite(psr)) {
    return { status: 'not_applicable', reason: 'Computed PSR z-score is non-finite.' };
  }
  return { status: 'ok', zScore, psr, sr, srStar, t, denomSq };
}

export interface DsrInput {
  /** Observed per-period Sharpe ratio of selected variant. */
  sr: number;
  /** Number of return periods T. */
  t: number;
  /** Return skewness (γ₃). */
  skew: number;
  /** Return non-excess kurtosis (γ₄, normal = 3). */
  kurt: number;
  /** Per-period Sharpe ratios of ALL distinct logged variants (selected & rejected). */
  variantSharpes: number[];
  /** Optional explicit variance V of trial per-period Sharpes (used by golden tests when V is given directly). */
  explicitVarianceV?: number;
  /** Optional explicit trials count N (must pair with explicitVarianceV). */
  explicitTrialsN?: number;
  /** Optional return standard deviation; if provided and === 0, returns not applicable. */
  returnStd?: number;
}

export type DsrResult =
  | {
      status: 'ok';
      dsr: number;
      zScore: number;
      sr0: number;
      trialsN: number;
      varianceV: number;
      stdV: number;
      periodsT: number;
      denomSq: number;
    }
  | {
      status: 'not_applicable';
      reason: string;
      trialsN: number;
      periodsT: number;
    };

/**
 * Deflated Sharpe Ratio (Bailey & López de Prado, 2014):
 *   SR₀ = sqrt(V) * [ (1 - γ) * Φ⁻¹(1 - 1 / N) + γ * Φ⁻¹(1 - 1 / (N * e)) ]
 *   DSR = PSR(SR₀) = Φ( (SR - SR₀) * sqrt(T - 1) / sqrt(1 - skew * SR + ((kurt - 1) / 4) * SR²) )
 *
 * Where:
 *   - γ = 0.5772156649015329 (Euler-Mascheroni constant)
 *   - N = number of distinct logged variants (selected & rejected; exact reruns deduplicated)
 *   - V = sample variance (N - 1 denominator) across the exact same N variants' per-period Sharpes
 *
 * Guardrails: returns "not_applicable" if N < 2, T < 2, returnStd === 0, ANY input or variant Sharpe
 * is non-finite (variants are never silently dropped), V < 0, or radicand ≤ 0.
 */
export function computeDsr(input: DsrInput): DsrResult {
  const { sr, t, skew, kurt, variantSharpes, explicitVarianceV, explicitTrialsN, returnStd } = input;
  const usingExplicit = explicitVarianceV !== undefined || explicitTrialsN !== undefined;
  const n = usingExplicit ? (explicitTrialsN ?? NaN) : variantSharpes.length;

  if (!Number.isFinite(n) || n < 2) {
    return {
      status: 'not_applicable',
      reason: `N = ${Number.isFinite(n) ? n : 'NaN'} (requires at least 2 distinct logged variants).`,
      trialsN: Number.isFinite(n) ? n : 0,
      periodsT: Number.isFinite(t) ? t : 0,
    };
  }
  if (!Number.isFinite(t) || t < 2) {
    return {
      status: 'not_applicable',
      reason: `T = ${Number.isFinite(t) ? t : 'NaN'} (requires T ≥ 2 return periods).`,
      trialsN: n,
      periodsT: Number.isFinite(t) ? t : 0,
    };
  }
  if (!Number.isFinite(sr) || !Number.isFinite(skew) || !Number.isFinite(kurt)) {
    return {
      status: 'not_applicable',
      reason: 'One or more return inputs (SR, skew, kurt) are non-finite.',
      trialsN: n,
      periodsT: t,
    };
  }
  if (returnStd !== undefined && (!Number.isFinite(returnStd) || returnStd === 0)) {
    return {
      status: 'not_applicable',
      reason: 'Return standard deviation is zero or non-finite.',
      trialsN: n,
      periodsT: t,
    };
  }

  let varianceV: number | null = null;
  if (usingExplicit) {
    if (explicitVarianceV === undefined || !Number.isFinite(explicitVarianceV) || explicitVarianceV < 0) {
      return {
        status: 'not_applicable',
        reason: 'Trial Sharpe variance V is non-finite or negative.',
        trialsN: n,
        periodsT: t,
      };
    }
    varianceV = explicitVarianceV;
  } else {
    // Do NOT silently drop non-finite variant Sharpes.
    for (let i = 0; i < variantSharpes.length; i++) {
      if (!Number.isFinite(variantSharpes[i])) {
        return {
          status: 'not_applicable',
          reason: `Variant #${i + 1} has a non-finite Sharpe ratio (refusing to silently drop variants).`,
          trialsN: n,
          periodsT: t,
        };
      }
    }
    varianceV = sampleVariance(variantSharpes);
    if (varianceV === null || !Number.isFinite(varianceV) || varianceV < 0) {
      return {
        status: 'not_applicable',
        reason: 'Sample variance V across logged variant Sharpes could not be computed.',
        trialsN: n,
        periodsT: t,
      };
    }
  }

  const stdV = Math.sqrt(varianceV);
  const z1 = standardNormalInv(1 - 1 / n);
  const z2 = standardNormalInv(1 - 1 / (n * Math.E));
  if (!Number.isFinite(z1) || !Number.isFinite(z2)) {
    return {
      status: 'not_applicable',
      reason: 'Inverse normal quantile returned non-finite value for given N.',
      trialsN: n,
      periodsT: t,
    };
  }
  const sr0 = stdV * ((1 - EULER_MASCHERONI) * z1 + EULER_MASCHERONI * z2);

  const psrRes = computePsr({ sr, srStar: sr0, t, skew, kurt, returnStd });
  if (psrRes.status !== 'ok') {
    return {
      status: 'not_applicable',
      reason: psrRes.reason,
      trialsN: n,
      periodsT: t,
    };
  }

  return {
    status: 'ok',
    dsr: psrRes.psr,
    zScore: psrRes.zScore,
    sr0,
    trialsN: n,
    varianceV,
    stdV,
    periodsT: t,
    denomSq: psrRes.denomSq,
  };
}

export interface LoggedVariantRecord {
  key: string;
  source: 'run' | 'experiment';
  label: string;
  annualizedSharpe: number | null;
  perPeriodSharpe: number;
  dateRangeKey: string;
}

function canonicalParamsKey(params: Record<string, number | boolean | string>): string {
  const keys = Object.keys(params).sort();
  return keys.map((k) => `${k}=${String(params[k])}`).join('|');
}

/**
 * Collects EVERY distinct variant tried for a strategy (selected and rejected) across runs
 * and optimization experiments.
 *
 * Phase 5.1 rules:
 *   - Count each (strategyVersionId + canonical params) ONCE (exact reruns deduplicate).
 *   - Use ONE split (IS) only; VAL and OOS rows are excluded and never counted separately.
 *   - Require the same dataset and date range when `matchDatasetId` / `matchDateRange` are provided.
 *   - Prefer the per-period daily Sharpe stored with each run/variant (computed from the same
 *     single daily return series grouped by CME trade date for futures); fall back to dividing
 *     legacy annualized Sharpe by sqrt(periodsPerYear) only when dailySharpe is absent.
 *   - Preserve non-finite/null Sharpes as NaN so computeDsr detects and refuses to silently drop them.
 */
export function collectDistinctStrategyVariants(params: {
  strategyId: string;
  runs: BacktestRunSummary[];
  experiments: Experiment[];
  periodsPerYear: number;
  matchDatasetId?: string;
  matchDateRange?: { startUtc: string; endUtc: string; timeframe?: string; symbol?: string };
}): {
  variants: LoggedVariantRecord[];
  excludedDateMismatchCount: number;
  excludedSplitCount: number;
  deduplicatedCount: number;
} {
  const { strategyId, runs, experiments, periodsPerYear, matchDatasetId, matchDateRange } = params;
  const sqrtP = Math.sqrt(Math.max(1e-12, periodsPerYear));
  const seen = new Map<string, LoggedVariantRecord>();
  let excludedDateMismatchCount = 0;
  let excludedSplitCount = 0;
  let deduplicatedCount = 0;

  const targetDateOnly = matchDateRange
    ? `${matchDateRange.startUtc.slice(0, 10)}:${matchDateRange.endUtc.slice(0, 10)}`
    : null;
  const targetRangeKey = matchDateRange
    ? `${matchDateRange.symbol ?? ''}|${matchDateRange.timeframe ?? ''}|${targetDateOnly}`
    : null;

  for (const r of runs) {
    if (r.strategyId !== strategyId || r.status !== 'completed') continue;
    // Only include IS split (or legacy runs with undefined splitTag); never mix VAL / OOS.
    if (r.splitTag === 'VAL' || r.splitTag === 'OOS') {
      excludedSplitCount++;
      continue;
    }
    if (matchDatasetId && r.datasetId && r.datasetId !== matchDatasetId) {
      excludedDateMismatchCount++;
      continue;
    }
    const dateOnly = `${r.config.startDateUtc.slice(0, 10)}:${r.config.endDateUtc.slice(0, 10)}`;
    const rangeKey = `${r.symbol}|${r.timeframe}|${dateOnly}`;
    if (matchDateRange) {
      const symOk = !matchDateRange.symbol || r.symbol === matchDateRange.symbol;
      const tfOk = !matchDateRange.timeframe || r.timeframe === matchDateRange.timeframe;
      const dtOk =
        dateOnly === targetDateOnly ||
        (r.metrics.dailyReturnStats?.dateRangeKey !== null &&
          r.metrics.dailyReturnStats?.dateRangeKey !== undefined &&
          r.metrics.dailyReturnStats.dateRangeKey === targetDateOnly);
      if (!symOk || !tfOk || !dtOk) {
        excludedDateMismatchCount++;
        continue;
      }
    }
    // Deduplicate strictly by strategy version + canonical parameter set
    const key = `${r.strategyVersionId}|${canonicalParamsKey(r.config.params)}`;
    if (seen.has(key)) {
      deduplicatedCount++;
      continue;
    }
    const storedDaily = r.metrics.dailyReturnStats?.perPeriodSharpe;
    const srAnn = r.metrics.sharpeRatio;
    const srPer =
      storedDaily !== undefined
        ? storedDaily !== null && Number.isFinite(storedDaily)
          ? storedDaily
          : NaN
        : srAnn !== null && Number.isFinite(srAnn)
        ? srAnn / sqrtP
        : NaN;
    seen.set(key, {
      key,
      source: 'run',
      label: r.label || r.id,
      annualizedSharpe:
        r.metrics.dailyReturnStats?.annualizedSharpe !== undefined
          ? r.metrics.dailyReturnStats.annualizedSharpe
          : srAnn,
      perPeriodSharpe: srPer,
      dateRangeKey: targetRangeKey ? rangeKey : `${r.datasetId || r.symbol}|${r.splitTag || 'IS'}|${dateOnly}`,
    });
  }

  for (const exp of experiments) {
    if (exp.strategyId !== strategyId) continue;
    if (matchDatasetId && exp.datasetId && exp.datasetId !== matchDatasetId) {
      excludedDateMismatchCount += exp.variants.filter((v) => v.splitLabel === 'IS').length;
      continue;
    }
    const expDateOnly =
      exp.isDateStartUtc && exp.isDateEndUtc
        ? `${exp.isDateStartUtc.slice(0, 10)}:${exp.isDateEndUtc.slice(0, 10)}`
        : null;
    if (targetDateOnly && expDateOnly && expDateOnly !== targetDateOnly) {
      excludedDateMismatchCount += exp.variants.filter((v) => v.splitLabel === 'IS').length;
      continue;
    }
    for (const v of exp.variants) {
      // Strictly one split: IS only. Never count VAL or OOS separately.
      if (v.splitLabel !== 'IS') {
        excludedSplitCount++;
        continue;
      }
      const key = `${exp.strategyVersionId}|${canonicalParamsKey(v.params)}`;
      if (seen.has(key)) {
        deduplicatedCount++;
        continue;
      }
      const srAnn = v.dailySharpeAnnualized !== undefined ? v.dailySharpeAnnualized : v.sharpeRatio;
      const srPer =
        v.dailySharpe !== undefined
          ? v.dailySharpe !== null && Number.isFinite(v.dailySharpe)
            ? v.dailySharpe
            : NaN
          : v.sharpeRatio !== null && Number.isFinite(v.sharpeRatio)
          ? v.sharpeRatio / sqrtP
          : NaN;
      seen.set(key, {
        key,
        source: 'experiment',
        label: `${exp.name} · ${v.id}`,
        annualizedSharpe: srAnn,
        perPeriodSharpe: srPer,
        dateRangeKey: `${exp.datasetId}|IS${expDateOnly ? `|${expDateOnly}` : ''}`,
      });
    }
  }

  return {
    variants: Array.from(seen.values()),
    excludedDateMismatchCount,
    excludedSplitCount,
    deduplicatedCount,
  };
}

