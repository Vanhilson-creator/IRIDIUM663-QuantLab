import type { AlpacaFeed, Bar, CorporateActionEvent, EquityAssetFlags, Instrument, Timeframe } from '../types/quant';
import type { HoldoutLockState } from './analytics/holdoutLock';
import {
  runEquityBacktest,
  type EquityBacktestResult,
  type EquityExecutionConfig,
  type EquityStrategyId,
  type EquityStrategyParams,
  type EquityTradeRecord,
} from './equityBacktestEngine';
import type { CompiledStrategyFn } from './strategies';

export interface EquityWatchlist {
  id: string;
  name: string;
  symbols: string[];
  createdAtUtc: string;
  notes?: string;
}

export interface EquityPortfolioPositionInput {
  symbol: string;
  shares: number; // signed: >0 long, <0 short
  lastPrice: number;
  isEtf?: boolean;
}

export interface EquityPortfolioRiskSummary {
  accountEquity: number;
  grossExposure: number;
  netExposure: number;
  longExposure: number;
  shortExposure: number;
  grossLeverage: number;
  overnightBuyingPower: number;
  intradayBuyingPower: number;
  overnightRemaining: number;
  intradayRemaining: number;
  pdtRuleApplied: false;
  maxPositionSymbol: string | null;
  maxPositionPctOfEquity: number;
  concentrationLimitPct: number;
  concentrationBreaches: string[];
  positions: Array<{
    symbol: string;
    shares: number;
    lastPrice: number;
    notional: number;
    weightPctOfEquity: number;
    isEtf: boolean;
  }>;
  survivorshipWarning: string;
}

export const SURVIVORSHIP_BIAS_WARNING =
  'SURVIVORSHIP BIAS WARNING: Symbols in this watchlist or portfolio are selected from today\'s active US equity/ETF universe without point-in-time constituent history. Delisted, acquired, bankrupt, or ticker-changed securities are excluded, which typically overstates historical backtest returns and understates drawdowns.';

export function computeEquityPortfolioRisk(params: {
  accountEquity: number;
  positions: EquityPortfolioPositionInput[];
  instruments?: Instrument[];
  overnightLeverage?: number;
  intradayLeverage?: number;
  concentrationLimitPct?: number;
}): EquityPortfolioRiskSummary {
  const equity = Math.max(0, params.accountEquity);
  const onLev = params.overnightLeverage ?? 2.0;
  const idLev = params.intradayLeverage ?? 4.0;
  const concLimit = params.concentrationLimitPct ?? 25.0;
  const instBySym = new Map((params.instruments ?? []).map((i) => [i.symbol.toUpperCase(), i]));

  let longExposure = 0;
  let shortExposure = 0;
  let maxPositionSymbol: string | null = null;
  let maxPositionPctOfEquity = 0;
  const concentrationBreaches: string[] = [];

  const rows = params.positions
    .filter((p) => p.symbol.trim() && Number.isFinite(p.shares) && Number.isFinite(p.lastPrice) && p.shares !== 0 && p.lastPrice > 0)
    .map((p) => {
      const sym = p.symbol.trim().toUpperCase();
      const notional = p.shares * p.lastPrice;
      const absNotional = Math.abs(notional);
      if (notional >= 0) longExposure += absNotional;
      else shortExposure += absNotional;
      const weightPct = equity > 0 ? (absNotional / equity) * 100 : 0;
      if (weightPct > maxPositionPctOfEquity) {
        maxPositionPctOfEquity = weightPct;
        maxPositionSymbol = sym;
      }
      if (weightPct > concLimit) {
        concentrationBreaches.push(`${sym} (${weightPct.toFixed(1)}% > ${concLimit.toFixed(1)}% cap)`);
      }
      const inst = instBySym.get(sym);
      return {
        symbol: sym,
        shares: p.shares,
        lastPrice: p.lastPrice,
        notional,
        weightPctOfEquity: weightPct,
        isEtf: Boolean(p.isEtf ?? inst?.isEtf ?? inst?.assetClass === 'etf'),
      };
    });

  const grossExposure = longExposure + shortExposure;
  const netExposure = longExposure - shortExposure;
  const grossLeverage = equity > 0 ? grossExposure / equity : 0;
  const isMarginEligible = equity >= 2000;
  const overnightBP = isMarginEligible ? equity * onLev : equity;
  const intradayBP = isMarginEligible ? equity * idLev : equity;

  return {
    accountEquity: equity,
    grossExposure,
    netExposure,
    longExposure,
    shortExposure,
    grossLeverage,
    overnightBuyingPower: overnightBP,
    intradayBuyingPower: intradayBP,
    overnightRemaining: overnightBP - grossExposure,
    intradayRemaining: intradayBP - grossExposure,
    pdtRuleApplied: false,
    maxPositionSymbol,
    maxPositionPctOfEquity,
    concentrationLimitPct: concLimit,
    concentrationBreaches,
    positions: rows.sort((a, b) => Math.abs(b.notional) - Math.abs(a.notional)),
    survivorshipWarning: SURVIVORSHIP_BIAS_WARNING,
  };
}

// ---------- Read-Only Alpaca Fill Activities & Expected Backtest Reconciliation ----------

export interface AlpacaFillActivity {
  activityId: string;
  orderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  qty: number;
  price: number;
  transactionTimeUtc: string;
  type: 'fill' | 'partial_fill';
  cumQty?: number;
  leavesQty?: number;
}

export interface ExpectedEquityFill {
  id: string;
  symbol: string;
  side: 'buy' | 'sell';
  qty: number;
  price: number;
  timestampUtc: string;
  label?: string;
}

export interface FillComparisonRow {
  matchId: string;
  symbol: string;
  side: 'buy' | 'sell';
  status: 'matched' | 'partial_drift' | 'unmatched_actual' | 'unmatched_expected';
  actual?: AlpacaFillActivity;
  expected?: ExpectedEquityFill;
  slippageCentsPerShare: number | null; // positive = worse than expected
  slippageBps: number | null; // positive = worse than expected
  slippageDollars: number | null; // positive = adverse cost vs expected
  qtyDrift: number | null; // actual.qty - expected.qty
  timeDiffSec: number | null;
}

export interface FillComparisonSummary {
  rows: FillComparisonRow[];
  matchedCount: number;
  partialDriftCount: number;
  unmatchedActualCount: number;
  unmatchedExpectedCount: number;
  totalAdverseSlippageDollars: number;
  avgSlippageBps: number | null;
}

/**
 * Parses Alpaca GET /v2/account/activities?activity_types=FILL array strictly read-only.
 * Skips non-FILL rows and invalid records cleanly.
 */
export function parseAlpacaFillActivities(payload: unknown): AlpacaFillActivity[] {
  if (!Array.isArray(payload)) return [];
  const out: AlpacaFillActivity[] = [];
  for (const item of payload) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const actType = String(rec.activity_type ?? 'FILL').toUpperCase();
    if (actType !== 'FILL') continue;
    const symbol = String(rec.symbol ?? '').trim().toUpperCase();
    const rawSide = String(rec.side ?? '').toLowerCase();
    const side: 'buy' | 'sell' | null =
      rawSide === 'buy' ? 'buy' : rawSide === 'sell' || rawSide === 'sell_short' ? 'sell' : null;
    const qty = Number(rec.qty);
    const price = Number(rec.price);
    const txTime = String(rec.transaction_time ?? '');
    const ms = Date.parse(txTime);
    if (!symbol || !side || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0 || !Number.isFinite(ms)) {
      continue;
    }
    const leavesQty = rec.leaves_qty !== undefined ? Number(rec.leaves_qty) : undefined;
    const cumQty = rec.cum_qty !== undefined ? Number(rec.cum_qty) : undefined;
    const fillKind = String(rec.type ?? '').toLowerCase();
    const isPartial = fillKind === 'partial_fill' || (Number.isFinite(leavesQty) && (leavesQty ?? 0) > 0);
    out.push({
      activityId: String(rec.id ?? `${symbol}-${ms}-${qty}`),
      orderId: String(rec.order_id ?? ''),
      symbol,
      side,
      qty,
      price,
      transactionTimeUtc: new Date(ms).toISOString(),
      type: isPartial ? 'partial_fill' : 'fill',
      cumQty: Number.isFinite(cumQty) ? cumQty : undefined,
      leavesQty: Number.isFinite(leavesQty) ? leavesQty : undefined,
    });
  }
  out.sort((a, b) => Date.parse(a.transactionTimeUtc) - Date.parse(b.transactionTimeUtc));
  return out;
}

export function equityTradesToExpectedFills(symbol: string, trades: EquityTradeRecord[]): ExpectedEquityFill[] {
  const out: ExpectedEquityFill[] = [];
  for (const t of trades) {
    out.push({
      id: `T${t.id}-IN`,
      symbol: symbol.toUpperCase(),
      side: t.direction === 'long' ? 'buy' : 'sell',
      qty: t.qty,
      price: t.entryPrice,
      timestampUtc: t.entryTimeUtc,
      label: `Trade #${t.id} Entry`,
    });
    out.push({
      id: `T${t.id}-OUT`,
      symbol: symbol.toUpperCase(),
      side: t.direction === 'long' ? 'sell' : 'buy',
      qty: t.qty,
      price: t.exitPrice,
      timestampUtc: t.exitTimeUtc,
      label: `Trade #${t.id} Exit`,
    });
  }
  return out.sort((a, b) => Date.parse(a.timestampUtc) - Date.parse(b.timestampUtc));
}

/**
 * Matches actual read-only Alpaca FILL executions against expected backtest/paper fills
 * by symbol, side, and closest timestamp within maxMatchWindowSec (default 1 hour).
 * Sign convention: positive slippage = ADVERSE cost (paid more on buy, received less on sell).
 */
export function matchFillsToExpectedTrades(
  actualFills: AlpacaFillActivity[],
  expectedFills: ExpectedEquityFill[],
  maxMatchWindowSec = 3600
): FillComparisonSummary {
  const usedExpected = new Set<number>();
  const rows: FillComparisonRow[] = [];
  let matchedCount = 0;
  let partialDriftCount = 0;
  let unmatchedActualCount = 0;
  let totalAdverseSlippageDollars = 0;
  const bpsList: number[] = [];

  for (let i = 0; i < actualFills.length; i++) {
    const act = actualFills[i];
    const actMs = Date.parse(act.transactionTimeUtc);
    let bestIdx = -1;
    let bestDiffSec = Infinity;

    for (let j = 0; j < expectedFills.length; j++) {
      if (usedExpected.has(j)) continue;
      const exp = expectedFills[j];
      if (exp.symbol.toUpperCase() !== act.symbol.toUpperCase()) continue;
      if (exp.side !== act.side) continue;
      const diffSec = Math.abs(actMs - Date.parse(exp.timestampUtc)) / 1000;
      if (diffSec <= maxMatchWindowSec && diffSec < bestDiffSec) {
        bestDiffSec = diffSec;
        bestIdx = j;
      }
    }

    if (bestIdx === -1) {
      unmatchedActualCount++;
      rows.push({
        matchId: `ACT-${act.activityId}`,
        symbol: act.symbol,
        side: act.side,
        status: 'unmatched_actual',
        actual: act,
        slippageCentsPerShare: null,
        slippageBps: null,
        slippageDollars: null,
        qtyDrift: null,
        timeDiffSec: null,
      });
      continue;
    }

    usedExpected.add(bestIdx);
    const exp = expectedFills[bestIdx];
    const dirSign = act.side === 'buy' ? 1 : -1;
    const rawDiff = (act.price - exp.price) * dirSign; // positive = worse
    const slippageCentsPerShare = rawDiff * 100;
    const slippageBps = exp.price > 0 ? (rawDiff / exp.price) * 10_000 : 0;
    const slippageDollars = rawDiff * act.qty;
    const qtyDrift = act.qty - exp.qty;
    const isDrift = Math.abs(qtyDrift) > 1e-6 || act.type === 'partial_fill';

    if (isDrift) partialDriftCount++;
    else matchedCount++;

    totalAdverseSlippageDollars += slippageDollars;
    bpsList.push(slippageBps);

    rows.push({
      matchId: `M-${act.activityId}-${exp.id}`,
      symbol: act.symbol,
      side: act.side,
      status: isDrift ? 'partial_drift' : 'matched',
      actual: act,
      expected: exp,
      slippageCentsPerShare,
      slippageBps,
      slippageDollars,
      qtyDrift,
      timeDiffSec: Math.round(bestDiffSec),
    });
  }

  let unmatchedExpectedCount = 0;
  for (let j = 0; j < expectedFills.length; j++) {
    if (usedExpected.has(j)) continue;
    const exp = expectedFills[j];
    unmatchedExpectedCount++;
    rows.push({
      matchId: `EXP-${exp.id}`,
      symbol: exp.symbol,
      side: exp.side,
      status: 'unmatched_expected',
      expected: exp,
      slippageCentsPerShare: null,
      slippageBps: null,
      slippageDollars: null,
      qtyDrift: null,
      timeDiffSec: null,
    });
  }

  const avgSlippageBps =
    bpsList.length > 0 ? bpsList.reduce((s, v) => s + v, 0) / bpsList.length : null;

  return {
    rows,
    matchedCount,
    partialDriftCount,
    unmatchedActualCount,
    unmatchedExpectedCount,
    totalAdverseSlippageDollars,
    avgSlippageBps,
  };
}

// ---------- Live Feed Stream Endpoint Helper (strictly allowlisted, no silent fallback) ----------

export function buildAlpacaStreamUrl(feed: AlpacaFeed): string {
  if (feed === 'sip') return 'wss://stream.data.alpaca.markets/v2/sip';
  if (feed === 'delayed_sip') return 'wss://stream.data.alpaca.markets/v2/delayed_sip';
  return 'wss://stream.data.alpaca.markets/v2/iex';
}

export function getAlpacaFeedBadge(feed: AlpacaFeed): string {
  if (feed === 'sip') return 'LIVE · SIP';
  if (feed === 'delayed_sip') return 'DELAYED SIP';
  return 'LIVE · IEX';
}

// ---------- Multi-Symbol Equity Portfolio Backtest (Strict Per-Symbol Sealed Holdout Enforcement) ----------

export interface EquityPortfolioLegInput {
  datasetId: string;
  symbol: string;
  timeframe: Timeframe;
  bars: Bar[];
  weight?: number; // optional relative weight; equal weight if omitted
  corporateActions?: CorporateActionEvent[];
  assetFlags?: EquityAssetFlags | null;
  instrument?: Partial<Instrument> | null;
  holdoutLock?: HoldoutLockState | null;
}

export interface EquityPortfolioLegResult {
  datasetId: string;
  symbol: string;
  weight: number;
  allocatedCapital: number;
  holdoutEnforced: boolean;
  holdoutExcludedCount: number;
  result: EquityBacktestResult;
}

export interface EquityPortfolioBacktestResult {
  status: 'completed' | 'failed';
  errorMessage?: string;
  blockedByHoldout?: boolean;
  holdoutEnforced: boolean;
  holdoutExcludedCount: number;
  splitTag: 'FULL' | 'IS';
  strategyId: string;
  startingCapital: number;
  finalEquity: number;
  netPnl: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  pdtRuleApplied: false;
  legs: EquityPortfolioLegResult[];
  equityCurve: Array<{ timeSec: number; timestampUtc: string; equity: number }>;
  holdoutSummaryBySymbol: Array<{
    symbol: string;
    datasetId: string;
    sealed: boolean;
    excludedBars: number;
    blocked: boolean;
  }>;
  survivorshipWarning: string;
}

export function runEquityPortfolioBacktest(params: {
  legs: EquityPortfolioLegInput[];
  startingCapital: number;
  strategyId?: EquityStrategyId | 'custom_code';
  strategyParams?: EquityStrategyParams;
  strategyCode?: string;
  compiledFn?: CompiledStrategyFn;
  customStrategyParams?: Record<string, number | boolean | string>;
  executionConfig?: Partial<EquityExecutionConfig>;
  startDateUtc?: string;
  endDateUtc?: string;
  allowHoldoutEvaluation?: boolean;
}): EquityPortfolioBacktestResult {
  const startingCapital = Math.max(100, params.startingCapital);
  const strategyId = params.strategyId ?? 'sma_cross';

  if (params.legs.length === 0) {
    return {
      status: 'failed',
      errorMessage: 'Portfolio backtest requires at least one equity symbol dataset.',
      holdoutEnforced: false,
      holdoutExcludedCount: 0,
      splitTag: 'FULL',
      strategyId,
      startingCapital,
      finalEquity: startingCapital,
      netPnl: 0,
      netReturnPct: 0,
      maxDrawdownPct: 0,
      pdtRuleApplied: false,
      legs: [],
      equityCurve: [],
      holdoutSummaryBySymbol: [],
      survivorshipWarning: SURVIVORSHIP_BIAS_WARNING,
    };
  }

  const rawWeights = params.legs.map((l) =>
    l.weight !== undefined && Number.isFinite(l.weight) && l.weight > 0 ? l.weight : 1
  );
  const totalWeight = rawWeights.reduce((s, w) => s + w, 0) || 1;

  const legResults: EquityPortfolioLegResult[] = [];
  const holdoutSummaryBySymbol: EquityPortfolioBacktestResult['holdoutSummaryBySymbol'] = [];
  let totalExcluded = 0;
  let anyEnforced = false;

  for (let i = 0; i < params.legs.length; i++) {
    const leg = params.legs[i];
    const weight = rawWeights[i] / totalWeight;
    const allocatedCapital = startingCapital * weight;

    const res = runEquityBacktest({
      symbol: leg.symbol,
      timeframe: leg.timeframe,
      bars: leg.bars,
      corporateActions: leg.corporateActions,
      assetFlags: leg.assetFlags,
      instrument: leg.instrument,
      strategyId,
      strategyParams: params.strategyParams,
      strategyCode: params.strategyCode,
      compiledFn: params.compiledFn,
      customStrategyParams: params.customStrategyParams,
      config: {
        ...params.executionConfig,
        startingCapital: allocatedCapital,
      },
      startDateUtc: params.startDateUtc,
      endDateUtc: params.endDateUtc,
      holdoutLock: leg.holdoutLock,
      allowHoldoutEvaluation: params.allowHoldoutEvaluation,
    });

    if (res.holdoutEnforced) anyEnforced = true;
    totalExcluded += res.holdoutExcludedCount;
    holdoutSummaryBySymbol.push({
      symbol: leg.symbol,
      datasetId: leg.datasetId,
      sealed: Boolean(leg.holdoutLock?.sealed && !params.allowHoldoutEvaluation),
      excludedBars: res.holdoutExcludedCount,
      blocked: Boolean(res.blockedByHoldout),
    });

    if (res.status === 'failed') {
      return {
        status: 'failed',
        errorMessage: `Portfolio halted on ${leg.symbol}: ${res.errorMessage ?? 'execution failed'}`,
        blockedByHoldout: res.blockedByHoldout,
        holdoutEnforced: anyEnforced,
        holdoutExcludedCount: totalExcluded,
        splitTag: anyEnforced ? 'IS' : 'FULL',
        strategyId,
        startingCapital,
        finalEquity: startingCapital,
        netPnl: 0,
        netReturnPct: 0,
        maxDrawdownPct: 0,
        pdtRuleApplied: false,
        legs: legResults,
        equityCurve: [],
        holdoutSummaryBySymbol,
        survivorshipWarning: SURVIVORSHIP_BIAS_WARNING,
      };
    }

    legResults.push({
      datasetId: leg.datasetId,
      symbol: leg.symbol,
      weight,
      allocatedCapital,
      holdoutEnforced: res.holdoutEnforced,
      holdoutExcludedCount: res.holdoutExcludedCount,
      result: res,
    });
  }

  // Align combined portfolio equity curve across the union of all non-holdout timestamps
  const tsSet = new Set<string>();
  const legMaps = legResults.map((lr) => {
    const m = new Map<string, { timeSec: number; equity: number }>();
    for (const pt of lr.result.equityCurve) {
      tsSet.add(pt.timestampUtc);
      m.set(pt.timestampUtc, { timeSec: pt.timeSec, equity: pt.equity });
    }
    return m;
  });

  const sortedTs = Array.from(tsSet).sort((a, b) => Date.parse(a) - Date.parse(b));
  const lastLegEq = legResults.map((lr) => lr.allocatedCapital);
  let peakEq = startingCapital;
  let maxDrawdownPct = 0;
  const equityCurve: Array<{ timeSec: number; timestampUtc: string; equity: number }> = [];

  for (const ts of sortedTs) {
    let sumEq = 0;
    for (let i = 0; i < legResults.length; i++) {
      const pt = legMaps[i].get(ts);
      if (pt) lastLegEq[i] = pt.equity;
      sumEq += lastLegEq[i];
    }
    if (sumEq > peakEq) peakEq = sumEq;
    if (peakEq > 0) {
      const dd = ((peakEq - sumEq) / peakEq) * 100;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    }
    equityCurve.push({
      timeSec: Math.floor(Date.parse(ts) / 1000),
      timestampUtc: ts,
      equity: sumEq,
    });
  }

  const finalEquity = legResults.reduce((s, lr) => s + lr.result.finalEquity, 0);
  const netPnl = finalEquity - startingCapital;
  const netReturnPct = startingCapital > 0 ? (netPnl / startingCapital) * 100 : 0;

  return {
    status: 'completed',
    holdoutEnforced: anyEnforced && totalExcluded > 0,
    holdoutExcludedCount: totalExcluded,
    splitTag: anyEnforced && totalExcluded > 0 ? 'IS' : 'FULL',
    strategyId,
    startingCapital,
    finalEquity,
    netPnl,
    netReturnPct,
    maxDrawdownPct,
    pdtRuleApplied: false,
    legs: legResults,
    equityCurve,
    holdoutSummaryBySymbol,
    survivorshipWarning: SURVIVORSHIP_BIAS_WARNING,
  };
}
