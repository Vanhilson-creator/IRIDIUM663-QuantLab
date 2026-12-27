/**
 * Pure deterministic Bootstrap Confidence Intervals and Monte Carlo simulation.
 * Designed to run inside a Web Worker with chunked progress updates and cancellation,
 * using a fixed Mulberry32 seed stored in the run/analysis manifest for reproducibility.
 */
import { mean, percentileLinear, sampleStd } from './stats';

export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ConfidenceInterval {
  observed: number | null;
  low95: number | null;
  high95: number | null;
  median: number | null;
}

export interface BootstrapInput {
  pnls: number[];
  rMultiples?: Array<number | null>;
  iterations?: number; // default 10_000
  seed: number;
  periodsPerYear?: number | null;
}

export interface BootstrapResult {
  iterations: number;
  seed: number;
  tradeCount: number;
  cancelled: boolean;
  expectancyUsd: ConfidenceInterval;
  expectancyR: ConfidenceInterval;
  profitFactor: ConfidenceInterval;
  winRatePct: ConfidenceInterval;
  tradeSharpe: ConfidenceInterval;
  annualizedSharpe: ConfidenceInterval;
  probExpectancyLteZero: number | null;
}

function calcTradePf(sample: number[]): number | null {
  let gw = 0;
  let gl = 0;
  for (let i = 0; i < sample.length; i++) {
    const p = sample[i];
    if (p > 0) gw += p;
    else if (p < 0) gl += -p;
  }
  if (gl === 0) return null;
  return gw / gl;
}

function buildCi(observed: number | null, dist: number[]): ConfidenceInterval {
  if (dist.length === 0) return { observed, low95: null, high95: null, median: null };
  const sorted = [...dist].sort((a, b) => a - b);
  return {
    observed,
    low95: percentileLinear(sorted, 0.025),
    high95: percentileLinear(sorted, 0.975),
    median: percentileLinear(sorted, 0.5),
  };
}

/**
 * Bootstrap 95% confidence intervals (resampling trades with replacement).
 * Default iterations = 10,000. Fixed seed guarantees exact reproducibility.
 */
export function computeBootstrapCIs(
  input: BootstrapInput,
  onProgress?: (done: number, total: number) => void,
  shouldCancel?: () => boolean
): BootstrapResult {
  const iterations = Math.max(100, Math.floor(input.iterations ?? 10_000));
  const pnls = input.pnls;
  const n = pnls.length;
  const emptyCi: ConfidenceInterval = { observed: null, low95: null, high95: null, median: null };

  if (n < 2) {
    return {
      iterations,
      seed: input.seed,
      tradeCount: n,
      cancelled: false,
      expectancyUsd: emptyCi,
      expectancyR: emptyCi,
      profitFactor: emptyCi,
      winRatePct: emptyCi,
      tradeSharpe: emptyCi,
      annualizedSharpe: emptyCi,
      probExpectancyLteZero: null,
    };
  }

  const validRs = (input.rMultiples ?? []).filter((r): r is number => r !== null && Number.isFinite(r));
  const hasRs = validRs.length >= 2;
  const obsExpUsd = mean(pnls);
  const obsExpR = hasRs ? mean(validRs) : null;
  const obsPf = calcTradePf(pnls);
  const obsWinPct = (pnls.filter((x) => x > 0).length / n) * 100;
  const obsStd = sampleStd(pnls);
  const obsTradeSr = obsStd && obsStd > 0 && obsExpUsd !== null ? obsExpUsd / obsStd : null;
  const sqrtP = input.periodsPerYear && input.periodsPerYear > 0 ? Math.sqrt(input.periodsPerYear) : null;
  const obsAnnSr = obsTradeSr !== null && sqrtP !== null ? obsTradeSr * sqrtP : null;

  const rng = mulberry32(input.seed);
  const expUsdDist: number[] = [];
  const expRDist: number[] = [];
  const pfDist: number[] = [];
  const winDist: number[] = [];
  const srDist: number[] = [];
  const annSrDist: number[] = [];
  let lteZeroCount = 0;

  const progressEvery = Math.max(1, Math.floor(iterations / 40));
  let cancelled = false;

  for (let it = 0; it < iterations; it++) {
    if (shouldCancel && it % 200 === 0 && shouldCancel()) {
      cancelled = true;
      break;
    }

    let sum = 0;
    let sumSq = 0;
    let gw = 0;
    let gl = 0;
    let wins = 0;

    for (let j = 0; j < n; j++) {
      const p = pnls[Math.floor(rng() * n)];
      sum += p;
      sumSq += p * p;
      if (p > 0) {
        gw += p;
        wins++;
      } else if (p < 0) {
        gl += -p;
      }
    }

    const m = sum / n;
    expUsdDist.push(m);
    if (m <= 0) lteZeroCount++;
    winDist.push((wins / n) * 100);
    if (gl > 0) pfDist.push(gw / gl);

    const varVal = Math.max(0, (sumSq - n * m * m) / (n - 1));
    const sd = Math.sqrt(varVal);
    if (sd > 0) {
      const sr = m / sd;
      srDist.push(sr);
      if (sqrtP !== null) annSrDist.push(sr * sqrtP);
    }

    if (hasRs) {
      let rSum = 0;
      for (let j = 0; j < validRs.length; j++) {
        rSum += validRs[Math.floor(rng() * validRs.length)];
      }
      expRDist.push(rSum / validRs.length);
    }

    if (onProgress && (it + 1) % progressEvery === 0) {
      onProgress(it + 1, iterations);
    }
  }

  if (onProgress && !cancelled) onProgress(iterations, iterations);

  const completed = expUsdDist.length;
  return {
    iterations: completed,
    seed: input.seed,
    tradeCount: n,
    cancelled,
    expectancyUsd: buildCi(obsExpUsd, expUsdDist),
    expectancyR: hasRs ? buildCi(obsExpR, expRDist) : emptyCi,
    profitFactor: buildCi(obsPf, pfDist),
    winRatePct: buildCi(obsWinPct, winDist),
    tradeSharpe: buildCi(obsTradeSr, srDist),
    annualizedSharpe: sqrtP !== null ? buildCi(obsAnnSr, annSrDist) : emptyCi,
    probExpectancyLteZero: completed > 0 ? lteZeroCount / completed : null,
  };
}

export type MonteCarloMode = 'shuffle' | 'bootstrap';

export interface MonteCarloInput {
  pnls: number[];
  initialCapital: number;
  mode: MonteCarloMode;
  iterations?: number; // default 5_000
  seed: number;
  drawdownLimitPct: number; // e.g. 15 => 15% peak-to-trough DD
  accountLossLimitPct: number; // e.g. 20 => equity drops below 80% of initialCapital
}

export interface FanPoint {
  step: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface McDrawdownBin {
  label: string;
  minPct: number;
  maxPct: number;
  count: number;
}

export interface MonteCarloSimulationResult {
  mode: MonteCarloMode;
  iterations: number;
  seed: number;
  tradeCount: number;
  initialCapital: number;
  cancelled: boolean;
  fanSeries: FanPoint[];
  maxDdPctP50: number | null;
  maxDdPctP95: number | null;
  maxDdPctP99: number | null;
  maxDdUsdP50: number | null;
  maxDdUsdP95: number | null;
  maxDdUsdP99: number | null;
  probHitDrawdownLimit: number | null;
  probHitAccountLossLimit: number | null;
  finalEquityP5: number | null;
  finalEquityP50: number | null;
  finalEquityP95: number | null;
  ddHistogram: McDrawdownBin[];
}

/**
 * Monte Carlo path simulation:
 *   - 'shuffle': Fisher-Yates permutation WITHOUT replacement (order risk only; final equity invariant).
 *   - 'bootstrap': resampling WITH replacement (order + sampling variance).
 * Default iterations = 5,000. Fixed seed guarantees exact reproducibility.
 */
export function computeMonteCarloSimulation(
  input: MonteCarloInput,
  onProgress?: (done: number, total: number) => void,
  shouldCancel?: () => boolean
): MonteCarloSimulationResult {
  const iterations = Math.max(100, Math.floor(input.iterations ?? 5_000));
  const { pnls, initialCapital, mode, seed, drawdownLimitPct, accountLossLimitPct } = input;
  const n = pnls.length;

  if (n < 2 || !Number.isFinite(initialCapital) || initialCapital <= 0) {
    return {
      mode,
      iterations: 0,
      seed,
      tradeCount: n,
      initialCapital,
      cancelled: false,
      fanSeries: [],
      maxDdPctP50: null,
      maxDdPctP95: null,
      maxDdPctP99: null,
      maxDdUsdP50: null,
      maxDdUsdP95: null,
      maxDdUsdP99: null,
      probHitDrawdownLimit: null,
      probHitAccountLossLimit: null,
      finalEquityP5: null,
      finalEquityP50: null,
      finalEquityP95: null,
      ddHistogram: [],
    };
  }

  const maxCheckpoints = Math.min(n + 1, 26);
  const checkpoints: number[] = [];
  for (let i = 0; i < maxCheckpoints; i++) {
    const idx = Math.round((i / Math.max(1, maxCheckpoints - 1)) * n);
    if (checkpoints[checkpoints.length - 1] !== idx) checkpoints.push(idx);
  }
  const cpSet = new Map<number, number>();
  checkpoints.forEach((step, idx) => cpSet.set(step, idx));

  const cpValues: number[][] = checkpoints.map(() => []);
  const maxDdsPct: number[] = [];
  const maxDdsUsd: number[] = [];
  const finalEquities: number[] = [];
  let hitDdLimit = 0;
  let hitLossLimit = 0;
  const lossFloorEquity = initialCapital * (1 - accountLossLimitPct / 100);

  const rng = mulberry32(seed);
  const work = mode === 'shuffle' ? [...pnls] : [];
  const progressEvery = Math.max(1, Math.floor(iterations / 40));
  let cancelled = false;

  for (let it = 0; it < iterations; it++) {
    if (shouldCancel && it % 200 === 0 && shouldCancel()) {
      cancelled = true;
      break;
    }

    if (mode === 'shuffle') {
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = work[i];
        work[i] = work[j];
        work[j] = tmp;
      }
    }

    let eq = initialCapital;
    let peak = initialCapital;
    let maxDdUsd = 0;
    let maxDdPct = 0;
    let breachedDd = false;
    let breachedLoss = false;

    const cp0 = cpSet.get(0);
    if (cp0 !== undefined) cpValues[cp0].push(eq);

    for (let step = 1; step <= n; step++) {
      const p = mode === 'shuffle' ? work[step - 1] : pnls[Math.floor(rng() * n)];
      eq += p;
      if (eq > peak) peak = eq;
      const ddUsd = peak - eq;
      const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
      if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
      if (ddPct >= drawdownLimitPct) breachedDd = true;
      if (eq <= lossFloorEquity) breachedLoss = true;

      const cpIdx = cpSet.get(step);
      if (cpIdx !== undefined) cpValues[cpIdx].push(eq);
    }

    maxDdsUsd.push(maxDdUsd);
    maxDdsPct.push(maxDdPct);
    finalEquities.push(eq);
    if (breachedDd) hitDdLimit++;
    if (breachedLoss) hitLossLimit++;

    if (onProgress && (it + 1) % progressEvery === 0) {
      onProgress(it + 1, iterations);
    }
  }

  if (onProgress && !cancelled) onProgress(iterations, iterations);

  const completed = maxDdsPct.length;
  const fanSeries: FanPoint[] = checkpoints.map((step, i) => {
    const arr = [...cpValues[i]].sort((a, b) => a - b);
    return {
      step,
      p5: percentileLinear(arr, 0.05) ?? initialCapital,
      p25: percentileLinear(arr, 0.25) ?? initialCapital,
      p50: percentileLinear(arr, 0.5) ?? initialCapital,
      p75: percentileLinear(arr, 0.75) ?? initialCapital,
      p95: percentileLinear(arr, 0.95) ?? initialCapital,
    };
  });

  const sortedDdPct = [...maxDdsPct].sort((a, b) => a - b);
  const sortedDdUsd = [...maxDdsUsd].sort((a, b) => a - b);
  const sortedFinEq = [...finalEquities].sort((a, b) => a - b);

  // Build 12-bin max drawdown histogram
  const ddHistogram: McDrawdownBin[] = [];
  if (sortedDdPct.length > 0) {
    const lo = sortedDdPct[0];
    const hi = sortedDdPct[sortedDdPct.length - 1];
    const span = Math.max(0.5, hi - lo);
    const binCount = 12;
    const width = span / binCount;
    for (let b = 0; b < binCount; b++) {
      const minPct = lo + b * width;
      const maxPct = b === binCount - 1 ? hi : lo + (b + 1) * width;
      ddHistogram.push({
        label: `${minPct.toFixed(1)}–${maxPct.toFixed(1)}%`,
        minPct,
        maxPct,
        count: 0,
      });
    }
    for (const d of sortedDdPct) {
      let idx = Math.floor((d - lo) / width);
      if (idx >= binCount) idx = binCount - 1;
      if (idx < 0) idx = 0;
      ddHistogram[idx].count++;
    }
  }

  return {
    mode,
    iterations: completed,
    seed,
    tradeCount: n,
    initialCapital,
    cancelled,
    fanSeries,
    maxDdPctP50: percentileLinear(sortedDdPct, 0.5),
    maxDdPctP95: percentileLinear(sortedDdPct, 0.95),
    maxDdPctP99: percentileLinear(sortedDdPct, 0.99),
    maxDdUsdP50: percentileLinear(sortedDdUsd, 0.5),
    maxDdUsdP95: percentileLinear(sortedDdUsd, 0.95),
    maxDdUsdP99: percentileLinear(sortedDdUsd, 0.99),
    probHitDrawdownLimit: completed > 0 ? hitDdLimit / completed : null,
    probHitAccountLossLimit: completed > 0 ? hitLossLimit / completed : null,
    finalEquityP5: percentileLinear(sortedFinEq, 0.05),
    finalEquityP50: percentileLinear(sortedFinEq, 0.5),
    finalEquityP95: percentileLinear(sortedFinEq, 0.95),
    ddHistogram,
  };
}
