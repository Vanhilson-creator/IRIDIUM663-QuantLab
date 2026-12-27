/**
 * Pure client-side helpers for the Dukascopy historical data provider.
 * (No `dukascopy-node` import here — the library is strictly server-side.)
 */
import { Bar, DatasetManifest, QualityReport, SpreadSource, Timeframe } from '../types/quant';
import { computeDatasetFingerprint } from './dataEngine';
import { makeId } from './math';
import { HistoryDepthEntry } from './cfdDataEngine';

export type DukascopyNativeTimeframe = 'm5' | 'm15' | 'm30' | 'h1' | 'h4' | 'd1';
export type DukascopySelectableTimeframe = DukascopyNativeTimeframe | 'M45';

export const DUKASCOPY_TF_TO_CANONICAL: Record<DukascopySelectableTimeframe, Timeframe> = {
  m5: '5m',
  m15: '15m',
  m30: '30m',
  M45: '45m',
  h1: '1h',
  h4: '4h',
  d1: '1d',
};

export interface DukascopyInstrumentItem {
  id: string;
  name: string;
  code: string;
  description: string;
  startDayForMinuteCandles?: string;
  startMonthForHourlyCandles?: string;
  startYearForDailyCandles?: string;
}

export interface DukascopyRawBar {
  timestamp: number; // milliseconds since epoch UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface MonthlyWindow {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
}

/**
 * Convert Dukascopy epoch milliseconds (UTC) to ISO-8601 UTC string.
 */
export function dukascopyTimestampToUtc(timestampMs: number): string {
  if (!Number.isFinite(timestampMs)) {
    throw new Error(`Invalid Dukascopy epoch ms timestamp: ${String(timestampMs)}`);
  }
  return new Date(timestampMs).toISOString();
}

/**
 * Split an inclusive date range (YYYY-MM-DD .. YYYY-MM-DD) into calendar-month windows.
 * Example: 2021-01-15 to 2021-03-10 ->
 *   [2021-01-15..2021-01-31, 2021-02-01..2021-02-28, 2021-03-01..2021-03-10]
 */
export function splitIntoMonthlyWindows(fromDate: string, toDate: string): MonthlyWindow[] {
  const parse = (s: string) => {
    const [y, m, d] = s.slice(0, 10).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  };
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;

  const start = parse(fromDate);
  const end = parse(toDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return [];
  }

  const windows: MonthlyWindow[] = [];
  let cursor = new Date(start.getTime());

  while (cursor <= end) {
    const lastDayOfMonth = new Date(
      Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)
    );
    const windowEnd = lastDayOfMonth < end ? lastDayOfMonth : end;
    windows.push({ from: fmt(cursor), to: fmt(windowEnd) });
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }

  return windows;
}

export interface MergeBidAskResult {
  bars: Bar[];
  unpairedCount: number;
  unpairedTimestamps: string[];
}

/**
 * Merge Dukascopy BID (primary) and ASK bars by epoch ms timestamp.
 * - Paired bars: spread = ask.close - bid.close, spreadSource = 'derived_ask_bid_close'.
 * - Unpaired BID bars (no matching ASK): kept unchanged with spread = null & flag 'unpaired'.
 * - Volume stored as feedVolume (NEVER tickVolume).
 */
/**
 * Removes closed-market filler: bid rows with no price movement and zero volume,
 * where the matching ask row (if any) is the same. Quiet bars with volume are kept.
 */
export function dropClosedMarketRows(
  bidRows: DukascopyRawBar[],
  askRows: DukascopyRawBar[]
): DukascopyRawBar[] {
  const isFiller = (r: DukascopyRawBar) =>
    !r.volume && r.open === r.high && r.high === r.low && r.low === r.close;
  const askByTs = new Map(askRows.map((a) => [a.timestamp, a]));
  return bidRows.filter((b) => {
    const a = askByTs.get(b.timestamp);
    return !(isFiller(b) && (!a || isFiller(a)));
  });
}

export function mergeDukascopyBidAsk(
  bidRows: DukascopyRawBar[],
  askRows: DukascopyRawBar[]
): MergeBidAskResult {
  const askByTs = new Map<number, DukascopyRawBar>();
  for (const a of askRows) {
    if (Number.isFinite(a.timestamp)) askByTs.set(a.timestamp, a);
  }

  const bars: Bar[] = [];
  const unpairedTimestamps: string[] = [];

  for (const b of bidRows) {
    const tsIso = dukascopyTimestampToUtc(b.timestamp);
    const timeSec = Math.floor(b.timestamp / 1000);
    const ask = askByTs.get(b.timestamp);
    const feedVol = b.volume !== undefined && Number.isFinite(b.volume) ? b.volume : 0;

    if (ask) {
      const spread = Number((ask.close - b.close).toFixed(10));
      bars.push({
        timestampUtc: tsIso,
        timeSec,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: feedVol,
        feedVolume: feedVol,
        spread,
        spreadSource: 'derived_ask_bid_close',
        sessionId: 'RTH',
      });
    } else {
      unpairedTimestamps.push(tsIso);
      bars.push({
        timestampUtc: tsIso,
        timeSec,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: feedVol,
        feedVolume: feedVol,
        spread: null,
        spreadSource: 'derived_ask_bid_close',
        sessionId: 'RTH',
        qualityFlags: ['unpaired'],
      });
    }
  }

  return {
    bars,
    unpairedCount: unpairedTimestamps.length,
    unpairedTimestamps,
  };
}

/**
 * Resolve effective CFD spread in price units:
 *   effective = max(recorded, floor) * multiplier
 * Throws a clear error when recorded spread is null and neither a floor nor fixed spread is set.
 */
export function resolveEffectiveCfdSpread(
  recordedSpread: number | null | undefined,
  opts: {
    spreadSource?: SpreadSource;
    fixedSpread?: number;
    spreadFloor?: number;
    spreadMultiplier?: number;
  }
): number {
  const mult = opts.spreadMultiplier ?? 1.0;
  if (opts.spreadSource === 'fixed') {
    return Math.max(0, (opts.fixedSpread ?? 0) * mult);
  }
  const hasFloor = opts.spreadFloor !== undefined && Number.isFinite(opts.spreadFloor);
  if (recordedSpread === null || recordedSpread === undefined) {
    if (!hasFloor) {
      throw new Error(
        'Null/unpaired bar spread encountered with no spreadFloor or fixedSpread configured. Set a spread floor or fixed spread to run this CFD backtest.'
      );
    }
    return Math.max(0, opts.spreadFloor! * mult);
  }
  const base = hasFloor ? Math.max(recordedSpread, opts.spreadFloor!) : recordedSpread;
  return Math.max(0, Number((base * mult).toFixed(10)));
}

/** Build DatasetManifest for a Dukascopy dataset (native or derived M45). */
export async function buildDukascopyDatasetManifest(opts: {
  instrumentId: string;
  dukascopyInstrumentId: string;
  timeframe: Timeframe;
  selectableTf: DukascopySelectableTimeframe;
  libraryVersion: string;
  pullSettings: Record<string, any>;
  bars: Bar[];
  report: QualityReport;
  sourceDatasetHash?: string;
  resamplingRule?: string;
  historyDepth?: HistoryDepthEntry;
  existingDatasets: DatasetManifest[];
}): Promise<DatasetManifest> {
  const id = makeId('DS');
  const fingerprint = await computeDatasetFingerprint(
    opts.bars,
    `dukascopy-node|${opts.dukascopyInstrumentId}|${opts.timeframe}|${opts.sourceDatasetHash || ''}`
  );
  const symUpper = opts.dukascopyInstrumentId.toUpperCase();
  const sameCount = opts.existingDatasets.filter(
    (d) => d.symbol === symUpper && d.timeframe === opts.timeframe
  ).length;
  const label = opts.resamplingRule
    ? `${symUpper} ${opts.selectableTf} (Dukascopy · Derived M15)`
    : `${symUpper} ${opts.selectableTf} (Dukascopy)`;

  return {
    id,
    name: label,
    instrumentId: opts.instrumentId,
    symbol: symUpper,
    sourceType: 'imported',
    sourceLabel: "Dukascopy public historical feed (bid+ask, UTC)",
    provider: 'dukascopy-node',
    libraryVersion: opts.libraryVersion,
    priceTypesPulled: ['bid', 'ask'],
    pullSettings: opts.pullSettings,
    priceBasis: 'bid',
    serverUtcOffsetHours: 0,
    sourceDatasetHash: opts.sourceDatasetHash,
    resamplingRule: opts.resamplingRule,
    spreadStats: opts.report.spreadStats,
    historyDepth: opts.historyDepth
      ? {
          earliestBarUtc: opts.historyDepth.earliestBarUtc,
          latestBarUtc: opts.historyDepth.latestBarUtc,
          barCount: opts.historyDepth.barCount,
          warning: opts.historyDepth.warning,
        }
      : undefined,
    timeframe: opts.timeframe,
    timezone: 'UTC',
    dateStartUtc: opts.bars[0]?.timestampUtc || '',
    dateEndUtc: opts.bars[opts.bars.length - 1]?.timestampUtc || '',
    rowCount: opts.bars.length,
    version: sameCount + 1,
    fingerprint,
    importedAtUtc: new Date().toISOString(),
    isContinuous: false,
    rollMethodology: opts.resamplingRule || 'Dukascopy bid-based bars; spread = ask.close - bid.close',
    transformLog: [
      'Downloaded BID and ASK bars separately (utcOffset=0, volumes=true, ignoreFlats=false, format=json, useCache=true).',
      'Spread derived as ask.close - bid.close (derived_ask_bid_close). Unpaired bars kept with spread=null and flagged "unpaired".',
      'No silent price repair applied.',
    ],
    qualityReport: opts.report,
    status: opts.report.qualityScore >= 85 && (opts.report.unpairedCount ?? 0) === 0 ? 'validated' : 'flagged',
  };
}

// ---------- Client-side API helpers ----------

export async function fetchDukascopyInstruments(query = ''): Promise<{
  version: string;
  count: number;
  instruments: DukascopyInstrumentItem[];
}> {
  const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  const resp = await fetch(`/api/dukascopy/instruments${qs}`);
  const data = await resp.json();
  if (!resp.ok || !data?.ok) {
    throw new Error(data?.error || `Dukascopy instruments request failed (HTTP ${resp.status}).`);
  }
  return data;
}

export async function fetchDukascopyWindowBars(opts: {
  instrument: string;
  timeframe: DukascopyNativeTimeframe;
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
  batchSize: number;
  pauseBetweenBatchesMs: number;
  signal?: AbortSignal;
}): Promise<{
  libraryVersion: string;
  instrument: string;
  timeframe: DukascopyNativeTimeframe;
  bidBars: DukascopyRawBar[];
  askBars: DukascopyRawBar[];
  pullSettings: Record<string, any>;
}> {
  const qs = new URLSearchParams({
    instrument: opts.instrument,
    timeframe: opts.timeframe,
    from: opts.from,
    to: opts.to,
    batchSize: String(opts.batchSize),
    pauseBetweenBatchesMs: String(opts.pauseBetweenBatchesMs),
  });
  const resp = await fetch(`/api/dukascopy/bars?${qs.toString()}`, { signal: opts.signal });
  const data = await resp.json();
  if (!resp.ok || !data?.ok) {
    throw new Error(data?.error || `Dukascopy bars request failed (HTTP ${resp.status}).`);
  }
  return data;
}
