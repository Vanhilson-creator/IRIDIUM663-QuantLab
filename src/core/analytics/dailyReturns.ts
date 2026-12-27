/**
 * Single canonical daily return series builder for PSR, DSR, and variant Sharpe accounting.
 *
 * Grouping rules:
 *   - Futures ('futures' or unspecified default): grouped by CME Globex trade date
 *     (DST-aware America/New_York; session rolls to the next business day at 17:00 ET / 18:00 ET reopen;
 *     Fri >= 17:00 ET, Sat, and Sun map to Monday).
 *   - Non-futures ('cfd', 'fx', 'equity', 'etf'): grouped by UTC calendar date (YYYY-MM-DD).
 *
 * All four PSR/DSR inputs (per-period SR, T, skewness, non-excess kurtosis) come from the
 * EXACT same daily return array so sample length, frequency, and moments never drift.
 */
import type { AssetClass } from '../../types/quant';
import { equityToSimpleReturns, mean, sampleExcessKurtosis, sampleSkewness, sampleStd } from './stats';

export type DailyReturnGrouping = 'cme_trade_date' | 'utc_date';

export interface DailyReturnStatsSummary {
  grouping: DailyReturnGrouping;
  periodsT: number;
  meanReturn: number | null;
  returnStd: number | null;
  /** Non-annualized per-period (daily) Sharpe ratio: mean(r - rf) / sampleStd(r - rf). */
  perPeriodSharpe: number | null;
  /** Annualized Sharpe ratio using periodsPerYear (when provided & finite). */
  annualizedSharpe: number | null;
  /** Adjusted Fisher-Pearson sample skewness (G1). */
  skewness: number | null;
  /** Non-excess kurtosis (G2 + 3; normal distribution = 3.0). */
  kurtosis: number | null;
  periodsPerYear: number | null;
  dateStart: string | null;
  dateEnd: string | null;
  dateRangeKey: string | null;
}

export interface DailyReturnStatsResult extends DailyReturnStatsSummary {
  tradeDates: string[];
  dailyEquities: number[];
  dailyReturns: number[];
}

const ET_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  hourCycle: 'h23',
});

function formatIsoDateUtc(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Maps a UTC ISO timestamp to its CME Globex trade date (YYYY-MM-DD).
 * DST-aware via America/New_York:
 *   - Fri >= 17:00 ET -> +3 days (Monday)
 *   - Sat -> +2 days (Monday)
 *   - Sun -> +1 day (Monday)
 *   - Mon..Thu >= 17:00 ET -> +1 day (next trade date)
 */
export function getCmeTradeDate(timestampUtc: string): string {
  const ms = Date.parse(timestampUtc);
  if (!Number.isFinite(ms)) return timestampUtc.slice(0, 10);
  const parts = ET_FORMATTER.formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  const weekday = get('weekday');
  const rawHour = Number(get('hour'));
  const hour = rawHour === 24 ? 0 : rawHour;

  let addDays = 0;
  if (weekday === 'Fri' && hour >= 17) addDays = 3;
  else if (weekday === 'Sat') addDays = 2;
  else if (weekday === 'Sun') addDays = 1;
  else if (hour >= 17) addDays = 1;

  const tradeDateMs = Date.UTC(year, month - 1, day) + addDays * 86_400_000;
  return formatIsoDateUtc(tradeDateMs);
}

export function getDailyReturnGrouping(assetClass?: AssetClass): DailyReturnGrouping {
  return assetClass === 'futures' || assetClass === undefined ? 'cme_trade_date' : 'utc_date';
}

export function getTradeDateKey(timestampUtc: string, assetClass?: AssetClass): string {
  return getDailyReturnGrouping(assetClass) === 'cme_trade_date'
    ? getCmeTradeDate(timestampUtc)
    : timestampUtc.slice(0, 10);
}

/**
 * Computes daily equity series, simple daily returns, and all PSR/DSR moments from one unified series.
 */
export function computeDailyReturnStats(
  equityCurve: ReadonlyArray<{ timestampUtc: string; equity: number }>,
  options: {
    assetClass?: AssetClass;
    /** Annualization factor used only for annualizedSharpe display (perPeriodSharpe is invariant). */
    periodsPerYear?: number | null;
    /** Optional per-period risk-free rate deducted before Sharpe (default 0). */
    riskFreeRatePerPeriod?: number;
  } = {}
): DailyReturnStatsResult {
  const grouping = getDailyReturnGrouping(options.assetClass);
  const periodsPerYear =
    options.periodsPerYear !== undefined &&
    options.periodsPerYear !== null &&
    Number.isFinite(options.periodsPerYear) &&
    options.periodsPerYear > 0
      ? options.periodsPerYear
      : null;
  const rf = Number.isFinite(options.riskFreeRatePerPeriod) ? (options.riskFreeRatePerPeriod as number) : 0;

  if (equityCurve.length === 0) {
    return {
      grouping,
      tradeDates: [],
      dailyEquities: [],
      dailyReturns: [],
      periodsT: 0,
      meanReturn: null,
      returnStd: null,
      perPeriodSharpe: null,
      annualizedSharpe: null,
      skewness: null,
      kurtosis: null,
      periodsPerYear,
      dateStart: null,
      dateEnd: null,
      dateRangeKey: null,
    };
  }

  // Retain the final (closing) equity snapshot for each trade date.
  const byDate = new Map<string, number>();
  for (const pt of equityCurve) {
    const key = grouping === 'cme_trade_date' ? getCmeTradeDate(pt.timestampUtc) : pt.timestampUtc.slice(0, 10);
    byDate.set(key, pt.equity);
  }
  const tradeDates = Array.from(byDate.keys()).sort();
  const dailyEquities = tradeDates.map((d) => byDate.get(d)!);
  const dailyReturns = equityToSimpleReturns(dailyEquities);
  const periodsT = dailyReturns.length;

  const excess = rf === 0 ? dailyReturns : dailyReturns.map((r) => r - rf);
  const meanReturn = mean(excess);
  const returnStd = sampleStd(excess);
  const perPeriodSharpe =
    meanReturn !== null && returnStd !== null && returnStd > 0 && Number.isFinite(returnStd)
      ? meanReturn / returnStd
      : null;
  const annualizedSharpe =
    perPeriodSharpe !== null && periodsPerYear !== null
      ? perPeriodSharpe * Math.sqrt(periodsPerYear)
      : null;

  const skewness = sampleSkewness(dailyReturns);
  const exKurt = sampleExcessKurtosis(dailyReturns);
  const kurtosis = exKurt !== null ? exKurt + 3 : null;

  const dateStart = tradeDates[0] ?? null;
  const dateEnd = tradeDates[tradeDates.length - 1] ?? null;
  const dateRangeKey = dateStart && dateEnd ? `${dateStart}:${dateEnd}` : null;

  return {
    grouping,
    tradeDates,
    dailyEquities,
    dailyReturns,
    periodsT,
    meanReturn,
    returnStd,
    perPeriodSharpe,
    annualizedSharpe,
    skewness,
    kurtosis,
    periodsPerYear,
    dateStart,
    dateEnd,
    dateRangeKey,
  };
}

/** Strips arrays so the summary persists compactly on BacktestRunSummary.metrics. */
export function toDailyReturnStatsSummary(res: DailyReturnStatsResult): DailyReturnStatsSummary {
  return {
    grouping: res.grouping,
    periodsT: res.periodsT,
    meanReturn: res.meanReturn,
    returnStd: res.returnStd,
    perPeriodSharpe: res.perPeriodSharpe,
    annualizedSharpe: res.annualizedSharpe,
    skewness: res.skewness,
    kurtosis: res.kurtosis,
    periodsPerYear: res.periodsPerYear,
    dateStart: res.dateStart,
    dateEnd: res.dateEnd,
    dateRangeKey: res.dateRangeKey,
  };
}
