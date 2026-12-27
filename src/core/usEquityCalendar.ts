import type { SessionType, Timeframe } from '../types/quant';

export interface EtDateTimeParts {
  dateStr: string; // YYYY-MM-DD in America/New_York
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  weekday: number; // 0=Sun..6=Sat
  minutesOfDay: number; // 0..1439
}

export interface UsEquityDayInfo {
  dateStr: string;
  isWeekend: boolean;
  isHoliday: boolean;
  isEarlyClose: boolean;
  holidayName: string | null;
  rthOpenMin: number; // 570 (09:30 ET)
  rthCloseMin: number; // 960 (16:00 ET) or 780 (13:00 ET)
  extOpenMin: number; // 240 (04:00 ET)
  extCloseMin: number; // 1200 (20:00 ET) or 1020 (17:00 ET)
}

const ET_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  weekday: 'short',
});

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getEtParts(timestampUtc: string | number): EtDateTimeParts {
  const date = typeof timestampUtc === 'number' ? new Date(timestampUtc) : new Date(timestampUtc);
  const parts = ET_FORMATTER.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute);
  const weekday = WEEKDAY_MAP[map.weekday] ?? date.getUTCDay();
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    dateStr,
    year,
    month,
    day,
    hour,
    minute,
    weekday,
    minutesOfDay: hour * 60 + minute,
  };
}

function nthWeekdayOfMonth(year: number, month: number, targetWeekday: number, n: number): number {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (targetWeekday - first + 7) % 7;
  return 1 + offset + (n - 1) * 7;
}

function lastWeekdayOfMonth(year: number, month: number, targetWeekday: number): number {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastWd = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay();
  const diff = (lastWd - targetWeekday + 7) % 7;
  return lastDay - diff;
}

function easterSunday(year: number): { month: number; day: number } {
  // Anonymous Gregorian computus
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
  return { month, day };
}

function fmtDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function observedFixedHoliday(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  const wd = d.getUTCDay();
  if (wd === 6) {
    // Saturday -> observed Friday (skip Jan 1 if previous year Dec 31 is not closed for NYSE)
    const obs = new Date(Date.UTC(year, month - 1, day - 1));
    if (month === 1 && day === 1) return null; // NYSE does not observe New Year's Day on Dec 31
    return fmtDate(obs.getUTCFullYear(), obs.getUTCMonth() + 1, obs.getUTCDate());
  }
  if (wd === 0) {
    // Sunday -> observed Monday
    const obs = new Date(Date.UTC(year, month - 1, day + 1));
    return fmtDate(obs.getUTCFullYear(), obs.getUTCMonth() + 1, obs.getUTCDate());
  }
  return fmtDate(year, month, day);
}

const holidayCache = new Map<number, Map<string, string>>();
const earlyCloseCache = new Map<number, Map<string, string>>();

function buildYearMaps(year: number): { holidays: Map<string, string>; earlyCloses: Map<string, string> } {
  const existingH = holidayCache.get(year);
  const existingE = earlyCloseCache.get(year);
  if (existingH && existingE) return { holidays: existingH, earlyCloses: existingE };

  const holidays = new Map<string, string>();
  const earlyCloses = new Map<string, string>();

  const ny = observedFixedHoliday(year, 1, 1);
  if (ny) holidays.set(ny, "New Year's Day");

  const mlk = fmtDate(year, 1, nthWeekdayOfMonth(year, 1, 1, 3));
  holidays.set(mlk, 'Martin Luther King, Jr. Day');

  const pres = fmtDate(year, 2, nthWeekdayOfMonth(year, 2, 1, 3));
  holidays.set(pres, "Washington's Birthday");

  const easter = easterSunday(year);
  const gfDate = new Date(Date.UTC(year, easter.month - 1, easter.day - 2));
  holidays.set(
    fmtDate(gfDate.getUTCFullYear(), gfDate.getUTCMonth() + 1, gfDate.getUTCDate()),
    'Good Friday'
  );

  const mem = fmtDate(year, 5, lastWeekdayOfMonth(year, 5, 1));
  holidays.set(mem, 'Memorial Day');

  if (year >= 2022) {
    const june = observedFixedHoliday(year, 6, 19);
    if (june) holidays.set(june, 'Juneteenth National Independence Day');
  }

  const july4Wd = new Date(Date.UTC(year, 6, 4)).getUTCDay();
  const july4 = observedFixedHoliday(year, 7, 4);
  if (july4) holidays.set(july4, 'Independence Day');
  if (july4Wd >= 2 && july4Wd <= 5) {
    // July 3 is a weekday before weekday July 4 -> 13:00 ET early close
    earlyCloses.set(fmtDate(year, 7, 3), 'Independence Day Eve (13:00 ET)');
  }

  const labor = fmtDate(year, 9, nthWeekdayOfMonth(year, 9, 1, 1));
  holidays.set(labor, 'Labor Day');

  const thanksDay = nthWeekdayOfMonth(year, 11, 4, 4);
  holidays.set(fmtDate(year, 11, thanksDay), 'Thanksgiving Day');
  earlyCloses.set(fmtDate(year, 11, thanksDay + 1), 'Day After Thanksgiving (13:00 ET)');

  const xmasWd = new Date(Date.UTC(year, 11, 25)).getUTCDay();
  const xmas = observedFixedHoliday(year, 12, 25);
  if (xmas) holidays.set(xmas, 'Christmas Day');
  if (xmasWd >= 2 && xmasWd <= 5) {
    // Dec 24 is a weekday before weekday Dec 25 -> 13:00 ET early close
    earlyCloses.set(fmtDate(year, 12, 24), 'Christmas Eve (13:00 ET)');
  }

  holidayCache.set(year, holidays);
  earlyCloseCache.set(year, earlyCloses);
  return { holidays, earlyCloses };
}

export function getUsEquityDayInfo(dateStr: string): UsEquityDayInfo {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const isWeekend = wd === 0 || wd === 6;
  const { holidays, earlyCloses } = buildYearMaps(y);
  const holidayName = holidays.get(dateStr) ?? earlyCloses.get(dateStr) ?? null;
  const isHoliday = holidays.has(dateStr);
  const isEarlyClose = !isHoliday && !isWeekend && earlyCloses.has(dateStr);

  return {
    dateStr,
    isWeekend,
    isHoliday,
    isEarlyClose,
    holidayName,
    rthOpenMin: 9 * 60 + 30, // 09:30 ET
    rthCloseMin: isEarlyClose ? 13 * 60 : 16 * 60, // 13:00 or 16:00 ET
    extOpenMin: 4 * 60, // 04:00 ET
    extCloseMin: isEarlyClose ? 17 * 60 : 20 * 60, // 17:00 or 20:00 ET
  };
}

/**
 * Classifies a US equity timestamp as Regular Trading Hours (RTH) or Extended (ETH).
 * Respects exact America/New_York DST transitions and NYSE/Nasdaq early closes.
 */
export function getUsEquitySession(timestampUtc: string | number): SessionType {
  const et = getEtParts(timestampUtc);
  const info = getUsEquityDayInfo(et.dateStr);
  if (info.isWeekend || info.isHoliday) return 'ETH';
  if (et.minutesOfDay >= info.rthOpenMin && et.minutesOfDay < info.rthCloseMin) {
    return 'RTH';
  }
  return 'ETH';
}

export function isWithinUsEquityWindow(
  timestampUtc: string | number,
  sessionFilter: SessionType
): boolean {
  const et = getEtParts(timestampUtc);
  const info = getUsEquityDayInfo(et.dateStr);
  if (info.isWeekend || info.isHoliday) return false;
  if (sessionFilter === 'RTH') {
    return et.minutesOfDay >= info.rthOpenMin && et.minutesOfDay < info.rthCloseMin;
  }
  return et.minutesOfDay >= info.extOpenMin && et.minutesOfDay < info.extCloseMin;
}

export type UsEquityGapKind =
  | 'contiguous'
  | 'weekend'
  | 'holiday'
  | 'overnight_closed'
  | 'early_close'
  | 'quiet_or_halt';

/**
 * Classifies the gap between consecutive US equity bars without silently repairing data.
 */
export function classifyUsEquityGap(
  prevUtc: string,
  nextUtc: string,
  timeframe: Timeframe,
  sessionFilter: SessionType = 'RTH'
): UsEquityGapKind {
  const tfMs =
    timeframe === '1m'
      ? 60_000
      : timeframe === '5m'
      ? 5 * 60_000
      : timeframe === '15m'
      ? 15 * 60_000
      : timeframe === '30m'
      ? 30 * 60_000
      : timeframe === '45m'
      ? 45 * 60_000
      : timeframe === '1h'
      ? 60 * 60_000
      : timeframe === '4h'
      ? 4 * 60 * 60_000
      : 24 * 60 * 60_000;

  const prevMs = Date.parse(prevUtc);
  const nextMs = Date.parse(nextUtc);
  if (!Number.isFinite(prevMs) || !Number.isFinite(nextMs) || nextMs <= prevMs + tfMs * 1.1) {
    return 'contiguous';
  }

  const prevEt = getEtParts(prevMs);
  const nextEt = getEtParts(nextMs);

  // Same trading day gap -> quiet liquidity window or possible regulatory/LULD halt
  if (prevEt.dateStr === nextEt.dateStr) {
    return 'quiet_or_halt';
  }

  // Advance day-by-day between prevEt and nextEt
  const prevInfo = getUsEquityDayInfo(prevEt.dateStr);
  let sawWeekend = false;
  let sawHoliday = false;
  const cursor = new Date(Date.UTC(prevEt.year, prevEt.month - 1, prevEt.day + 1));
  const endDateStr = nextEt.dateStr;

  while (true) {
    const ds = fmtDate(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, cursor.getUTCDate());
    if (ds >= endDateStr) break;
    const dInfo = getUsEquityDayInfo(ds);
    if (dInfo.isHoliday) sawHoliday = true;
    else if (dInfo.isWeekend) sawWeekend = true;
    else {
      // Skipped an entire regular trading day!
      return 'quiet_or_halt';
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  if (prevInfo.isEarlyClose && prevEt.minutesOfDay <= prevInfo.rthCloseMin + 60) {
    return 'early_close';
  }
  if (sawHoliday) return 'holiday';
  if (sawWeekend) return 'weekend';

  // Normal overnight session break (16:00/20:00 ET -> next day 04:00/09:30 ET)
  const expectedCloseMin = sessionFilter === 'RTH' ? prevInfo.rthCloseMin : prevInfo.extCloseMin;
  const nextInfo = getUsEquityDayInfo(nextEt.dateStr);
  const expectedOpenMin = sessionFilter === 'RTH' ? nextInfo.rthOpenMin : nextInfo.extOpenMin;
  if (
    prevEt.minutesOfDay >= expectedCloseMin - Math.ceil(tfMs / 60_000) * 2 &&
    nextEt.minutesOfDay <= expectedOpenMin + Math.ceil(tfMs / 60_000) * 2
  ) {
    return 'overnight_closed';
  }
  return 'overnight_closed';
}
