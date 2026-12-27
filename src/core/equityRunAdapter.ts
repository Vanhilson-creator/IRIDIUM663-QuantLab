import type {
  BacktestConfig,
  BacktestRunArtifacts,
  BacktestRunSummary,
  DatasetManifest,
  EquitySnapshot,
  Fill,
  Instrument,
  OrderEvent,
  PerformanceMetrics,
  ReconciliationReport,
  RunHealthReport,
  Trade,
} from '../types/quant';
import { computeDailyReturnStats, toDailyReturnStatsSummary } from './analytics/dailyReturns';
import type { EquityBacktestResult } from './equityBacktestEngine';
import type { EquityPortfolioBacktestResult } from './equityPortfolioAndJournal';
import { makeId } from './math';
import { getEtParts } from './usEquityCalendar';

const EQUITY_ENGINE_VERSION = 'IRIDIUM663-EQ-2.0';

function toCents(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 100);
}

function fromCents(c: number): number {
  return Number((c / 100).toFixed(2));
}

function computeMaxConsecutive(trades: Trade[], win: boolean): number {
  let max = 0;
  let cur = 0;
  for (const t of trades) {
    const match = win ? t.netPnl > 0 : t.netPnl < 0;
    if (match) {
      cur++;
      if (cur > max) max = cur;
    } else {
      cur = 0;
    }
  }
  return max;
}

function buildEquityHealthReport(params: {
  result: EquityBacktestResult;
  reconciliation: ReconciliationReport;
  dataset: DatasetManifest;
}): RunHealthReport {
  const { result, reconciliation, dataset } = params;
  const items: RunHealthReport['items'] = [
    {
      id: 'eq_recon_equity',
      category: 'reconciliation',
      label: 'Full-Equity Reconciliation',
      status: reconciliation.passed ? 'passed' : 'failed',
      summary: reconciliation.passed
        ? `Reconciled (${reconciliation.diffCents}¢ diff; Start + Closed + Open + Div/Fees/Borrow = Final)`
        : `Discrepancy of ${reconciliation.diffCents}¢ between ledger and mark-to-market equity`,
    },
    {
      id: 'eq_costs_once',
      category: 'reconciliation',
      label: 'Costs Charged Once',
      status: reconciliation.costsChargedOnce ? 'passed' : 'failed',
      summary: reconciliation.costsChargedOnce
        ? `Fill fees $${reconciliation.fillFeeSum.toFixed(2)} match accounted fees $${reconciliation.accountedFeeSum.toFixed(2)}`
        : `Fill fees $${reconciliation.fillFeeSum.toFixed(2)} vs accounted $${reconciliation.accountedFeeSum.toFixed(2)}`,
    },
    {
      id: 'eq_holdout',
      category: 'holdout',
      label: 'Sealed Holdout Lock',
      status: result.blockedByHoldout
        ? 'failed'
        : result.holdoutEnforced
        ? 'passed'
        : 'not_checked',
      summary: result.blockedByHoldout
        ? 'Blocked — requested window lies inside sealed holdout'
        : result.holdoutEnforced
        ? `Enforced — excluded ${result.holdoutExcludedCount} reserved tail bar(s)`
        : 'Holdout unsealed or not enabled for this run',
    },
    {
      id: 'eq_provenance',
      category: 'provenance',
      label: 'Alpaca Feed & Adjustment',
      status: dataset.alpacaFeed ? 'passed' : 'warn',
      summary: `Feed: ${(dataset.alpacaFeed || 'unknown').toUpperCase()} · Adj: ${dataset.alpacaAdjustment || 'raw'} · Session: ${dataset.equitySession || result.config.session}`,
    },
    {
      id: 'eq_pdt_regime',
      category: 'data_gate',
      label: 'Rule 4210 Intraday Margin',
      status: 'passed',
      summary: `Mode: ${result.config.accountMode} · No $25k PDT rule applied · ${result.intradayRoundTrips} intraday round-trip(s)`,
    },
    {
      id: 'eq_halts',
      category: 'data_gate',
      label: 'Halts & Liquidity Constraints',
      status: result.haltedBars > 0 || result.noFillCount > 0 || result.partialFillCount > 0 ? 'warn' : 'passed',
      summary: `${result.haltedBars} halted/0-vol bar(s) · ${result.partialFillCount} partial · ${result.noFillCount} no-fill`,
    },
  ];

  const counts = {
    passed: items.filter((i) => i.status === 'passed').length,
    warn: items.filter((i) => i.status === 'warn').length,
    failed: items.filter((i) => i.status === 'failed').length,
    notChecked: items.filter((i) => i.status === 'not_checked').length,
  };
  const overall =
    counts.failed > 0 ? 'failed' : counts.warn > 0 ? 'warn' : counts.passed > 0 ? 'passed' : 'not_checked';

  return {
    overall,
    counts,
    blocked: Boolean(result.blockedByHoldout || result.status === 'failed'),
    generatedAtUtc: new Date().toISOString(),
    items,
  };
}

export interface EquityResultToStandardRunOptions {
  runId?: string;
  label?: string;
  result: EquityBacktestResult;
  dataset: DatasetManifest;
  instrument: Instrument;
  strategyId: string;
  strategyName: string;
  strategyVersionId: string;
  strategyVersion: string;
  strategyCodeHash: string;
  strategyParams?: Record<string, number | boolean | string>;
  startDateUtc?: string;
  endDateUtc?: string;
  randomSeed?: number;
}

/**
 * Converts a single-symbol EquityBacktestResult into the canonical BacktestRunSummary + BacktestRunArtifacts
 * schema used across Strategy Summary / Dashboard, Analytics (PSR/DSR), Holdout Review, Pitch Deck, and Exports.
 */
export function equityResultToStandardRun(
  opts: EquityResultToStandardRunOptions
): { summary: BacktestRunSummary; artifacts: BacktestRunArtifacts } {
  const { result, dataset, instrument } = opts;
  const runId = opts.runId || makeId('EQ');
  const nowIso = new Date().toISOString();
  const initialCapital = result.startingCapital;
  const periodsPerYear = 252; // Standard US equity trading days / year

  const orderEvents: OrderEvent[] = result.fills.map((f) => {
    const orderId = `${runId}-ORD-${f.id}`;
    const eventType: OrderEvent['eventType'] =
      f.status === 'filled'
        ? 'filled'
        : f.status === 'partial_fill'
        ? 'partially_filled'
        : 'rejected';
    return {
      id: `${runId}-OE-${f.id}`,
      runId,
      orderId,
      eventTimeUtc: f.timestampUtc,
      eventType,
      side: f.side,
      orderType: f.orderType,
      quantity: f.filledQty > 0 ? f.filledQty : f.requestedQty,
      price: f.fillPrice > 0 ? f.fillPrice : f.rawRefPrice,
      tag: f.status.toUpperCase(),
      reason: f.reason,
    };
  });

  const fills: Fill[] = result.fills
    .filter((f) => f.filledQty > 0)
    .map((f) => ({
      id: `${runId}-F-${f.id}`,
      runId,
      orderId: `${runId}-ORD-${f.id}`,
      timestampUtc: f.timestampUtc,
      side: f.side,
      quantity: f.filledQty,
      price: f.fillPrice,
      commission: f.commission,
      exchangeFee: f.totalRegFees,
      slippageCurrency: f.spreadCost + f.slippageCost,
      totalFee: f.commission + f.totalRegFees,
      tag: f.status.toUpperCase(),
    }));

  const trades: Trade[] = result.trades.map((t) => {
    const entryEt = getEtParts(t.entryTimeUtc);
    const holdingMinutes = Math.max(
      0,
      Math.round((Date.parse(t.exitTimeUtc) - Date.parse(t.entryTimeUtc)) / 60_000)
    );
    const points = t.direction === 'long' ? t.exitPrice - t.entryPrice : t.entryPrice - t.exitPrice;
    const totalFees = t.commissions + t.regFees;
    const netSwapEquivalent = t.dividendsNet - t.borrowCost;
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const weekday = weekdayNames[new Date(t.entryTimeUtc).getUTCDay()] ?? 'Mon';
    return {
      id: `${runId}-T-${t.id}`,
      runId,
      instrumentId: instrument.id,
      symbol: result.symbol,
      side: t.direction,
      entryTimeUtc: t.entryTimeUtc,
      exitTimeUtc: t.exitTimeUtc,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      quantity: t.qty,
      grossPnl: t.grossPnl,
      commission: t.commissions,
      exchangeFee: t.regFees,
      slippageCost: 0,
      swap: netSwapEquivalent, // preserves exact dividends (+) and borrow (-) per closed trade
      totalFees,
      netPnl: t.netPnl,
      points,
      maePoints: 0,
      mfePoints: 0,
      maeCurrency: 0,
      mfeCurrency: 0,
      rMultiple: null,
      holdingBars: 1,
      holdingMinutes,
      exitReason: t.exitReason,
      ambiguousBar: false,
      entryHourEt: Math.floor(entryEt.minutesOfDay / 60),
      weekday,
      sessionId: dataset.equitySession ?? result.config.session,
      volatilityRegime: 'normal',
    };
  });

  // Build canonical equity curve with buy-and-hold raw benchmark
  let peakEq = initialCapital;
  const baseClose = result.equityCurve[0]?.rawClose || 1;
  const realisedCurveNet = result.reconciliation.closedGrossPnl;
  const equityCurve: EquitySnapshot[] = result.equityCurve.map((pt, idx) => {
    if (pt.equity > peakEq) peakEq = pt.equity;
    const ddAbs = Math.max(0, peakEq - pt.equity);
    const ddPct = peakEq > 0 ? (ddAbs / peakEq) * 100 : 0;
    const isLast = idx === result.equityCurve.length - 1;
    const unreal = isLast ? result.openUnrealizedPnl : 0;
    const posQtySnap = isLast ? result.openPositionQty : 0;
    return {
      runId,
      timestampUtc: pt.timestampUtc,
      timeSec: pt.timeSec,
      cash: pt.equity - unreal,
      realisedPnl: isLast ? realisedCurveNet : pt.equity - initialCapital,
      unrealisedPnl: unreal,
      equity: pt.equity,
      drawdownAbs: ddAbs,
      drawdownPct: Number(ddPct.toFixed(4)),
      positionQty: posQtySnap,
      benchmarkEquity: Number((initialCapital * (pt.rawClose / baseClose)).toFixed(2)),
    };
  });

  // Canonical reconciliation (pennies exact including open dividends, borrow, commissions & reg fees)
  const closedGrossCents = toCents(result.reconciliation.closedGrossPnl);
  const closedCommCents = toCents(trades.reduce((s, t) => s + t.commission, 0));
  const closedRegCents = toCents(trades.reduce((s, t) => s + t.exchangeFee, 0));
  const closedFeesCents = closedCommCents + closedRegCents;
  const closedSwapCents = toCents(trades.reduce((s, t) => s + (t.swap ?? 0), 0));
  const closedNetCents = toCents(trades.reduce((s, t) => s + t.netPnl, 0));

  const totalFeesCents = toCents(result.totalCommissions + result.totalRegFees);
  const totalDivCents = toCents(result.totalDividendsNet);
  const totalBorrowCents = toCents(result.totalBorrowCost);
  const closedFeesExact = trades.reduce((s, t) => s + t.commission + t.exchangeFee, 0);
  const closedSwapExact = trades.reduce((s, t) => s + (t.swap ?? 0), 0);
  const closedNetExact = trades.reduce((s, t) => s + t.netPnl, 0);
  const openEntryFeesAbsExact = Math.max(0, result.totalCommissions + result.totalRegFees - closedFeesExact);
  const openNetDivBorrowExact = result.totalDividendsNet - result.totalBorrowCost - closedSwapExact;
  const otherCashItemsExact = -openEntryFeesAbsExact + openNetDivBorrowExact;

  const openEntryFeesAbsCents = Math.max(0, totalFeesCents - closedFeesCents);
  const openEntryFeesCents = -openEntryFeesAbsCents;
  const openNetDivBorrowCents = totalDivCents - totalBorrowCents - closedSwapCents;
  const otherCashItemsCents = toCents(otherCashItemsExact);
  const openUnrealisedCents = toCents(result.openUnrealizedPnl);
  const finalEquityCents = toCents(result.finalEquity);
  const expectedFinalEquityCents = toCents(
    initialCapital + closedNetExact + result.openUnrealizedPnl + otherCashItemsExact
  );
  const diffCents = finalEquityCents - expectedFinalEquityCents;
  const fillFeeSumCents = toCents(fills.reduce((s, f) => s + f.totalFee, 0));
  const accountedFeeSumCents = toCents(closedFeesExact + openEntryFeesAbsExact);
  const costsChargedOnce = Math.abs(fillFeeSumCents - accountedFeeSumCents) <= 2;

  const reconciliation: ReconciliationReport = {
    startingCapital: initialCapital,
    closedGrossPnl: fromCents(closedGrossCents),
    closedFees: fromCents(closedFeesCents),
    closedSlippage: Number((result.totalSpreadCost + result.totalSlippageCost).toFixed(2)),
    closedSwap: fromCents(closedSwapCents),
    closedNetPnl: fromCents(closedNetCents),
    openUnrealisedPnl: fromCents(openUnrealisedCents),
    openEntryFees: fromCents(openEntryFeesCents),
    openSwap: fromCents(openNetDivBorrowCents),
    otherCashItems: fromCents(otherCashItemsCents),
    finalEquity: fromCents(finalEquityCents),
    expectedFinalEquity: fromCents(expectedFinalEquityCents),
    diffCents,
    cashDiffCents: diffCents,
    fillFeeSum: fromCents(fillFeeSumCents),
    accountedFeeSum: fromCents(accountedFeeSumCents),
    costsChargedOnce,
    hasOpenPosition: Math.abs(result.openPositionQty) > 1e-9,
    openPositionQty: result.openPositionQty,
    passed: result.reconciliation.reconciled && Math.abs(diffCents) <= 2 && costsChargedOnce,
    dividendsAndCil: result.totalDividendsNet,
    borrowCost: result.totalBorrowCost,
  };

  // Canonical daily return series using 252 US equity trading days / year
  const dailyStats = computeDailyReturnStats(equityCurve, {
    assetClass: instrument.assetClass === 'etf' ? 'etf' : 'equity',
    periodsPerYear,
  });
  const dailyReturnStats = toDailyReturnStatsSummary(dailyStats);

  // PerformanceMetrics summary
  const winning = trades.filter((t) => t.netPnl > 0);
  const losing = trades.filter((t) => t.netPnl < 0);
  const breakeven = trades.filter((t) => t.netPnl === 0);
  const grossWins = winning.reduce((s, t) => s + t.netPnl, 0);
  const grossLosses = Math.abs(losing.reduce((s, t) => s + t.netPnl, 0));
  const avgWin = winning.length > 0 ? grossWins / winning.length : 0;
  const avgLoss = losing.length > 0 ? grossLosses / losing.length : 0;
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? null : 0;
  const profitFactorLabel =
    profitFactor === null ? '∞' : Number.isFinite(profitFactor) ? profitFactor.toFixed(2) : '0.00';
  const maxDdAbs = equityCurve.reduce((m, p) => Math.max(m, p.drawdownAbs), 0);
  const recoveryFactor = maxDdAbs > 0 ? result.netPnl / maxDdAbs : null;

  // Sortino on daily returns
  let sortinoRatio: number | null = null;
  if (dailyStats.dailyReturns.length >= 2) {
    const meanR = dailyStats.meanReturn ?? 0;
    const neg = dailyStats.dailyReturns.filter((r) => r < 0);
    if (neg.length > 0) {
      const ddDev = Math.sqrt(neg.reduce((s, r) => s + r * r, 0) / dailyStats.dailyReturns.length);
      if (ddDev > 1e-12) sortinoRatio = (meanR / ddDev) * Math.sqrt(periodsPerYear);
    }
  }

  const benchmarkReturnPct =
    equityCurve.length >= 2 && equityCurve[0].benchmarkEquity
      ? (((equityCurve[equityCurve.length - 1].benchmarkEquity ?? initialCapital) - initialCapital) /
          initialCapital) *
        100
      : 0;

  const warnings: string[] = [];
  if (result.holdoutEnforced && result.holdoutExcludedCount > 0) {
    warnings.push(
      `Holdout Lock enforced: excluded final ${result.holdoutExcludedCount} bar(s) from this equity backtest.`
    );
  }
  if (result.errorMessage) warnings.push(result.errorMessage);
  if (result.haltedBars > 0) {
    warnings.push(`${result.haltedBars} bar(s) treated as halted / zero-volume (no fills).`);
  }
  warnings.push(
    'SURVIVORSHIP BIAS: Current-day US equity/ETF selection excludes delisted and merged securities.'
  );

  const healthReport = buildEquityHealthReport({ result, reconciliation, dataset });

  const metrics: PerformanceMetrics = {
    netPnl: result.netPnl,
    grossPnl: result.reconciliation.closedGrossPnl,
    totalFees: result.totalCommissions + result.totalRegFees,
    totalSlippage: result.totalSpreadCost + result.totalSlippageCost,
    returnPct: result.netReturnPct,
    benchmarkReturnPct,
    tradeCount: trades.length,
    winningTrades: winning.length,
    losingTrades: losing.length,
    breakevenTrades: breakeven.length,
    winRatePct: trades.length > 0 ? (winning.length / trades.length) * 100 : 0,
    avgWin,
    avgLoss,
    payoffRatio: avgLoss > 0 ? avgWin / avgLoss : null,
    profitFactor,
    profitFactorLabel,
    expectancy: trades.length > 0 ? trades.reduce((s, t) => s + t.netPnl, 0) / trades.length : 0,
    avgRMultiple: null,
    maxDrawdownAbs: maxDdAbs,
    maxDrawdownPct: result.maxDrawdownPct,
    maxDrawdownDurationBars: 0,
    recoveryFactor,
    recoveryFactorLabel: recoveryFactor === null ? '—' : recoveryFactor.toFixed(2),
    sharpeRatio: dailyStats.annualizedSharpe,
    sortinoRatio,
    annualisationFactor: periodsPerYear,
    annualisationNote: 'US equities daily returns (UTC date, 252 trading days/yr)',
    maxConsecutiveWins: computeMaxConsecutive(trades, true),
    maxConsecutiveLosses: computeMaxConsecutive(trades, false),
    avgHoldingMinutes:
      trades.length > 0 ? trades.reduce((s, t) => s + t.holdingMinutes, 0) / trades.length : 0,
    avgMaeCurrency: 0,
    avgMfeCurrency: 0,
    ambiguousBarsCount: 0,
    dailyLossHaltCount: 0,
    reconciled: reconciliation.passed,
    reconciliationDiffCents: diffCents,
    reconciliation,
    healthReport,
    exposurePct:
      equityCurve.length > 0
        ? (result.marginSnapshots.filter((m) => m.grossNotional > 0).length / equityCurve.length) * 100
        : 0,
    dailyReturnStats,
    warnings,
  };

  const decisionLog: BacktestRunArtifacts['decisionLog'] = [];
  if (result.blockedByHoldout && result.errorMessage) {
    decisionLog.push({
      timestampUtc: nowIso,
      barIndex: 0,
      action: 'HOLDOUT_BLOCKED',
      reason: result.errorMessage,
    });
  } else if (result.holdoutEnforced && result.holdoutExcludedCount > 0) {
    decisionLog.push({
      timestampUtc: equityCurve[equityCurve.length - 1]?.timestampUtc ?? nowIso,
      barIndex: result.barCount,
      action: 'HOLDOUT_ENFORCED',
      reason: `Excluded ${result.holdoutExcludedCount} sealed tail bar(s) before adjustment, indicators, and fills.`,
    });
  }
  for (const ca of result.corporateActionLogs) {
    decisionLog.push({
      timestampUtc: ca.timestampUtc,
      barIndex: ca.barIndex,
      action: `CORP_${ca.type.toUpperCase()}`,
      reason: `${ca.exDate}: ${ca.sharesBefore}→${ca.sharesAfter} sh, avg $${ca.avgPriceBefore.toFixed(2)}→$${ca.avgPriceAfter.toFixed(2)}, cash $${ca.cashFlow.toFixed(2)} (${ca.note})`,
    });
  }
  for (const f of result.fills) {
    if (f.status !== 'filled') {
      decisionLog.push({
        timestampUtc: f.timestampUtc,
        barIndex: f.barIndex,
        action: f.status.toUpperCase(),
        reason: f.reason,
      });
    }
  }

  const config: BacktestConfig = {
    strategyId: opts.strategyId,
    strategyVersionId: opts.strategyVersionId,
    datasetId: dataset.id,
    instrumentId: instrument.id,
    startDateUtc: opts.startDateUtc ?? dataset.dateStartUtc,
    endDateUtc: opts.endDateUtc ?? dataset.dateEndUtc,
    params: opts.strategyParams ?? {},
    initialCapital,
    positionSize: result.config.targetPositionPct,
    executionTiming: 'next_bar_open',
    ambiguousBarRule: 'stop_first',
    commissionPerSide: result.config.commissionPerShare,
    exchangeFeePerSide: result.config.secFeePerMillion,
    slippageTicks: result.config.slippageBps,
    maxDailyLoss: 0,
    maxTradesPerDay: 0,
    sessionFilter: result.config.session === 'ETH' ? 'ALL' : 'RTH',
    riskFreeRatePct: 0,
    randomSeed: opts.randomSeed ?? 42,
  };

  const summary: BacktestRunSummary = {
    id: runId,
    label:
      opts.label ||
      `${opts.strategyName} · ${result.symbol} (${result.timeframe}) [${(dataset.alpacaFeed || 'sip').toUpperCase()}]`,
    strategyId: opts.strategyId,
    strategyName: opts.strategyName,
    strategyVersionId: opts.strategyVersionId,
    strategyVersion: opts.strategyVersion,
    strategyCodeHash: opts.strategyCodeHash,
    datasetId: dataset.id,
    datasetName: dataset.name,
    datasetFingerprint: dataset.fingerprint,
    sourceType: dataset.sourceType,
    provider: 'alpaca',
    fileHash: dataset.fileHash ?? dataset.fingerprint,
    downloadedAtUtc: dataset.downloadedAtUtc ?? dataset.importedAtUtc,
    instrumentId: instrument.id,
    symbol: result.symbol,
    timeframe: result.timeframe,
    executionTiming: 'next_bar_open',
    config,
    engineVersion: EQUITY_ENGINE_VERSION,
    status: result.status,
    startedAtUtc: nowIso,
    completedAtUtc: nowIso,
    barsProcessed: result.sessionBarsEvaluated,
    totalBars: result.barCount,
    metrics,
    splitTag: result.splitTag,
    errorMessage: result.errorMessage,
    assetClass: instrument.assetClass === 'etf' ? 'etf' : 'equity',
    alpacaFeed: dataset.alpacaFeed,
    alpacaAdjustment: dataset.alpacaAdjustment,
    equitySession: dataset.equitySession ?? result.config.session,
    holdoutEnforced: result.holdoutEnforced,
    holdoutExcludedCount: result.holdoutExcludedCount,
    equityExecutionSummary: {
      pdtRuleApplied: false,
      accountMode: result.config.accountMode,
      corporateActionsCount: result.corporateActionLogs.length,
      dividendsNet: result.totalDividendsNet,
      borrowCost: result.totalBorrowCost,
      commissions: result.totalCommissions,
      regFees: result.totalRegFees,
      secFees: result.totalSecFees,
      tafFees: result.totalTafFees,
      catFees: result.totalCatFees,
      spreadCost: result.totalSpreadCost,
      slippageCost: result.totalSlippageCost,
      haltedBars: result.haltedBars,
      partialFillCount: result.partialFillCount,
      noFillCount: result.noFillCount,
      earlyCloseDaysSeen: result.earlyCloseDaysSeen,
      intradayRoundTrips: result.intradayRoundTrips,
      peakMarginUtilizationPct: result.peakMarginUtilizationPct,
      modelingLimitations: result.modelingLimitations,
    },
  };

  return {
    summary,
    artifacts: {
      runId,
      orderEvents,
      fills,
      trades,
      equityCurve,
      signals: result.signalLogs,
      decisionLog: decisionLog.slice(0, 500),
    },
  };
}

/**
 * Converts a multi-symbol EquityPortfolioBacktestResult into a canonical BacktestRunSummary + BacktestRunArtifacts pair.
 */
export function equityPortfolioResultToStandardRun(opts: {
  runId?: string;
  label?: string;
  portfolio: EquityPortfolioBacktestResult;
  primaryDataset: DatasetManifest;
  primaryInstrument: Instrument;
  strategyName: string;
}): { summary: BacktestRunSummary; artifacts: BacktestRunArtifacts } {
  const { portfolio, primaryDataset, primaryInstrument } = opts;
  const runId = opts.runId || makeId('EQP');
  const nowIso = new Date().toISOString();
  const symbols = portfolio.legs.map((l) => l.symbol);
  const periodsPerYear = 252;

  const combinedTrades: Trade[] = [];
  const combinedFills: Fill[] = [];
  const combinedOrders: OrderEvent[] = [];
  const combinedDecisionLog: BacktestRunArtifacts['decisionLog'] = [];

  for (const leg of portfolio.legs) {
    for (const f of leg.result.fills) {
      const orderId = `${runId}-${leg.symbol}-ORD-${f.id}`;
      combinedOrders.push({
        id: `${runId}-${leg.symbol}-OE-${f.id}`,
        runId,
        orderId,
        eventTimeUtc: f.timestampUtc,
        eventType:
          f.status === 'filled' ? 'filled' : f.status === 'partial_fill' ? 'partially_filled' : 'rejected',
        side: f.side,
        orderType: f.orderType,
        quantity: f.filledQty > 0 ? f.filledQty : f.requestedQty,
        price: f.fillPrice > 0 ? f.fillPrice : f.rawRefPrice,
        tag: leg.symbol,
        reason: f.reason,
      });
      if (f.filledQty > 0) {
        combinedFills.push({
          id: `${runId}-${leg.symbol}-F-${f.id}`,
          runId,
          orderId,
          timestampUtc: f.timestampUtc,
          side: f.side,
          quantity: f.filledQty,
          price: f.fillPrice,
          commission: f.commission,
          exchangeFee: f.totalRegFees,
          slippageCurrency: f.spreadCost + f.slippageCost,
          totalFee: f.commission + f.totalRegFees,
          tag: leg.symbol,
        });
      }
    }
    for (const t of leg.result.trades) {
      combinedTrades.push({
        id: `${runId}-${leg.symbol}-T-${t.id}`,
        runId,
        instrumentId: primaryInstrument.id,
        symbol: leg.symbol,
        side: t.direction,
        entryTimeUtc: t.entryTimeUtc,
        exitTimeUtc: t.exitTimeUtc,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice,
        quantity: t.qty,
        grossPnl: t.grossPnl,
        commission: t.commissions,
        exchangeFee: t.regFees,
        slippageCost: 0,
        swap: t.dividendsNet - t.borrowCost,
        totalFees: t.commissions + t.regFees,
        netPnl: t.netPnl,
        points: t.direction === 'long' ? t.exitPrice - t.entryPrice : t.entryPrice - t.exitPrice,
        maePoints: 0,
        mfePoints: 0,
        maeCurrency: 0,
        mfeCurrency: 0,
        rMultiple: null,
        holdingBars: 1,
        holdingMinutes: Math.max(0, Math.round((Date.parse(t.exitTimeUtc) - Date.parse(t.entryTimeUtc)) / 60_000)),
        exitReason: t.exitReason,
        ambiguousBar: false,
        entryHourEt: Math.floor(getEtParts(t.entryTimeUtc).minutesOfDay / 60),
        weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(t.entryTimeUtc).getUTCDay()] ?? 'Mon',
        sessionId: primaryDataset.equitySession ?? 'RTH',
        volatilityRegime: 'normal',
      });
    }
  }

  combinedTrades.sort((a, b) => Date.parse(a.exitTimeUtc) - Date.parse(b.exitTimeUtc));

  let peak = portfolio.startingCapital;
  const equityCurve: EquitySnapshot[] = portfolio.equityCurve.map((pt) => {
    if (pt.equity > peak) peak = pt.equity;
    const ddAbs = Math.max(0, peak - pt.equity);
    return {
      runId,
      timestampUtc: pt.timestampUtc,
      timeSec: pt.timeSec,
      cash: pt.equity,
      realisedPnl: pt.equity - portfolio.startingCapital,
      unrealisedPnl: 0,
      equity: pt.equity,
      drawdownAbs: ddAbs,
      drawdownPct: peak > 0 ? Number(((ddAbs / peak) * 100).toFixed(4)) : 0,
      positionQty: 0,
    };
  });

  if (portfolio.holdoutEnforced && portfolio.holdoutExcludedCount > 0) {
    combinedDecisionLog.push({
      timestampUtc: nowIso,
      barIndex: 0,
      action: 'HOLDOUT_ENFORCED',
      reason: `Portfolio holdout enforced across ${symbols.length} symbol(s): excluded ${portfolio.holdoutExcludedCount} total tail bar(s).`,
    });
  }
  if (portfolio.blockedByHoldout && portfolio.errorMessage) {
    combinedDecisionLog.push({
      timestampUtc: nowIso,
      barIndex: 0,
      action: 'HOLDOUT_BLOCKED',
      reason: portfolio.errorMessage,
    });
  }

  const dailyStats = computeDailyReturnStats(equityCurve, {
    assetClass: 'equity',
    periodsPerYear,
  });

  const winning = combinedTrades.filter((t) => t.netPnl > 0);
  const losing = combinedTrades.filter((t) => t.netPnl < 0);
  const grossWins = winning.reduce((s, t) => s + t.netPnl, 0);
  const grossLosses = Math.abs(losing.reduce((s, t) => s + t.netPnl, 0));
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? null : 0;

  const summary: BacktestRunSummary = {
    id: runId,
    label: opts.label || `EQ PORTFOLIO (${symbols.join(', ')}) · ${opts.strategyName}`,
    strategyId: portfolio.strategyId,
    strategyName: opts.strategyName,
    strategyVersionId: 'eq-portfolio-v1',
    strategyVersion: '1.0.0',
    strategyCodeHash: 'eq-portfolio',
    datasetId: primaryDataset.id,
    datasetName: `Portfolio: ${symbols.join(', ')}`,
    datasetFingerprint: symbols.join('|'),
    sourceType: primaryDataset.sourceType,
    provider: 'alpaca',
    instrumentId: primaryInstrument.id,
    symbol: symbols.join('+'),
    timeframe: primaryDataset.timeframe,
    executionTiming: 'next_bar_open',
    config: {
      strategyId: portfolio.strategyId,
      strategyVersionId: 'eq-portfolio-v1',
      datasetId: primaryDataset.id,
      instrumentId: primaryInstrument.id,
      startDateUtc: equityCurve[0]?.timestampUtc ?? primaryDataset.dateStartUtc,
      endDateUtc: equityCurve[equityCurve.length - 1]?.timestampUtc ?? primaryDataset.dateEndUtc,
      params: {},
      initialCapital: portfolio.startingCapital,
      positionSize: 1,
      executionTiming: 'next_bar_open',
      ambiguousBarRule: 'stop_first',
      commissionPerSide: 0,
      exchangeFeePerSide: 0,
      slippageTicks: 0,
      maxDailyLoss: 0,
      maxTradesPerDay: 0,
      sessionFilter: primaryDataset.equitySession === 'ETH' ? 'ALL' : 'RTH',
      riskFreeRatePct: 0,
      randomSeed: 42,
    },
    engineVersion: EQUITY_ENGINE_VERSION,
    status: portfolio.status,
    startedAtUtc: nowIso,
    completedAtUtc: nowIso,
    barsProcessed: equityCurve.length,
    totalBars: equityCurve.length,
    splitTag: portfolio.splitTag,
    errorMessage: portfolio.errorMessage,
    assetClass: 'equity',
    alpacaFeed: primaryDataset.alpacaFeed,
    alpacaAdjustment: primaryDataset.alpacaAdjustment,
    equitySession: primaryDataset.equitySession ?? 'RTH',
    portfolioSymbols: symbols,
    holdoutEnforced: portfolio.holdoutEnforced,
    holdoutExcludedCount: portfolio.holdoutExcludedCount,
    metrics: {
      netPnl: portfolio.netPnl,
      grossPnl: combinedTrades.reduce((s, t) => s + t.grossPnl, 0),
      totalFees: combinedFills.reduce((s, f) => s + f.totalFee, 0),
      totalSlippage: combinedFills.reduce((s, f) => s + f.slippageCurrency, 0),
      returnPct: portfolio.netReturnPct,
      benchmarkReturnPct: 0,
      tradeCount: combinedTrades.length,
      winningTrades: winning.length,
      losingTrades: losing.length,
      breakevenTrades: combinedTrades.length - winning.length - losing.length,
      winRatePct: combinedTrades.length > 0 ? (winning.length / combinedTrades.length) * 100 : 0,
      avgWin: winning.length > 0 ? grossWins / winning.length : 0,
      avgLoss: losing.length > 0 ? grossLosses / losing.length : 0,
      payoffRatio: null,
      profitFactor,
      profitFactorLabel: profitFactor === null ? '∞' : profitFactor.toFixed(2),
      expectancy:
        combinedTrades.length > 0
          ? combinedTrades.reduce((s, t) => s + t.netPnl, 0) / combinedTrades.length
          : 0,
      avgRMultiple: null,
      maxDrawdownAbs: equityCurve.reduce((m, p) => Math.max(m, p.drawdownAbs), 0),
      maxDrawdownPct: portfolio.maxDrawdownPct,
      maxDrawdownDurationBars: 0,
      recoveryFactor: null,
      recoveryFactorLabel: '—',
      sharpeRatio: dailyStats.annualizedSharpe,
      sortinoRatio: null,
      annualisationFactor: periodsPerYear,
      annualisationNote: 'US equity portfolio daily returns (UTC date, 252 trading days/yr)',
      maxConsecutiveWins: computeMaxConsecutive(combinedTrades, true),
      maxConsecutiveLosses: computeMaxConsecutive(combinedTrades, false),
      avgHoldingMinutes: 0,
      avgMaeCurrency: 0,
      avgMfeCurrency: 0,
      ambiguousBarsCount: 0,
      dailyLossHaltCount: 0,
      reconciled: portfolio.legs.every((l) => l.result.reconciliation.reconciled),
      reconciliationDiffCents: 0,
      exposurePct: 0,
      dailyReturnStats: toDailyReturnStatsSummary(dailyStats),
      warnings: [portfolio.survivorshipWarning],
    },
  };

  return {
    summary,
    artifacts: {
      runId,
      orderEvents: combinedOrders,
      fills: combinedFills,
      trades: combinedTrades,
      equityCurve,
      signals: [],
      decisionLog: combinedDecisionLog,
    },
  };
}
