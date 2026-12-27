/**
 * Pure prior-only Regime Breakdown (zero look-ahead) and Walk-Forward summary.
 */
import type { Bar, Trade, WalkForwardWindow } from '../../types/quant';
import { percentileLinear } from './stats';

export interface RegimeStatBucket {
  key: string;
  n: number;
  netPnl: number;
  expectancyUsd: number;
  profitFactor: number | null;
  lowSample: boolean; // n < 20
}

export interface RegimeDimension {
  label: string;
  buckets: RegimeStatBucket[];
  pctProfitable: number | null;
}

export interface FullRegimeBreakdown {
  byYear: RegimeDimension;
  byQuarter: RegimeDimension;
  byVolTercile: RegimeDimension;
  byHour: RegimeDimension;
  byWeekday: RegimeDimension;
  byDirection: RegimeDimension;
  volLookbackBars: number;
  volSampleMatched: number;
}

const WEEKDAYS_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function getTzParts(isoUtc: string, timezone: 'UTC' | 'America/New_York') {
  const d = new Date(isoUtc);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const year = get('year');
  const month = Number(get('month'));
  const quarter = `Q${Math.ceil(month / 3)}`;
  const weekday = get('weekday');
  const hour = Number(get('hour'));
  return { year, quarter: `${year}-${quarter}`, weekday, hour };
}

function finalizeDimension(
  label: string,
  map: Map<string, number[]>,
  sortKeys?: (a: string, b: string) => number
): RegimeDimension {
  const keys = Array.from(map.keys());
  if (sortKeys) keys.sort(sortKeys);
  else keys.sort();

  const buckets: RegimeStatBucket[] = keys.map((key) => {
    const pnls = map.get(key)!;
    const netPnl = pnls.reduce((a, b) => a + b, 0);
    let gw = 0;
    let gl = 0;
    for (const p of pnls) {
      if (p > 0) gw += p;
      else if (p < 0) gl += -p;
    }
    return {
      key,
      n: pnls.length,
      netPnl,
      expectancyUsd: netPnl / pnls.length,
      profitFactor: gl > 0 ? gw / gl : null,
      lowSample: pnls.length < 20,
    };
  });

  const profitable = buckets.filter((b) => b.netPnl > 0).length;
  return {
    label,
    buckets,
    pctProfitable: buckets.length > 0 ? (profitable / buckets.length) * 100 : null,
  };
}

/**
 * Computes each trade's prior-only realized volatility tercile strictly from bars BEFORE entry.
 * ZERO look-ahead:
 *   - Bar realized vol at trade entry bar `idx` uses ONLY bar closes in `[idx - lookback, idx - 1]`.
 *   - Tercile cutoffs (33rd / 67th percentiles) are computed strictly from the expanding history
 *     of prior realized vol values `< idx`.
 */
export function classifyPriorOnlyVolTerciles(
  trades: Array<Pick<Trade, 'entryTimeUtc' | 'netPnl'>>,
  bars: Array<Pick<Bar, 'timeSec' | 'close'>>,
  lookbackBars = 20
): {
  assignments: Array<{ tradeIndex: number; tercile: 'Low Vol' | 'Mid Vol' | 'High Vol'; vol: number }>;
} {
  if (trades.length === 0 || bars.length < lookbackBars + 10) {
    return { assignments: [] };
  }

  // Realized close-to-close return std over [i - lookback, i - 1] (strictly prior to bar i)
  const priorReturns: number[] = new Array(bars.length).fill(0);
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].close;
    priorReturns[i] = prev > 0 ? (bars[i].close - prev) / prev : 0;
  }

  const volAtBar: Array<number | null> = new Array(bars.length).fill(null);
  for (let i = lookbackBars + 1; i < bars.length; i++) {
    // Strictly prior indices: [i - lookbackBars, i - 1]
    let sum = 0;
    let sumSq = 0;
    for (let k = i - lookbackBars; k < i; k++) {
      const r = priorReturns[k];
      sum += r;
      sumSq += r * r;
    }
    const m = sum / lookbackBars;
    const v = Math.max(0, (sumSq - lookbackBars * m * m) / Math.max(1, lookbackBars - 1));
    volAtBar[i] = Math.sqrt(v);
  }

  const findBarIdx = (iso: string): number => {
    const targetSec = Math.floor(Date.parse(iso) / 1000);
    let lo = 0;
    let hi = bars.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].timeSec <= targetSec) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  };

  const assignments: Array<{ tradeIndex: number; tercile: 'Low Vol' | 'Mid Vol' | 'High Vol'; vol: number }> = [];
  for (let ti = 0; ti < trades.length; ti++) {
    const idx = findBarIdx(trades[ti].entryTimeUtc);
    if (idx < lookbackBars + 1) continue;
    const curVol = volAtBar[idx];
    if (curVol === null) continue;

    // Expanding prior-only distribution strictly < idx
    const priorVols: number[] = [];
    for (let k = lookbackBars + 1; k < idx; k++) {
      const pv = volAtBar[k];
      if (pv !== null) priorVols.push(pv);
    }
    if (priorVols.length < 10) continue;
    priorVols.sort((a, b) => a - b);
    const q33 = percentileLinear(priorVols, 1 / 3);
    const q67 = percentileLinear(priorVols, 2 / 3);
    if (q33 === null || q67 === null) continue;

    const tercile: 'Low Vol' | 'Mid Vol' | 'High Vol' =
      curVol <= q33 ? 'Low Vol' : curVol >= q67 ? 'High Vol' : 'Mid Vol';
    assignments.push({ tradeIndex: ti, tercile, vol: curVol });
  }

  return { assignments };
}

/**
 * Full multi-dimension regime breakdown with low-sample flags (n < 20) and % profitable periods.
 */
export function computeFullRegimeBreakdown(input: {
  trades: Array<Pick<Trade, 'entryTimeUtc' | 'netPnl' | 'side'>>;
  bars?: Array<Pick<Bar, 'timeSec' | 'close'>>;
  timezone?: 'UTC' | 'America/New_York';
  volLookbackBars?: number;
}): FullRegimeBreakdown {
  const { trades, bars = [], timezone = 'UTC', volLookbackBars = 20 } = input;
  const years = new Map<string, number[]>();
  const quarters = new Map<string, number[]>();
  const hours = new Map<string, number[]>();
  const weekdays = new Map<string, number[]>();
  const directions = new Map<string, number[]>();
  const volMap = new Map<string, number[]>();

  const push = (m: Map<string, number[]>, k: string, v: number) => {
    const arr = m.get(k);
    if (arr) arr.push(v);
    else m.set(k, [v]);
  };

  for (const t of trades) {
    const p = getTzParts(t.entryTimeUtc, timezone);
    push(years, p.year, t.netPnl);
    push(quarters, p.quarter, t.netPnl);
    push(hours, `${String(p.hour).padStart(2, '0')}:00`, t.netPnl);
    push(weekdays, p.weekday, t.netPnl);
    push(directions, t.side === 'long' ? 'Long' : 'Short', t.netPnl);
  }

  const volRes = classifyPriorOnlyVolTerciles(trades, bars, volLookbackBars);
  for (const a of volRes.assignments) {
    push(volMap, a.tercile, trades[a.tradeIndex].netPnl);
  }

  const volOrder = ['Low Vol', 'Mid Vol', 'High Vol'];
  return {
    byYear: finalizeDimension('By Year', years),
    byQuarter: finalizeDimension('By Quarter', quarters),
    byVolTercile: finalizeDimension(
      'Volatility Tercile (Prior-Only)',
      volMap,
      (a, b) => volOrder.indexOf(a) - volOrder.indexOf(b)
    ),
    byHour: finalizeDimension(`Time of Day (${timezone})`, hours),
    byWeekday: finalizeDimension(
      `Day of Week (${timezone})`,
      weekdays,
      (a, b) => WEEKDAYS_ORDER.indexOf(a) - WEEKDAYS_ORDER.indexOf(b)
    ),
    byDirection: finalizeDimension('Direction', directions),
    volLookbackBars,
    volSampleMatched: volRes.assignments.length,
  };
}

export interface WalkForwardSummaryResult {
  windowCount: number;
  profitableOosWindows: number;
  pctOosProfitable: number | null;
  totalIsPnl: number;
  totalOosPnl: number;
  /** Walk-Forward Efficiency: total OOS P&L / total IS P&L (when IS > 0). */
  walkForwardEfficiency: number | null;
  /** Median per-window efficiency ratio. */
  medianWindowEfficiency: number | null;
  stitchedTimeline: Array<{
    windowIndex: number;
    label: string;
    phase: 'IS' | 'OOS';
    startUtc: string;
    endUtc: string;
    segmentPnl: number;
    cumOosPnl: number;
  }>;
}

/**
 * Walk-forward summary metrics and stitched OOS vs IS timeline.
 */
export function computeWalkForwardSummary(windows: WalkForwardWindow[]): WalkForwardSummaryResult {
  if (windows.length === 0) {
    return {
      windowCount: 0,
      profitableOosWindows: 0,
      pctOosProfitable: null,
      totalIsPnl: 0,
      totalOosPnl: 0,
      walkForwardEfficiency: null,
      medianWindowEfficiency: null,
      stitchedTimeline: [],
    };
  }

  let totalIs = 0;
  let totalOos = 0;
  let profitable = 0;
  const effs: number[] = [];
  const stitchedTimeline: WalkForwardSummaryResult['stitchedTimeline'] = [];
  let cumOos = 0;

  for (const w of windows) {
    totalIs += w.isNetPnl;
    totalOos += w.oosNetPnl;
    if (w.oosNetPnl > 0) profitable++;
    if (w.efficiencyRatio !== null && Number.isFinite(w.efficiencyRatio)) {
      effs.push(w.efficiencyRatio);
    }
    stitchedTimeline.push({
      windowIndex: w.windowIndex,
      label: `W${w.windowIndex + 1} IS`,
      phase: 'IS',
      startUtc: w.isStartUtc,
      endUtc: w.isEndUtc,
      segmentPnl: w.isNetPnl,
      cumOosPnl: cumOos,
    });
    cumOos += w.oosNetPnl;
    stitchedTimeline.push({
      windowIndex: w.windowIndex,
      label: `W${w.windowIndex + 1} OOS`,
      phase: 'OOS',
      startUtc: w.oosStartUtc,
      endUtc: w.oosEndUtc,
      segmentPnl: w.oosNetPnl,
      cumOosPnl: cumOos,
    });
  }

  effs.sort((a, b) => a - b);
  return {
    windowCount: windows.length,
    profitableOosWindows: profitable,
    pctOosProfitable: (profitable / windows.length) * 100,
    totalIsPnl: totalIs,
    totalOosPnl: totalOos,
    walkForwardEfficiency: totalIs > 0 ? totalOos / totalIs : null,
    medianWindowEfficiency: effs.length > 0 ? percentileLinear(effs, 0.5) : null,
    stitchedTimeline,
  };
}
