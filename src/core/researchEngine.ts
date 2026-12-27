import { Bar } from '../types/quant';
import {
  excessKurtosis,
  getEasternParts,
  mean,
  olsRegression,
  pearsonCorrelation,
  percentile,
  RegressionResult,
  skewness,
  stdDev,
} from './math';

export interface ResearchSummary {
  nBars: number;
  meanReturnBps: number;
  stdReturnBps: number;
  skew: number;
  kurtosis: number;
  minReturnBps: number;
  maxReturnBps: number;
  p5ReturnBps: number;
  p95ReturnBps: number;
  avgRangePts: number;
  annualisedVolPct: number;
  returnHistogram: Array<{ label: string; count: number; positive: boolean }>;
  hourlySeasonality: Array<{ hourLabel: string; avgRangePts: number; avgAbsRetBps: number; avgVolume: number; count: number }>;
  weekdaySeasonality: Array<{ day: string; avgRetBps: number; avgRangePts: number; count: number }>;
  eventStudy: {
    triggerLabel: string;
    eventCount: number;
    horizonBars: number;
    avgForwardRetBps: number;
    winPct: number;
    avgMfeBps: number;
    avgMaeBps: number;
    path: Array<{ step: string; avgBps: number }>;
  };
  lagRegression: RegressionResult | null;
}

export function computeResearchSummary(
  bars: Bar[],
  annualisationBars = 252 * 26,
  eventThresholdBps = 25,
  eventHorizon = 6
): ResearchSummary {
  const returnsBps: number[] = [];
  const rangesPts: number[] = [];
  const hourMap = new Map<number, { ranges: number[]; absRets: number[]; vols: number[] }>();
  const dayMap = new Map<string, { rets: number[]; ranges: number[] }>();

  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1];
    const b = bars[i];
    if (prev.close <= 0) continue;
    const retBps = ((b.close - prev.close) / prev.close) * 10_000;
    const range = b.high - b.low;
    returnsBps.push(retBps);
    rangesPts.push(range);

    const et = getEasternParts(b.timestampUtc);
    const hRec = hourMap.get(et.hour) || { ranges: [], absRets: [], vols: [] };
    hRec.ranges.push(range);
    hRec.absRets.push(Math.abs(retBps));
    hRec.vols.push(b.volume);
    hourMap.set(et.hour, hRec);

    const dRec = dayMap.get(et.weekday) || { rets: [], ranges: [] };
    dRec.rets.push(retBps);
    dRec.ranges.push(range);
    dayMap.set(et.weekday, dRec);
  }

  // Return distribution histogram
  const minR = returnsBps.length ? [...returnsBps].reduce((a, b) => Math.min(a, b), Infinity) : -10;
  const maxR = returnsBps.length ? [...returnsBps].reduce((a, b) => Math.max(a, b), -Infinity) : 10;
  const clipLo = Math.max(minR, percentile(returnsBps, 1));
  const clipHi = Math.min(maxR, percentile(returnsBps, 99));
  const bins = 18;
  const width = Math.max(0.1, (clipHi - clipLo) / bins);
  const histCounts = Array(bins).fill(0);
  for (const r of returnsBps) {
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((r - clipLo) / width)));
    histCounts[idx]++;
  }
  const returnHistogram = histCounts.map((count, i) => {
    const mid = clipLo + (i + 0.5) * width;
    return {
      label: `${mid.toFixed(0)}`,
      count,
      positive: mid >= 0,
    };
  });

  const hourlySeasonality = Array.from(hourMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([hr, v]) => ({
      hourLabel: `${String(hr).padStart(2, '0')}:00 ET`,
      avgRangePts: Number(mean(v.ranges).toFixed(2)),
      avgAbsRetBps: Number(mean(v.absRets).toFixed(2)),
      avgVolume: Math.round(mean(v.vols)),
      count: v.ranges.length,
    }));

  const dayOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const weekdaySeasonality = dayOrder
    .filter((d) => dayMap.has(d))
    .map((day) => {
      const v = dayMap.get(day)!;
      return {
        day,
        avgRetBps: Number(mean(v.rets).toFixed(2)),
        avgRangePts: Number(mean(v.ranges).toFixed(2)),
        count: v.rets.length,
      };
    });

  // Event study: forward return & MFE/MAE after positive impulse bar >= eventThresholdBps
  const eventPaths: number[][] = Array.from({ length: eventHorizon }, () => []);
  const mfes: number[] = [];
  const maes: number[] = [];
  const finalRets: number[] = [];

  for (let i = 1; i < bars.length - eventHorizon; i++) {
    const prevC = bars[i - 1].close;
    const curC = bars[i].close;
    if (prevC <= 0 || curC <= 0) continue;
    const barRetBps = ((curC - prevC) / prevC) * 10_000;
    if (barRetBps >= eventThresholdBps) {
      let hi = curC;
      let lo = curC;
      for (let k = 1; k <= eventHorizon; k++) {
        const fb = bars[i + k];
        if (fb.high > hi) hi = fb.high;
        if (fb.low < lo) lo = fb.low;
        eventPaths[k - 1].push(((fb.close - curC) / curC) * 10_000);
      }
      mfes.push(((hi - curC) / curC) * 10_000);
      maes.push(((curC - lo) / curC) * 10_000);
      finalRets.push(((bars[i + eventHorizon].close - curC) / curC) * 10_000);
    }
  }

  const eventWins = finalRets.filter((r) => r > 0).length;

  // Lag-1 return autocorrelation OLS regression
  const lagX = returnsBps.slice(0, -1);
  const lagY = returnsBps.slice(1);
  const lagRegression = olsRegression(lagX, lagY);

  const sdBps = stdDev(returnsBps);
  const annualisedVolPct = (sdBps / 10_000) * Math.sqrt(annualisationBars) * 100;

  return {
    nBars: bars.length,
    meanReturnBps: mean(returnsBps),
    stdReturnBps: sdBps,
    skew: skewness(returnsBps),
    kurtosis: excessKurtosis(returnsBps),
    minReturnBps: returnsBps.length ? [...returnsBps].reduce((a, b) => Math.min(a, b), Infinity) : 0,
    maxReturnBps: returnsBps.length ? [...returnsBps].reduce((a, b) => Math.max(a, b), -Infinity) : 0,
    p5ReturnBps: percentile(returnsBps, 5),
    p95ReturnBps: percentile(returnsBps, 95),
    avgRangePts: mean(rangesPts),
    annualisedVolPct,
    returnHistogram,
    hourlySeasonality,
    weekdaySeasonality,
    eventStudy: {
      triggerLabel: `Bar Return ≥ +${eventThresholdBps} bps`,
      eventCount: finalRets.length,
      horizonBars: eventHorizon,
      avgForwardRetBps: mean(finalRets),
      winPct: finalRets.length > 0 ? (eventWins / finalRets.length) * 100 : 0,
      avgMfeBps: mean(mfes),
      avgMaeBps: mean(maes),
      path: [
        { step: 't+0', avgBps: 0 },
        ...eventPaths.map((arr, idx) => ({
          step: `t+${idx + 1}`,
          avgBps: Number(mean(arr).toFixed(2)),
        })),
      ],
    },
    lagRegression,
  };
}

export function computeCrossCorrelationMatrix(
  seriesByLabel: Array<{ label: string; bars: Bar[] }>
): { labels: string[]; matrix: Array<Array<number | null>>; overlapCounts: Array<Array<number>> } {
  const retMaps = seriesByLabel.map((s) => {
    const map = new Map<string, number>();
    for (let i = 1; i < s.bars.length; i++) {
      const p = s.bars[i - 1].close;
      if (p > 0) {
        // Align on UTC hour/day bucket string for cross-timeframe compatibility
        map.set(s.bars[i].timestampUtc.slice(0, 16), (s.bars[i].close - p) / p);
      }
    }
    return map;
  });

  const labels = seriesByLabel.map((s) => s.label);
  const matrix: Array<Array<number | null>> = [];
  const overlapCounts: Array<Array<number>> = [];

  for (let i = 0; i < retMaps.length; i++) {
    const row: Array<number | null> = [];
    const cntRow: number[] = [];
    for (let j = 0; j < retMaps.length; j++) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [k, v] of retMaps[i].entries()) {
        const yv = retMaps[j].get(k);
        if (yv !== undefined) {
          xs.push(v);
          ys.push(yv);
        }
      }
      cntRow.push(xs.length);
      row.push(i === j ? 1 : pearsonCorrelation(xs, ys));
    }
    matrix.push(row);
    overlapCounts.push(cntRow);
  }
  return { labels, matrix, overlapCounts };
}
