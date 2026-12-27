import { Bar, QualityIssue, QualityReport, Timeframe } from '../types/quant';
import { validateBarsQuality } from './dataEngine';
import { makeId, timeframeToMs } from './math';

export interface CleaningOptions {
  /** Drop the newest candle if its interval has not finished closing yet (prevents repainting). */
  dropFormingBar: boolean;
  /** Clamp minor OHLC inversions (high=max, low=min) and discard zero/negative/NaN rows. */
  clampOhlc: boolean;
  /** Detect & repair isolated single-bar fat-finger wick spikes relative to median bar range. */
  repairSpikes: boolean;
  /** Multiple of rolling median range to trigger isolated spike repair (default 6). */
  spikeMultiplier: number;
  /** Remove frozen zero-volume flat bars (O=H=L=C and volume=0) on intraday series. */
  dropZeroVolFlat: boolean;
}

export const DEFAULT_CLEANING_OPTIONS: CleaningOptions = {
  dropFormingBar: true,
  clampOhlc: true,
  repairSpikes: false,
  spikeMultiplier: 6,
  dropZeroVolFlat: true,
};

export interface CleaningStats {
  rawCount: number;
  cleanCount: number;
  duplicatesRemoved: number;
  invalidDropped: number;
  formingDropped: number;
  zeroVolFlatDropped: number;
  ohlcClamped: number;
  spikesRepaired: number;
  spikesFlagged: number;
  suspectSpikeTimestamps: string[];
  intradayGaps: number;
  beforeScore: number;
  afterScore: number;
  auditLog: string[];
}

export interface CollectorRunLogEntry {
  id: string;
  timestampUtc: string;
  symbol: string;
  interval: Timeframe;
  addedBars: number;
  totalBars: number;
  duplicatesRemoved: number;
  spikesRepaired: number;
  beforeScore: number;
  afterScore: number;
  status: 'ok' | 'error';
  message: string;
}

export interface AutoCollectorJob {
  id: string;
  symbol: string;
  interval: Timeframe;
  range: '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y' | '2y';
  /** Auto-fetch period in minutes (e.g. 5, 15, 30, 60, 360, 1440). */
  cadenceMin: number;
  enabled: boolean;
  datasetId: string;
  totalBars: number;
  lastRunUtc: string | null;
  lastAddedBars: number;
  lastQualityScore: number;
  lastBeforeScore: number;
  lastStatus: 'idle' | 'ok' | 'error';
  lastError: string | null;
  runsCount: number;
  cleaningOptions: CleaningOptions;
  provider?: 'yahoo' | 'alpaca';
  alpacaFeed?: 'sip' | 'delayed_sip' | 'iex';
  alpacaAdjustment?: 'raw' | 'split' | 'dividend' | 'spin-off' | 'all';
  equitySession?: 'RTH' | 'ETH';
}

const COLLECTORS_KEY = 'iridium663_auto_collectors_v1';
const COLLECTOR_LOG_KEY = 'iridium663_collector_log_v1';

export function loadAutoCollectors(): AutoCollectorJob[] {
  try {
    const raw = localStorage.getItem(COLLECTORS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAutoCollectors(jobs: AutoCollectorJob[]): void {
  try {
    localStorage.setItem(COLLECTORS_KEY, JSON.stringify(jobs));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCollectorLog(): CollectorRunLogEntry[] {
  try {
    const raw = localStorage.getItem(COLLECTOR_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 80) : [];
  } catch {
    return [];
  }
}

export function saveCollectorLog(entries: CollectorRunLogEntry[]): void {
  try {
    localStorage.setItem(COLLECTOR_LOG_KEY, JSON.stringify(entries.slice(0, 80)));
  } catch {
    // ignore storage quota errors
  }
}

function medianOf(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function roundPx(val: number): number {
  return Number(val.toFixed(6));
}

/**
 * Institutional OHLCV cleaning & quality-boost pipeline:
 * 1) Scores raw input BEFORE mutation for honest Before -> After comparison.
 * 2) Drops invalid/non-finite/non-positive rows.
 * 3) Repairs minor OHLC inversions (optional clamp).
 * 4) Deduplicates by canonical timestamp (keeps higher-volume / newer record) and sorts UTC ascending.
 * 5) Drops currently forming unclosed bar (optional, prevents repainting).
 * 6) Drops frozen zero-volume flat bars on intraday timeframes (optional).
 * 7) Detects and repairs isolated single-bar fat-finger spikes (> K * rolling median range).
 * 8) Re-validates with validateBarsQuality and emits a transparent audit trail.
 */
export function cleanAndRepairBars(
  rawBars: Bar[],
  timeframe: Timeframe,
  options: CleaningOptions = DEFAULT_CLEANING_OPTIONS,
  nowMs: number = Date.now()
): { bars: Bar[]; report: QualityReport; stats: CleaningStats; transformLog: string[] } {
  const stepMs = timeframeToMs(timeframe);
  const rawValidation = validateBarsQuality(rawBars, timeframe, false);
  const beforeScore = rawValidation.report.qualityScore;
  const auditLog: string[] = [];

  let invalidDropped = 0;
  let ohlcClamped = 0;
  let duplicatesRemoved = 0;
  let formingDropped = 0;
  let zeroVolFlatDropped = 0;
  let spikesRepaired = 0;
  let spikesFlagged = 0;
  const suspectSpikeTimestamps: string[] = [];
  const spikeIssues: QualityIssue[] = [];

  // Step 1 & 2: sanitize values & clamp OHLC
  const byTime = new Map<number, Bar>();

  for (const b of rawBars) {
    const ms = Date.parse(b.timestampUtc);
    const o = b.open;
    const h = b.high;
    const l = b.low;
    const c = b.close;
    const v = Number.isFinite(b.volume) && b.volume >= 0 ? Math.round(b.volume) : 0;

    if (
      !Number.isFinite(ms) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c) ||
      o <= 0 ||
      h <= 0 ||
      l <= 0 ||
      c <= 0
    ) {
      invalidDropped++;
      continue;
    }

    const fixedHigh = Math.max(o, h, l, c);
    const fixedLow = Math.min(o, h, l, c);
    const wasInverted = h < Math.max(o, c) || l > Math.min(o, c) || h < l;
    if (wasInverted && !options.clampOhlc) {
      invalidDropped++;
      continue;
    }
    if (wasInverted && options.clampOhlc) {
      ohlcClamped++;
    }

    const normalized: Bar = {
      ...b,
      timestampUtc: new Date(ms).toISOString(),
      timeSec: Math.floor(ms / 1000),
      open: roundPx(o),
      high: roundPx(fixedHigh),
      low: roundPx(fixedLow),
      close: roundPx(c),
      volume: v,
      qualityFlags: [],
    };

    const existing = byTime.get(ms);
    if (existing) {
      duplicatesRemoved++;
      // Prefer bar with strictly higher volume (more complete tick snapshot); tie-break keeps newer incoming record
      if (normalized.volume >= existing.volume) {
        byTime.set(ms, normalized);
      }
    } else {
      byTime.set(ms, normalized);
    }
  }

  // Step 3: chronological UTC sort
  let cleaned = Array.from(byTime.entries())
    .sort((a, b) => a[0] - b[0])
    .map((entry) => entry[1]);

  // Step 4: drop still-forming bar so incomplete candles never enter history
  if (options.dropFormingBar && cleaned.length > 2) {
    while (cleaned.length > 1) {
      const last = cleaned[cleaned.length - 1];
      const barOpenMs = Date.parse(last.timestampUtc);
      if (barOpenMs + stepMs > nowMs) {
        cleaned.pop();
        formingDropped++;
      } else {
        break;
      }
    }
  }

  // Step 5: drop frozen zero-volume flat intraday ticks
  if (options.dropZeroVolFlat && timeframe !== '1d' && cleaned.length > 20) {
    const kept: Bar[] = [];
    for (const b of cleaned) {
      const isFlat = Math.abs(b.high - b.low) < 1e-8 && b.volume === 0;
      if (isFlat) {
        zeroVolFlatDropped++;
      } else {
        kept.push(b);
      }
    }
    if (kept.length > 0) cleaned = kept;
  }

  // Step 6: isolated single-bar fat-finger wick spike detection (flag-only by default; repair opt-in)
  if (cleaned.length >= 12) {
    const mult = Math.max(3, options.spikeMultiplier || 6);
    const windowRadius = 10;
    const processed = cleaned.map((b) => ({ ...b, qualityFlags: [...(b.qualityFlags || [])] }));

    for (let i = 1; i < processed.length - 1; i++) {
      const prev = processed[i - 1];
      const cur = processed[i];
      const next = processed[i + 1];

      const neighborRanges: number[] = [];
      const start = Math.max(0, i - windowRadius);
      const end = Math.min(processed.length - 1, i + windowRadius);
      for (let j = start; j <= end; j++) {
        if (j === i) continue;
        const rng = processed[j].high - processed[j].low;
        if (rng > 0) neighborRanges.push(rng);
      }
      const medRng = medianOf(neighborRanges);
      if (medRng <= 0) continue;

      const curRng = cur.high - cur.low;
      if (curRng <= medRng * mult) continue;

      // Flag when BOTH open and close sit inside the sane neighbor band (isolated wick/print)
      const envHi = Math.max(prev.high, next.high);
      const envLo = Math.min(prev.low, next.low);
      const bodyHi = Math.max(cur.open, cur.close);
      const bodyLo = Math.min(cur.open, cur.close);
      const maxAllowedWick = medRng * Math.max(2.5, mult * 0.45);

      const highSpike = cur.high > envHi + maxAllowedWick && bodyHi <= envHi + maxAllowedWick;
      const lowSpike = cur.low < envLo - maxAllowedWick && bodyLo >= envLo - maxAllowedWick;
      if (!highSpike && !lowSpike) continue;

      spikesFlagged++;
      suspectSpikeTimestamps.push(cur.timestampUtc);
      if (!cur.qualityFlags.includes('suspect_spike')) {
        cur.qualityFlags.push('suspect_spike');
      }

      if (options.repairSpikes) {
        if (highSpike) {
          cur.high = roundPx(Math.max(bodyHi, envHi + maxAllowedWick * 0.35));
        }
        if (lowSpike) {
          cur.low = roundPx(Math.min(bodyLo, envLo - maxAllowedWick * 0.35));
        }
        spikesRepaired++;
        if (spikesRepaired <= 5) {
          auditLog.push(`Repaired isolated spike wick at ${cur.timestampUtc.slice(0, 16).replace('T', ' ')} UTC (opt-in)`);
        }
      } else {
        if (spikesFlagged <= 5) {
          auditLog.push(`Flagged suspect spike wick at ${cur.timestampUtc.slice(0, 16).replace('T', ' ')} UTC (prices unchanged)`);
        }
      }

      spikeIssues.push({
        rowIndex: i,
        timestampUtc: cur.timestampUtc,
        type: 'suspect_spike',
        severity: 'warning',
        detail: options.repairSpikes
          ? `Isolated spike wick (> ${mult}× median range) repaired (opt-in).`
          : `Suspect isolated spike wick (> ${mult}× median range) flagged; prices left unchanged.`,
      });
    }
    cleaned = processed;
  }

  // Final strict validation report on cleaned dataset
  const finalValidation = validateBarsQuality(cleaned, timeframe, true);
  const reportWithSpikes: QualityReport = {
    ...finalValidation.report,
    suspectSpikeCount: spikesFlagged,
    suspectSpikeTimestamps,
    issues: [...spikeIssues, ...finalValidation.report.issues].slice(0, 250),
  };

  if (duplicatesRemoved > 0) auditLog.push(`Removed ${duplicatesRemoved} duplicate timestamp(s) (kept higher-volume tick).`);
  if (invalidDropped > 0) auditLog.push(`Dropped ${invalidDropped} invalid/non-positive/NaN row(s).`);
  if (ohlcClamped > 0) auditLog.push(`Clamped ${ohlcClamped} inverted OHLC range(s).`);
  if (formingDropped > 0) auditLog.push(`Excluded ${formingDropped} unclosed forming bar(s) to prevent repainting.`);
  if (zeroVolFlatDropped > 0) auditLog.push(`Removed ${zeroVolFlatDropped} frozen zero-volume flat bar(s).`);
  if (options.repairSpikes && spikesRepaired > 5) {
    auditLog.push(`Repaired ${spikesRepaired - 5} additional isolated fat-finger wick spike(s) (opt-in).`);
  }
  if (!options.repairSpikes && spikesFlagged > 5) {
    auditLog.push(`Flagged ${spikesFlagged - 5} additional suspect spike wick(s) (prices unchanged; full list in manifest).`);
  }
  if (auditLog.length === 0) auditLog.push('No structural defects detected; series sorted chronologically.');

  const stats: CleaningStats = {
    rawCount: rawBars.length,
    cleanCount: finalValidation.bars.length,
    duplicatesRemoved,
    invalidDropped,
    formingDropped,
    zeroVolFlatDropped,
    ohlcClamped,
    spikesRepaired,
    spikesFlagged,
    suspectSpikeTimestamps,
    intradayGaps: reportWithSpikes.missingIntervalCount,
    beforeScore,
    afterScore: reportWithSpikes.qualityScore,
    auditLog,
  };

  return {
    bars: finalValidation.bars,
    report: reportWithSpikes,
    stats,
    transformLog: [
      `Hygiene pass: quality ${beforeScore} → ${reportWithSpikes.qualityScore}/100 (${rawBars.length} → ${finalValidation.bars.length} clean bars; ${spikesFlagged} suspect spike(s) flagged, ${spikesRepaired} repaired).`,
      ...auditLog,
    ],
  };
}

/**
 * Incrementally merges incoming polled bars onto an existing accumulated dataset,
 * deduplicates, repairs quality issues, and reports exact newly added closed bars.
 */
export function mergeIncrementalBars(
  existingBars: Bar[],
  incomingBars: Bar[],
  timeframe: Timeframe,
  options: CleaningOptions = DEFAULT_CLEANING_OPTIONS,
  nowMs: number = Date.now()
): {
  bars: Bar[];
  report: QualityReport;
  stats: CleaningStats;
  previousCount: number;
  addedNewBars: number;
  transformLog: string[];
} {
  const existingTs = new Set(existingBars.map((b) => Date.parse(b.timestampUtc)).filter(Number.isFinite));
  const combined = [...existingBars, ...incomingBars];
  const cleaned = cleanAndRepairBars(combined, timeframe, options, nowMs);
  let addedNewBars = 0;
  for (const b of cleaned.bars) {
    const ms = Date.parse(b.timestampUtc);
    if (!existingTs.has(ms)) addedNewBars++;
  }
  return {
    ...cleaned,
    previousCount: existingBars.length,
    addedNewBars,
    transformLog: [
      `Incremental merge: ${existingBars.length} existing + ${incomingBars.length} fetched → ${cleaned.bars.length} total (+${addedNewBars} new closed bars).`,
      ...cleaned.transformLog,
    ],
  };
}

export function createCollectorId(symbol: string, interval: Timeframe): string {
  return makeId(`COL-${symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 6)}-${interval}`);
}
