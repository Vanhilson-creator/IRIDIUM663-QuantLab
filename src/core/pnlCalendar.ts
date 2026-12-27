import { Trade } from '../types/quant';
import { getEasternParts } from './math';

export interface DailyPnlCell {
  dateKey: string;
  year: number;
  month: number; // 0..11
  day: number;
  netPnl: number;
  tradeCount: number;
  winRatePct: number;
}

export interface MonthlyYearRow {
  year: number;
  months: Array<number | null>; // length 12 (Jan..Dec)
  ytd: number;
  winMonths: number;
  activeMonths: number;
}

export interface PnlCalendarResult {
  years: MonthlyYearRow[];
  days: DailyPnlCell[];
  maxAbsMonthPnl: number;
  maxAbsDayPnl: number;
  bestDay: DailyPnlCell | null;
  worstDay: DailyPnlCell | null;
  greenDaysPct: number;
  winningMonthsPct: number;
  totalDays: number;
}

export function buildPnlCalendar(trades: Trade[]): PnlCalendarResult {
  const dayMap = new Map<string, { net: number; count: number; wins: number }>();
  const monthMap = new Map<string, number>();

  for (const t of trades) {
    const { dateKey } = getEasternParts(t.exitTimeUtc); // YYYY-MM-DD
    const dRec = dayMap.get(dateKey) || { net: 0, count: 0, wins: 0 };
    dRec.net += t.netPnl;
    dRec.count += 1;
    if (t.netPnl > 0) dRec.wins += 1;
    dayMap.set(dateKey, dRec);

    const ym = dateKey.slice(0, 7);
    monthMap.set(ym, (monthMap.get(ym) ?? 0) + t.netPnl);
  }

  const days: DailyPnlCell[] = Array.from(dayMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateKey, v]) => ({
      dateKey,
      year: Number(dateKey.slice(0, 4)),
      month: Math.max(0, Number(dateKey.slice(5, 7)) - 1),
      day: Number(dateKey.slice(8, 10)),
      netPnl: Number(v.net.toFixed(2)),
      tradeCount: v.count,
      winRatePct: v.count > 0 ? Number(((v.wins / v.count) * 100).toFixed(1)) : 0,
    }));

  const yearSet = new Set<number>(days.map((d) => d.year));
  const sortedYears = Array.from(yearSet).sort((a, b) => b - a);
  let maxAbsMonthPnl = 1;
  let winMonthsTotal = 0;
  let activeMonthsTotal = 0;

  const years: MonthlyYearRow[] = sortedYears.map((yr) => {
    const months: Array<number | null> = Array(12).fill(null);
    let ytd = 0;
    let wm = 0;
    let am = 0;
    for (let m = 0; m < 12; m++) {
      const key = `${yr}-${String(m + 1).padStart(2, '0')}`;
      if (monthMap.has(key)) {
        const val = Number(monthMap.get(key)!.toFixed(2));
        months[m] = val;
        ytd += val;
        am++;
        activeMonthsTotal++;
        if (val > 0) {
          wm++;
          winMonthsTotal++;
        }
        maxAbsMonthPnl = Math.max(maxAbsMonthPnl, Math.abs(val));
      }
    }
    return { year: yr, months, ytd: Number(ytd.toFixed(2)), winMonths: wm, activeMonths: am };
  });

  const maxAbsDayPnl = [1, ...days.map((d) => Math.abs(d.netPnl))].reduce((a, b) => Math.max(a, b), -Infinity);
  const bestDay = days.length > 0 ? [...days].sort((a, b) => b.netPnl - a.netPnl)[0] : null;
  const worstDay = days.length > 0 ? [...days].sort((a, b) => a.netPnl - b.netPnl)[0] : null;
  const greenDays = days.filter((d) => d.netPnl > 0).length;

  return {
    years,
    days,
    maxAbsMonthPnl,
    maxAbsDayPnl,
    bestDay,
    worstDay,
    greenDaysPct: days.length > 0 ? Number(((greenDays / days.length) * 100).toFixed(1)) : 0,
    winningMonthsPct: activeMonthsTotal > 0 ? Number(((winMonthsTotal / activeMonthsTotal) * 100).toFixed(1)) : 0,
    totalDays: days.length,
  };
}

export const JOURNAL_TAGS = [
  'A+ Setup',
  'Followed Plan',
  'Trend Aligned',
  'News Whip',
  'Late Entry',
  'Early Exit',
  'Chop Fade',
  'Rule Violation',
] as const;

export interface TradeJournalEntry {
  tags: string[];
  note: string;
  updatedUtc: string;
}

export type TradeJournalMap = Record<string, TradeJournalEntry>;

const JOURNAL_KEY = 'iridium663_trade_journal_v1';

export function tradeJournalKey(runId: string, tradeId: string): string {
  return `${runId}::${tradeId}`;
}

export function loadTradeJournal(): TradeJournalMap {
  try {
    const raw = localStorage.getItem(JOURNAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveTradeJournal(map: TradeJournalMap): void {
  try {
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export interface TagExpectancyRow {
  tag: string;
  count: number;
  winRatePct: number;
  expectancy: number;
  netPnl: number;
}

export function computeTagExpectancy(
  runId: string,
  trades: Trade[],
  journal: TradeJournalMap
): TagExpectancyRow[] {
  const map = new Map<string, { count: number; wins: number; net: number }>();
  for (const t of trades) {
    const entry = journal[tradeJournalKey(runId, t.id)];
    if (!entry || entry.tags.length === 0) continue;
    for (const tag of entry.tags) {
      const rec = map.get(tag) || { count: 0, wins: 0, net: 0 };
      rec.count += 1;
      if (t.netPnl > 0) rec.wins += 1;
      rec.net += t.netPnl;
      map.set(tag, rec);
    }
  }
  return Array.from(map.entries())
    .map(([tag, v]) => ({
      tag,
      count: v.count,
      winRatePct: v.count > 0 ? Number(((v.wins / v.count) * 100).toFixed(1)) : 0,
      expectancy: v.count > 0 ? Number((v.net / v.count).toFixed(2)) : 0,
      netPnl: Number(v.net.toFixed(2)),
    }))
    .sort((a, b) => b.netPnl - a.netPnl);
}
