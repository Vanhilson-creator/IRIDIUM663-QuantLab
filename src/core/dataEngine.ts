import {
  Bar,
  ContractSpec,
  DatasetManifest,
  Instrument,
  QualityIssue,
  QualityReport,
  Timeframe,
} from '../types/quant';
import {
  createRng,
  isRthEastern,
  normalSample,
  roundToTick,
  sha256Hex,
  timeframeToMs,
  mean,
  stdDev,
} from './math';
import { classifyCmeSessionGap, localWallTimeToUtcIso } from './cmeCalendar';

export const DEFAULT_INSTRUMENTS: Instrument[] = [
  {
    id: 'inst-mes',
    symbol: 'MES',
    root: 'MES',
    name: 'Micro E-mini S&P 500 Futures',
    exchange: 'CME',
    assetClass: 'futures',
    currency: 'USD',
    multiplier: 5,
    tickSize: 0.25,
    tickValue: 1.25,
    defaultCommissionPerSide: 0.62,
    defaultExchangeFeePerSide: 0.35,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    rollPolicy: 'Quarterly volume-cross roll (H/M/U/Z) — unadjusted price splice documented',
    timezone: 'America/New_York',
  },
  {
    id: 'inst-mnq',
    symbol: 'MNQ',
    root: 'MNQ',
    name: 'Micro E-mini Nasdaq-100 Futures',
    exchange: 'CME',
    assetClass: 'futures',
    currency: 'USD',
    multiplier: 2,
    tickSize: 0.25,
    tickValue: 0.5,
    defaultCommissionPerSide: 0.62,
    defaultExchangeFeePerSide: 0.35,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    rollPolicy: 'Quarterly volume-cross roll (H/M/U/Z) — unadjusted price splice documented',
    timezone: 'America/New_York',
  },
  {
    id: 'inst-es',
    symbol: 'ES',
    root: 'ES',
    name: 'E-mini S&P 500 Futures',
    exchange: 'CME',
    assetClass: 'futures',
    currency: 'USD',
    multiplier: 50,
    tickSize: 0.25,
    tickValue: 12.5,
    defaultCommissionPerSide: 1.25,
    defaultExchangeFeePerSide: 1.38,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    rollPolicy: 'Quarterly volume-cross roll (H/M/U/Z) — explicit front-month contract recorded',
    timezone: 'America/New_York',
  },
  {
    id: 'inst-nq',
    symbol: 'NQ',
    root: 'NQ',
    name: 'E-mini Nasdaq-100 Futures',
    exchange: 'CME',
    assetClass: 'futures',
    currency: 'USD',
    multiplier: 20,
    tickSize: 0.25,
    tickValue: 5.0,
    defaultCommissionPerSide: 1.25,
    defaultExchangeFeePerSide: 1.38,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    rollPolicy: 'Quarterly volume-cross roll (H/M/U/Z) — explicit front-month contract recorded',
    timezone: 'America/New_York',
  },
];

export const DEFAULT_CONTRACTS: ContractSpec[] = [
  { id: 'c-mesu26', instrumentId: 'inst-mes', code: 'MESU26', expiry: '2026-09-18', firstNotice: '2026-09-17', lastTrade: '2026-09-18', status: 'expired' },
  { id: 'c-mesz26', instrumentId: 'inst-mes', code: 'MESZ26', expiry: '2026-12-18', firstNotice: '2026-12-17', lastTrade: '2026-12-18', status: 'active' },
  { id: 'c-mesh27', instrumentId: 'inst-mes', code: 'MESH27', expiry: '2027-03-19', firstNotice: '2027-03-18', lastTrade: '2027-03-19', status: 'upcoming' },
  { id: 'c-mnqz26', instrumentId: 'inst-mnq', code: 'MNQZ26', expiry: '2026-12-18', firstNotice: '2026-12-17', lastTrade: '2026-12-18', status: 'active' },
  { id: 'c-esz26', instrumentId: 'inst-es', code: 'ESZ26', expiry: '2026-12-18', firstNotice: '2026-12-17', lastTrade: '2026-12-18', status: 'active' },
  { id: 'c-nqz26', instrumentId: 'inst-nq', code: 'NQZ26', expiry: '2026-12-18', firstNotice: '2026-12-17', lastTrade: '2026-12-18', status: 'active' },
];

/**
 * Editable CFD template presets ONLY — NOT built-in broker defaults.
 * Users MUST verify every contract spec field against their broker's
 * contract specification before running simulations.
 */
export interface CfdPresetTemplate {
  templateNote: string;
  instrument: Instrument;
}

export const CFD_PRESET_TEMPLATES: Record<'XAUUSD' | 'EURUSD', CfdPresetTemplate> = {
  XAUUSD: {
    templateNote: 'Template only — verify contractSize, pointSize, volume limits, commission, swaps, rollover time, triple-swap weekday, leverage, and stop-out level against your broker contract specification.',
    instrument: {
      id: 'tpl-cfd-xauusd',
      symbol: 'XAUUSD',
      root: 'XAUUSD',
      name: 'Gold vs US Dollar CFD (Template)',
      exchange: 'OTC',
      assetClass: 'cfd',
      currency: 'USD',
      quoteCurrency: 'USD',
      multiplier: 0,
      tickSize: 0.01,
      tickValue: 0,
      defaultCommissionPerSide: 0,
      defaultExchangeFeePerSide: 0,
      rthStartEt: '00:00',
      rthEndEt: '23:59',
      rollPolicy: 'Spot CFD — overnight swap applied at server rollover time',
      timezone: 'UTC',
      contractSize: 0,
      pointSize: 0,
      volumeMin: 0,
      volumeStep: 0,
      volumeMax: 0,
      commissionPerLotPerSide: 0,
      swapLongPerLotPerNight: 0,
      swapShortPerLotPerNight: 0,
      rolloverTimeServer: '00:00',
      tripleSwapWeekday: 'Wed',
      leverage: 0,
      stopOutLevelPercent: 0,
    },
  },
  EURUSD: {
    templateNote: 'Template only — verify contractSize, pointSize, volume limits, commission, swaps, rollover time, triple-swap weekday, leverage, and stop-out level against your broker contract specification.',
    instrument: {
      id: 'tpl-cfd-eurusd',
      symbol: 'EURUSD',
      root: 'EURUSD',
      name: 'Euro vs US Dollar CFD (Template)',
      exchange: 'OTC',
      assetClass: 'cfd',
      currency: 'USD',
      quoteCurrency: 'USD',
      multiplier: 0,
      tickSize: 0.00001,
      tickValue: 0,
      defaultCommissionPerSide: 0,
      defaultExchangeFeePerSide: 0,
      rthStartEt: '00:00',
      rthEndEt: '23:59',
      rollPolicy: 'Spot CFD — overnight swap applied at server rollover time',
      timezone: 'UTC',
      contractSize: 0,
      pointSize: 0,
      volumeMin: 0,
      volumeStep: 0,
      volumeMax: 0,
      commissionPerLotPerSide: 0,
      swapLongPerLotPerNight: 0,
      swapShortPerLotPerNight: 0,
      rolloverTimeServer: '00:00',
      tripleSwapWeekday: 'Wed',
      leverage: 0,
      stopOutLevelPercent: 0,
    },
  },
};

export function validateBarsQuality(
  rawBars: Bar[],
  timeframe: Timeframe,
  sortAndDedupe = false
): { bars: Bar[]; report: QualityReport; transformLog: string[] } {
  const issues: QualityIssue[] = [];
  const transformLog: string[] = [];
  const expectedStepMs = timeframeToMs(timeframe);

  const volumes = rawBars.map((b) => b.volume).filter((v) => Number.isFinite(v) && v >= 0);
  const volMean = mean(volumes);
  const volStd = stdDev(volumes);
  const outlierThreshold = volMean + 5 * Math.max(volStd, 1);

  let duplicateCount = 0;
  let nonMonotonicCount = 0;
  let missingIntervalCount = 0;
  let invalidOhlcCount = 0;
  let nonPositivePriceCount = 0;
  let outlierVolumeCount = 0;
  let rejectedRows = 0;
  let scheduledBreakCount = 0;
  let cmeWeekendGapsCount = 0;
  let cmeHolidayGapsCount = 0;
  let cmeEarlyCloseGapsCount = 0;
  let quietMinuteGapsCount = 0;
  let midnightQuirkCount = 0;
  let zeroVolumeCount = 0;
  const unexpectedGaps: Array<{ fromUtc: string; toUtc: string; gapMinutes: number }> = [];

  const seenTimestamps = new Set<number>();
  let prevMs: number | null = null;
  let prevUtcIso = '';
  const accepted: Bar[] = [];

  for (let i = 0; i < rawBars.length; i++) {
    const b = { ...rawBars[i], qualityFlags: [...(rawBars[i].qualityFlags || [])] };
    const ms = Date.parse(b.timestampUtc);
    let fatal = false;

    if (!Number.isFinite(ms)) {
      fatal = true;
      rejectedRows++;
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'non_monotonic',
        severity: 'error',
        detail: `Unparseable timestamp: ${b.timestampUtc}`,
      });
      continue;
    }

    if (seenTimestamps.has(ms)) {
      duplicateCount++;
      b.qualityFlags.push('duplicate_timestamp');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'duplicate_timestamp',
        severity: 'error',
        detail: 'Duplicate bar timestamp detected.',
      });
      if (sortAndDedupe) {
        rejectedRows++;
        continue;
      }
    }
    seenTimestamps.add(ms);

    if (prevMs !== null && ms < prevMs) {
      nonMonotonicCount++;
      b.qualityFlags.push('non_monotonic');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'non_monotonic',
        severity: 'error',
        detail: `Timestamp moved backwards from ${new Date(prevMs).toISOString()}.`,
      });
    } else if (prevMs !== null && ms - prevMs > expectedStepMs * 1.5) {
      const gap = classifyCmeSessionGap(prevUtcIso, b.timestampUtc, timeframe);
      if (gap.classification === 'cme_daily_halt') {
        scheduledBreakCount++;
      } else if (gap.classification === 'cme_weekend') {
        cmeWeekendGapsCount++;
      } else if (gap.classification === 'cme_holiday') {
        cmeHolidayGapsCount++;
      } else if (gap.classification === 'cme_early_close') {
        cmeEarlyCloseGapsCount++;
      } else if (gap.classification === 'quiet_minute') {
        quietMinuteGapsCount++;
      } else if (gap.classification === 'midnight_vendor_quirk') {
        midnightQuirkCount++;
      } else if (gap.classification === 'unexpected_gap') {
        const gapHours = gap.gapMinutes / 60;
        missingIntervalCount++;
        b.qualityFlags.push('missing_interval');
        unexpectedGaps.push({
          fromUtc: prevUtcIso,
          toUtc: b.timestampUtc,
          gapMinutes: Math.round(gap.gapMinutes),
        });
        issues.push({
          rowIndex: i,
          timestampUtc: b.timestampUtc,
          type: 'missing_interval',
          severity: 'warning',
          detail: gap.reason || `Gap of ${gapHours.toFixed(2)}h exceeds expected ${timeframe} interval.`,
        });
      }
    }

    if (b.open <= 0 || b.high <= 0 || b.low <= 0 || b.close <= 0) {
      nonPositivePriceCount++;
      b.qualityFlags.push('non_positive_price');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'non_positive_price',
        severity: 'error',
        detail: `Zero or negative price encountered (O:${b.open} H:${b.high} L:${b.low} C:${b.close}).`,
      });
      fatal = true;
    }

    if (b.high < b.low || b.high < b.open || b.high < b.close || b.low > b.open || b.low > b.close) {
      invalidOhlcCount++;
      b.qualityFlags.push('invalid_ohlc');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'invalid_ohlc',
        severity: 'error',
        detail: `OHLC consistency failed (O:${b.open} H:${b.high} L:${b.low} C:${b.close}).`,
      });
      fatal = true;
    }

    if (volumes.length > 20 && b.volume > outlierThreshold) {
      outlierVolumeCount++;
      b.qualityFlags.push('outlier_volume');
      issues.push({
        rowIndex: i,
        timestampUtc: b.timestampUtc,
        type: 'outlier_volume',
        severity: 'warning',
        detail: `Volume ${b.volume.toLocaleString()} exceeds μ + 5σ (${Math.round(outlierThreshold).toLocaleString()}).`,
      });
    } else if (b.volume === 0) {
      // A minute/bar with no trades is informational — NOT automatically an error.
      zeroVolumeCount++;
      b.qualityFlags.push('zero_volume');
    }

    if (!fatal || !sortAndDedupe) {
      accepted.push(b);
    } else {
      rejectedRows++;
    }
    prevMs = ms;
    prevUtcIso = b.timestampUtc;
  }

  let finalBars = accepted;
  if (sortAndDedupe) {
    finalBars = [...accepted].sort((a, b) => a.timeSec - b.timeSec);
    transformLog.push('Sorted bars chronologically by UTC open timestamp.');
    if (rejectedRows > 0) {
      transformLog.push(`Quarantined ${rejectedRows} duplicate/invalid rows (logged in quality report).`);
    }
  } else {
    transformLog.push('Preserved input row order without silent mutation, fill, or repair.');
  }

  if (scheduledBreakCount > 0) {
    transformLog.push(`Recognized ${scheduledBreakCount} scheduled CME daily maintenance halt(s) (17:00–18:00 ET) — not penalized.`);
  }
  if (cmeWeekendGapsCount > 0) {
    transformLog.push(`Recognized ${cmeWeekendGapsCount} scheduled CME weekend closure(s) — not penalized.`);
  }
  if (cmeHolidayGapsCount > 0) {
    transformLog.push(`Recognized ${cmeHolidayGapsCount} CME holiday closure(s) — not penalized.`);
  }
  if (cmeEarlyCloseGapsCount > 0) {
    transformLog.push(`Recognized ${cmeEarlyCloseGapsCount} CME early-close halt(s) — not penalized.`);
  }
  if (quietMinuteGapsCount > 0) {
    transformLog.push(`Noted ${quietMinuteGapsCount} quiet 1m interval(s) with no trades — not treated as an error.`);
  }
  if (zeroVolumeCount > 0) {
    transformLog.push(`Noted ${zeroVolumeCount} zero-volume bar(s) — informational only, not penalized.`);
  }
  if (midnightQuirkCount > 0) {
    transformLog.push(`Noted ${midnightQuirkCount} midnight vendor bar omission(s) (23:55→00:05 ET) — excluded from missing-bar penalty.`);
  }

  // On small datasets (<200 bars) retain strict per-event scoring; on full intraday series scale gap/volume penalties by rate.
  const isLargeSeries = rawBars.length >= 200;
  const gapPenalty = isLargeSeries
    ? Math.min(25, (missingIntervalCount / Math.max(1, rawBars.length)) * 1500 + (missingIntervalCount > 0 ? 1 : 0))
    : missingIntervalCount * 1.5;
  const volPenalty = isLargeSeries
    ? Math.min(10, (outlierVolumeCount / Math.max(1, rawBars.length)) * 500)
    : outlierVolumeCount * 0.5;

  const issuePenalty =
    duplicateCount * 4 +
    nonMonotonicCount * 5 +
    invalidOhlcCount * 6 +
    nonPositivePriceCount * 6 +
    gapPenalty +
    volPenalty;
  const qualityScore = Math.max(0, Math.min(100, Math.round(100 - issuePenalty)));

  return {
    bars: finalBars,
    transformLog,
    report: {
      totalInputRows: rawBars.length,
      acceptedRows: finalBars.length,
      rejectedRows,
      duplicateCount,
      nonMonotonicCount,
      missingIntervalCount,
      invalidOhlcCount,
      nonPositivePriceCount,
      outlierVolumeCount,
      zeroVolumeCount,
      cmeMaintenanceGapsCount: scheduledBreakCount,
      cmeWeekendGapsCount,
      cmeHolidayGapsCount,
      cmeEarlyCloseGapsCount,
      quietMinuteGapsCount,
      unexpectedGaps: unexpectedGaps.slice(0, 100),
      calendarNote: 'UTC canonical storage · DST-aware America/New_York & CME equity-index calendar',
      qualityScore,
      issues: issues.slice(0, 250),
    },
  };
}

export async function computeDatasetFingerprint(bars: Bar[], metaKey: string): Promise<string> {
  const sample = bars
    .map(
      (b) =>
        `${b.timestampUtc}|${b.open}|${b.high}|${b.low}|${b.close}|${b.volume}`
    )
    .join('\n');
  return sha256Hex(`${metaKey}\n${bars.length}\n${sample}`);
}

export interface CsvParseResult {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

export function parseDelimitedText(text: string): CsvParseResult {
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [], delimiter: ',' };
  const sample = lines[0];
  const commaCount = (sample.match(/,/g) || []).length;
  const tabCount = (sample.match(/\t/g) || []).length;
  const semiCount = (sample.match(/;/g) || []).length;
  const delimiter = tabCount > commaCount ? '\t' : semiCount > commaCount ? ';' : ',';
  const splitLine = (line: string) =>
    line.split(delimiter).map((cell) => cell.trim().replace(/^"|"$/g, ''));
  return {
    headers: splitLine(lines[0]),
    rows: lines.slice(1).map(splitLine),
    delimiter,
  };
}

export interface ColumnMapping {
  timestampCol: number;
  openCol: number;
  highCol: number;
  lowCol: number;
  closeCol: number;
  volumeCol: number;
  bidCol: number; // -1 if none
  askCol: number; // -1 if none
  sourceTimezone: 'UTC' | 'America/New_York' | 'America/Chicago';
}

function parseTimestampWithTz(raw: string, tz: ColumnMapping['sourceTimezone']): string {
  const trimmed = raw.trim();
  if (/^\d{10,13}$/.test(trimmed)) {
    const num = Number(trimmed);
    const ms = trimmed.length === 13 ? num : num * 1000;
    return new Date(ms).toISOString();
  }
  if (trimmed.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? trimmed : d.toISOString();
  }
  const normalized = trimmed.replace(' ', 'T');
  if (tz === 'UTC') {
    const d = new Date(`${normalized}Z`);
    return Number.isNaN(d.getTime()) ? trimmed : d.toISOString();
  }
  // Exact DST-aware offset resolution via Intl for America/New_York and America/Chicago
  const dtMatch = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/.exec(normalized);
  if (dtMatch) {
    return localWallTimeToUtcIso(dtMatch[1], dtMatch[2], tz);
  }
  const dOnly = new Date(`${normalized}Z`);
  return Number.isNaN(dOnly.getTime()) ? trimmed : dOnly.toISOString();
}

export function buildBarsFromMappedCsv(
  parsed: CsvParseResult,
  mapping: ColumnMapping,
  instrument: Instrument
): Bar[] {
  const bars: Bar[] = [];
  for (const row of parsed.rows) {
    const rawTs = row[mapping.timestampCol] ?? '';
    const timestampUtc = parseTimestampWithTz(rawTs, mapping.sourceTimezone);
    const ms = Date.parse(timestampUtc);
    const open = Number(row[mapping.openCol]);
    const high = Number(row[mapping.highCol]);
    const low = Number(row[mapping.lowCol]);
    const close = Number(row[mapping.closeCol]);
    const volume = Math.max(0, Number(row[mapping.volumeCol] ?? 0));
    const bid = mapping.bidCol >= 0 ? Number(row[mapping.bidCol]) : undefined;
    const ask = mapping.askCol >= 0 ? Number(row[mapping.askCol]) : undefined;
    bars.push({
      timestampUtc,
      timeSec: Number.isFinite(ms) ? Math.floor(ms / 1000) : 0,
      open: Number.isFinite(open) ? roundToTick(open, instrument.tickSize) : open,
      high: Number.isFinite(high) ? roundToTick(high, instrument.tickSize) : high,
      low: Number.isFinite(low) ? roundToTick(low, instrument.tickSize) : low,
      close: Number.isFinite(close) ? roundToTick(close, instrument.tickSize) : close,
      volume: Number.isFinite(volume) ? Math.round(volume) : 0,
      bid: bid && Number.isFinite(bid) ? bid : undefined,
      ask: ask && Number.isFinite(ask) ? ask : undefined,
      sessionId: Number.isFinite(ms) && isRthEastern(timestampUtc, instrument.rthStartEt, instrument.rthEndEt)
        ? 'RTH'
        : 'ETH',
      contractCode: `${instrument.root}Z26`,
    });
  }
  return bars;
}

/**
 * Deterministic UTC timeframe resampler (e.g., 15m -> 1h or 1d).
 * Aggregates first open, max high, min low, last close, and summed volume per UTC bucket.
 */
export function resampleBars(
  bars: Bar[],
  targetTimeframe: Timeframe,
  instrument: Instrument
): Bar[] {
  if (bars.length === 0) return [];
  const stepMs = timeframeToMs(targetTimeframe);
  const buckets = new Map<number, Bar[]>();

  for (const b of bars) {
    const ms = Date.parse(b.timestampUtc);
    if (!Number.isFinite(ms)) continue;
    const bucketMs =
      targetTimeframe === '1d'
        ? Date.UTC(
            new Date(ms).getUTCFullYear(),
            new Date(ms).getUTCMonth(),
            new Date(ms).getUTCDate(),
            0,
            0,
            0
          )
        : Math.floor(ms / stepMs) * stepMs;
    let list = buckets.get(bucketMs);
    if (!list) {
      list = [];
      buckets.set(bucketMs, list);
    }
    list.push(b);
  }

  const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  const out: Bar[] = [];
  for (const key of sortedKeys) {
    const group = buckets.get(key)!.sort((a, b) => a.timeSec - b.timeSec);
    if (group.length === 0) continue;
    const first = group[0];
    const last = group[group.length - 1];
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    let hasRth = false;
    for (const g of group) {
      if (g.high > high) high = g.high;
      if (g.low < low) low = g.low;
      volume += g.volume;
      if (g.sessionId === 'RTH') hasRth = true;
    }
    const ts = new Date(key).toISOString();
    out.push({
      timestampUtc: ts,
      timeSec: Math.floor(key / 1000),
      open: roundToTick(first.open, instrument.tickSize),
      high: roundToTick(high, instrument.tickSize),
      low: roundToTick(low, instrument.tickSize),
      close: roundToTick(last.close, instrument.tickSize),
      volume: Math.round(volume),
      sessionId: hasRth
        ? 'RTH'
        : isRthEastern(ts, instrument.rthStartEt, instrument.rthEndEt)
        ? 'RTH'
        : 'ETH',
      contractCode: last.contractCode || `${instrument.root}Z26`,
    });
  }
  return out;
}

/**
 * Generates realistic, correlated, deterministically seeded synthetic futures bars
 * with intraday U-shaped volatility, RTH/ETH sessions, subtle trend regimes,
 * realistic opening range excursions, and documented roll dates.
 */
function generateFuturesSeries(
  instrument: Instrument,
  timeframe: Timeframe,
  startIsoUtc: string,
  tradingDays: number,
  seed: number,
  startPrice: number,
  annualVol: number,
  driftAnnual: number,
  sharedMacroShocks: number[],
  betaToMacro: number,
  injectAnomalies = false
): Bar[] {
  const rng = createRng(seed);
  const bars: Bar[] = [];
  let price = startPrice;
  const startDate = new Date(startIsoUtc);

  const stepMinutes =
    timeframe === '1m' ? 1 : timeframe === '5m' ? 5 : timeframe === '15m' ? 15 : timeframe === '1h' ? 60 : 1440;
  const barsPerRthDay = timeframe === '1d' ? 1 : Math.floor(390 / stepMinutes);
  const baseSigmaPerBar = (annualVol / Math.sqrt(252)) / Math.sqrt(Math.max(1, barsPerRthDay));
  const baseDriftPerBar = driftAnnual / 252 / Math.max(1, barsPerRthDay);

  let dayCount = 0;
  let cursor = new Date(startDate);
  let regimeVolMult = 1.0;
  let regimeDriftMult = 1.0;
  let shockIdx = 0;

  while (dayCount < tradingDays) {
    const dow = cursor.getUTCDay();
    if (dow === 0 || dow === 6) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      continue;
    }

    // Occasional macro volatility/trend regime shifts
    if (dayCount % 14 === 0) {
      regimeVolMult = 0.72 + rng() * 0.78;
      regimeDriftMult = -0.6 + rng() * 1.9;
    }

    // Overnight gap simulation at open
    const overnightShock = normalSample(rng) * (annualVol / Math.sqrt(252)) * 0.35;
    price = roundToTick(price * (1 + overnightShock), instrument.tickSize);

    const yyyy = cursor.getUTCFullYear();
    const mm = String(cursor.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(cursor.getUTCDate()).padStart(2, '0');
    const contractCode = cursor.getUTCMonth() < 8 ? `${instrument.root}U26` : `${instrument.root}Z26`;

    if (timeframe === '1d') {
      const macro = sharedMacroShocks[shockIdx % sharedMacroShocks.length] ?? normalSample(rng);
      shockIdx++;
      const idio = normalSample(rng);
      const ret = baseDriftPerBar * regimeDriftMult + baseSigmaPerBar * regimeVolMult * (betaToMacro * macro + Math.sqrt(Math.max(0.05, 1 - betaToMacro * betaToMacro)) * idio);
      const open = price;
      const close = roundToTick(open * (1 + ret), instrument.tickSize);
      const range = Math.max(instrument.tickSize * 6, Math.abs(close - open) + Math.abs(normalSample(rng)) * open * baseSigmaPerBar * regimeVolMult * 0.65);
      const high = roundToTick(Math.max(open, close) + range * (0.2 + rng() * 0.35), instrument.tickSize);
      const low = roundToTick(Math.min(open, close) - range * (0.2 + rng() * 0.35), instrument.tickSize);
      const ts = `${yyyy}-${mm}-${dd}T14:30:00.000Z`;
      bars.push({
        timestampUtc: ts,
        timeSec: Math.floor(Date.parse(ts) / 1000),
        open,
        high,
        low,
        close,
        volume: Math.round((85000 + rng() * 95000) * regimeVolMult * (instrument.symbol.startsWith('M') ? 1.8 : 1)),
        sessionId: 'RTH',
        contractCode,
      });
      price = close;
    } else {
      // Exact DST-aware 09:30 America/New_York RTH session open converted to canonical UTC
      const sessionStartIso = localWallTimeToUtcIso(`${yyyy}-${mm}-${dd}`, '09:30:00', 'America/New_York');
      const sessionBaseMs = Date.parse(sessionStartIso);

      for (let b = 0; b < barsPerRthDay; b++) {
        const barMs = sessionBaseMs + b * stepMinutes * 60_000;
        const ts = new Date(barMs).toISOString();
        const uPos = b / Math.max(1, barsPerRthDay - 1);
        // U-shaped intraday volatility & volume profile (heavier open & close)
        const uShape = 1.45 - 1.3 * Math.sin(uPos * Math.PI) * 0.55;
        const macro = sharedMacroShocks[shockIdx % sharedMacroShocks.length] ?? normalSample(rng);
        shockIdx++;
        const idio = normalSample(rng);
        const z = betaToMacro * macro + Math.sqrt(Math.max(0.05, 1 - betaToMacro * betaToMacro)) * idio;
        const barSigma = baseSigmaPerBar * regimeVolMult * uShape;
        const ret = baseDriftPerBar * regimeDriftMult + barSigma * z;

        const open = price;
        const close = roundToTick(open * (1 + ret), instrument.tickSize);
        const wickUp = Math.abs(normalSample(rng)) * open * barSigma * 0.55;
        const wickDn = Math.abs(normalSample(rng)) * open * barSigma * 0.55;
        const high = roundToTick(Math.max(open, close) + Math.max(instrument.tickSize, wickUp), instrument.tickSize);
        const low = roundToTick(Math.min(open, close) - Math.max(instrument.tickSize, wickDn), instrument.tickSize);
        const baseVol = instrument.symbol.startsWith('M') ? 9500 : 18500;
        const volume = Math.max(100, Math.round(baseVol * uShape * (0.65 + rng() * 0.85) * regimeVolMult * (stepMinutes / 15)));

        bars.push({
          timestampUtc: ts,
          timeSec: Math.floor(barMs / 1000),
          open,
          high,
          low,
          close,
          volume,
          sessionId: isRthEastern(ts, instrument.rthStartEt, instrument.rthEndEt) ? 'RTH' : 'ETH',
          contractCode,
        });
        price = close;
      }
    }

    dayCount++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  // Optionally inject controlled QA anomalies on one showcase dataset so users
  // can immediately inspect Data Quality flagging in action (no silent repair!).
  if (injectAnomalies && bars.length > 180) {
    // 1. Duplicate timestamp
    bars.splice(42, 0, { ...bars[41] });
    // 2. Invalid OHLC (high < close)
    bars[95] = { ...bars[95], high: roundToTick(bars[95].low - 1.5, instrument.tickSize) };
    // 3. Outlier volume spike (14× normal)
    bars[130] = { ...bars[130], volume: bars[130].volume * 14 };
    // 4. Missing interval gap (drop 3 bars mid-session)
    bars.splice(155, 3);
  }

  return bars;
}

export async function generateSeedDatasets(
  instruments: Instrument[]
): Promise<{ manifests: DatasetManifest[]; barsById: Record<string, Bar[]> }> {
  const mes = instruments.find((i) => i.symbol === 'MES')!;
  const mnq = instruments.find((i) => i.symbol === 'MNQ')!;
  const es = instruments.find((i) => i.symbol === 'ES')!;
  const nq = instruments.find((i) => i.symbol === 'NQ')!;

  const macroRng = createRng(6632026);
  const sharedMacro = Array.from({ length: 4000 }, () => normalSample(macroRng));
  const dailyMacroRng = createRng(7712026);
  const sharedDailyMacro = Array.from({ length: 500 }, () => normalSample(dailyMacroRng));

  const specs: Array<{
    id: string;
    name: string;
    instrument: Instrument;
    timeframe: Timeframe;
    startUtc: string;
    days: number;
    seed: number;
    startPrice: number;
    vol: number;
    drift: number;
    macro: number[];
    beta: number;
    injectAnomalies?: boolean;
  }> = [
    {
      id: 'ds-mes-15m-v1',
      name: 'MES Continuous · 15m Benchmark',
      instrument: mes,
      timeframe: '15m',
      startUtc: '2026-06-01T00:00:00.000Z',
      days: 120,
      seed: 1001,
      startPrice: 5420.25,
      vol: 0.165,
      drift: 0.11,
      macro: sharedMacro,
      beta: 0.92,
    },
    {
      id: 'ds-mnq-15m-v1',
      name: 'MNQ Continuous · 15m Benchmark',
      instrument: mnq,
      timeframe: '15m',
      startUtc: '2026-06-01T00:00:00.000Z',
      days: 120,
      seed: 1002,
      startPrice: 19240.5,
      vol: 0.225,
      drift: 0.15,
      macro: sharedMacro,
      beta: 0.84,
    },
    {
      id: 'ds-es-1h-v1',
      name: 'ES Continuous · 1h Benchmark',
      instrument: es,
      timeframe: '1h',
      startUtc: '2026-01-05T00:00:00.000Z',
      days: 220,
      seed: 1003,
      startPrice: 5285.0,
      vol: 0.155,
      drift: 0.09,
      macro: sharedMacro,
      beta: 0.88,
    },
    {
      id: 'ds-nq-1d-v1',
      name: 'NQ Continuous · 1d Macro Series',
      instrument: nq,
      timeframe: '1d',
      startUtc: '2024-06-03T00:00:00.000Z',
      days: 500,
      seed: 1004,
      startPrice: 18120.0,
      vol: 0.21,
      drift: 0.14,
      macro: sharedDailyMacro,
      beta: 0.81,
    },
    {
      id: 'ds-mes-qa-v1',
      name: 'MESZ26 · 15m QA Sample (Flagged)',
      instrument: mes,
      timeframe: '15m',
      startUtc: '2026-09-01T00:00:00.000Z',
      days: 40,
      seed: 9009,
      startPrice: 5610.0,
      vol: 0.17,
      drift: 0.05,
      macro: sharedMacro,
      beta: 0.78,
      injectAnomalies: true,
    },
  ];

  const manifests: DatasetManifest[] = [];
  const barsById: Record<string, Bar[]> = {};

  for (const s of specs) {
    const rawBars = generateFuturesSeries(
      s.instrument,
      s.timeframe,
      s.startUtc,
      s.days,
      s.seed,
      s.startPrice,
      s.vol,
      s.drift,
      s.macro,
      s.beta,
      Boolean(s.injectAnomalies)
    );
    const { bars, report, transformLog } = validateBarsQuality(rawBars, s.timeframe, false);
    const fingerprint = await computeDatasetFingerprint(bars, `${s.id}|${s.instrument.symbol}|${s.timeframe}`);
    manifests.push({
      id: s.id,
      name: s.name,
      instrumentId: s.instrument.id,
      symbol: s.instrument.symbol,
      sourceType: 'synthetic',
      provider: 'synthetic',
      contractSymbol: s.injectAnomalies ? `${s.instrument.root}Z26` : `${s.instrument.root}.cont`,
      rollRule: s.injectAnomalies ? 'Single contract (MESZ26)' : 'Unadjusted quarterly splice (H/M/U/Z)',
      downloadedAtUtc: '2026-12-20T15:00:00.000Z',
      fileHash: fingerprint,
      sourceLabel: s.injectAnomalies
        ? 'Synthetic QA fixture (intentional anomalies injected for validation demo)'
        : 'Synthetic benchmark series (seeded PRNG — not live exchange data)',
      timeframe: s.timeframe,
      timezone: 'UTC',
      dateStartUtc: bars[0]?.timestampUtc || s.startUtc,
      dateEndUtc: bars[bars.length - 1]?.timestampUtc || s.startUtc,
      rowCount: bars.length,
      version: 1,
      fingerprint,
      importedAtUtc: '2026-12-20T15:00:00.000Z',
      isContinuous: !s.injectAnomalies,
      rollMethodology: s.injectAnomalies
        ? 'Single contract (MESZ26) — no roll applied'
        : 'Unadjusted quarterly splice (H/M/U/Z) — roll dates recorded per bar contractCode',
      transformLog: [
        ...transformLog,
        `Seeded deterministically with seed=${s.seed}; tick-rounded to ${s.instrument.tickSize}.`,
      ],
      qualityReport: report,
      status: report.qualityScore >= 90 ? 'validated' : 'flagged',
    });
    barsById[s.id] = bars;
  }

  return { manifests, barsById };
}
