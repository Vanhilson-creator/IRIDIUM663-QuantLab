/**
 * CFD / MetaTrader 5 data provider, timezone conversion, 45-minute resampler,
 * MT5 "Export Bars" CSV importer, non-silent quality analyzer, weekly-open check,
 * M15->H1 consistency checker, history depth report, and CFD instrument auto-fill.
 *
 * Security & hygiene rules:
 *  - Never edits or silently repairs OHLC prices.
 *  - Never handles, stores, or logs MT5 passwords.
 */
import {
  Bar,
  DatasetManifest,
  Instrument,
  QualityIssue,
  QualityReport,
  Timeframe,
} from '../types/quant';
import { computeDatasetFingerprint } from './dataEngine';
import { makeId, percentile, timeframeToMs } from './math';

export type Mt5NativeTimeframe = 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1';
export type Mt5SelectableTimeframe = Mt5NativeTimeframe | 'M45';
export type ResampleIncompletePolicy = 'drop_incomplete' | 'include_incomplete';

export const MT5_TIMEFRAME_TO_CANONICAL: Record<Mt5SelectableTimeframe, Timeframe> = {
  M5: '5m',
  M15: '15m',
  M30: '30m',
  M45: '45m',
  H1: '1h',
  H4: '4h',
  D1: '1d',
};

export interface Mt5SymbolItem {
  name: string;
  description: string;
  path: string;
  visible: boolean;
  point: number;
  digits: number;
}

export interface Mt5SymbolInfo {
  symbol: string;
  point: number;
  digits: number;
  trade_contract_size: number;
  volume_min: number;
  volume_max: number;
  volume_step: number;
  swap_long: number;
  swap_short: number;
  swap_mode: number;
  currency_base: string;
  currency_profit: string;
}

export interface Mt5RawBar {
  time: number; // raw MT5 server epoch seconds
  open: number;
  high: number;
  low: number;
  close: number;
  tick_volume: number;
  spread: number; // raw spread in points
}

export interface Mt5PullBarsResponse {
  ok: boolean;
  symbol: string;
  timeframe: Mt5NativeTimeframe;
  point: number;
  digits: number;
  chunks: number;
  terminal_max_bars: number | null;
  bars: Mt5RawBar[];
}

export interface HistoryDepthEntry {
  symbol: string;
  timeframe: string;
  earliestBarUtc: string;
  latestBarUtc: string;
  barCount: number;
  warning: string | null;
}

const WEEKDAYS_UTC = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * Convert an MT5 server timestamp (raw epoch seconds, ISO string, or "YYYY.MM.DD HH:MM:SS")
 * to canonical UTC ISO-8601 by SUBTRACTING serverUtcOffsetHours.
 */
export function convertServerTimeToUtc(
  raw: number | string,
  serverUtcOffsetHours: number
): string {
  const offsetMs = (Number.isFinite(serverUtcOffsetHours) ? serverUtcOffsetHours : 0) * 3_600_000;
  let serverMs: number;
  if (typeof raw === 'number') {
    serverMs = raw > 1e12 ? raw : raw * 1000;
  } else {
    const trimmed = raw.trim();
    const m = trimmed.match(/^(\d{4})[.\-/](\d{2})[.\-/](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) {
      const [, y, mo, d, hh = '00', mm = '00', ss = '00'] = m;
      serverMs = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    } else {
      const normalized = trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed) ? trimmed : `${trimmed}Z`;
      serverMs = Date.parse(normalized);
    }
  }
  if (!Number.isFinite(serverMs)) {
    throw new Error(`Invalid MT5 server timestamp: ${String(raw)}`);
  }
  return new Date(serverMs - offsetMs).toISOString();
}

/**
 * Convert raw spread in MT5 points to price units: spreadPoints * pointSize.
 */
export function spreadPointsToPrice(spreadPoints: number, pointSize: number): number {
  if (!Number.isFinite(spreadPoints) || !Number.isFinite(pointSize)) return 0;
  return Number((spreadPoints * pointSize).toFixed(10));
}

/**
 * Convert raw MT5 bridge bars to canonical UTC bid-based Bars.
 * Never edits OHLC values.
 */
export function normalizeMt5Bars(
  rawBars: Mt5RawBar[],
  serverUtcOffsetHours: number,
  pointSize: number
): Bar[] {
  return rawBars.map((r) => {
    const timestampUtc = convertServerTimeToUtc(r.time, serverUtcOffsetHours);
    const timeSec = Math.floor(Date.parse(timestampUtc) / 1000);
    const spreadPts = Number(r.spread);
    const spreadPrice = spreadPointsToPrice(spreadPts, pointSize);
    return {
      timestampUtc,
      timeSec,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume: Math.max(0, Math.round(r.tick_volume)),
      tickVolume: Math.max(0, Math.round(r.tick_volume)),
      spreadPoints: spreadPts,
      spread: spreadPrice,
      sessionId: 'RTH',
    };
  });
}

export interface ResampleM45Result {
  bars: Bar[];
  incompleteCount: number;
  incompleteBuckets: string[];
  rule: string;
}

/**
 * Resample M15 bars into UTC-anchored 45-minute bars (32 buckets per day starting 00:00 UTC).
 * A bucket NEVER spans midnight UTC.
 * OHLC: first open, max high, min low, last close.
 * Volume/tickVolume: sum. Spread / spreadPoints: MAX (conservative).
 */
export function resampleM15ToM45(
  m15Bars: Bar[],
  policy: ResampleIncompletePolicy = 'drop_incomplete'
): ResampleM45Result {
  const buckets = new Map<number, Bar[]>();
  const sorted = [...m15Bars].sort((a, b) => Date.parse(a.timestampUtc) - Date.parse(b.timestampUtc));

  for (const b of sorted) {
    const ms = Date.parse(b.timestampUtc);
    if (!Number.isFinite(ms)) continue;
    const d = new Date(ms);
    const dayStartMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0);
    const minuteOfDay = Math.floor((ms - dayStartMs) / 60_000);
    const bucketIdx = Math.floor(minuteOfDay / 45);
    const bucketStartMs = dayStartMs + bucketIdx * 45 * 60_000;
    const arr = buckets.get(bucketStartMs);
    if (arr) {
      arr.push(b);
    } else {
      buckets.set(bucketStartMs, [b]);
    }
  }

  const out: Bar[] = [];
  const incompleteBuckets: string[] = [];

  for (const bucketStartMs of Array.from(buckets.keys()).sort((a, b) => a - b)) {
    const group = buckets.get(bucketStartMs)!;
    // Check distinct 15-minute slots within the 45-minute bucket (0, 15, 30)
    const distinctSlots = new Set<number>();
    for (const g of group) {
      const slot = Math.floor((Date.parse(g.timestampUtc) - bucketStartMs) / (15 * 60_000));
      if (slot >= 0 && slot <= 2) distinctSlots.add(slot);
    }
    const isComplete = distinctSlots.size === 3;
    const bucketIso = new Date(bucketStartMs).toISOString();

    if (!isComplete) {
      incompleteBuckets.push(bucketIso);
      if (policy === 'drop_incomplete') continue;
    }

    const first = group[0];
    const last = group[group.length - 1];
    let high = first.high;
    let low = first.low;
    let volSum = 0;
    let tickVolSum = 0;
    let feedVolSum = 0;
    let hasTickVol = false;
    let hasFeedVol = false;
    let maxSpread: number | null | undefined;
    let hasNullSpread = false;
    let maxSpreadPts: number | undefined;

    for (const g of group) {
      if (g.high > high) high = g.high;
      if (g.low < low) low = g.low;
      volSum += g.volume ?? 0;
      if (g.tickVolume !== undefined) {
        tickVolSum += g.tickVolume;
        hasTickVol = true;
      }
      if (g.feedVolume !== undefined) {
        feedVolSum += g.feedVolume;
        hasFeedVol = true;
      }
      if (g.spread === null) {
        hasNullSpread = true;
      } else if (g.spread !== undefined) {
        maxSpread = maxSpread === undefined || maxSpread === null ? g.spread : Math.max(maxSpread, g.spread);
      }
      if (g.spreadPoints !== undefined) {
        maxSpreadPts = maxSpreadPts === undefined ? g.spreadPoints : Math.max(maxSpreadPts, g.spreadPoints);
      }
    }

    const flags: string[] = [];
    if (!isComplete) flags.push('incomplete_bucket');
    if (hasNullSpread) flags.push('unpaired');

    out.push({
      timestampUtc: bucketIso,
      timeSec: Math.floor(bucketStartMs / 1000),
      open: first.open,
      high,
      low,
      close: last.close,
      volume: hasTickVol ? tickVolSum : hasFeedVol ? feedVolSum : volSum,
      ...(hasTickVol ? { tickVolume: tickVolSum } : {}),
      ...(hasFeedVol ? { feedVolume: feedVolSum } : {}),
      ...(hasNullSpread ? { spread: null } : maxSpread !== undefined ? { spread: maxSpread } : {}),
      ...(maxSpreadPts !== undefined ? { spreadPoints: maxSpreadPts } : {}),
      sessionId: first.sessionId || 'RTH',
      ...(flags.length > 0 ? { qualityFlags: flags } : {}),
    });
  }

  return {
    bars: out,
    incompleteCount: incompleteBuckets.length,
    incompleteBuckets,
    rule: `M15->M45 UTC 00:00 anchor (32 buckets/day, no midnight span, max spread, policy=${policy})`,
  };
}

export interface Mt5CsvParseResult {
  delimiter: '\t' | ',';
  hasHeader: boolean;
  headers: string[];
  missingColumns: string[];
  warnings: string[];
  bars: Bar[];
}

/**
 * Parse MT5 "Export Bars" CSV/TSV files.
 * Accepted columns: <DATE>, <TIME>, <OPEN>, <HIGH>, <LOW>, <CLOSE>, <TICKVOL>, <VOL>, <SPREAD>
 * Delimiter: auto-detected tab or comma.
 * Dates: YYYY.MM.DD (also accepts YYYY-MM-DD / YYYY/MM/DD). Times: HH:MM:SS (or HH:MM).
 * Headerless 9-column lines matching GT-DATA-06 are also accepted.
 * Missing optional columns import cleanly with warnings.
 */
export function parseMt5Csv(
  rawText: string,
  serverUtcOffsetHours = 0,
  pointSize = 0
): Mt5CsvParseResult {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {
      delimiter: '\t',
      hasHeader: false,
      headers: [],
      missingColumns: [],
      warnings: ['Input CSV is empty.'],
      bars: [],
    };
  }

  const firstLine = lines[0];
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter: '\t' | ',' = tabCount >= commaCount && tabCount > 0 ? '\t' : ',';

  const splitRow = (line: string) => line.split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ''));
  const firstCells = splitRow(firstLine);
  const normHeader = (h: string) => h.replace(/[<>]/g, '').trim().toUpperCase();
  const hasHeader = firstCells.some((c) => ['DATE', 'TIME', 'OPEN', 'HIGH', 'LOW', 'CLOSE'].includes(normHeader(c)));

  const warnings: string[] = [];
  const missingColumns: string[] = [];

  let headers: string[] = [];
  let startIdx = 0;

  let colDate = 0;
  let colTime = 1;
  let colOpen = 2;
  let colHigh = 3;
  let colLow = 4;
  let colClose = 5;
  let colTickVol = 6;
  let colVol = 7;
  let colSpread = 8;

  if (hasHeader) {
    headers = firstCells.map(normHeader);
    startIdx = 1;
    const find = (names: string[]) => headers.findIndex((h) => names.includes(h));
    colDate = find(['DATE']);
    colTime = find(['TIME']);
    colOpen = find(['OPEN', 'O']);
    colHigh = find(['HIGH', 'H']);
    colLow = find(['LOW', 'L']);
    colClose = find(['CLOSE', 'C']);
    colTickVol = find(['TICKVOL', 'TICK_VOLUME', 'TICKVOLUME']);
    colVol = find(['VOL', 'VOLUME', 'REAL_VOLUME']);
    colSpread = find(['SPREAD']);

    for (const [label, idx] of [
      ['<DATE>', colDate],
      ['<TIME>', colTime],
      ['<OPEN>', colOpen],
      ['<HIGH>', colHigh],
      ['<LOW>', colLow],
      ['<CLOSE>', colClose],
      ['<TICKVOL>', colTickVol],
      ['<VOL>', colVol],
      ['<SPREAD>', colSpread],
    ] as Array<[string, number]>) {
      if (idx === -1) {
        missingColumns.push(label);
        warnings.push(`Column ${label} not found — imported without it.`);
      }
    }
  } else {
    headers = ['DATE', 'TIME', 'OPEN', 'HIGH', 'LOW', 'CLOSE', 'TICKVOL', 'VOL', 'SPREAD'];
    if (firstCells.length < 9) {
      for (let k = firstCells.length; k < 9; k++) {
        missingColumns.push(`<${headers[k]}>`);
        warnings.push(`Column <${headers[k]}> missing in headerless row — imported without it.`);
      }
    }
  }

  const bars: Bar[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const dateStr = colDate >= 0 ? cols[colDate] : '';
    const timeStr = colTime >= 0 ? cols[colTime] : '00:00:00';
    if (!dateStr) {
      warnings.push(`Row ${i + 1}: missing date, skipped.`);
      continue;
    }

    let timestampUtc: string;
    try {
      timestampUtc = convertServerTimeToUtc(`${dateStr} ${timeStr || '00:00:00'}`, serverUtcOffsetHours);
    } catch {
      warnings.push(`Row ${i + 1}: invalid date/time "${dateStr} ${timeStr}", skipped.`);
      continue;
    }

    const open = colOpen >= 0 ? Number(cols[colOpen]) : NaN;
    const high = colHigh >= 0 ? Number(cols[colHigh]) : NaN;
    const low = colLow >= 0 ? Number(cols[colLow]) : NaN;
    const close = colClose >= 0 ? Number(cols[colClose]) : NaN;
    if (![open, high, low, close].every((v) => Number.isFinite(v))) {
      warnings.push(`Row ${i + 1}: non-numeric OHLC, skipped.`);
      continue;
    }

    const rawTickVol = colTickVol >= 0 && cols[colTickVol] !== undefined && cols[colTickVol] !== '' ? Number(cols[colTickVol]) : undefined;
    const rawVol = colVol >= 0 && cols[colVol] !== undefined && cols[colVol] !== '' ? Number(cols[colVol]) : undefined;
    const rawSpread = colSpread >= 0 && cols[colSpread] !== undefined && cols[colSpread] !== '' ? Number(cols[colSpread]) : undefined;

    const tickVol = rawTickVol !== undefined && Number.isFinite(rawTickVol) ? Math.max(0, Math.round(rawTickVol)) : undefined;
    const realVol = rawVol !== undefined && Number.isFinite(rawVol) ? Math.max(0, Math.round(rawVol)) : undefined;
    const spreadPts = rawSpread !== undefined && Number.isFinite(rawSpread) ? rawSpread : undefined;

    const bar: Bar = {
      timestampUtc,
      timeSec: Math.floor(Date.parse(timestampUtc) / 1000),
      open,
      high,
      low,
      close,
      volume: realVol !== undefined && realVol > 0 ? realVol : (tickVol ?? 0),
      ...(tickVol !== undefined ? { tickVolume: tickVol } : {}),
      ...(spreadPts !== undefined ? { spreadPoints: spreadPts } : {}),
      ...(spreadPts !== undefined && pointSize > 0 ? { spread: spreadPointsToPrice(spreadPts, pointSize) } : {}),
      sessionId: 'RTH',
    };
    bars.push(bar);
  }

  return {
    delimiter,
    hasHeader,
    headers,
    missingColumns,
    warnings,
    bars,
  };
}

function isoWeekKey(ms: number): string {
  const d = new Date(ms);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function isWeekendGap(prevMs: number, curMs: number): boolean {
  const gapHours = (curMs - prevMs) / 3_600_000;
  if (gapHours < 36 || gapHours > 84) return false;
  const prevDay = new Date(prevMs).getUTCDay();
  const curDay = new Date(curMs).getUTCDay();
  return prevDay === 5 && (curDay === 0 || curDay === 1);
}

/**
 * Weekly-open check: first bar UTC weekday & time per week, plus the most common one.
 */
export function computeWeeklyOpenCheck(bars: Bar[]): NonNullable<QualityReport['weeklyOpenCheck']> {
  const sorted = [...bars].sort((a, b) => Date.parse(a.timestampUtc) - Date.parse(b.timestampUtc));
  const firstByWeek = new Map<string, Bar>();
  for (const b of sorted) {
    const ms = Date.parse(b.timestampUtc);
    if (!Number.isFinite(ms)) continue;
    const wk = isoWeekKey(ms);
    if (!firstByWeek.has(wk)) firstByWeek.set(wk, b);
  }

  const entries: NonNullable<QualityReport['weeklyOpenCheck']>['entries'] = [];
  const freq = new Map<string, number>();

  for (const [weekKey, b] of firstByWeek.entries()) {
    const d = new Date(b.timestampUtc);
    const weekdayUtc = WEEKDAYS_UTC[d.getUTCDay()];
    const timeUtc = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    entries.push({ weekKey, firstBarUtc: b.timestampUtc, weekdayUtc, timeUtc });
    const sig = `${weekdayUtc} ${timeUtc} UTC`;
    freq.set(sig, (freq.get(sig) || 0) + 1);
  }

  let mostCommon: string | null = null;
  let bestCount = 0;
  for (const [sig, count] of freq.entries()) {
    if (count > bestCount) {
      bestCount = count;
      mostCommon = sig;
    }
  }

  return {
    entries,
    mostCommon,
    note: 'A wrong serverUtcOffsetHours shifts every session and weekly open. Verify this matches your broker Sunday/Monday open in UTC.',
  };
}

/**
 * Flag-only CFD/MT5 data quality analyzer.
 * NEVER modifies OHLC prices or removes bars.
 */
export function analyzeCfdDataQuality(
  inputBars: Bar[],
  timeframe: Timeframe,
  opts?: { incompleteCount?: number; incompleteBuckets?: string[] }
): { bars: Bar[]; report: QualityReport } {
  const expectedStepMs = timeframeToMs(timeframe);
  const issues: QualityIssue[] = [];
  const seen = new Set<string>();
  const bars: Bar[] = inputBars.map((b) => ({
    ...b,
    qualityFlags: b.qualityFlags ? [...b.qualityFlags] : [],
  }));

  let duplicateCount = 0;
  let nonMonotonicCount = 0;
  let missingIntervalCount = 0;
  let invalidOhlcCount = 0;
  let nonPositivePriceCount = 0;
  let zeroSpreadCount = 0;
  let negativeSpreadCount = 0;
  let flatBarCount = 0;
  let unpairedCount = 0;

  const unexpectedGaps: Array<{ fromUtc: string; toUtc: string; gapMinutes: number }> = [];
  const spreadValsPrice: number[] = [];
  const spreadValsPoints: number[] = [];

  let prevMs: number | null = null;
  let prevIso = '';

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const flags = b.qualityFlags!;
    const ms = Date.parse(b.timestampUtc);

    if (seen.has(b.timestampUtc)) {
      duplicateCount++;
      flags.push('duplicate_timestamp');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'duplicate_timestamp',
        severity: 'error',
        detail: `Duplicate timestamp ${b.timestampUtc}`,
      });
    } else {
      seen.add(b.timestampUtc);
    }

    if (prevMs !== null && Number.isFinite(ms)) {
      if (ms < prevMs) {
        nonMonotonicCount++;
        flags.push('non_monotonic');
        issues.push({
          rowIndex: i,
          timestampUtc: b.timestampUtc,
          type: 'non_monotonic',
          severity: 'error',
          detail: `Out-of-order bar (${b.timestampUtc} < ${prevIso})`,
        });
      } else if (ms > prevMs + expectedStepMs * 2 && !isWeekendGap(prevMs, ms)) {
        missingIntervalCount++;
        const gapMinutes = Math.round((ms - prevMs) / 60_000);
        unexpectedGaps.push({ fromUtc: prevIso, toUtc: b.timestampUtc, gapMinutes });
        flags.push('missing_interval');
        issues.push({
          rowIndex: i,
          timestampUtc: b.timestampUtc,
          type: 'missing_interval',
          severity: 'warning',
          detail: `Unexpected gap of ${gapMinutes}m (${prevIso} -> ${b.timestampUtc})`,
        });
      }
    }

    if (b.open <= 0 || b.high <= 0 || b.low <= 0 || b.close <= 0) {
      nonPositivePriceCount++;
      flags.push('non_positive_price');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'non_positive_price',
        severity: 'error',
        detail: `Non-positive price detected`,
      });
    }

    if (
      b.high < Math.max(b.open, b.close) - 1e-12 ||
      b.low > Math.min(b.open, b.close) + 1e-12 ||
      b.high < b.low - 1e-12
    ) {
      invalidOhlcCount++;
      flags.push('invalid_ohlc');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'invalid_ohlc',
        severity: 'error',
        detail: `OHLC violation (O=${b.open} H=${b.high} L=${b.low} C=${b.close})`,
      });
    }

    if (b.open === b.high && b.high === b.low && b.low === b.close) {
      flatBarCount++;
      flags.push('flat_bar');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'flat_bar',
        severity: 'warning',
        detail: `Flat bar (O=H=L=C=${b.open})`,
      });
    }

    // Unpaired flag (e.g. Dukascopy bid bar with no matching ask bar)
    if (flags.includes('unpaired') || b.spread === null) {
      unpairedCount++;
      if (!flags.includes('unpaired')) flags.push('unpaired');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'unpaired',
        severity: 'warning',
        detail: 'Unpaired bar (missing opposite BID/ASK side; spread is null)',
      });
    }

    // Spread checks (prefer raw spreadPoints when present; fall back to numeric spread)
    const spreadCheckVal =
      b.spreadPoints !== undefined
        ? b.spreadPoints
        : typeof b.spread === 'number'
        ? b.spread
        : undefined;
    if (spreadCheckVal !== undefined) {
      if (spreadCheckVal === 0) {
        zeroSpreadCount++;
        flags.push('zero_spread');
        issues.push({
          rowIndex: i,
          timestampUtc: b.timestampUtc,
          type: 'zero_spread',
          severity: 'warning',
          detail: 'Spread is 0',
        });
      } else if (spreadCheckVal < 0) {
        negativeSpreadCount++;
        flags.push('negative_spread');
        issues.push({
          rowIndex: i,
          timestampUtc: b.timestampUtc,
          type: 'negative_spread',
          severity: 'error',
          detail: `Negative spread (${spreadCheckVal})`,
        });
      }
    }

    if (typeof b.spread === 'number' && Number.isFinite(b.spread)) spreadValsPrice.push(b.spread);
    if (b.spreadPoints !== undefined && Number.isFinite(b.spreadPoints)) spreadValsPoints.push(b.spreadPoints);

    if (Number.isFinite(ms)) {
      prevMs = ms;
      prevIso = b.timestampUtc;
    }
  }

  let spreadStats: QualityReport['spreadStats'];
  if (spreadValsPrice.length > 0) {
    spreadStats = {
      median: percentile(spreadValsPrice, 50),
      p95: percentile(spreadValsPrice, 95),
      max: [...spreadValsPrice].reduce((a, b) => Math.max(a, b), -Infinity),
      unit: 'price',
    };
  } else if (spreadValsPoints.length > 0) {
    spreadStats = {
      median: percentile(spreadValsPoints, 50),
      p95: percentile(spreadValsPoints, 95),
      max: [...spreadValsPoints].reduce((a, b) => Math.max(a, b), -Infinity),
      unit: 'points',
    };
  }

  const incompleteCount = opts?.incompleteCount ?? 0;
  const incompleteBuckets = opts?.incompleteBuckets ?? [];
  for (const ts of incompleteBuckets) {
    issues.push({
      rowIndex: -1,
      timestampUtc: ts,
      type: 'incomplete_bucket',
      severity: 'warning',
      detail: `Incomplete M45 bucket at ${ts} (fewer than 3 M15 bars)`,
    });
  }

  const totalIssues =
    duplicateCount +
    nonMonotonicCount +
    invalidOhlcCount +
    nonPositivePriceCount +
    negativeSpreadCount +
    zeroSpreadCount +
    flatBarCount +
    unpairedCount +
    missingIntervalCount;
  const penalty = bars.length > 0 ? Math.min(100, (totalIssues / Math.max(1, bars.length)) * 100) : 0;
  const qualityScore = Math.max(0, Math.round(100 - penalty));

  return {
    bars,
    report: {
      totalInputRows: bars.length,
      acceptedRows: bars.length,
      rejectedRows: 0,
      duplicateCount,
      nonMonotonicCount,
      missingIntervalCount,
      invalidOhlcCount,
      nonPositivePriceCount,
      outlierVolumeCount: 0,
      zeroSpreadCount,
      negativeSpreadCount,
      flatBarCount,
      unpairedCount,
      incompleteBucketCount: incompleteCount,
      incompleteBuckets,
      spreadStats,
      unexpectedGaps,
      weeklyOpenCheck: computeWeeklyOpenCheck(bars),
      qualityScore,
      issues,
    },
  };
}

/**
 * Aggregate M15 bars into UTC H1 buckets and compare OHLC against native H1 bars.
 * Reports bars where any OHLC difference exceeds one pointSize.
 */
export function checkM15ToH1Consistency(
  m15Bars: Bar[],
  h1Bars: Bar[],
  pointSize: number
): NonNullable<QualityReport['h1ConsistencyCheck']> {
  const threshold = pointSize > 0 ? pointSize : 1e-6;
  const h1Map = new Map<number, Bar>();
  for (const b of h1Bars) {
    const ms = Date.parse(b.timestampUtc);
    if (Number.isFinite(ms)) h1Map.set(Math.floor(ms / 3_600_000) * 3_600_000, b);
  }

  const buckets = new Map<number, Bar[]>();
  const sortedM15 = [...m15Bars].sort((a, b) => Date.parse(a.timestampUtc) - Date.parse(b.timestampUtc));
  for (const b of sortedM15) {
    const ms = Date.parse(b.timestampUtc);
    if (!Number.isFinite(ms)) continue;
    const key = Math.floor(ms / 3_600_000) * 3_600_000;
    const arr = buckets.get(key);
    if (arr) arr.push(b);
    else buckets.set(key, [b]);
  }

  let comparedBars = 0;
  const mismatches: Array<{ timestampUtc: string; maxDiff: number }> = [];

  for (const [key, group] of buckets.entries()) {
    const native = h1Map.get(key);
    if (!native || group.length < 4) continue;
    comparedBars++;
    const o = group[0].open;
    const h = [...group.map((g) => g.high)].reduce((a, b) => Math.max(a, b), -Infinity);
    const l = [...group.map((g) => g.low)].reduce((a, b) => Math.min(a, b), Infinity);
    const c = group[group.length - 1].close;
    const maxDiff = Math.max(
      Math.abs(o - native.open),
      Math.abs(h - native.high),
      Math.abs(l - native.low),
      Math.abs(c - native.close)
    );
    if (maxDiff > threshold + 1e-12) {
      mismatches.push({ timestampUtc: new Date(key).toISOString(), maxDiff });
    }
  }

  return {
    comparedBars,
    mismatchCount: mismatches.length,
    thresholdPrice: threshold,
    mismatches,
  };
}

/**
 * Build a History Depth Report entry for a pulled symbol + timeframe.
 * Warns if bar count is suspiciously close to the terminal's bar limit.
 */
export function buildHistoryDepthEntry(
  symbol: string,
  timeframe: string,
  bars: Bar[],
  terminalMaxBars?: number | null
): HistoryDepthEntry {
  const sorted = [...bars].sort((a, b) => Date.parse(a.timestampUtc) - Date.parse(b.timestampUtc));
  const earliestBarUtc = sorted[0]?.timestampUtc || '';
  const latestBarUtc = sorted[sorted.length - 1]?.timestampUtc || '';
  const count = sorted.length;

  let warning: string | null = null;
  if (terminalMaxBars && terminalMaxBars > 0 && count >= Math.floor(terminalMaxBars * 0.95)) {
    warning = `Bar count (${count.toLocaleString()}) is near MT5 Max bars in chart (${terminalMaxBars.toLocaleString()}). Raise it in Tools > Options > Charts and retry.`;
  } else if (!terminalMaxBars && (count === 50_000 || count === 100_000 || count >= 95_000)) {
    warning = `Bar count (${count.toLocaleString()}) looks close to a typical MT5 chart bar cap. Raise "Max bars in chart" (Tools > Options > Charts) and retry.`;
  }

  return { symbol, timeframe, earliestBarUtc, latestBarUtc, barCount: count, warning };
}

/**
 * Prefill a Task 2 CFD instrument template from MT5 symbol_info.
 * Leverage and stopOutLevelPercent are NEVER read or overwritten.
 * Swaps are only filled for directly convertible deposit-currency swap mode (3)
 * or profit-currency mode (1) when currency_profit === accountCurrency.
 */
export function prefillCfdInstrumentFromMt5Info(
  base: Instrument,
  info: Mt5SymbolInfo,
  accountCurrency = 'USD'
): { instrument: Instrument; warnings: string[] } {
  const warnings: string[] = [];
  const next: Instrument = {
    ...base,
    assetClass: 'cfd',
    symbol: info.symbol,
    root: info.symbol,
    pointSize: info.point,
    tickSize: info.point,
    contractSize: info.trade_contract_size,
    volumeMin: info.volume_min,
    volumeMax: info.volume_max,
    volumeStep: info.volume_step,
    quoteCurrency: info.currency_profit || base.quoteCurrency || accountCurrency,
  };

  // MT5 ENUM_SYMBOL_SWAP_MODE: 0 = disabled, 1 = points. Other modes are left for manual entry.
  const profitMatch = (info.currency_profit || '').toUpperCase() === accountCurrency.toUpperCase();
  if (info.swap_mode === 0) {
    next.swapLongPerLotPerNight = 0;
    next.swapShortPerLotPerNight = 0;
  } else if (info.swap_mode === 1 && profitMatch) {
    // points x point size x contract size = account currency per lot per night
    const perPoint = info.point * info.trade_contract_size;
    next.swapLongPerLotPerNight = Number((info.swap_long * perPoint).toFixed(4));
    next.swapShortPerLotPerNight = Number((info.swap_short * perPoint).toFixed(4));
    warnings.push('Swap converted from MT5 points, verify against contract specification.');
  } else {
    next.swapLongPerLotPerNight = undefined;
    next.swapShortPerLotPerNight = undefined;
    warnings.push(
      `MT5 swap_mode=${info.swap_mode} (currency_profit=${info.currency_profit || '?'}) cannot be reliably converted to ${accountCurrency} per lot/night — swap fields left blank for manual entry.`
    );
  }

  warnings.push('Leverage and stop-out level are NOT read from MT5 — enter them manually.');
  return { instrument: next, warnings };
}

/** Build a complete DatasetManifest for MT5 bridge / CSV / derived M45 datasets. */
export async function buildMt5DatasetManifest(opts: {
  symbol: string;
  instrumentId: string;
  timeframe: Timeframe;
  selectableTf: Mt5SelectableTimeframe;
  provider: 'mt5-bridge' | 'csv-mt5';
  serverUtcOffsetHours: number;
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
    `${opts.provider}|${opts.symbol}|${opts.timeframe}|${opts.serverUtcOffsetHours}|${opts.sourceDatasetHash || ''}`
  );
  const sameCount = opts.existingDatasets.filter(
    (d) => d.symbol === opts.symbol && d.timeframe === opts.timeframe
  ).length;
  const label = opts.resamplingRule
    ? `${opts.symbol} ${opts.selectableTf} (Derived from M15)`
    : `${opts.symbol} ${opts.selectableTf} (${opts.provider === 'mt5-bridge' ? 'MT5 Bridge' : 'MT5 CSV'})`;

  return {
    id,
    name: label,
    instrumentId: opts.instrumentId,
    symbol: opts.symbol,
    sourceType: 'imported',
    sourceLabel:
      opts.provider === 'mt5-bridge'
        ? `MT5 Bridge (bid, UTC${opts.serverUtcOffsetHours >= 0 ? '+' : ''}${opts.serverUtcOffsetHours} -> UTC)`
        : `MT5 CSV Export (bid, UTC${opts.serverUtcOffsetHours >= 0 ? '+' : ''}${opts.serverUtcOffsetHours} -> UTC)`,
    provider: opts.provider,
    priceBasis: 'bid',
    serverUtcOffsetHours: opts.serverUtcOffsetHours,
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
    rollMethodology: opts.resamplingRule || 'Spot CFD bid-based bars (no roll)',
    transformLog: [
      `Time conversion: subtracted serverUtcOffsetHours=${opts.serverUtcOffsetHours} to store canonical UTC.`,
      'No silent price repair applied; quality issues flagged only.',
    ],
    qualityReport: opts.report,
    status: opts.report.qualityScore >= 85 ? 'validated' : 'flagged',
  };
}

// ---------- Client-side API helpers for MT5 Bridge ----------

export class Mt5ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function parseMt5Json<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Mt5ApiError(
      'BRIDGE_UNREACHABLE',
      'MT5 Bridge is unreachable. This feature requires running the app locally on the same PC as MetaTrader 5.'
    );
  }
  if (!resp.ok || !data?.ok) {
    throw new Mt5ApiError(
      data?.code || 'BRIDGE_ERROR',
      data?.error || `MT5 Bridge returned HTTP ${resp.status}.`
    );
  }
  return data as T;
}

export async function fetchMt5Symbols(filter = ''): Promise<Mt5SymbolItem[]> {
  try {
    const qs = filter ? `?filter=${encodeURIComponent(filter)}` : '';
    const resp = await fetch(`/api/mt5/symbols${qs}`);
    const data = await parseMt5Json<{ symbols: Mt5SymbolItem[] }>(resp);
    return data.symbols || [];
  } catch (err) {
    if (err instanceof Mt5ApiError) throw err;
    throw new Mt5ApiError(
      'BRIDGE_UNREACHABLE',
      'MT5 Bridge is unreachable. This feature requires running the app locally on the same PC as MetaTrader 5.'
    );
  }
}

export async function fetchMt5SymbolInfo(symbol: string): Promise<Mt5SymbolInfo> {
  try {
    const resp = await fetch(`/api/mt5/symbol-info?symbol=${encodeURIComponent(symbol)}`);
    return await parseMt5Json<Mt5SymbolInfo>(resp);
  } catch (err) {
    if (err instanceof Mt5ApiError) throw err;
    throw new Mt5ApiError(
      'BRIDGE_UNREACHABLE',
      'MT5 Bridge is unreachable. This feature requires running the app locally on the same PC as MetaTrader 5.'
    );
  }
}

export async function fetchMt5Bars(
  symbol: string,
  timeframe: Mt5NativeTimeframe,
  fromUtcIso: string,
  toUtcIso: string
): Promise<Mt5PullBarsResponse> {
  try {
    const qs = new URLSearchParams({
      symbol,
      timeframe,
      from: fromUtcIso,
      to: toUtcIso,
    });
    const resp = await fetch(`/api/mt5/bars?${qs.toString()}`);
    return await parseMt5Json<Mt5PullBarsResponse>(resp);
  } catch (err) {
    if (err instanceof Mt5ApiError) throw err;
    throw new Mt5ApiError(
      'BRIDGE_UNREACHABLE',
      'MT5 Bridge is unreachable. This feature requires running the app locally on the same PC as MetaTrader 5.'
    );
  }
}
