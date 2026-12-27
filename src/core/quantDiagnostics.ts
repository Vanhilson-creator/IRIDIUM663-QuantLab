/**
 * Institutional quantitative diagnostics, anti-overfitting statistics,
 * block-bootstrap simulation, VaR/CVaR, risk-parity allocation, MAE/MFE
 * stop-target frontier, and live market-data connector client.
 */
import {
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar,
  DatasetManifest,
  Instrument,
  Timeframe,
  Trade,
} from '../types/quant';
import { computeDatasetFingerprint, validateBarsQuality } from './dataEngine';
import {
  createRng,
  excessKurtosis,
  getEasternParts,
  isRthEastern,
  makeId,
  mean,
  percentile,
  roundToTick,
  skewness,
  stdDev,
} from './math';

/** Standard normal CDF Φ(x) via Abramowitz-Stegun 26.2.17 approximation (error < 7.5e-8). */
export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.31938153 +
      t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

/** Euler-Mascheroni constant for Deflated Sharpe expected maximum calculation. */
const EULER_GAMMA = 0.5772156649015329;

/** Approximate inverse standard normal Φ^-1(p) via Beasley-Springer/Acklam. */
export function normalInv(p: number): number {
  const clamped = Math.min(1 - 1e-9, Math.max(1e-9, p));
  if (clamped < 0.5) return -normalInv(1 - clamped);
  const t = Math.sqrt(-2 * Math.log(1 - clamped));
  const c0 = 2.515517;
  const c1 = 0.802853;
  const c2 = 0.010328;
  const d1 = 1.432788;
  const d2 = 0.189269;
  const d3 = 0.001308;
  return t - (c0 + c1 * t + c2 * t * t) / (1 + d1 * t + d2 * t * t + d3 * t * t * t);
}

export interface OverfittingStats {
  nObs: number;
  observedSharpe: number;
  dailySkew: number;
  dailyExcessKurtosis: number;
  psrPct: number; // Probabilistic Sharpe Ratio vs benchmark 0
  dsrPct: number; // Deflated Sharpe Ratio adjusted for N trials
  expectedMaxSharpeNull: number;
  trialsAssumed: number;
  dailyVar95Pct: number;
  dailyCvar95Pct: number;
  dailyVar99Pct: number;
  verdict: 'ROBUST' | 'CAUTION' | 'LIKELY_OVERFIT' | 'INSUFFICIENT_DATA';
}

export function extractDailyReturnsFromEquity(
  equityCurve: BacktestRunArtifacts['equityCurve']
): number[] {
  const dayEq = new Map<string, number>();
  for (const pt of equityCurve) {
    dayEq.set(pt.timestampUtc.slice(0, 10), pt.equity);
  }
  const days = Array.from(dayEq.keys()).sort();
  const rets: number[] = [];
  for (let i = 1; i < days.length; i++) {
    const prev = dayEq.get(days[i - 1])!;
    const cur = dayEq.get(days[i])!;
    if (prev > 0) rets.push((cur - prev) / prev);
  }
  return rets;
}

export function computeVarCvar(
  dailyReturns: number[],
  confidence = 0.95
): { varPct: number; cvarPct: number } {
  if (dailyReturns.length < 3) return { varPct: 0, cvarPct: 0 };
  const tailPct = (1 - confidence) * 100;
  const cutoff = percentile(dailyReturns, tailPct);
  const tail = dailyReturns.filter((r) => r <= cutoff);
  const cvar = tail.length > 0 ? mean(tail) : cutoff;
  return {
    varPct: Math.abs(Math.min(0, cutoff)) * 100,
    cvarPct: Math.abs(Math.min(0, cvar)) * 100,
  };
}

/**
 * Bailey & López de Prado (2012, 2014) Probabilistic & Deflated Sharpe Ratio.
 */
export function computeOverfittingStats(
  dailyReturns: number[],
  observedAnnualSharpe: number | null,
  trialsAssumed = 12
): OverfittingStats {
  const nObs = dailyReturns.length;
  const srAnnual = observedAnnualSharpe ?? 0;
  const srDaily = srAnnual / Math.sqrt(252);
  const skew = skewness(dailyReturns);
  const exKurt = excessKurtosis(dailyReturns);
  const kurt = exKurt + 3; // total kurtosis for PSR denominator

  const { varPct: var95, cvarPct: cvar95 } = computeVarCvar(dailyReturns, 0.95);
  const { varPct: var99 } = computeVarCvar(dailyReturns, 0.99);

  if (nObs < 10 || !Number.isFinite(srAnnual)) {
    return {
      nObs,
      observedSharpe: srAnnual,
      dailySkew: skew,
      dailyExcessKurtosis: exKurt,
      psrPct: 50,
      dsrPct: 50,
      expectedMaxSharpeNull: 0,
      trialsAssumed,
      dailyVar95Pct: var95,
      dailyCvar95Pct: cvar95,
      dailyVar99Pct: var99,
      verdict: 'INSUFFICIENT_DATA',
    };
  }

  // Variance of Sharpe estimator under non-normal returns
  const srDenomSq = Math.max(1e-6, 1 - skew * srDaily + ((kurt - 1) / 4) * srDaily * srDaily);
  const srStd = Math.sqrt(srDenomSq / Math.max(1, nObs - 1));
  const zPsr = srDaily / srStd;
  const psrPct = normalCdf(zPsr) * 100;

  // Expected maximum Sharpe ratio across N independent trials under null SR=0
  const n = Math.max(2, trialsAssumed);
  const dailyTrailStd = 0.45 / Math.sqrt(252);
  const srStarDaily =
    dailyTrailStd *
    ((1 - EULER_GAMMA) * normalInv(1 - 1 / n) + EULER_GAMMA * normalInv(1 - 1 / (n * Math.E)));
  const zDsr = (srDaily - srStarDaily) / srStd;
  const dsrPct = normalCdf(zDsr) * 100;

  let verdict: OverfittingStats['verdict'] = 'CAUTION';
  if (dsrPct >= 85 && psrPct >= 95) verdict = 'ROBUST';
  else if (dsrPct < 45 || srAnnual <= 0) verdict = 'LIKELY_OVERFIT';

  return {
    nObs,
    observedSharpe: srAnnual,
    dailySkew: skew,
    dailyExcessKurtosis: exKurt,
    psrPct,
    dsrPct,
    expectedMaxSharpeNull: srStarDaily * Math.sqrt(252),
    trialsAssumed: n,
    dailyVar95Pct: var95,
    dailyCvar95Pct: cvar95,
    dailyVar99Pct: var99,
    verdict,
  };
}

export interface BlockBootstrapSummary {
  blockSize: number;
  iterations: number;
  medianFinalPnl: number;
  p5FinalPnl: number;
  p95FinalPnl: number;
  medianMaxDdPct: number;
  p95MaxDdPct: number;
  p99MaxDdPct: number;
  ruinProb20Pct: number;
}

/**
 * Moving-block bootstrap Monte Carlo preserving serial loss/win streaks and vol clustering.
 */
export function computeBlockBootstrap(
  trades: Trade[],
  initialCapital: number,
  blockSize = 4,
  iterations = 400,
  seed = 663
): BlockBootstrapSummary {
  const n = trades.length;
  if (n < 4) {
    return {
      blockSize,
      iterations,
      medianFinalPnl: 0,
      p5FinalPnl: 0,
      p95FinalPnl: 0,
      medianMaxDdPct: 0,
      p95MaxDdPct: 0,
      p99MaxDdPct: 0,
      ruinProb20Pct: 0,
    };
  }
  const rng = createRng(seed);
  const pnls = trades.map((t) => t.netPnl);
  const bSize = Math.max(1, Math.min(blockSize, Math.floor(n / 2)));
  const maxStart = n - bSize;
  const finalPnls: number[] = [];
  const maxDds: number[] = [];
  let ruins = 0;

  for (let it = 0; it < iterations; it++) {
    let eq = initialCapital;
    let peak = initialCapital;
    let maxDdPct = 0;
    let ruined = false;
    let drawn = 0;

    while (drawn < n) {
      const start = Math.floor(rng() * (maxStart + 1));
      for (let k = 0; k < bSize && drawn < n; k++) {
        eq += pnls[start + k];
        drawn++;
        if (eq > peak) peak = eq;
        const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
        if (dd > maxDdPct) maxDdPct = dd;
        if (eq <= initialCapital * 0.8) ruined = true;
      }
    }
    finalPnls.push(eq - initialCapital);
    maxDds.push(maxDdPct);
    if (ruined) ruins++;
  }

  return {
    blockSize: bSize,
    iterations,
    medianFinalPnl: percentile(finalPnls, 50),
    p5FinalPnl: percentile(finalPnls, 5),
    p95FinalPnl: percentile(finalPnls, 95),
    medianMaxDdPct: percentile(maxDds, 50),
    p95MaxDdPct: percentile(maxDds, 95),
    p99MaxDdPct: percentile(maxDds, 99),
    ruinProb20Pct: (ruins / iterations) * 100,
  };
}

export interface FrontierRow {
  label: string;
  stopCapDollars: number;
  clippedWinners: number;
  savedLosers: number;
  simulatedNetPnl: number;
  deltaVsActual: number;
}

/**
 * MAE/MFE Stop Frontier: estimates impact of imposing a tighter hard dollar stop cap
 * based on each historical trade's realized intratrade Maximum Adverse Excursion.
 */
export function computeStopFrontier(trades: Trade[]): FrontierRow[] {
  if (trades.length < 5) return [];
  const maes = trades.map((t) => Math.abs(t.maeCurrency)).filter((v) => v > 0);
  if (maes.length < 5) return [];
  const actualTotal = trades.reduce((acc, t) => acc + t.netPnl, 0);
  const quantiles = [40, 55, 70, 80, 90, 95];
  const rows: FrontierRow[] = [];

  for (const q of quantiles) {
    const cap = Math.round(percentile(maes, q));
    if (cap <= 0) continue;
    let simPnl = 0;
    let clippedWinners = 0;
    let savedLosers = 0;
    for (const t of trades) {
      const maeAbs = Math.abs(t.maeCurrency);
      if (maeAbs >= cap) {
        if (t.netPnl > 0) {
          clippedWinners++;
          simPnl += -cap - t.totalFees;
        } else {
          if (t.netPnl < -cap - t.totalFees) {
            savedLosers++;
            simPnl += -cap - t.totalFees;
          } else {
            simPnl += t.netPnl;
          }
        }
      } else {
        simPnl += t.netPnl;
      }
    }
    rows.push({
      label: `P${q} MAE Cap`,
      stopCapDollars: cap,
      clippedWinners,
      savedLosers,
      simulatedNetPnl: Number(simPnl.toFixed(2)),
      deltaVsActual: Number((simPnl - actualTotal).toFixed(2)),
    });
  }
  return rows;
}

/**
 * Risk-Parity (Inverse-Volatility) weights normalized to sum to activeCount (comparable scale).
 */
export function computeInverseVolWeights(
  runs: Array<{ summary: BacktestRunSummary; artifacts: BacktestRunArtifacts }>,
  targetTotalWeight = 3
): Record<string, number> {
  const rawInv: Array<{ id: string; invVol: number }> = [];
  for (const r of runs) {
    const rets = extractDailyReturnsFromEquity(r.artifacts.equityCurve);
    const sd = stdDev(rets);
    if (sd > 1e-8) {
      rawInv.push({ id: r.summary.id, invVol: 1 / sd });
    }
  }
  const sumInv = rawInv.reduce((acc, x) => acc + x.invVol, 0);
  const out: Record<string, number> = {};
  if (sumInv <= 0) {
    runs.forEach((r) => {
      out[r.summary.id] = Number((targetTotalWeight / Math.max(1, runs.length)).toFixed(2));
    });
    return out;
  }
  for (const x of rawInv) {
    out[x.id] = Number(((x.invVol / sumInv) * targetTotalWeight).toFixed(2));
  }
  return out;
}

export interface LiveFetchResponse {
  symbol: string;
  exchangeName: string;
  exchangeTimezone: string;
  currency: string;
  instrumentType: string;
  interval: string;
  range: string;
  source: string;
  fetchedAtUtc: string;
  bars: Bar[];
}

export async function fetchRealMarketDataset(opts: {
  symbol: string;
  interval: Timeframe;
  range: '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y' | '2y';
  instruments: Instrument[];
  existingDatasets: DatasetManifest[];
}): Promise<{ manifest: DatasetManifest; bars: Bar[]; exchangeName: string; source: string }> {
  const sym = opts.symbol.trim().toUpperCase();
  const safeInterval = opts.interval === '1m' ? '5m' : opts.interval;
  const resp = await fetch(
    `/api/market-data?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(safeInterval)}&range=${encodeURIComponent(opts.range)}`
  );
  const data = (await resp.json()) as LiveFetchResponse & { error?: string };
  if (!resp.ok || data.error) {
    throw new Error(data.error || `Market data request failed (HTTP ${resp.status}).`);
  }

  // Match to existing futures spec if symbol starts with MES/MNQ/ES/NQ, otherwise build sensible spec fallback
  const rootGuess = sym.replace(/=F$/, '').replace(/=X$/, '');
  const matchedInst =
    opts.instruments.find((i) => i.symbol.toUpperCase() === rootGuess) ||
    opts.instruments.find((i) => i.symbol.toUpperCase() === 'ES' && sym === 'ES=F') ||
    opts.instruments.find((i) => i.symbol.toUpperCase() === 'NQ' && sym === 'NQ=F') ||
    opts.instruments[0];
  const isFutures = sym.endsWith('=F') && matchedInst.tickSize > 0;
  const snapPx = (p: number) => (isFutures ? roundToTick(p, matchedInst.tickSize) : p);

  const mappedBars: Bar[] = data.bars.map((b) => ({
    instrumentId: matchedInst.id,
    symbol: sym,
    timestampUtc: b.timestampUtc,
    timeSec: b.timeSec,
    open: snapPx(b.open),
    high: Math.max(snapPx(b.high), snapPx(b.open), snapPx(b.close)),
    low: Math.min(snapPx(b.low), snapPx(b.open), snapPx(b.close)),
    close: snapPx(b.close),
    volume: b.volume,
    timeframe: safeInterval as Timeframe,
    sessionId: isRthEastern(b.timestampUtc, matchedInst.rthStartEt, matchedInst.rthEndEt) ? 'RTH' : 'ETH',
  }));

  const { bars: cleanBars, report, transformLog } = validateBarsQuality(
    mappedBars,
    safeInterval as Timeframe,
    true
  );
  const id = makeId('DS-LIVE');
  const fingerprint = await computeDatasetFingerprint(cleanBars, `${id}|${sym}|${safeInterval}|${data.range}`);
  const sameCount = opts.existingDatasets.filter((d) => d.symbol.toUpperCase() === sym && d.timeframe === safeInterval).length;

  const manifest: DatasetManifest = {
    id,
    name: `${sym} Live · ${safeInterval} (${data.range})`,
    instrumentId: matchedInst.id,
    symbol: sym,
    sourceType: 'imported',
    sourceLabel: `${data.source} · ${data.exchangeName} (${data.currency})`,
    timeframe: safeInterval as Timeframe,
    timezone: 'UTC',
    dateStartUtc: cleanBars[0].timestampUtc,
    dateEndUtc: cleanBars[cleanBars.length - 1].timestampUtc,
    rowCount: cleanBars.length,
    version: sameCount + 1,
    fingerprint,
    importedAtUtc: data.fetchedAtUtc,
    isContinuous: sym.endsWith('=F'),
    rollMethodology: sym.endsWith('=F')
      ? 'Vendor front-month continuous series (not back-adjusted; verify roll gaps before live deployment).'
      : `Spot / ETF / Cash series (${data.exchangeTimezone}).`,
    transformLog: [
      `Fetched ${cleanBars.length} real bars from ${data.source} (${sym}, ${safeInterval}, ${data.range}).`,
      ...transformLog,
    ],
    qualityReport: report,
    status: report.qualityScore >= 85 ? 'validated' : 'flagged',
  };

  return {
    manifest,
    bars: cleanBars,
    exchangeName: data.exchangeName,
    source: data.source,
  };
}

interface CompactSnapshotPayload {
  symbol: string;
  instrumentId: string;
  timeframe: Timeframe;
  exchangeName: string;
  source: string;
  fetchedAtUtc: string;
  beforeScore: number;
  afterScore: number;
  spikesRepaired: number;
  zeroVolFlatDropped: number;
  duplicatesRemoved: number;
  rthBars: number;
  ethBars: number;
  rows: Array<[number, number, number, number, number, number, number]>;
}

/**
 * Loads the bundled verified 60-day 5m ES=F or MES=F snapshot from /data/*.json,
 * re-validates via CME-aware validateBarsQuality, and produces a ready-to-save dataset.
 */
export async function loadVerified5mFuturesSnapshot(
  symbol: 'ES=F' | 'MES=F',
  instruments: Instrument[]
): Promise<{ manifest: DatasetManifest; bars: Bar[] }> {
  const file = symbol === 'ES=F' ? '/data/es_5m_60d.json' : '/data/mes_5m_60d.json';
  const id = symbol === 'ES=F' ? 'ds-es-5m-60d' : 'ds-mes-5m-60d';
  const root = symbol === 'ES=F' ? 'ES' : 'MES';
  const resp = await fetch(file);
  if (!resp.ok) {
    throw new Error(`Failed to load verified snapshot ${file} (HTTP ${resp.status}).`);
  }
  const snap = (await resp.json()) as CompactSnapshotPayload;
  const matchedInst =
    instruments.find((i) => i.symbol.toUpperCase() === root) ||
    instruments.find((i) => i.id === snap.instrumentId) ||
    instruments[0];

  const mappedBars: Bar[] = snap.rows.map(([timeSec, open, high, low, close, volume, isRth]) => ({
    instrumentId: matchedInst.id,
    symbol,
    timestampUtc: new Date(timeSec * 1000).toISOString(),
    timeSec,
    open,
    high,
    low,
    close,
    volume,
    timeframe: '5m',
    sessionId: isRth === 1 ? 'RTH' : 'ETH',
  }));

  const { bars: cleanBars, report, transformLog } = validateBarsQuality(mappedBars, '5m', true);
  const fingerprint = await computeDatasetFingerprint(cleanBars, `${id}|${symbol}|5m|60d`);

  const manifest: DatasetManifest = {
    id,
    name: `${symbol} · 5m (60d repaired snapshot)`,
    instrumentId: matchedInst.id,
    symbol,
    sourceType: 'imported',
    sourceLabel: `Repaired snapshot (${snap.spikesRepaired} wicks modified) · ${snap.source} · ${snap.exchangeName}`,
    timeframe: '5m',
    timezone: 'UTC',
    dateStartUtc: cleanBars[0].timestampUtc,
    dateEndUtc: cleanBars[cleanBars.length - 1].timestampUtc,
    rowCount: cleanBars.length,
    version: 1,
    fingerprint,
    importedAtUtc: snap.fetchedAtUtc,
    isContinuous: true,
    rollMethodology: 'Repaired snapshot (front-month continuous 5m; 0.25 tick-snapped, forming ticks dropped, RTH/ETH ET tagged, wick spikes repaired prior to bundling).',
    transformLog: [
      `Loaded ${cleanBars.length} real 5m ${symbol} bars from repaired snapshot (${snap.rthBars} RTH / ${snap.ethBars} ETH).`,
      `Snapshot build hygiene pass (repaired snapshot): repaired ${snap.spikesRepaired} isolated spike wick(s), removed ${snap.zeroVolFlatDropped} flat zero-vol bar(s), ${snap.duplicatesRemoved} duplicate(s).`,
      ...transformLog,
    ],
    suspectSpikeCount: report.suspectSpikeCount ?? 0,
    suspectSpikeTimestamps: report.suspectSpikeTimestamps ?? [],
    qualityReport: report,
    status: report.qualityScore >= 85 ? 'validated' : 'flagged',
  };

  return { manifest, bars: cleanBars };
}

export interface RegimeBucket {
  label: string;
  count: number;
  winRatePct: number;
  expectancy: number;
  netPnl: number;
}

export interface RegimeAttributionResult {
  trendBuckets: RegimeBucket[];
  volBuckets: RegimeBucket[];
  sampleMatched: number;
}

/**
 * Classifies each trade's entry market state using real bars:
 * - Kaufman Efficiency Ratio (KER 14): |C_t - C_{t-14}| / sum(|C_i - C_{i-1}|) -> TREND vs CHOP
 * - ATR(14) percentile relative to trailing 80 bars -> LOW / NORMAL / HIGH VOL
 */
export function computeRegimeAttribution(
  trades: Trade[],
  bars: Bar[]
): RegimeAttributionResult {
  if (trades.length === 0 || bars.length < 25) {
    return { trendBuckets: [], volBuckets: [], sampleMatched: 0 };
  }

  const timeIndex = new Map<string, number>();
  for (let i = 0; i < bars.length; i++) {
    timeIndex.set(bars[i].timestampUtc, i);
  }
  const timeSecArr = bars.map((b) => b.timeSec);

  const findBarIdx = (iso: string): number => {
    const exact = timeIndex.get(iso);
    if (exact !== undefined) return exact;
    const targetSec = Math.floor(new Date(iso).getTime() / 1000);
    // Binary search nearest bar <= targetSec
    let lo = 0;
    let hi = timeSecArr.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (timeSecArr[mid] <= targetSec) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  };

  // Precompute TR array for fast ATR(14)
  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    const p = bars[i - 1].close;
    tr.push(Math.max(b.high - b.low, Math.abs(b.high - p), Math.abs(b.low - p)));
  }

  const atrAt = (idx: number): number => {
    const start = Math.max(0, idx - 13);
    let s = 0;
    for (let i = start; i <= idx; i++) s += tr[i];
    return s / (idx - start + 1);
  };

  const trendMap = new Map<string, Trade[]>();
  const volMap = new Map<string, Trade[]>();
  let matched = 0;

  for (const t of trades) {
    const idx = findBarIdx(t.entryTimeUtc);
    if (idx < 15) continue;
    matched++;

    // Kaufman Efficiency Ratio (14 bars)
    const netMove = Math.abs(bars[idx].close - bars[idx - 14].close);
    let pathSum = 0;
    for (let i = idx - 13; i <= idx; i++) {
      pathSum += Math.abs(bars[i].close - bars[i - 1].close);
    }
    const ker = pathSum > 0 ? netMove / pathSum : 0;
    const tLabel =
      ker >= 0.45 ? 'TREND (KER≥0.45)' : ker >= 0.25 ? 'TRANSITION (0.25–0.45)' : 'CHOP (KER<0.25)';
    const tList = trendMap.get(tLabel) || [];
    tList.push(t);
    trendMap.set(tLabel, tList);

    // Trailing ATR percentile (last 80 bars)
    const curAtr = atrAt(idx);
    const winStart = Math.max(14, idx - 80);
    let below = 0;
    let total = 0;
    for (let i = winStart; i <= idx; i++) {
      if (atrAt(i) <= curAtr) below++;
      total++;
    }
    const pctRank = total > 0 ? (below / total) * 100 : 50;
    const vLabel =
      pctRank >= 70 ? 'HIGH VOL (P≥70)' : pctRank <= 30 ? 'LOW VOL (P≤30)' : 'MID VOL (P30–70)';
    const vList = volMap.get(vLabel) || [];
    vList.push(t);
    volMap.set(vLabel, vList);
  }

  const toBuckets = (m: Map<string, Trade[]>, order: string[]): RegimeBucket[] =>
    order
      .filter((k) => (m.get(k)?.length || 0) > 0)
      .map((label) => {
        const list = m.get(label)!;
        const wins = list.filter((x) => x.netPnl > 0).length;
        const sum = list.reduce((a, x) => a + x.netPnl, 0);
        return {
          label,
          count: list.length,
          winRatePct: (wins / list.length) * 100,
          expectancy: sum / list.length,
          netPnl: sum,
        };
      });

  return {
    trendBuckets: toBuckets(trendMap, [
      'TREND (KER≥0.45)',
      'TRANSITION (0.25–0.45)',
      'CHOP (KER<0.25)',
    ]),
    volBuckets: toBuckets(volMap, ['HIGH VOL (P≥70)', 'MID VOL (P30–70)', 'LOW VOL (P≤30)']),
    sampleMatched: matched,
  };
}

export interface ExperimentOverfitMetrics {
  pboPct: number; // Probability of Backtest Overfitting estimate (0-100)
  dsrPct: number; // Deflated Sharpe Ratio on best IS/OOS variant
  bestIsSharpe: number;
  oosSharpe: number | null;
  degradationPct: number | null;
  verdict: 'ROBUST' | 'CAUTION' | 'LIKELY_OVERFIT';
}

/**
 * Estimates Probability of Backtest Overfitting (PBO) and Deflated Sharpe Ratio (DSR)
 * for an optimization experiment across its IS, VAL, OOS, and walk-forward windows.
 */
export function computeExperimentOverfitMetrics(exp: {
  totalVariantsAttempted: number;
  variants: Array<{
    splitLabel: 'IS' | 'VAL' | 'OOS';
    sharpeRatio: number | null;
    netPnl: number;
    tradeCount: number;
  }>;
  walkForwardWindows?: Array<{
    isNetPnl: number;
    oosNetPnl: number;
    efficiencyRatio: number | null;
  }>;
}): ExperimentOverfitMetrics {
  const isVars = exp.variants.filter((v) => v.splitLabel === 'IS');
  const valVars = exp.variants.filter((v) => v.splitLabel === 'VAL');
  const oosVars = exp.variants.filter((v) => v.splitLabel === 'OOS');

  const bestIs = [...isVars].sort((a, b) => (b.sharpeRatio ?? -99) - (a.sharpeRatio ?? -99))[0];
  const bestIsSharpe = bestIs?.sharpeRatio ?? 0;
  const oosSharpe = oosVars[0]?.sharpeRatio ?? valVars[0]?.sharpeRatio ?? null;

  let pboScore = 50;
  if (exp.walkForwardWindows && exp.walkForwardWindows.length > 0) {
    const failed = exp.walkForwardWindows.filter((w) => w.oosNetPnl <= 0).length;
    const negEff = exp.walkForwardWindows.filter((w) => (w.efficiencyRatio ?? 0) < 0.35).length;
    pboScore = Math.min(98, Math.max(5, ((failed * 0.65 + negEff * 0.35) / exp.walkForwardWindows.length) * 100));
  } else if (oosSharpe !== null && bestIsSharpe > 0) {
    const ratio = oosSharpe / bestIsSharpe;
    // If OOS matches/beats IS -> low PBO (~15%). If OOS flips negative -> high PBO (~85%+).
    if (ratio >= 0.85) pboScore = 15;
    else if (ratio >= 0.5) pboScore = 35;
    else if (ratio >= 0.2) pboScore = 58;
    else if (ratio >= 0) pboScore = 76;
    else pboScore = 92;
  } else if (oosSharpe !== null && oosSharpe <= 0) {
    pboScore = 88;
  }

  // Approximate DSR from best IS Sharpe & trial count (assuming ~60 daily periods)
  const trials = Math.max(2, exp.totalVariantsAttempted);
  const srStdDaily = Math.sqrt(1 / Math.max(20, (bestIs?.tradeCount || 30)));
  const srDaily = bestIsSharpe / Math.sqrt(252);
  const trialStd = 0.45 / Math.sqrt(252);
  const srStar =
    trialStd *
    ((1 - EULER_GAMMA) * normalInv(1 - 1 / trials) + EULER_GAMMA * normalInv(1 - 1 / (trials * Math.E)));
  const dsrPct = normalCdf((srDaily - srStar) / srStdDaily) * 100;

  const degradationPct =
    oosSharpe !== null && bestIsSharpe > 0.05
      ? Number((((oosSharpe - bestIsSharpe) / bestIsSharpe) * 100).toFixed(1))
      : null;

  let verdict: ExperimentOverfitMetrics['verdict'] = 'CAUTION';
  if (pboScore <= 35 && dsrPct >= 70 && (oosSharpe ?? 0) > 0) verdict = 'ROBUST';
  else if (pboScore >= 65 || (oosSharpe ?? 0) < 0 || dsrPct < 40) verdict = 'LIKELY_OVERFIT';

  return {
    pboPct: Number(pboScore.toFixed(1)),
    dsrPct: Number(dsrPct.toFixed(1)),
    bestIsSharpe,
    oosSharpe,
    degradationPct,
    verdict,
  };
}

export interface SlippageSweepPoint {
  extraTicksPerSide: number;
  label: string;
  netPnl: number;
  returnPct: number;
  profitFactor: number | null;
  expectancy: number;
  winRatePct: number;
  extraCostTotal: number;
}

/**
 * Deterministic adverse slippage stress sweep across extra ticks/side.
 * Re-prices every historical trade using its actual contract quantity and instrument tick value.
 */
export function computeSlippageSweep(
  trades: Trade[],
  tickValue: number,
  initialCapital: number,
  extraTicksList: number[] = [0, 0.5, 1, 1.5, 2, 3, 4, 5]
): { rows: SlippageSweepPoint[]; breakEvenExtraTicks: number } {
  if (trades.length === 0 || tickValue <= 0) {
    return { rows: [], breakEvenExtraTicks: 0 };
  }
  const roundTurnSides = trades.reduce((acc, t) => acc + t.quantity * 2, 0);
  const baseNet = trades.reduce((acc, t) => acc + t.netPnl, 0);
  const breakEvenExtraTicks =
    roundTurnSides > 0 && baseNet > 0 ? baseNet / (roundTurnSides * tickValue) : 0;

  const rows: SlippageSweepPoint[] = extraTicksList.map((extra) => {
    const costPerSide = extra * tickValue;
    let grossWin = 0;
    let grossLoss = 0;
    let wins = 0;
    let totalNet = 0;
    let extraCostTotal = 0;

    for (const t of trades) {
      const extraCost = costPerSide * t.quantity * 2;
      extraCostTotal += extraCost;
      const adj = t.netPnl - extraCost;
      totalNet += adj;
      if (adj > 0) {
        grossWin += adj;
        wins += 1;
      } else if (adj < 0) {
        grossLoss += Math.abs(adj);
      }
    }

    return {
      extraTicksPerSide: extra,
      label: extra === 0 ? 'Base' : `+${extra}t`,
      netPnl: Number(totalNet.toFixed(2)),
      returnPct: initialCapital > 0 ? Number(((totalNet / initialCapital) * 100).toFixed(2)) : 0,
      profitFactor: grossLoss > 1e-8 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? null : 0,
      expectancy: Number((totalNet / trades.length).toFixed(2)),
      winRatePct: Number(((wins / trades.length) * 100).toFixed(1)),
      extraCostTotal: Number(extraCostTotal.toFixed(2)),
    };
  });

  return { rows, breakEvenExtraTicks };
}

export interface RollingEdgePoint {
  tradeNum: number;
  label: string;
  rollingExp: number;
  rollingWinPct: number;
  rollingPf: number;
  cumPnl: number;
}

/**
 * Chronological rolling trade expectancy, win rate, and profit factor drift.
 */
export function computeRollingEdge(
  trades: Trade[],
  requestedWindow = 20
): { windowSize: number; series: RollingEdgePoint[] } {
  if (trades.length < 6) {
    return { windowSize: 0, series: [] };
  }
  const sorted = [...trades].sort((a, b) => Date.parse(a.exitTimeUtc) - Date.parse(b.exitTimeUtc));
  const winSize = Math.min(requestedWindow, Math.max(5, Math.floor(sorted.length / 2)));
  const series: RollingEdgePoint[] = [];
  let cumPnl = 0;

  for (let i = 0; i < sorted.length; i++) {
    cumPnl += sorted[i].netPnl;
    if (i < winSize - 1) continue;
    let sum = 0;
    let wins = 0;
    let gWin = 0;
    let gLoss = 0;
    for (let j = i - winSize + 1; j <= i; j++) {
      const p = sorted[j].netPnl;
      sum += p;
      if (p > 0) {
        wins += 1;
        gWin += p;
      } else if (p < 0) {
        gLoss += Math.abs(p);
      }
    }
    series.push({
      tradeNum: i + 1,
      label: `#${i + 1}`,
      rollingExp: Number((sum / winSize).toFixed(2)),
      rollingWinPct: Number(((wins / winSize) * 100).toFixed(1)),
      rollingPf: gLoss > 1e-8 ? Number(Math.min(6, gWin / gLoss).toFixed(2)) : gWin > 0 ? 6 : 0,
      cumPnl: Number(cumPnl.toFixed(2)),
    });
  }

  return { windowSize: winSize, series };
}

export interface SessionCell {
  weekday: string;
  hourEt: number;
  count: number;
  winRatePct: number;
  netPnl: number;
  expectancy: number;
}

export interface SessionHeatmapResult {
  weekdays: string[];
  hours: number[];
  cells: Record<string, SessionCell>;
  maxAbsPnl: number;
  bestHour: { hourEt: number; netPnl: number; count: number; winRatePct: number } | null;
  worstHour: { hourEt: number; netPnl: number; count: number; winRatePct: number } | null;
}

/**
 * ET Entry Hour x Weekday edge attribution matrix.
 */
export function computeSessionHeatmap(trades: Trade[]): SessionHeatmapResult {
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const cellMap: Record<string, { weekday: string; hourEt: number; count: number; wins: number; netPnl: number }> = {};
  const hourAgg: Record<number, { count: number; wins: number; netPnl: number }> = {};
  const hourSet = new Set<number>();

  for (const t of trades) {
    const { weekday, hour } = getEasternParts(t.entryTimeUtc);
    const wd = weekdays.includes(weekday) ? weekday : 'Mon';
    hourSet.add(hour);
    const key = `${wd}-${hour}`;
    if (!cellMap[key]) cellMap[key] = { weekday: wd, hourEt: hour, count: 0, wins: 0, netPnl: 0 };
    cellMap[key].count += 1;
    if (t.netPnl > 0) cellMap[key].wins += 1;
    cellMap[key].netPnl += t.netPnl;

    if (!hourAgg[hour]) hourAgg[hour] = { count: 0, wins: 0, netPnl: 0 };
    hourAgg[hour].count += 1;
    if (t.netPnl > 0) hourAgg[hour].wins += 1;
    hourAgg[hour].netPnl += t.netPnl;
  }

  const cells: Record<string, SessionCell> = {};
  let maxAbsPnl = 1;
  for (const [k, c] of Object.entries(cellMap)) {
    const net = Number(c.netPnl.toFixed(2));
    maxAbsPnl = Math.max(maxAbsPnl, Math.abs(net));
    cells[k] = {
      weekday: c.weekday,
      hourEt: c.hourEt,
      count: c.count,
      winRatePct: c.count > 0 ? Number(((c.wins / c.count) * 100).toFixed(1)) : 0,
      netPnl: net,
      expectancy: c.count > 0 ? Number((net / c.count).toFixed(2)) : 0,
    };
  }

  const hours = Array.from(hourSet).sort((a, b) => a - b);
  const hourList = hours.map((h) => ({
    hourEt: h,
    netPnl: Number(hourAgg[h].netPnl.toFixed(2)),
    count: hourAgg[h].count,
    winRatePct: hourAgg[h].count > 0 ? Number(((hourAgg[h].wins / hourAgg[h].count) * 100).toFixed(1)) : 0,
  }));
  const qualified = hourList.filter((h) => h.count >= 2);
  const pool = qualified.length > 0 ? qualified : hourList;
  const bestHour = pool.length > 0 ? [...pool].sort((a, b) => b.netPnl - a.netPnl)[0] : null;
  const worstHour = pool.length > 0 ? [...pool].sort((a, b) => a.netPnl - b.netPnl)[0] : null;

  return { weekdays, hours, cells, maxAbsPnl, bestHour, worstHour };
}


