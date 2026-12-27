import { Timeframe } from '../types/quant';
import { getEasternParts, timeframeToMs } from './math';
import { getCmeTradeDate } from './analytics/dailyReturns';

export type SupportedTz = 'UTC' | 'America/New_York' | 'America/Chicago';

export interface CmeHolidayInfo {
  tradeDate: string; // YYYY-MM-DD
  isClosed: boolean;
  isEarlyClose: boolean;
  earlyCloseHourEt?: number; // e.g. 13 for 13:00 ET equity-index futures halt
  earlyCloseMinuteEt?: number;
  label?: string;
}

export type CmeGapClassification =
  | 'normal'
  | 'cme_daily_halt'
  | 'cme_weekend'
  | 'cme_holiday'
  | 'cme_early_close'
  | 'quiet_minute'
  | 'midnight_vendor_quirk'
  | 'unexpected_gap';

export interface CmeGapResult {
  classification: CmeGapClassification;
  gapMinutes: number;
  reason?: string;
}

/**
 * Computes exact timezone UTC offset in minutes for a UTC epoch timestamp
 * using Intl.DateTimeFormat (e.g. America/New_York -> -240 in EDT, -300 in EST).
 */
export function getTzOffsetMinutes(utcMs: number, timeZone: SupportedTz): number {
  if (timeZone === 'UTC' || !Number.isFinite(utcMs)) return 0;
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = fmt.formatToParts(new Date(utcMs));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const hr = get('hour') === 24 ? 0 : get('hour');
    const asUtcMs = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      hr,
      get('minute'),
      get('second')
    );
    return Math.round((asUtcMs - utcMs) / 60_000);
  } catch {
    return 0;
  }
}

/**
 * Exact DST-aware conversion from a local wall-clock timestamp (e.g. "2026-03-02", "09:30")
 * in UTC, America/New_York, or America/Chicago to a canonical ISO-8601 UTC string.
 * Uses a two-pass offset resolution so spring-forward and fall-back boundaries are exact.
 */
export function localWallTimeToUtcIso(
  dateKey: string,
  timeHHMMSS: string,
  timeZone: SupportedTz
): string {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/.exec(timeHHMMSS.trim());
  if (!dateMatch || !timeMatch) {
    return `${dateKey}T${timeHHMMSS}`;
  }
  const y = Number(dateMatch[1]);
  const m = Number(dateMatch[2]);
  const d = Number(dateMatch[3]);
  const hh = Number(timeMatch[1]);
  const mm = Number(timeMatch[2]);
  const ss = Number(timeMatch[3] || 0);
  const ms = Number((timeMatch[4] || '0').padEnd(3, '0').slice(0, 3));

  const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, ss, ms);
  if (timeZone === 'UTC') {
    return new Date(naiveUtcMs).toISOString();
  }

  // Pass 1: estimate offset at naive UTC timestamp
  const offset1Min = getTzOffsetMinutes(naiveUtcMs, timeZone);
  const pass1UtcMs = naiveUtcMs - offset1Min * 60_000;

  // Pass 2: refine offset at the shifted UTC timestamp (handles DST crossover days)
  const offset2Min = getTzOffsetMinutes(pass1UtcMs, timeZone);
  const finalUtcMs = naiveUtcMs - offset2Min * 60_000;
  return new Date(finalUtcMs).toISOString();
}

export function isUsEasternDst(isoUtc: string): boolean {
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return false;
  return getTzOffsetMinutes(ms, 'America/New_York') === -240;
}

function formatYmd(year: number, month1: number, day: number): string {
  return `${year}-${String(month1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function nthWeekdayOfMonth(year: number, month1: number, weekday: number, n: number): number {
  // weekday: 0=Sun..6=Sat, n: 1-based (pass -1 for last weekday of month)
  if (n > 0) {
    const firstDow = new Date(Date.UTC(year, month1 - 1, 1)).getUTCDay();
    const diff = (weekday - firstDow + 7) % 7;
    return 1 + diff + (n - 1) * 7;
  }
  const lastDay = new Date(Date.UTC(year, month1, 0)).getUTCDate();
  const lastDow = new Date(Date.UTC(year, month1 - 1, lastDay)).getUTCDay();
  const diff = (lastDow - weekday + 7) % 7;
  return lastDay - diff;
}

/**
 * Meeus/Jones/Butcher Gregorian Easter algorithm -> returns Good Friday (Easter - 2 days).
 */
function getGoodFridayYmd(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  const easterMs = Date.UTC(year, month - 1, day);
  const gf = new Date(easterMs - 2 * 86_400_000);
  return formatYmd(gf.getUTCFullYear(), gf.getUTCMonth() + 1, gf.getUTCDate());
}

function observedHolidayDate(year: number, month1: number, day: number): string {
  const dt = new Date(Date.UTC(year, month1 - 1, day));
  const dow = dt.getUTCDay();
  if (dow === 6) dt.setUTCDate(dt.getUTCDate() - 1); // Saturday -> Friday
  else if (dow === 0) dt.setUTCDate(dt.getUTCDate() + 1); // Sunday -> Monday
  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Deterministic CME Equity-Index Futures (ES/MES/NQ/MNQ) holiday and early-close schedule.
 * Full closures: New Year's Day, Good Friday, Christmas Day.
 * Early closes (13:00 ET halt): MLK, Presidents', Memorial, Juneteenth, July 3 / July 4,
 * Labor Day, Thanksgiving, Day after Thanksgiving (13:15 ET), Christmas Eve (13:15 ET).
 */
export function getCmeHolidayInfo(tradeDate: string): CmeHolidayInfo {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tradeDate.trim());
  if (!match) {
    return { tradeDate, isClosed: false, isEarlyClose: false };
  }
  const year = Number(match[1]);

  const newYears = observedHolidayDate(year, 1, 1);
  const goodFriday = getGoodFridayYmd(year);
  const christmas = observedHolidayDate(year, 12, 25);

  if (tradeDate === newYears) {
    return { tradeDate, isClosed: true, isEarlyClose: false, label: "New Year's Day" };
  }
  if (tradeDate === goodFriday) {
    return { tradeDate, isClosed: true, isEarlyClose: false, label: 'Good Friday' };
  }
  if (tradeDate === christmas) {
    return { tradeDate, isClosed: true, isEarlyClose: false, label: 'Christmas Day' };
  }

  const mlkDay = formatYmd(year, 1, nthWeekdayOfMonth(year, 1, 1, 3));
  const presidentsDay = formatYmd(year, 2, nthWeekdayOfMonth(year, 2, 1, 3));
  const memorialDay = formatYmd(year, 5, nthWeekdayOfMonth(year, 5, 1, -1));
  const juneteenth = observedHolidayDate(year, 6, 19);
  const july4Obs = observedHolidayDate(year, 7, 4);
  const july3 = formatYmd(year, 7, 3);
  const laborDay = formatYmd(year, 9, nthWeekdayOfMonth(year, 9, 1, 1));
  const thanksgivingDay = nthWeekdayOfMonth(year, 11, 4, 4);
  const thanksgiving = formatYmd(year, 11, thanksgivingDay);
  const blackFriday = formatYmd(year, 11, thanksgivingDay + 1);
  const christmasEve = formatYmd(year, 12, 24);

  const earlyClose1300: Record<string, string> = {
    [mlkDay]: 'MLK Day (13:00 ET early halt)',
    [presidentsDay]: "Presidents' Day (13:00 ET early halt)",
    [memorialDay]: 'Memorial Day (13:00 ET early halt)',
    [juneteenth]: 'Juneteenth (13:00 ET early halt)',
    [july4Obs]: 'Independence Day (13:00 ET early halt)',
    [laborDay]: 'Labor Day (13:00 ET early halt)',
    [thanksgiving]: 'Thanksgiving Day (13:00 ET early halt)',
  };
  if (earlyClose1300[tradeDate]) {
    return {
      tradeDate,
      isClosed: false,
      isEarlyClose: true,
      earlyCloseHourEt: 13,
      earlyCloseMinuteEt: 0,
      label: earlyClose1300[tradeDate],
    };
  }

  const earlyClose1315: Record<string, string> = {
    [blackFriday]: 'Day After Thanksgiving (13:15 ET early close)',
    [christmasEve]: 'Christmas Eve (13:15 ET early close)',
  };
  if (earlyClose1315[tradeDate]) {
    return {
      tradeDate,
      isClosed: false,
      isEarlyClose: true,
      earlyCloseHourEt: 13,
      earlyCloseMinuteEt: 15,
      label: earlyClose1315[tradeDate],
    };
  }

  // July 3 weekday early close when July 4 falls on Tue-Fri
  const july4Dow = new Date(Date.UTC(year, 6, 4)).getUTCDay();
  if (tradeDate === july3 && july4Dow >= 2 && july4Dow <= 5) {
    return {
      tradeDate,
      isClosed: false,
      isEarlyClose: true,
      earlyCloseHourEt: 13,
      earlyCloseMinuteEt: 15,
      label: 'Day Before Independence Day (13:15 ET early close)',
    };
  }

  return { tradeDate, isClosed: false, isEarlyClose: false };
}

function getAllDatesBetween(startDateYmd: string, endDateYmd: string, maxDays = 14): string[] {
  const startMs = Date.parse(`${startDateYmd}T00:00:00Z`);
  const endMs = Date.parse(`${endDateYmd}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return [startDateYmd];
  const out: string[] = [];
  const days = Math.min(maxDays, Math.round((endMs - startMs) / 86_400_000));
  for (let i = 0; i <= days; i++) {
    out.push(new Date(startMs + i * 86_400_000).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Classifies a gap between two consecutive UTC bar timestamps using DST-aware
 * America/New_York session hours and the CME Equity-Index Futures calendar.
 */
export function classifyCmeSessionGap(
  prevUtc: string,
  curUtc: string,
  timeframe: Timeframe
): CmeGapResult {
  const prevMs = Date.parse(prevUtc);
  const curMs = Date.parse(curUtc);
  const expectedStepMs = timeframeToMs(timeframe);
  const gapMs = curMs - prevMs;
  const gapMin = gapMs / 60_000;

  if (!Number.isFinite(gapMs) || gapMs <= expectedStepMs * 1.5) {
    return { classification: 'normal', gapMinutes: Math.max(0, gapMin) };
  }

  const prevEt = getEasternParts(prevUtc);
  const curEt = getEasternParts(curUtc);
  const prevMinEt = prevEt.hour * 60 + prevEt.minute;
  const curMinEt = curEt.hour * 60 + curEt.minute;
  const prevTradeDate = getCmeTradeDate(prevUtc);
  const curTradeDate = getCmeTradeDate(curUtc);

  // Check full holiday closure anywhere across the gap
  if (timeframe !== '1d' && gapMin >= 180) {
    const spannedDates = getAllDatesBetween(prevTradeDate, curTradeDate);
    for (const d of spannedDates) {
      const info = getCmeHolidayInfo(d);
      if (info.isClosed) {
        return {
          classification: 'cme_holiday',
          gapMinutes: gapMin,
          reason: `CME holiday closure (${info.label}, ${d})`,
        };
      }
    }
  } else if (timeframe === '1d' && gapMin / 60 <= 120) {
    const spannedDates = getAllDatesBetween(prevUtc.slice(0, 10), curUtc.slice(0, 10));
    if (spannedDates.some((d) => getCmeHolidayInfo(d).isClosed)) {
      return {
        classification: 'cme_holiday',
        gapMinutes: gapMin,
        reason: 'Weekend / CME holiday closure',
      };
    }
  }

  // Check CME early-close halt (e.g. 12:45-13:20 ET -> 18:00 ET reopen or next session)
  if (timeframe !== '1d' && gapMin >= 200) {
    const prevHoliday = getCmeHolidayInfo(prevTradeDate);
    if (prevHoliday.isEarlyClose && prevHoliday.earlyCloseHourEt !== undefined) {
      const earlyCloseMin = prevHoliday.earlyCloseHourEt * 60 + (prevHoliday.earlyCloseMinuteEt ?? 0);
      if (prevMinEt >= earlyCloseMin - 20 && prevMinEt <= earlyCloseMin + 15) {
        return {
          classification: 'cme_early_close',
          gapMinutes: gapMin,
          reason: `${prevHoliday.label || 'CME early close'} (${prevTradeDate})`,
        };
      }
    }
  }

  // Scheduled CME weekend close (Fri >= 16:45 ET -> Sun >= 17:55 ET / Mon open)
  if (
    timeframe !== '1d' &&
    gapMin >= 46 * 60 &&
    gapMin <= 80 * 60 &&
    prevEt.weekday === 'Fri' &&
    prevMinEt >= 16 * 60 + 40 &&
    (curEt.weekday === 'Sun' || curEt.weekday === 'Mon')
  ) {
    return {
      classification: 'cme_weekend',
      gapMinutes: gapMin,
      reason: 'Scheduled CME weekend closure (Fri 17:00 ET → Sun 18:00 ET)',
    };
  }

  // Daily 17:00-18:00 ET maintenance halt (50-85 min)
  const isDailyHalt =
    timeframe !== '1d' &&
    gapMin >= 50 &&
    gapMin <= 85 &&
    prevMinEt >= 16 * 60 + 45 &&
    prevMinEt <= 17 * 60 + 15 &&
    curMinEt >= 17 * 60 + 55 &&
    curMinEt <= 18 * 60 + 15;
  if (isDailyHalt) {
    return {
      classification: 'cme_daily_halt',
      gapMinutes: gapMin,
      reason: 'Scheduled CME daily maintenance halt (17:00–18:00 ET)',
    };
  }

  // Daily bars weekend gap
  if (timeframe === '1d' && gapMin / 60 <= 96) {
    return {
      classification: 'cme_weekend',
      gapMinutes: gapMin,
      reason: 'Scheduled weekend closure',
    };
  }

  // Known Yahoo futures 5m midnight vendor omission (23:55 -> 00:05 ET)
  const isMidnightQuirk =
    timeframe === '5m' &&
    gapMin >= 9 &&
    gapMin <= 15 &&
    prevMinEt >= 23 * 60 + 50 &&
    curMinEt <= 10;
  if (isMidnightQuirk) {
    return {
      classification: 'midnight_vendor_quirk',
      gapMinutes: gapMin,
      reason: 'Known 5m midnight vendor omission (23:55→00:05 ET)',
    };
  }

  // Quiet 1-minute bar gaps (a minute with no trades is not automatically an error)
  if (timeframe === '1m') {
    const isEthQuiet = prevMinEt >= 16 * 60 || prevMinEt < 9 * 60 + 30;
    if (gapMin <= (isEthQuiet ? 15 : 3)) {
      return {
        classification: 'quiet_minute',
        gapMinutes: gapMin,
        reason: 'Quiet minute(s) with no trades (not treated as an error)',
      };
    }
  }

  return {
    classification: 'unexpected_gap',
    gapMinutes: gapMin,
    reason: `Unexpected ${gapMin >= 120 ? `${(gapMin / 60).toFixed(2)}h` : `${Math.round(gapMin)}m`} gap during active session`,
  };
}
