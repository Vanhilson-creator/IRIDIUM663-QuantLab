import { getEasternParts } from '../math';
import { computeNetProfit, computeProfitFactor, computeWinRate } from './tradeMetrics';
import type {
  AnalyticsTimezone,
  AnalyticsTradeInput,
  BestWorstPeriods,
  BreakdownBucket,
  MonthlyReturnCell,
  TimeBreakdownSummary,
} from './types';

const WEEKDAY_ORDER = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

interface ParsedStamp {
  year: number;
  month: number; // 1..12
  dateKey: string; // YYYY-MM-DD
  quarterKey: string; // YYYY-Q#
  monthKey: string; // YYYY-MM
  weekday: string;
  hour: number; // 0..23
}

function parseTimestamp(isoUtc: string, timezone: AnalyticsTimezone): ParsedStamp {
  if (timezone === 'America/New_York') {
    const et = getEasternParts(isoUtc);
    const [yStr, mStr] = et.dateKey.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    const quarter = Math.floor((month - 1) / 3) + 1;
    return {
      year,
      month,
      dateKey: et.dateKey,
      monthKey: `${yStr}-${mStr}`,
      quarterKey: `${yStr}-Q${quarter}`,
      weekday: et.weekday,
      hour: et.hour,
    };
  }
  const d = new Date(isoUtc);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const mStr = String(month).padStart(2, '0');
  const dayStr = String(d.getUTCDate()).padStart(2, '0');
  const quarter = Math.floor((month - 1) / 3) + 1;
  return {
    year,
    month,
    dateKey: `${year}-${mStr}-${dayStr}`,
    monthKey: `${year}-${mStr}`,
    quarterKey: `${year}-Q${quarter}`,
    weekday: WEEKDAY_ORDER[d.getUTCDay()],
    hour: d.getUTCHours(),
  };
}

/**
 * Converts a trade subset into a summary bucket.
 * Formulas:
 *   netPnl        = sum(netPnl_i)
 *   winRate       = count(netPnl > 0) / n
 *   expectancyUsd = netPnl / n
 *   profitFactor  = sum(netPnl > 0) / |sum(netPnl < 0)| (null if no losses)
 *   returnPct     = accountSize > 0 ? (netPnl / accountSize) * 100 : null
 *   lowSample     = n < 20
 */
function buildBucket(
  key: string,
  label: string,
  trades: readonly AnalyticsTradeInput[],
  accountSize?: number | null
): BreakdownBucket {
  const netPnl = computeNetProfit(trades);
  const returnPct =
    accountSize !== undefined && accountSize !== null && accountSize > 0
      ? (netPnl / accountSize) * 100
      : null;
  return {
    key,
    label,
    tradeCount: trades.length,
    netPnl,
    winRate: computeWinRate(trades),
    expectancyUsd: trades.length > 0 ? netPnl / trades.length : null,
    profitFactor: computeProfitFactor(trades),
    returnPct,
    lowSample: trades.length < 20,
  };
}

function groupBy<T>(items: readonly T[], keyFn: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (let i = 0; i < items.length; i++) {
    const k = keyFn(items[i]);
    const arr = map.get(k);
    if (arr) arr.push(items[i]);
    else map.set(k, [items[i]]);
  }
  return map;
}

/**
 * Best and worst calendar day and month by net P&L.
 */
export function computeBestWorstPeriods(
  dailyBuckets: readonly BreakdownBucket[],
  monthlyCells: readonly MonthlyReturnCell[]
): BestWorstPeriods {
  let bestDay: BestWorstPeriods['bestDay'] = null;
  let worstDay: BestWorstPeriods['worstDay'] = null;
  for (const d of dailyBuckets) {
    if (!bestDay || d.netPnl > bestDay.netPnl) {
      bestDay = { key: d.key, netPnl: d.netPnl, tradeCount: d.tradeCount };
    }
    if (!worstDay || d.netPnl < worstDay.netPnl) {
      worstDay = { key: d.key, netPnl: d.netPnl, tradeCount: d.tradeCount };
    }
  }
  let bestMonth: BestWorstPeriods['bestMonth'] = null;
  let worstMonth: BestWorstPeriods['worstMonth'] = null;
  for (const m of monthlyCells) {
    if (!bestMonth || m.netPnl > bestMonth.netPnl) {
      bestMonth = { key: m.key, netPnl: m.netPnl, tradeCount: m.tradeCount };
    }
    if (!worstMonth || m.netPnl < worstMonth.netPnl) {
      worstMonth = { key: m.key, netPnl: m.netPnl, tradeCount: m.tradeCount };
    }
  }
  return { bestDay, worstDay, bestMonth, worstMonth };
}

/**
 * Monthly return table grouped by exit timestamp (realized P&L month).
 * Formula: returnPct = accountSize > 0 ? (monthNetPnl / accountSize) * 100 : null
 */
export function computeMonthlyReturns(
  trades: readonly AnalyticsTradeInput[],
  timezone: AnalyticsTimezone = 'UTC',
  accountSize?: number | null
): MonthlyReturnCell[] {
  const byMonth = groupBy(trades, (t) => parseTimestamp(t.exitTimeUtc, timezone).monthKey);
  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, subset]) => {
      const [yStr, mStr] = key.split('-');
      const netPnl = computeNetProfit(subset);
      return {
        year: Number(yStr),
        month: Number(mStr),
        key,
        tradeCount: subset.length,
        netPnl,
        returnPct:
          accountSize !== undefined && accountSize !== null && accountSize > 0
            ? (netPnl / accountSize) * 100
            : null,
        winRate: computeWinRate(subset),
      };
    });
}

/**
 * Full time-based performance breakdowns:
 * - dailyPnl (by exit date)
 * - monthlyReturns (by exit month)
 * - byYear, byQuarter (by exit timestamp)
 * - byDayOfWeek, byHourOfDay, hourByWeekday (by entry timestamp)
 * - bestWorst (best/worst day and month)
 */
export function computeTimeBreakdowns(
  trades: readonly AnalyticsTradeInput[],
  timezone: AnalyticsTimezone = 'UTC',
  accountSize?: number | null
): TimeBreakdownSummary {
  const dailyMap = groupBy(trades, (t) => parseTimestamp(t.exitTimeUtc, timezone).dateKey);
  const dailyPnl = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, arr]) => buildBucket(k, k, arr, accountSize));

  const monthlyReturns = computeMonthlyReturns(trades, timezone, accountSize);

  const yearMap = groupBy(trades, (t) => String(parseTimestamp(t.exitTimeUtc, timezone).year));
  const byYear = Array.from(yearMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, arr]) => buildBucket(k, k, arr, accountSize));

  const qMap = groupBy(trades, (t) => parseTimestamp(t.exitTimeUtc, timezone).quarterKey);
  const byQuarter = Array.from(qMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, arr]) => buildBucket(k, k, arr, accountSize));

  const dowMap = groupBy(trades, (t) => parseTimestamp(t.entryTimeUtc, timezone).weekday);
  const byDayOfWeek = WEEKDAY_ORDER.filter((d) => dowMap.has(d)).map((d) =>
    buildBucket(d, d, dowMap.get(d)!, accountSize)
  );

  const hourMap = groupBy(trades, (t) => String(parseTimestamp(t.entryTimeUtc, timezone).hour));
  const byHourOfDay = Array.from(hourMap.entries())
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([h, arr]) => buildBucket(h, `${h.padStart(2, '0')}:00`, arr, accountSize));

  const cellMap = groupBy(trades, (t) => {
    const p = parseTimestamp(t.entryTimeUtc, timezone);
    return `${p.weekday}|${p.hour}`;
  });
  const hourByWeekday = Array.from(cellMap.entries())
    .map(([key, arr]) => {
      const [weekday, hStr] = key.split('|');
      const netPnl = computeNetProfit(arr);
      return {
        weekday,
        hour: Number(hStr),
        tradeCount: arr.length,
        netPnl,
        expectancyUsd: arr.length > 0 ? netPnl / arr.length : null,
      };
    })
    .sort(
      (a, b) =>
        WEEKDAY_ORDER.indexOf(a.weekday as (typeof WEEKDAY_ORDER)[number]) -
          WEEKDAY_ORDER.indexOf(b.weekday as (typeof WEEKDAY_ORDER)[number]) ||
        a.hour - b.hour
    );

  return {
    timezone,
    dailyPnl,
    monthlyReturns,
    byYear,
    byQuarter,
    byDayOfWeek,
    byHourOfDay,
    hourByWeekday,
    bestWorst: computeBestWorstPeriods(dailyPnl, monthlyReturns),
  };
}
