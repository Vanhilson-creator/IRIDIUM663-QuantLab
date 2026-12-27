import type { AssetClass, EquitySnapshot, Trade } from '../../types/quant';

export type AnalyticsTimezone = 'UTC' | 'America/New_York';

export interface AnalyticsSettings {
  /** Account size in USD required for CAGR. NO default — must be explicitly provided and > 0. */
  accountSize?: number | null;
  /** Asset class used only to decide whether periodsPerYear defaults to 252 (futures) or remains unset (cfd). */
  assetClass?: AssetClass;
  /**
   * Annualization factor (periods per year).
   * Default 252 for futures; NO silent default for CFDs (must be user-provided).
   */
  periodsPerYear?: number | null;
  /** Risk-free return per period (decimal, e.g. 0 for target 0). Defaults to 0 when omitted. */
  riskFreeRatePerPeriod?: number;
  /** Target return per period for Sortino downside deviation (decimal). Defaults to 0. */
  sortinoTargetPerPeriod?: number;
  /** Display timezone for time-of-day / weekday / daily breakdowns. */
  timezone?: AnalyticsTimezone;
  /** Rolling window length (number of trades or periods). */
  rollingWindow?: number;
  /** Histogram bin count for distributions. */
  histogramBins?: number;
}

export interface HistogramBin {
  label: string;
  min: number;
  max: number;
  count: number;
  pct: number;
}

export interface SqnResult {
  /** Van Tharp SQN = sqrt(N) * mean(R) / sampleStd(R). */
  uncapped: number | null;
  /** Van Tharp SQN with N capped at 100 = sqrt(min(N, 100)) * mean(R) / sampleStd(R). */
  capped100: number | null;
  nUsed: number;
  cappedN: number;
}

export interface TradeFrequencyResult {
  spanDays: number;
  perDay: number | null;
  perWeek: number | null;
  perMonth: number | null;
  perYear: number | null;
}

export interface SideSplitMetrics {
  side: 'long' | 'short';
  tradeCount: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  netProfit: number;
  winRate: number | null;
  profitFactor: number | null;
  expectancyUsd: number | null;
  expectancyR: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  payoffRatio: number | null;
  largestWin: number | null;
  largestLoss: number | null;
}

export interface TradeReturnMetrics {
  tradeCount: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  netProfit: number;
  cagr: number | null;
  annualizedVolatility: number | null;
  sharpe: number | null;
  sortino: number | null;
  calmar: number | null;
  profitFactor: number | null;
  expectancyUsd: number | null;
  expectancyR: number | null;
  payoffRatio: number | null;
  winRate: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  largestWin: number | null;
  largestLoss: number | null;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  exposure: number | null;
  tradeFrequency: TradeFrequencyResult;
  recoveryFactor: number | null;
  ulcerIndex: number | null;
  sqn: SqnResult;
  tailRatio: number | null;
  skewness: number | null;
  excessKurtosis: number | null;
  periodsPerYearUsed: number | null;
  longSplit: SideSplitMetrics;
  shortSplit: SideSplitMetrics;
  insufficientReasons: Record<string, string>;
}

export interface UnderwaterPoint {
  index: number;
  timestampUtc: string;
  equity: number;
  peakEquity: number;
  drawdownAbs: number;
  /** Drawdown as percentage of running peak (0 to 100). */
  drawdownPct: number;
}

export interface DrawdownEvent {
  rank: number;
  startUtc: string;
  troughUtc: string;
  recoveryUtc: string | null;
  startIndex: number;
  troughIndex: number;
  recoveryIndex: number | null;
  peakEquity: number;
  troughEquity: number;
  depthAbs: number;
  /** Percentage depth from peak (0 to 100). */
  depthPct: number;
  /** Total bars from peak start to recovery (or end of series if unrecovered). */
  durationBars: number;
  /** Calendar days from peak start to recovery (or end of series if unrecovered). */
  durationDays: number;
  timeToTroughBars: number;
  recovered: boolean;
}

export interface DrawdownAnalysis {
  maxDrawdown: DrawdownEvent | null;
  top5Drawdowns: DrawdownEvent[];
  timeUnderWaterBars: number;
  timeUnderWaterPct: number | null;
  totalBars: number;
  ulcerIndex: number | null;
  underwaterSeries: UnderwaterPoint[];
}

export interface ExcursionStats {
  count: number;
  mean: number | null;
  median: number | null;
  p95: number | null;
  max: number | null;
}

export interface MaeMfePoint {
  tradeId: string;
  outcome: 'win' | 'loss' | 'breakeven';
  maeCurrency: number;
  mfeCurrency: number;
  maePoints: number;
  mfePoints: number;
  netPnl: number;
  rMultiple: number | null;
  captureRatio: number | null;
}

export interface TradeQualitySummary {
  tradeCount: number;
  points: MaeMfePoint[];
  maeCurrencyStats: ExcursionStats;
  mfeCurrencyStats: ExcursionStats;
  maeHistogram: HistogramBin[];
  mfeHistogram: HistogramBin[];
  durationMinutesStats: {
    count: number;
    mean: number | null;
    median: number | null;
    min: number | null;
    max: number | null;
    p95: number | null;
  };
  durationHistogram: HistogramBin[];
}

export interface BreakdownBucket {
  key: string;
  label: string;
  tradeCount: number;
  netPnl: number;
  winRate: number | null;
  expectancyUsd: number | null;
  profitFactor: number | null;
  returnPct: number | null;
  lowSample: boolean;
}

export interface MonthlyReturnCell {
  year: number;
  month: number; // 1..12
  key: string; // YYYY-MM
  tradeCount: number;
  netPnl: number;
  returnPct: number | null;
  winRate: number | null;
}

export interface BestWorstPeriods {
  bestDay: { key: string; netPnl: number; tradeCount: number } | null;
  worstDay: { key: string; netPnl: number; tradeCount: number } | null;
  bestMonth: { key: string; netPnl: number; tradeCount: number } | null;
  worstMonth: { key: string; netPnl: number; tradeCount: number } | null;
}

export interface TimeBreakdownSummary {
  timezone: AnalyticsTimezone;
  dailyPnl: BreakdownBucket[];
  monthlyReturns: MonthlyReturnCell[];
  byYear: BreakdownBucket[];
  byQuarter: BreakdownBucket[];
  byDayOfWeek: BreakdownBucket[];
  byHourOfDay: BreakdownBucket[];
  hourByWeekday: Array<{ weekday: string; hour: number; tradeCount: number; netPnl: number; expectancyUsd: number | null }>;
  bestWorst: BestWorstPeriods;
}

export interface RollingTradeMetricPoint {
  index: number;
  tradeId: string;
  timestampUtc: string;
  window: number;
  expectancyUsd: number | null;
  expectancyR: number | null;
  winRate: number | null;
  tradeSharpe: number | null;
}

export interface RollingReturnSharpePoint {
  index: number;
  label: string;
  window: number;
  meanReturn: number | null;
  volatility: number | null;
  sharpe: number | null;
}

export type AnalyticsTradeInput = Pick<
  Trade,
  | 'id'
  | 'side'
  | 'entryTimeUtc'
  | 'exitTimeUtc'
  | 'netPnl'
  | 'rMultiple'
  | 'maeCurrency'
  | 'mfeCurrency'
  | 'maePoints'
  | 'mfePoints'
  | 'holdingMinutes'
  | 'holdingBars'
>;

export type AnalyticsEquityInput = Pick<
  EquitySnapshot,
  'timestampUtc' | 'equity' | 'positionQty'
>;
