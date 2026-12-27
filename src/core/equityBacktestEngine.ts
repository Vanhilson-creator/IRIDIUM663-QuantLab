import type {
  Bar,
  CorporateActionEvent,
  EquityAssetFlags,
  Instrument,
  SessionType,
  Timeframe,
} from '../types/quant';
import { computeCorporateActionAdjustmentFactors } from './alpacaEngine';
import { filterBarsExcludingHoldout, type HoldoutLockState } from './analytics/holdoutLock';
import {
  buildStrategyHelpers,
  compileStrategyCode,
  type CompiledStrategyFn,
  type StrategySignalIntent,
} from './strategies';
import { getEtParts, getUsEquityDayInfo, isWithinUsEquityWindow } from './usEquityCalendar';

export type EquityAccountMode = 'cash' | 'margin_4210';
export type EquityStrategyId =
  | 'sma_cross'
  | 'rsi_mean_rev'
  | 'orb_breakout'
  | 'buy_and_hold';

export type EquityOrbDirection = 'both' | 'long_only' | 'short_only';
export type EquityOrbEntryMode = 'close_beyond' | 'touch_stop';
export type EquityOrbStopMode = 'pct' | 'range_mult' | 'opposite_range';

export interface EquityExecutionConfig {
  startingCapital: number;
  // Share sizing & raw-price filters
  allowFractionalShares: boolean;
  fractionalDecimals: number; // default 4
  targetPositionPct: number; // e.g. 0.5 = 50% of equity (up to leverage cap)
  minSharePrice: number; // checked strictly against RAW traded price
  maxSharesPerOrder: number; // 0 = uncapped
  // Fees & regulatory schedule (all editable — no hardcoded unchangeable rates)
  commissionPerShare: number; // e.g. 0.005
  minCommissionPerOrder: number; // e.g. 0
  maxCommissionPctOfNotional: number; // e.g. 0.01 (1%)
  secFeePerMillion: number; // sell-side only, e.g. 27.80 per $1M notional (editable)
  tafPerShare: number; // sell-side only, e.g. 0.000166 per share
  tafMaxPerTrade: number; // e.g. 8.30
  catPerShare: number; // configurable CAT fee per share
  // Spread & slippage proxies (OHLCV bars lack true NBBO quotes)
  spreadBps: number; // full bid-ask spread in bps; half applied per side
  slippageBps: number; // extra adverse slippage in bps
  // Liquidity & halts
  maxParticipationPct: number; // e.g. 5 = max 5% of bar volume (0 = uncapped)
  treatZeroVolumeAsHalt: boolean;
  haltTimestampsUtc?: string[];
  // Shorting & borrow
  allowShort: boolean;
  enforceShortableFlag: boolean;
  borrowRateAnnualPct: number; // ETB = 0 default; HTB = user assumption
  // Session & NYSE/Nasdaq early closes
  session: SessionType; // 'RTH' or 'ETH'
  flattenBeforeCloseMinutes: number; // 0 = hold overnight; e.g. 15 = flatten 15m before close (incl. 13:00 ET early closes!)
  // Rule 4210 Intraday Margin (SR-FINRA-2025-017) — NEVER applies old $25k PDT rule
  accountMode: EquityAccountMode;
  minMarginEquity: number; // Reg T default $2,000
  overnightLeverage: number; // default 2x (50% initial)
  intradayLeverage: number; // default 4x (25% intraday)
  maintenanceMarginPct: number; // default 25% (house override allowed)
  shortMaintenanceMarginPct: number; // default 30%
  // Corporate actions
  indicatorAdjustmentMode: 'none' | 'split' | 'all'; // backward adjustment for indicators ONLY
  // Risk exits (evaluated against RAW prices)
  stopLossPct: number; // e.g. 2.0 = 2% stop (0 = off)
  takeProfitPct: number; // e.g. 4.0 = 4% target (0 = off)
}

export const DEFAULT_EQUITY_EXECUTION_CONFIG: EquityExecutionConfig = {
  startingCapital: 25000,
  allowFractionalShares: false,
  fractionalDecimals: 4,
  targetPositionPct: 0.5,
  minSharePrice: 5.0,
  maxSharesPerOrder: 0,
  commissionPerShare: 0.0,
  minCommissionPerOrder: 0.0,
  maxCommissionPctOfNotional: 0.01,
  secFeePerMillion: 27.8,
  tafPerShare: 0.000166,
  tafMaxPerTrade: 8.3,
  catPerShare: 0.000035,
  spreadBps: 2.0,
  slippageBps: 1.0,
  maxParticipationPct: 5.0,
  treatZeroVolumeAsHalt: true,
  allowShort: true,
  enforceShortableFlag: true,
  borrowRateAnnualPct: 0.0,
  session: 'RTH',
  flattenBeforeCloseMinutes: 0,
  accountMode: 'margin_4210',
  minMarginEquity: 2000,
  overnightLeverage: 2.0,
  intradayLeverage: 4.0,
  maintenanceMarginPct: 25,
  shortMaintenanceMarginPct: 30,
  indicatorAdjustmentMode: 'all',
  stopLossPct: 0,
  takeProfitPct: 0,
};

export type EquityOrderSide = 'buy' | 'sell';
export type EquityOrderType = 'market' | 'stop' | 'limit';
export type EquityFillStatus = 'filled' | 'partial_fill' | 'no_fill' | 'rejected';

export interface EquityFillRecord {
  id: number;
  barIndex: number;
  timestampUtc: string;
  side: EquityOrderSide;
  orderType: EquityOrderType;
  requestedQty: number;
  filledQty: number;
  status: EquityFillStatus;
  rawRefPrice: number;
  fillPrice: number;
  commission: number;
  secFee: number;
  tafFee: number;
  catFee: number;
  totalRegFees: number;
  spreadCost: number;
  slippageCost: number;
  reason: string;
}

export interface EquityTradeRecord {
  id: number;
  direction: 'long' | 'short';
  entryTimeUtc: string;
  exitTimeUtc: string;
  entryPrice: number; // split-adjusted basis only if split happened while open
  exitPrice: number;
  qty: number; // final share count held at exit
  grossPnl: number;
  commissions: number;
  regFees: number;
  dividendsNet: number;
  borrowCost: number;
  netPnl: number;
  exitReason: string;
}

export interface EquityCorporateActionLog {
  exDate: string;
  type: CorporateActionEvent['type'];
  barIndex: number;
  timestampUtc: string;
  sharesBefore: number;
  sharesAfter: number;
  avgPriceBefore: number;
  avgPriceAfter: number;
  cashFlow: number; // cash dividend (+/-) or reverse-split cash-in-lieu
  note: string;
}

export interface EquityMarginSnapshot {
  timestampUtc: string;
  equity: number;
  grossNotional: number;
  overnightBuyingPower: number;
  intradayBuyingPower: number;
  marginRequired: number;
  marginExcess: number; // negative = deficit
  utilizationPct: number;
}

export interface EquityOrderIntent {
  barIndex: number; // index where order is submitted (fills on barIndex+1 unless immediateFill)
  side: EquityOrderSide;
  qty: number;
  orderType?: EquityOrderType;
  stopPrice?: number;
  limitPrice?: number;
  reason?: string;
  isExit?: boolean;
  stopLossPrice?: number; // raw scale
  takeProfitPrice?: number; // raw scale
  stopLossPoints?: number; // raw scale offset from fill price
  takeProfitPoints?: number; // raw scale offset from fill price
}

export interface EquityStrategyParams {
  fastPeriod?: number; // default 10
  slowPeriod?: number; // default 30
  rsiPeriod?: number; // default 14
  rsiOversold?: number; // default 30
  rsiOverbought?: number; // default 70
  stopLossPct?: number;
  takeProfitPct?: number;
  // Adjustable ORB parameters
  orbMinutes?: number; // default 30
  orbDirection?: EquityOrbDirection; // default 'both'
  orbBreakoutOffsetBps?: number; // default 0
  orbBreakoutOffsetDollars?: number; // default 0
  orbEntryMode?: EquityOrbEntryMode; // default 'close_beyond'
  orbMaxTradesPerDay?: number; // default 1
  orbEntryCutoffMinutesBeforeClose?: number; // default 0 (off)
  orbStopMode?: EquityOrbStopMode; // default 'pct'
  orbStopValue?: number; // default 1.0 (used when orbStopMode='range_mult')
  orbTargetRMultiple?: number; // default 0 (off)
  orbFlattenAtClose?: boolean; // default false
}

export interface EquityReconciliation {
  startingCapital: number;
  closedGrossPnl: number;
  openUnrealizedPnl: number;
  totalDividendsAndCil: number;
  totalCommissions: number;
  totalRegFees: number;
  totalBorrowCost: number;
  expectedFinalEquity: number;
  actualFinalEquity: number;
  diffDollars: number;
  reconciled: boolean;
}

export interface EquityBacktestResult {
  status: 'completed' | 'failed';
  errorMessage?: string;
  blockedByHoldout?: boolean;
  holdoutEnforced: boolean;
  holdoutExcludedCount: number;
  splitTag: 'FULL' | 'IS';
  symbol: string;
  timeframe: Timeframe;
  strategyId: string;
  config: EquityExecutionConfig;
  barCount: number;
  sessionBarsEvaluated: number;
  skippedOutOfSessionBars: number;
  haltedBars: number;
  earlyCloseDaysSeen: number;
  // Regulatory Rule 4210 confirmation (NO $25k PDT rule)
  pdtRuleApplied: false;
  intradayRoundTrips: number;
  minEquityObserved: number;
  peakMarginUtilizationPct: number;
  marginCallCount: number;
  rejectedForMargin: number;
  rejectedForPriceFilter: number;
  rejectedForShortable: number;
  partialFillCount: number;
  noFillCount: number;
  // Totals
  startingCapital: number;
  finalEquity: number;
  netPnl: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  totalCommissions: number;
  totalSecFees: number;
  totalTafFees: number;
  totalCatFees: number;
  totalRegFees: number;
  totalDividendsNet: number;
  totalBorrowCost: number;
  totalSpreadCost: number;
  totalSlippageCost: number;
  openPositionQty: number;
  openPositionAvgPrice: number;
  openUnrealizedPnl: number;
  // Ledgers
  equityCurve: Array<{ timeSec: number; timestampUtc: string; equity: number; rawClose: number; marginExcess: number }>;
  fills: EquityFillRecord[];
  trades: EquityTradeRecord[];
  corporateActionLogs: EquityCorporateActionLog[];
  marginSnapshots: EquityMarginSnapshot[];
  signalLogs: Array<{ timeSec: number; timestampUtc: string; type: 'long_entry' | 'short_entry' | 'exit'; price: number; label: string }>;
  reconciliation: EquityReconciliation;
  modelingLimitations: string[];
}

export const EQUITY_HISTORICAL_LIMITATIONS: string[] = [
  'Exact LULD (Limit Up-Limit Down) / exchange regulatory halt start & resume seconds cannot be verified from OHLCV bars alone (approximated via zero-volume bars or explicit halt timestamps).',
  'Historical daily short locate availability & variable HTB borrow rates are unavailable from point-in-time OHLCV; Alpaca /v2/assets reflects current-day shortable/ETB flags only.',
  'True historical NBBO bid/ask spreads are unavailable on bar-only feeds; modeled using the configurable spread bps proxy unless Level 1 quote data is provided.',
  'Limit-order queue priority, dark-pool prints, and odd-lot/auction imbalances are not modeled; volume participation caps approximate partial/no-fill liquidity constraints.',
  'Cash dividends accrue on ex-date rather than payable-date settlement; spin-offs and special corporate reorganizations require manual review.',
  'Current-day symbol selection carries survivorship bias because delisted/merged tickers are excluded unless point-in-time constituents are supplied.',
];

function roundQty(qty: number, allowFractional: boolean, decimals: number): number {
  if (qty <= 0 || !Number.isFinite(qty)) return 0;
  if (!allowFractional) return Math.floor(qty + 1e-12);
  const mult = 10 ** Math.max(1, Math.min(6, decimals));
  return Math.floor(qty * mult + 1e-12) / mult;
}

export function computeEquityFees(
  side: EquityOrderSide,
  qty: number,
  fillPrice: number,
  cfg: EquityExecutionConfig
): { commission: number; secFee: number; tafFee: number; catFee: number; totalRegFees: number } {
  const notional = qty * fillPrice;
  let commission = qty * Math.max(0, cfg.commissionPerShare);
  if (cfg.minCommissionPerOrder > 0) commission = Math.max(commission, cfg.minCommissionPerOrder);
  if (cfg.maxCommissionPctOfNotional > 0) commission = Math.min(commission, notional * cfg.maxCommissionPctOfNotional);

  let secFee = 0;
  let tafFee = 0;
  if (side === 'sell') {
    secFee = (notional / 1_000_000) * Math.max(0, cfg.secFeePerMillion);
    tafFee = Math.min(Math.max(0, cfg.tafMaxPerTrade), qty * Math.max(0, cfg.tafPerShare));
  }
  const catFee = qty * Math.max(0, cfg.catPerShare);
  const totalRegFees = secFee + tafFee + catFee;
  return { commission, secFee, tafFee, catFee, totalRegFees };
}

export function computeRule4210Margin(
  equity: number,
  grossNotional: number,
  shortNotional: number,
  cfg: EquityExecutionConfig
): {
  overnightBuyingPower: number;
  intradayBuyingPower: number;
  marginRequired: number;
  marginExcess: number;
  utilizationPct: number;
} {
  if (cfg.accountMode === 'cash' || equity < cfg.minMarginEquity) {
    const bp = Math.max(0, equity);
    const req = grossNotional;
    const excess = equity - req;
    return {
      overnightBuyingPower: bp,
      intradayBuyingPower: bp,
      marginRequired: req,
      marginExcess: excess,
      utilizationPct: equity > 0 ? (req / equity) * 100 : grossNotional > 0 ? 999 : 0,
    };
  }

  const longNotional = Math.max(0, grossNotional - shortNotional);
  const maintReq =
    longNotional * (cfg.maintenanceMarginPct / 100) +
    shortNotional * (cfg.shortMaintenanceMarginPct / 100);
  const overnightBP = Math.max(0, equity * cfg.overnightLeverage);
  const intradayBP = Math.max(0, equity * cfg.intradayLeverage);
  const marginExcess = equity - maintReq;
  const utilizationPct = equity > 0 ? (grossNotional / intradayBP) * 100 : 0;

  return {
    overnightBuyingPower: overnightBP,
    intradayBuyingPower: intradayBP,
    marginRequired: maintReq,
    marginExcess,
    utilizationPct: Number.isFinite(utilizationPct) ? utilizationPct : 0,
  };
}

function calcSma(values: number[], idx: number, period: number): number | null {
  if (idx + 1 < period || period <= 0) return null;
  let sum = 0;
  for (let i = idx - period + 1; i <= idx; i++) sum += values[i];
  return sum / period;
}

function calcRsi(values: number[], idx: number, period: number): number | null {
  if (idx < period || period <= 0) return null;
  let gains = 0;
  let losses = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses += -diff;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

export interface RunEquityBacktestOptions {
  symbol: string;
  timeframe: Timeframe;
  bars: Bar[];
  corporateActions?: CorporateActionEvent[];
  assetFlags?: EquityAssetFlags | null;
  instrument?: Partial<Instrument> | null;
  config?: Partial<EquityExecutionConfig>;
  strategyId?: EquityStrategyId | 'custom_orders' | 'custom_code';
  strategyParams?: EquityStrategyParams;
  customOrders?: EquityOrderIntent[];
  // Rule Builder / Custom Strategy code execution
  strategyCode?: string;
  compiledFn?: CompiledStrategyFn;
  customStrategyParams?: Record<string, number | boolean | string>;
  // Date range & Sealed Holdout Lock enforcement
  startDateUtc?: string;
  endDateUtc?: string;
  holdoutLock?: HoldoutLockState | null;
  allowHoldoutEvaluation?: boolean;
}

function makeFailedEquityResult(
  opts: RunEquityBacktestOptions,
  cfg: EquityExecutionConfig,
  errorMessage: string,
  meta: { blockedByHoldout?: boolean; holdoutEnforced: boolean; holdoutExcludedCount: number; splitTag: 'FULL' | 'IS' }
): EquityBacktestResult {
  return {
    status: 'failed',
    errorMessage,
    blockedByHoldout: meta.blockedByHoldout,
    holdoutEnforced: meta.holdoutEnforced,
    holdoutExcludedCount: meta.holdoutExcludedCount,
    splitTag: meta.splitTag,
    symbol: opts.symbol,
    timeframe: opts.timeframe,
    strategyId: opts.strategyId ?? 'sma_cross',
    config: cfg,
    barCount: 0,
    sessionBarsEvaluated: 0,
    skippedOutOfSessionBars: 0,
    haltedBars: 0,
    earlyCloseDaysSeen: 0,
    pdtRuleApplied: false,
    intradayRoundTrips: 0,
    minEquityObserved: cfg.startingCapital,
    peakMarginUtilizationPct: 0,
    marginCallCount: 0,
    rejectedForMargin: 0,
    rejectedForPriceFilter: 0,
    rejectedForShortable: 0,
    partialFillCount: 0,
    noFillCount: 0,
    startingCapital: cfg.startingCapital,
    finalEquity: cfg.startingCapital,
    netPnl: 0,
    netReturnPct: 0,
    maxDrawdownPct: 0,
    totalCommissions: 0,
    totalSecFees: 0,
    totalTafFees: 0,
    totalCatFees: 0,
    totalRegFees: 0,
    totalDividendsNet: 0,
    totalBorrowCost: 0,
    totalSpreadCost: 0,
    totalSlippageCost: 0,
    openPositionQty: 0,
    openPositionAvgPrice: 0,
    openUnrealizedPnl: 0,
    equityCurve: [],
    fills: [],
    trades: [],
    corporateActionLogs: [],
    marginSnapshots: [],
    signalLogs: [],
    reconciliation: {
      startingCapital: cfg.startingCapital,
      closedGrossPnl: 0,
      openUnrealizedPnl: 0,
      totalDividendsAndCil: 0,
      totalCommissions: 0,
      totalRegFees: 0,
      totalBorrowCost: 0,
      expectedFinalEquity: cfg.startingCapital,
      actualFinalEquity: cfg.startingCapital,
      diffDollars: 0,
      reconciled: true,
    },
    modelingLimitations: EQUITY_HISTORICAL_LIMITATIONS,
  };
}

/**
 * Deterministic US Equities & ETFs Backtest Engine.
 * - Enforces sealed Holdout Locks strictly BEFORE adjustment factors, indicators, fills, or metrics.
 * - Dual price basis: raw traded prices for sizing, min-price filters, stops/targets & fills;
 *   backward-adjusted prices strictly for look-back indicators (built-in, Rule Builder & custom code).
 * - Supports adjustable ORB parameters respecting NYSE/Nasdaq 13:00 ET early closes.
 * - FINRA Rule 4210 Intraday Margin (SR-FINRA-2025-017): NO $25,000 PDT rule or 4-day-trade counter.
 * - Exact equity reconciliation across closed P&L, open P&L, dividends/CIL, commissions, reg fees & borrow costs.
 */
export function runEquityBacktest(opts: RunEquityBacktestOptions): EquityBacktestResult {
  const cfg: EquityExecutionConfig = {
    ...DEFAULT_EQUITY_EXECUTION_CONFIG,
    ...opts.config,
  };

  // 1. Enforce sealed Holdout Lock strictly BEFORE any indicator or corporate action calculation.
  const holdoutSealedEnforced = Boolean(opts.holdoutLock?.sealed && !opts.allowHoldoutEvaluation);
  const availableBars = holdoutSealedEnforced
    ? filterBarsExcludingHoldout(opts.bars, opts.holdoutLock)
    : opts.bars;
  const holdoutExcludedCount = Math.max(0, opts.bars.length - availableBars.length);
  const splitTag: 'FULL' | 'IS' = holdoutSealedEnforced && holdoutExcludedCount > 0 ? 'IS' : 'FULL';

  const startMs = opts.startDateUtc ? Date.parse(opts.startDateUtc) : -Infinity;
  const endMs = opts.endDateUtc ? Date.parse(opts.endDateUtc) : Infinity;
  const bars = availableBars.filter((b) => {
    const ms = Date.parse(b.timestampUtc);
    if (Number.isFinite(startMs) && ms < startMs) return false;
    if (Number.isFinite(endMs) && ms > endMs) return false;
    return true;
  });

  if (holdoutSealedEnforced && bars.length === 0 && opts.bars.length > availableBars.length) {
    return makeFailedEquityResult(
      opts,
      cfg,
      `Holdout Lock is sealed for ${opts.symbol}: requested date range falls inside the reserved final ${opts.holdoutLock!.holdoutPct}%. Unseal explicitly (logged) in Analytics → CONFIDENCE to evaluate the holdout.`,
      {
        blockedByHoldout: true,
        holdoutEnforced: true,
        holdoutExcludedCount,
        splitTag,
      }
    );
  }

  const actions = opts.corporateActions ?? [];
  const strategyId = opts.strategyId ?? 'sma_cross';
  const params = opts.strategyParams ?? {};
  const isDaily = opts.timeframe === '1d';
  const haltSet = new Set(cfg.haltTimestampsUtc ?? []);

  // Compile Rule Builder / Custom Strategy code if selected
  let customFn: CompiledStrategyFn | null = opts.compiledFn ?? null;
  if (strategyId === 'custom_code' && !customFn) {
    const compiled = compileStrategyCode(opts.strategyCode ?? '');
    if (!compiled.fn || compiled.errors.length > 0) {
      return makeFailedEquityResult(
        opts,
        cfg,
        `Custom equity strategy compile error: ${compiled.errors.join(' | ')}`,
        {
          holdoutEnforced: holdoutSealedEnforced && holdoutExcludedCount > 0,
          holdoutExcludedCount,
          splitTag,
        }
      );
    }
    customFn = compiled.fn;
  }

  // Derive borrow rate: explicit config override wins, else instrument override, else 0 for ETB.
  const instBorrow = opts.instrument?.borrowRateAnnualPct;
  const effectiveBorrowAnnualPct =
    cfg.borrowRateAnnualPct > 0
      ? cfg.borrowRateAnnualPct
      : typeof instBorrow === 'number' && instBorrow > 0
      ? instBorrow
      : 0;

  const shortableFlag = opts.assetFlags?.shortable ?? opts.instrument?.shortable ?? true;

  // Compute backward-adjusted factors ONLY from non-holdout bars (strictly for look-back indicators).
  const adjFactors = computeCorporateActionAdjustmentFactors(bars, actions, cfg.indicatorAdjustmentMode);
  const adjCloses = bars.map((b, i) => b.close * adjFactors[i]);
  const adjHistory: Bar[] = [];
  const customStratState: Record<string, any> = {};
  let dayTradesForCustom = 0;

  // Index custom orders by submission barIndex
  const ordersByBar = new Map<number, EquityOrderIntent[]>();
  if (opts.customOrders) {
    for (const o of opts.customOrders) {
      const list = ordersByBar.get(o.barIndex) ?? [];
      list.push(o);
      ordersByBar.set(o.barIndex, list);
    }
  }

  // Group corporate actions by exDate
  const actionsByDate = new Map<string, CorporateActionEvent[]>();
  for (const act of actions) {
    const list = actionsByDate.get(act.exDate) ?? [];
    list.push(act);
    actionsByDate.set(act.exDate, list);
  }
  const processedActionIds = new Set<string>();

  // Portfolio state
  let cash = cfg.startingCapital;
  let posQty = 0; // signed: >0 long, <0 short
  let posAvgPrice = 0;
  let posEntryTimeUtc = '';
  let posEntryDate = '';
  let posCommissions = 0;
  let posRegFees = 0;
  let posDividends = 0;
  let posBorrow = 0;
  let activeStopPrice: number | null = null;
  let activeTakeProfitPrice: number | null = null;
  let closedGrossPnl = 0;
  let totalCommissions = 0;
  let totalSecFees = 0;
  let totalTafFees = 0;
  let totalCatFees = 0;
  let totalDividendsNet = 0;
  let totalBorrowCost = 0;
  let totalSpreadCost = 0;
  let totalSlippageCost = 0;

  // Telemetry & counts
  let fillSeq = 1;
  let tradeSeq = 1;
  let sessionBarsEvaluated = 0;
  let skippedOutOfSessionBars = 0;
  let haltedBars = 0;
  const earlyCloseDates = new Set<string>();
  let intradayRoundTrips = 0;
  let minEquityObserved = cfg.startingCapital;
  let peakEquity = cfg.startingCapital;
  let maxDrawdownPct = 0;
  let peakMarginUtilizationPct = 0;
  let marginCallCount = 0;
  let rejectedForMargin = 0;
  let rejectedForPriceFilter = 0;
  let rejectedForShortable = 0;
  let partialFillCount = 0;
  let noFillCount = 0;

  const fills: EquityFillRecord[] = [];
  const trades: EquityTradeRecord[] = [];
  const corporateActionLogs: EquityCorporateActionLog[] = [];
  const marginSnapshots: EquityMarginSnapshot[] = [];
  const equityCurve: EquityBacktestResult['equityCurve'] = [];
  const signalLogs: EquityBacktestResult['signalLogs'] = [];

  let prevEtDate = '';
  let pendingOrders: EquityOrderIntent[] = [];
  let orbHigh: number | null = null;
  let orbLow: number | null = null;
  let orbDate = '';
  let orbTradesToday = 0;
  let orbPendingTouchOrderSubmitted = false;

  const markEquity = (rawClose: number): number => {
    return cash + posQty * rawClose;
  };

  const executeFill = (
    bar: Bar,
    barIdx: number,
    intent: EquityOrderIntent,
    overrideRawPrice?: number,
    overrideType?: EquityOrderType
  ): boolean => {
    const orderType = overrideType ?? intent.orderType ?? 'market';
    const isHalt =
      haltSet.has(bar.timestampUtc) || (cfg.treatZeroVolumeAsHalt && (!Number.isFinite(bar.volume) || bar.volume <= 0));

    if (isHalt) {
      noFillCount++;
      fills.push({
        id: fillSeq++,
        barIndex: barIdx,
        timestampUtc: bar.timestampUtc,
        side: intent.side,
        orderType,
        requestedQty: intent.qty,
        filledQty: 0,
        status: 'no_fill',
        rawRefPrice: overrideRawPrice ?? bar.open,
        fillPrice: 0,
        commission: 0,
        secFee: 0,
        tafFee: 0,
        catFee: 0,
        totalRegFees: 0,
        spreadCost: 0,
        slippageCost: 0,
        reason: `HALT / zero volume (${intent.reason ?? orderType})`,
      });
      return false;
    }

    const rawRef = overrideRawPrice ?? bar.open;
    const isOpeningOrAdding =
      posQty === 0 ||
      (posQty > 0 && intent.side === 'buy') ||
      (posQty < 0 && intent.side === 'sell');

    // Enforce raw-price filter only on entries / adds
    if (isOpeningOrAdding && cfg.minSharePrice > 0 && rawRef < cfg.minSharePrice) {
      rejectedForPriceFilter++;
      fills.push({
        id: fillSeq++,
        barIndex: barIdx,
        timestampUtc: bar.timestampUtc,
        side: intent.side,
        orderType,
        requestedQty: intent.qty,
        filledQty: 0,
        status: 'rejected',
        rawRefPrice: rawRef,
        fillPrice: 0,
        commission: 0,
        secFee: 0,
        tafFee: 0,
        catFee: 0,
        totalRegFees: 0,
        spreadCost: 0,
        slippageCost: 0,
        reason: `RAW price $${rawRef.toFixed(2)} below minSharePrice $${cfg.minSharePrice.toFixed(2)}`,
      });
      return false;
    }

    // Check short availability on short entries/adds
    const opensShort =
      (intent.side === 'sell' && posQty <= 0) ||
      (intent.side === 'sell' && intent.qty > posQty);
    if (opensShort && !intent.isExit) {
      if (!cfg.allowShort || cfg.accountMode === 'cash') {
        rejectedForShortable++;
        fills.push({
          id: fillSeq++,
          barIndex: barIdx,
          timestampUtc: bar.timestampUtc,
          side: intent.side,
          orderType,
          requestedQty: intent.qty,
          filledQty: 0,
          status: 'rejected',
          rawRefPrice: rawRef,
          fillPrice: 0,
          commission: 0,
          secFee: 0,
          tafFee: 0,
          catFee: 0,
          totalRegFees: 0,
          spreadCost: 0,
          slippageCost: 0,
          reason: cfg.accountMode === 'cash' ? 'Shorting disabled in Cash account' : 'Shorting disabled by config',
        });
        return false;
      }
      if (cfg.enforceShortableFlag && !shortableFlag) {
        rejectedForShortable++;
        fills.push({
          id: fillSeq++,
          barIndex: barIdx,
          timestampUtc: bar.timestampUtc,
          side: intent.side,
          orderType,
          requestedQty: intent.qty,
          filledQty: 0,
          status: 'rejected',
          rawRefPrice: rawRef,
          fillPrice: 0,
          commission: 0,
          secFee: 0,
          tafFee: 0,
          catFee: 0,
          totalRegFees: 0,
          spreadCost: 0,
          slippageCost: 0,
          reason: 'Instrument marked non-shortable (current-day Alpaca snapshot)',
        });
        return false;
      }
    }

    // Apply share rounding & maxSharesPerOrder
    let reqQty = intent.qty;
    if (cfg.maxSharesPerOrder > 0) reqQty = Math.min(reqQty, cfg.maxSharesPerOrder);
    reqQty = roundQty(reqQty, cfg.allowFractionalShares, cfg.fractionalDecimals);
    if (reqQty <= 0) return false;

    // Volume participation limit -> partial fill or no fill
    let fillQty = reqQty;
    let status: EquityFillStatus = 'filled';
    if (cfg.maxParticipationPct > 0) {
      const cap = roundQty(
        bar.volume * (cfg.maxParticipationPct / 100),
        cfg.allowFractionalShares,
        cfg.fractionalDecimals
      );
      if (cap <= 0) {
        noFillCount++;
        fills.push({
          id: fillSeq++,
          barIndex: barIdx,
          timestampUtc: bar.timestampUtc,
          side: intent.side,
          orderType,
          requestedQty: reqQty,
          filledQty: 0,
          status: 'no_fill',
          rawRefPrice: rawRef,
          fillPrice: 0,
          commission: 0,
          secFee: 0,
          tafFee: 0,
          catFee: 0,
          totalRegFees: 0,
          spreadCost: 0,
          slippageCost: 0,
          reason: `0 fillable qty under ${cfg.maxParticipationPct}% bar volume cap (vol=${bar.volume})`,
        });
        return false;
      }
      if (cap < reqQty) {
        fillQty = cap;
        status = 'partial_fill';
        partialFillCount++;
      }
    }

    // Compute adverse half-spread & slippage on fill price
    const halfSpreadRatio = Math.max(0, cfg.spreadBps) / 20_000;
    const slipRatio = Math.max(0, cfg.slippageBps) / 10_000;
    const sideSign = intent.side === 'buy' ? 1 : -1;
    const spreadPerShare = rawRef * halfSpreadRatio;
    const slipPerShare = rawRef * slipRatio;
    const fillPrice = rawRef + sideSign * (spreadPerShare + slipPerShare);

    // Check Rule 4210 intraday buying power (NO $25k PDT rule!)
    const currentEq = markEquity(rawRef);
    const signedDelta = intent.side === 'buy' ? fillQty : -fillQty;
    const nextPosQty = posQty + signedDelta;
    const increasesExposure = Math.abs(nextPosQty) > Math.abs(posQty);

    if (increasesExposure) {
      const nextGross = Math.abs(nextPosQty) * rawRef;
      const maxAllowedGross =
        cfg.accountMode === 'margin_4210' && currentEq >= cfg.minMarginEquity
          ? currentEq * cfg.intradayLeverage
          : Math.max(0, currentEq);
      if (nextGross > maxAllowedGross + 1e-6) {
        rejectedForMargin++;
        fills.push({
          id: fillSeq++,
          barIndex: barIdx,
          timestampUtc: bar.timestampUtc,
          side: intent.side,
          orderType,
          requestedQty: reqQty,
          filledQty: 0,
          status: 'rejected',
          rawRefPrice: rawRef,
          fillPrice: 0,
          commission: 0,
          secFee: 0,
          tafFee: 0,
          catFee: 0,
          totalRegFees: 0,
          spreadCost: 0,
          slippageCost: 0,
          reason: `Exceeds Rule 4210 intraday buying power ($${nextGross.toFixed(0)} > $${maxAllowedGross.toFixed(0)})`,
        });
        return false;
      }
    }

    const fees = computeEquityFees(intent.side, fillQty, fillPrice, cfg);
    const spreadCost = spreadPerShare * fillQty;
    const slippageCost = slipPerShare * fillQty;

    // Update cash & position with exact accounting
    if (intent.side === 'buy') {
      cash -= fillQty * fillPrice + fees.commission + fees.totalRegFees;
    } else {
      cash += fillQty * fillPrice - fees.commission - fees.totalRegFees;
    }

    totalCommissions += fees.commission;
    totalSecFees += fees.secFee;
    totalTafFees += fees.tafFee;
    totalCatFees += fees.catFee;
    totalSpreadCost += spreadCost;
    totalSlippageCost += slippageCost;

    const etDate = getEtParts(bar.timestampUtc).dateStr;

    const assignBracketsOnEntry = (dirSign: number) => {
      if (intent.stopLossPrice !== undefined && Number.isFinite(intent.stopLossPrice) && intent.stopLossPrice > 0) {
        activeStopPrice = intent.stopLossPrice;
      } else if (intent.stopLossPoints !== undefined && Number.isFinite(intent.stopLossPoints) && intent.stopLossPoints > 0) {
        activeStopPrice = fillPrice - dirSign * intent.stopLossPoints;
      }
      if (intent.takeProfitPrice !== undefined && Number.isFinite(intent.takeProfitPrice) && intent.takeProfitPrice > 0) {
        activeTakeProfitPrice = intent.takeProfitPrice;
      } else if (intent.takeProfitPoints !== undefined && Number.isFinite(intent.takeProfitPoints) && intent.takeProfitPoints > 0) {
        activeTakeProfitPrice = fillPrice + dirSign * intent.takeProfitPoints;
      }
    };

    if (posQty === 0) {
      posQty = signedDelta;
      posAvgPrice = fillPrice;
      posEntryTimeUtc = bar.timestampUtc;
      posEntryDate = etDate;
      posCommissions = fees.commission;
      posRegFees = fees.totalRegFees;
      posDividends = 0;
      posBorrow = 0;
      activeStopPrice = null;
      activeTakeProfitPrice = null;
      assignBracketsOnEntry(posQty > 0 ? 1 : -1);
      dayTradesForCustom++;
      signalLogs.push({
        timeSec: bar.timeSec,
        timestampUtc: bar.timestampUtc,
        type: posQty > 0 ? 'long_entry' : 'short_entry',
        price: fillPrice,
        label: intent.reason ?? (posQty > 0 ? 'LONG' : 'SHORT'),
      });
    } else if (Math.sign(posQty) === Math.sign(signedDelta)) {
      // Scale-in
      const newAbs = Math.abs(posQty) + fillQty;
      posAvgPrice = (Math.abs(posQty) * posAvgPrice + fillQty * fillPrice) / newAbs;
      posQty += signedDelta;
      posCommissions += fees.commission;
      posRegFees += fees.totalRegFees;
      assignBracketsOnEntry(posQty > 0 ? 1 : -1);
    } else {
      // Reducing or flipping
      const closedQty = Math.min(Math.abs(posQty), fillQty);
      const direction: 'long' | 'short' = posQty > 0 ? 'long' : 'short';
      const tradeGross =
        direction === 'long'
          ? (fillPrice - posAvgPrice) * closedQty
          : (posAvgPrice - fillPrice) * closedQty;
      const ratioClosed = closedQty / Math.abs(posQty);
      const entryCommShare = posCommissions * ratioClosed;
      const entryRegShare = posRegFees * ratioClosed;
      const divShare = posDividends * ratioClosed;
      const borrowShare = posBorrow * ratioClosed;
      const exitRatio = closedQty / fillQty;
      const exitCommShare = fees.commission * exitRatio;
      const exitRegShare = fees.totalRegFees * exitRatio;

      closedGrossPnl += tradeGross;
      trades.push({
        id: tradeSeq++,
        direction,
        entryTimeUtc: posEntryTimeUtc,
        exitTimeUtc: bar.timestampUtc,
        entryPrice: posAvgPrice,
        exitPrice: fillPrice,
        qty: closedQty,
        grossPnl: tradeGross,
        commissions: entryCommShare + exitCommShare,
        regFees: entryRegShare + exitRegShare,
        dividendsNet: divShare,
        borrowCost: borrowShare,
        netPnl: tradeGross + divShare - entryCommShare - exitCommShare - entryRegShare - exitRegShare - borrowShare,
        exitReason: intent.reason ?? orderType,
      });

      signalLogs.push({
        timeSec: bar.timeSec,
        timestampUtc: bar.timestampUtc,
        type: 'exit',
        price: fillPrice,
        label: intent.reason ?? 'EXIT',
      });

      if (posEntryDate === etDate) intradayRoundTrips++;

      posCommissions -= entryCommShare;
      posRegFees -= entryRegShare;
      posDividends -= divShare;
      posBorrow -= borrowShare;

      const remainder = fillQty - closedQty;
      if (remainder <= 1e-9) {
        posQty += signedDelta;
        if (Math.abs(posQty) <= 1e-9) {
          posQty = 0;
          posAvgPrice = 0;
          posEntryTimeUtc = '';
          posEntryDate = '';
          posCommissions = 0;
          posRegFees = 0;
          posDividends = 0;
          posBorrow = 0;
          activeStopPrice = null;
          activeTakeProfitPrice = null;
        }
      } else {
        // Flip into opposite direction
        posQty = signedDelta > 0 ? remainder : -remainder;
        posAvgPrice = fillPrice;
        posEntryTimeUtc = bar.timestampUtc;
        posEntryDate = etDate;
        posCommissions = fees.commission * (1 - exitRatio);
        posRegFees = fees.totalRegFees * (1 - exitRatio);
        posDividends = 0;
        posBorrow = 0;
        activeStopPrice = null;
        activeTakeProfitPrice = null;
        assignBracketsOnEntry(posQty > 0 ? 1 : -1);
      }
    }

    fills.push({
      id: fillSeq++,
      barIndex: barIdx,
      timestampUtc: bar.timestampUtc,
      side: intent.side,
      orderType,
      requestedQty: reqQty,
      filledQty: fillQty,
      status,
      rawRefPrice: rawRef,
      fillPrice,
      commission: fees.commission,
      secFee: fees.secFee,
      tafFee: fees.tafFee,
      catFee: fees.catFee,
      totalRegFees: fees.totalRegFees,
      spreadCost,
      slippageCost,
      reason: intent.reason ?? orderType,
    });
    return true;
  };

  // Resolve ORB configuration
  const orbMinutes = Math.max(1, params.orbMinutes ?? 30);
  const orbDirection: EquityOrbDirection = params.orbDirection ?? 'both';
  const orbOffsetBps = Math.max(0, params.orbBreakoutOffsetBps ?? 0);
  const orbOffsetDollars = Math.max(0, params.orbBreakoutOffsetDollars ?? 0);
  const orbEntryMode: EquityOrbEntryMode = params.orbEntryMode ?? 'close_beyond';
  const orbMaxTradesPerDay = Math.max(1, Math.floor(params.orbMaxTradesPerDay ?? 1));
  const orbEntryCutoffMin = Math.max(0, params.orbEntryCutoffMinutesBeforeClose ?? 0);
  const orbStopMode: EquityOrbStopMode = params.orbStopMode ?? 'pct';
  const orbStopValue = params.orbStopValue !== undefined && params.orbStopValue > 0 ? params.orbStopValue : 1.0;
  const orbTargetR = Math.max(0, params.orbTargetRMultiple ?? 0);
  const orbFlattenAtClose = Boolean(params.orbFlattenAtClose);

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const et = getEtParts(bar.timestampUtc);
    const dayInfo = getUsEquityDayInfo(et.dateStr);
    if (dayInfo.isEarlyClose) earlyCloseDates.add(et.dateStr);

    // 1. Apply any corporate actions whose exDate has been reached (even before session filters)
    if (et.dateStr !== prevEtDate) {
      dayTradesForCustom = 0;

      // Overnight short borrow cost accrual per calendar day elapsed
      if (prevEtDate && posQty < 0 && effectiveBorrowAnnualPct > 0 && i > 0) {
        const dPrev = Date.parse(`${prevEtDate}T00:00:00Z`);
        const dCurr = Date.parse(`${et.dateStr}T00:00:00Z`);
        const daysElapsed = Math.max(1, Math.round((dCurr - dPrev) / 86_400_000));
        const borrowCharge =
          Math.abs(posQty) * bars[i - 1].close * (effectiveBorrowAnnualPct / 100) * (daysElapsed / 365);
        cash -= borrowCharge;
        totalBorrowCost += borrowCharge;
        posBorrow += borrowCharge;
      }

      // Process corporate actions strictly once on ex-date
      for (const [exDate, acts] of actionsByDate.entries()) {
        if (exDate > et.dateStr) continue;
        for (const act of acts) {
          if (processedActionIds.has(act.id)) continue;
          processedActionIds.add(act.id);

          const beforeShares = posQty;
          const beforeAvg = posAvgPrice;

          if (
            act.type === 'forward_split' ||
            act.type === 'reverse_split' ||
            act.type === 'unit_split'
          ) {
            const ratio =
              act.oldRate && act.newRate && act.oldRate > 0
                ? act.newRate / act.oldRate
                : act.rate && act.rate > 0
                ? act.rate
                : 1;
            if (Math.abs(ratio - 1) < 1e-9) continue;

            // Always adjust pending orders submitted before the split, even when currently flat
            for (const po of pendingOrders) {
              po.qty = roundQty(po.qty * ratio, cfg.allowFractionalShares, cfg.fractionalDecimals);
              if (po.limitPrice !== undefined) po.limitPrice /= ratio;
              if (po.stopPrice !== undefined) po.stopPrice /= ratio;
              if (po.stopLossPrice !== undefined) po.stopLossPrice /= ratio;
              if (po.takeProfitPrice !== undefined) po.takeProfitPrice /= ratio;
              if (po.stopLossPoints !== undefined) po.stopLossPoints /= ratio;
              if (po.takeProfitPoints !== undefined) po.takeProfitPoints /= ratio;
            }
            if (posQty === 0) continue;

            const exactNewQty = posQty * ratio;
            const newAvg = posAvgPrice / ratio;
            let cashInLieu = 0;

            if (!cfg.allowFractionalShares) {
              const sign = Math.sign(exactNewQty);
              const wholeQty = sign * Math.floor(Math.abs(exactNewQty) + 1e-12);
              const fracRemainder = exactNewQty - wholeQty; // positive for long, negative for short
              if (Math.abs(fracRemainder) > 1e-9) {
                // Cash-in-lieu priced at post-split bar open
                cashInLieu = fracRemainder * bar.open;
                const fracCost = fracRemainder * newAvg;
                closedGrossPnl += cashInLieu - fracCost;
                cash += cashInLieu;
              }
              posQty = wholeQty;
            } else {
              posQty = exactNewQty;
            }
            posAvgPrice = posQty === 0 ? 0 : newAvg;
            // Scale active raw stop/target prices cleanly across the split ratio
            if (activeStopPrice !== null) activeStopPrice /= ratio;
            if (activeTakeProfitPrice !== null) activeTakeProfitPrice /= ratio;

            corporateActionLogs.push({
              exDate: act.exDate,
              type: act.type,
              barIndex: i,
              timestampUtc: bar.timestampUtc,
              sharesBefore: beforeShares,
              sharesAfter: posQty,
              avgPriceBefore: beforeAvg,
              avgPriceAfter: posAvgPrice,
              cashFlow: cashInLieu,
              note:
                cashInLieu !== 0
                  ? `Split ratio ${ratio.toFixed(4)}x; fractional cash-in-lieu ${cashInLieu >= 0 ? '+' : ''}$${cashInLieu.toFixed(2)}`
                  : `Split ratio ${ratio.toFixed(4)}x (cost basis preserved, zero fake P&L)`,
            });
          } else if (act.type === 'cash_dividend' && act.rate && act.rate > 0 && posQty !== 0) {
            // Long receives dividend; short pays dividend-in-lieu!
            const cashFlow = posQty * act.rate;
            cash += cashFlow;
            totalDividendsNet += cashFlow;
            posDividends += cashFlow;

            corporateActionLogs.push({
              exDate: act.exDate,
              type: act.type,
              barIndex: i,
              timestampUtc: bar.timestampUtc,
              sharesBefore: beforeShares,
              sharesAfter: posQty,
              avgPriceBefore: beforeAvg,
              avgPriceAfter: posAvgPrice,
              cashFlow,
              note:
                posQty > 0
                  ? `Cash dividend +$${act.rate.toFixed(4)}/sh × ${posQty}`
                  : `Short dividend-in-lieu -$${act.rate.toFixed(4)}/sh × ${Math.abs(posQty)}`,
            });
          }
        }
      }
      prevEtDate = et.dateStr;
    }

    // 2. Session gating (RTH 09:30-16:00 ET vs ETH 04:00-20:00 ET; daily bars always evaluated)
    if (!isDaily && !isWithinUsEquityWindow(bar.timestampUtc, cfg.session)) {
      skippedOutOfSessionBars++;
      continue;
    }
    sessionBarsEvaluated++;

    // Append backward-adjusted bar strictly up to current bar index (zero look-ahead) for custom/Rule Builder strategies
    const factor = adjFactors[i];
    const adjBar: Bar = {
      ...bar,
      open: bar.open * factor,
      high: bar.high * factor,
      low: bar.low * factor,
      close: bar.close * factor,
    };
    adjHistory.push(adjBar);

    const isBarHalted =
      haltSet.has(bar.timestampUtc) || (cfg.treatZeroVolumeAsHalt && (!Number.isFinite(bar.volume) || bar.volume <= 0));
    if (isBarHalted) haltedBars++;

    // 3. Execute pending orders submitted on previous bar close (open-of-bar fill)
    if (pendingOrders.length > 0) {
      const toRun = pendingOrders;
      pendingOrders = [];
      for (const ord of toRun) {
        if (strategyId === 'orb_breakout' && !ord.isExit && orbTradesToday >= orbMaxTradesPerDay) continue;
        if (ord.orderType === 'limit' && ord.limitPrice !== undefined) {
          const hit = ord.side === 'buy' ? bar.low <= ord.limitPrice : bar.high >= ord.limitPrice;
          if (!hit) continue;
          const refPx =
            ord.side === 'buy' ? Math.min(bar.open, ord.limitPrice) : Math.max(bar.open, ord.limitPrice);
          executeFill(bar, i, ord, refPx, 'limit');
        } else if (ord.orderType === 'stop' && ord.stopPrice !== undefined) {
          const hit = ord.side === 'buy' ? bar.high >= ord.stopPrice : bar.low <= ord.stopPrice;
          if (!hit) continue;
          // Gap-through stop rule: fill at bar.open if bar opens beyond stop!
          const refPx =
            ord.side === 'buy' ? Math.max(bar.open, ord.stopPrice) : Math.min(bar.open, ord.stopPrice);
          const ok = executeFill(bar, i, ord, refPx, 'stop');
          if (ok && strategyId === 'orb_breakout' && !ord.isExit) orbTradesToday++;
        } else {
          const ok = executeFill(bar, i, ord, bar.open, 'market');
          if (ok && strategyId === 'orb_breakout' && !ord.isExit) orbTradesToday++;
        }
      }
    }

    // 4. Risk exits (stop-loss / take-profit) evaluated strictly on RAW prices — stop-first & gap-through-stop!
    const stopPct = params.stopLossPct ?? cfg.stopLossPct;
    const tpPct = params.takeProfitPct ?? cfg.takeProfitPct;
    if (posQty !== 0 && !isBarHalted) {
      const absQty = Math.abs(posQty);
      if (posQty > 0) {
        const pctStop = stopPct > 0 ? posAvgPrice * (1 - stopPct / 100) : -Infinity;
        const pctTp = tpPct > 0 ? posAvgPrice * (1 + tpPct / 100) : Infinity;
        const stopPx = activeStopPrice !== null ? activeStopPrice : pctStop;
        const tpPx = activeTakeProfitPrice !== null ? activeTakeProfitPrice : pctTp;
        const stopHit = Number.isFinite(stopPx) && bar.low <= stopPx;
        const tpHit = Number.isFinite(tpPx) && bar.high >= tpPx;
        if (stopHit) {
          const fillRef = bar.open <= stopPx ? bar.open : stopPx;
          executeFill(
            bar,
            i,
            {
              barIndex: i,
              side: 'sell',
              qty: absQty,
              isExit: true,
              reason: bar.open <= stopPx ? `STOP_GAP_THROUGH ($${stopPx.toFixed(2)})` : `STOP_LOSS ($${stopPx.toFixed(2)})`,
            },
            fillRef,
            'stop'
          );
        } else if (tpHit) {
          const fillRef = bar.open >= tpPx ? bar.open : tpPx;
          executeFill(
            bar,
            i,
            { barIndex: i, side: 'sell', qty: absQty, isExit: true, reason: `TAKE_PROFIT ($${tpPx.toFixed(2)})` },
            fillRef,
            'limit'
          );
        }
      } else {
        const pctStop = stopPct > 0 ? posAvgPrice * (1 + stopPct / 100) : Infinity;
        const pctTp = tpPct > 0 ? posAvgPrice * (1 - tpPct / 100) : -Infinity;
        const stopPx = activeStopPrice !== null ? activeStopPrice : pctStop;
        const tpPx = activeTakeProfitPrice !== null ? activeTakeProfitPrice : pctTp;
        const stopHit = Number.isFinite(stopPx) && bar.high >= stopPx;
        const tpHit = Number.isFinite(tpPx) && bar.low <= tpPx;
        if (stopHit) {
          const fillRef = bar.open >= stopPx ? bar.open : stopPx;
          executeFill(
            bar,
            i,
            {
              barIndex: i,
              side: 'buy',
              qty: absQty,
              isExit: true,
              reason: bar.open >= stopPx ? `STOP_GAP_THROUGH ($${stopPx.toFixed(2)})` : `STOP_LOSS ($${stopPx.toFixed(2)})`,
            },
            fillRef,
            'stop'
          );
        } else if (tpHit) {
          const fillRef = bar.open <= tpPx ? bar.open : tpPx;
          executeFill(
            bar,
            i,
            { barIndex: i, side: 'buy', qty: absQty, isExit: true, reason: `TAKE_PROFIT ($${tpPx.toFixed(2)})` },
            fillRef,
            'limit'
          );
        }
      }
    }

    // 5. EOD flatten respecting NYSE/Nasdaq 13:00 ET early closes!
    const effectiveFlattenMin =
      cfg.flattenBeforeCloseMinutes > 0
        ? cfg.flattenBeforeCloseMinutes
        : strategyId === 'orb_breakout' && orbFlattenAtClose
        ? 5
        : 0;
    if (!isDaily && effectiveFlattenMin > 0 && posQty !== 0 && !isBarHalted) {
      const closeMin = cfg.session === 'ETH' ? dayInfo.extCloseMin : dayInfo.rthCloseMin;
      const flattenMin = closeMin - effectiveFlattenMin;
      if (et.minutesOfDay >= flattenMin) {
        executeFill(
          bar,
          i,
          {
            barIndex: i,
            side: posQty > 0 ? 'sell' : 'buy',
            qty: Math.abs(posQty),
            isExit: true,
            reason: dayInfo.isEarlyClose
              ? `EARLY_CLOSE_FLATTEN (${dayInfo.holidayName ?? '13:00 ET'})`
              : 'EOD_FLATTEN',
          },
          bar.close,
          'market'
        );
      }
    }

    // 6. Strategy signal generation (BACKWARD-ADJUSTED series for indicators, RAW price for sizing/stops!)
    if (strategyId === 'custom_orders') {
      const queued = ordersByBar.get(i);
      if (queued) pendingOrders.push(...queued);
    } else if (i < bars.length - 1) {
      const eqNow = markEquity(bar.close);
      const targetNotional = eqNow * cfg.targetPositionPct;
      const rawTargetQty = bar.close > 0 ? targetNotional / bar.close : 0;

      if (strategyId === 'custom_code' && customFn) {
        const helpers = buildStrategyHelpers(adjHistory, adjHistory.length - 1);
        let intent: StrategySignalIntent | null | void = null;
        try {
          intent = customFn({
            bar: adjBar,
            barIndex: adjHistory.length - 1,
            bars: adjHistory,
            positionQty: posQty,
            avgEntryPrice: posAvgPrice * factor,
            equity: eqNow,
            dayTradeCount: dayTradesForCustom,
            pointValue: 1,
            symbol: opts.symbol,
            params: opts.customStrategyParams ?? {},
            state: customStratState,
            helpers,
          });
        } catch (err) {
          return makeFailedEquityResult(
            opts,
            cfg,
            `Custom equity strategy runtime error at bar ${i}: ${err instanceof Error ? err.message : String(err)}`,
            {
              holdoutEnforced: holdoutSealedEnforced && holdoutExcludedCount > 0,
              holdoutExcludedCount,
              splitTag,
            }
          );
        }

        if (intent && intent.action) {
          const toRawPx = (adjPx?: number) =>
            adjPx !== undefined && Number.isFinite(adjPx) && factor > 0 ? adjPx / factor : undefined;
          const reqQty =
            intent.quantity !== undefined && Number.isFinite(intent.quantity) && intent.quantity > 0
              ? intent.quantity
              : rawTargetQty;
          const orderType: EquityOrderType = intent.orderType ?? 'market';
          const rawLimitStop = toRawPx(intent.limitOrStopPrice);

          if (intent.action === 'flat' && posQty !== 0) {
            pendingOrders.push({
              barIndex: i,
              side: posQty > 0 ? 'sell' : 'buy',
              qty: Math.abs(posQty),
              orderType: 'market',
              isExit: true,
              reason: intent.reason ?? intent.tag ?? 'CUSTOM_FLAT',
            });
          } else if (intent.action === 'partial_exit' && posQty !== 0) {
            const partQty = Math.min(Math.abs(posQty), Math.max(0, reqQty));
            if (partQty > 0) {
              pendingOrders.push({
                barIndex: i,
                side: posQty > 0 ? 'sell' : 'buy',
                qty: partQty,
                orderType: 'market',
                isExit: true,
                reason: intent.reason ?? intent.tag ?? 'CUSTOM_PARTIAL_EXIT',
              });
            }
          } else if (intent.action === 'buy' || intent.action === 'sell') {
            pendingOrders.push({
              barIndex: i,
              side: intent.action,
              qty: reqQty,
              orderType,
              limitPrice: orderType === 'limit' ? rawLimitStop : undefined,
              stopPrice: orderType === 'stop' ? rawLimitStop : undefined,
              stopLossPrice: toRawPx(intent.stopLossPrice),
              takeProfitPrice: toRawPx(intent.takeProfitPrice),
              stopLossPoints: toRawPx(intent.stopLossPoints),
              takeProfitPoints: toRawPx(intent.takeProfitPoints),
              reason: intent.reason ?? intent.tag ?? `CUSTOM_${intent.action.toUpperCase()}`,
            });
          }
        }
      } else if (strategyId === 'buy_and_hold') {
        if (i === 0 && posQty === 0) {
          pendingOrders.push({
            barIndex: i,
            side: 'buy',
            qty: rawTargetQty,
            reason: 'BUY_AND_HOLD_ENTRY',
          });
        }
      } else if (strategyId === 'sma_cross') {
        const fast = params.fastPeriod ?? 10;
        const slow = params.slowPeriod ?? 30;
        const fNow = calcSma(adjCloses, i, fast);
        const sNow = calcSma(adjCloses, i, slow);
        const fPrev = calcSma(adjCloses, i - 1, fast);
        const sPrev = calcSma(adjCloses, i - 1, slow);
        if (fNow !== null && sNow !== null && fPrev !== null && sPrev !== null) {
          if (fPrev <= sPrev && fNow > sNow) {
            if (posQty < 0) {
              pendingOrders.push({ barIndex: i, side: 'buy', qty: Math.abs(posQty), isExit: true, reason: 'SMA_COVER' });
            }
            if (posQty <= 0) {
              pendingOrders.push({ barIndex: i, side: 'buy', qty: rawTargetQty, reason: `SMA_LONG_${fast}/${slow}` });
            }
          } else if (fPrev >= sPrev && fNow < sNow) {
            if (posQty > 0) {
              pendingOrders.push({ barIndex: i, side: 'sell', qty: posQty, isExit: true, reason: 'SMA_EXIT_LONG' });
            }
            if (cfg.allowShort && posQty >= 0) {
              pendingOrders.push({ barIndex: i, side: 'sell', qty: rawTargetQty, reason: `SMA_SHORT_${fast}/${slow}` });
            }
          }
        }
      } else if (strategyId === 'rsi_mean_rev') {
        const period = params.rsiPeriod ?? 14;
        const os = params.rsiOversold ?? 30;
        const ob = params.rsiOverbought ?? 70;
        const rsi = calcRsi(adjCloses, i, period);
        if (rsi !== null) {
          if (rsi <= os && posQty === 0) {
            pendingOrders.push({ barIndex: i, side: 'buy', qty: rawTargetQty, reason: `RSI_OS_${rsi.toFixed(1)}` });
          } else if (rsi >= ob && posQty > 0) {
            pendingOrders.push({ barIndex: i, side: 'sell', qty: posQty, isExit: true, reason: `RSI_OB_${rsi.toFixed(1)}` });
          }
        }
      } else if (strategyId === 'orb_breakout' && !isDaily) {
        const orbEnd = dayInfo.rthOpenMin + orbMinutes;
        if (et.dateStr !== orbDate) {
          orbDate = et.dateStr;
          orbHigh = null;
          orbLow = null;
          orbTradesToday = 0;
          orbPendingTouchOrderSubmitted = false;
        }
        const closeMin = cfg.session === 'ETH' ? dayInfo.extCloseMin : dayInfo.rthCloseMin;
        const entryAllowedNow =
          orbEntryCutoffMin <= 0 || et.minutesOfDay < closeMin - orbEntryCutoffMin;

        if (et.minutesOfDay >= dayInfo.rthOpenMin && et.minutesOfDay < orbEnd) {
          orbHigh = orbHigh === null ? bar.high : Math.max(orbHigh, bar.high);
          orbLow = orbLow === null ? bar.low : Math.min(orbLow, bar.low);
        } else if (
          entryAllowedNow &&
          orbTradesToday < orbMaxTradesPerDay &&
          orbHigh !== null &&
          orbLow !== null &&
          posQty === 0
        ) {
          const orbRange = Math.max(0.01, orbHigh - orbLow);
          const bufferLong = orbOffsetDollars + orbHigh * (orbOffsetBps / 10_000);
          const bufferShort = orbOffsetDollars + orbLow * (orbOffsetBps / 10_000);
          const triggerHigh = orbHigh + bufferLong;
          const triggerLow = orbLow - bufferShort;
          const allowLong = orbDirection === 'both' || orbDirection === 'long_only';
          const allowShortDir = cfg.allowShort && (orbDirection === 'both' || orbDirection === 'short_only');

          const computeOrbBrackets = (side: EquityOrderSide, estEntry: number) => {
            let stopLossPrice: number | undefined;
            let stopLossPoints: number | undefined;
            let takeProfitPoints: number | undefined;
            if (orbStopMode === 'opposite_range') {
              stopLossPrice = side === 'buy' ? orbLow! : orbHigh!;
              const dist = Math.max(0.01, Math.abs(estEntry - stopLossPrice));
              if (orbTargetR > 0) takeProfitPoints = dist * orbTargetR;
            } else if (orbStopMode === 'range_mult') {
              stopLossPoints = Math.max(0.01, orbRange * orbStopValue);
              if (orbTargetR > 0) takeProfitPoints = stopLossPoints * orbTargetR;
            } else if (stopPct > 0) {
              stopLossPoints = Math.max(0.01, estEntry * (stopPct / 100));
              if (orbTargetR > 0) takeProfitPoints = stopLossPoints * orbTargetR;
            }
            return { stopLossPrice, stopLossPoints, takeProfitPoints };
          };

          if (orbEntryMode === 'touch_stop') {
            if (!orbPendingTouchOrderSubmitted) {
              orbPendingTouchOrderSubmitted = true;
              if (allowLong) {
                const br = computeOrbBrackets('buy', triggerHigh);
                pendingOrders.push({
                  barIndex: i,
                  side: 'buy',
                  qty: rawTargetQty,
                  orderType: 'stop',
                  stopPrice: triggerHigh,
                  ...br,
                  reason: `ORB_TOUCH_LONG_${orbMinutes}m`,
                });
              }
              if (allowShortDir) {
                const br = computeOrbBrackets('sell', triggerLow);
                pendingOrders.push({
                  barIndex: i,
                  side: 'sell',
                  qty: rawTargetQty,
                  orderType: 'stop',
                  stopPrice: triggerLow,
                  ...br,
                  reason: `ORB_TOUCH_SHORT_${orbMinutes}m`,
                });
              }
            }
          } else {
            if (allowLong && bar.close > triggerHigh) {
              const br = computeOrbBrackets('buy', bar.close);
              pendingOrders.push({
                barIndex: i,
                side: 'buy',
                qty: rawTargetQty,
                ...br,
                reason: `ORB_BREAKOUT_LONG_${orbMinutes}m`,
              });
            } else if (allowShortDir && bar.close < triggerLow) {
              const br = computeOrbBrackets('sell', bar.close);
              pendingOrders.push({
                barIndex: i,
                side: 'sell',
                qty: rawTargetQty,
                ...br,
                reason: `ORB_BREAKOUT_SHORT_${orbMinutes}m`,
              });
            }
          }
        }
      }
    }

    // 7. Mark-to-market equity & Rule 4210 margin snapshot
    const equity = markEquity(bar.close);
    const grossNotional = Math.abs(posQty) * bar.close;
    const shortNotional = posQty < 0 ? grossNotional : 0;
    const m = computeRule4210Margin(equity, grossNotional, shortNotional, cfg);

    if (equity < minEquityObserved) minEquityObserved = equity;
    if (equity > peakEquity) peakEquity = equity;
    if (peakEquity > 0) {
      const dd = ((peakEquity - equity) / peakEquity) * 100;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    }
    if (m.utilizationPct > peakMarginUtilizationPct) peakMarginUtilizationPct = m.utilizationPct;
    if (m.marginExcess < 0) marginCallCount++;

    equityCurve.push({
      timeSec: bar.timeSec,
      timestampUtc: bar.timestampUtc,
      equity,
      rawClose: bar.close,
      marginExcess: m.marginExcess,
    });
    marginSnapshots.push({
      timestampUtc: bar.timestampUtc,
      equity,
      grossNotional,
      overnightBuyingPower: m.overnightBuyingPower,
      intradayBuyingPower: m.intradayBuyingPower,
      marginRequired: m.marginRequired,
      marginExcess: m.marginExcess,
      utilizationPct: m.utilizationPct,
    });
  }

  // Final reconciliation check
  const lastClose = bars.length > 0 ? bars[bars.length - 1].close : 0;
  const finalEquity = markEquity(lastClose);
  const openUnrealizedPnl =
    posQty > 0
      ? (lastClose - posAvgPrice) * posQty
      : posQty < 0
      ? (posAvgPrice - lastClose) * Math.abs(posQty)
      : 0;
  const totalRegFees = totalSecFees + totalTafFees + totalCatFees;
  const expectedFinalEquity =
    cfg.startingCapital +
    closedGrossPnl +
    openUnrealizedPnl +
    totalDividendsNet -
    totalCommissions -
    totalRegFees -
    totalBorrowCost;
  const diffDollars = finalEquity - expectedFinalEquity;

  return {
    status: 'completed',
    holdoutEnforced: holdoutSealedEnforced && holdoutExcludedCount > 0,
    holdoutExcludedCount,
    splitTag,
    symbol: opts.symbol,
    timeframe: opts.timeframe,
    strategyId,
    config: cfg,
    barCount: bars.length,
    sessionBarsEvaluated,
    skippedOutOfSessionBars,
    haltedBars,
    earlyCloseDaysSeen: earlyCloseDates.size,
    pdtRuleApplied: false,
    intradayRoundTrips,
    minEquityObserved,
    peakMarginUtilizationPct,
    marginCallCount,
    rejectedForMargin,
    rejectedForPriceFilter,
    rejectedForShortable,
    partialFillCount,
    noFillCount,
    startingCapital: cfg.startingCapital,
    finalEquity,
    netPnl: finalEquity - cfg.startingCapital,
    netReturnPct: cfg.startingCapital > 0 ? ((finalEquity - cfg.startingCapital) / cfg.startingCapital) * 100 : 0,
    maxDrawdownPct,
    totalCommissions,
    totalSecFees,
    totalTafFees,
    totalCatFees,
    totalRegFees,
    totalDividendsNet,
    totalBorrowCost,
    totalSpreadCost,
    totalSlippageCost,
    openPositionQty: posQty,
    openPositionAvgPrice: posAvgPrice,
    openUnrealizedPnl,
    equityCurve,
    fills,
    trades,
    corporateActionLogs,
    marginSnapshots,
    signalLogs,
    reconciliation: {
      startingCapital: cfg.startingCapital,
      closedGrossPnl,
      openUnrealizedPnl,
      totalDividendsAndCil: totalDividendsNet,
      totalCommissions,
      totalRegFees,
      totalBorrowCost,
      expectedFinalEquity,
      actualFinalEquity: finalEquity,
      diffDollars,
      reconciled: Math.abs(diffDollars) < 0.01,
    },
    modelingLimitations: EQUITY_HISTORICAL_LIMITATIONS,
  };
}
