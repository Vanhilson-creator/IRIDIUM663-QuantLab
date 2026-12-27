import {
  BacktestConfig,
  EquitySnapshot,
  PerformanceMetrics,
  Timeframe,
  Trade,
} from '../types/quant';
import { annualisationBarsPerYear, mean, stdDev } from './math';

export interface MetricDoc {
  key: keyof PerformanceMetrics;
  label: string;
  formula: string;
  convention: string;
}

export const METRIC_DOCS: Record<string, { label: string; formula: string; convention: string }> = {
  netPnl: {
    label: 'Net P&L',
    formula: 'Gross P&L − (Commissions + Exchange Fees + Slippage)',
    convention: 'Tick-rounded scaled-integer futures accounting; fees charged once per filled side.',
  },
  winRatePct: {
    label: 'Win Rate',
    formula: 'Winning Closed Trades ÷ Total Closed Trades × 100',
    convention: 'Breakeven trades (netPnl = 0) are counted in the denominator and reported separately.',
  },
  profitFactor: {
    label: 'Profit Factor',
    formula: 'Σ Winning Trade Net P&L ÷ |Σ Losing Trade Net P&L|',
    convention: 'Reported as ∞ when gross loss is zero with positive wins, or N/A with zero trades.',
  },
  expectancy: {
    label: 'Expectancy / Trade',
    formula: 'Total Net P&L ÷ Total Closed Trades',
    convention: 'Mean net dollar return per closed round-trip trade after all modeled costs.',
  },
  maxDrawdownPct: {
    label: 'Max Drawdown',
    formula: 'max_t [ (PeakEquity_t − Equity_t) ÷ PeakEquity_t ] × 100',
    convention: 'Peak-to-subsequent-trough decline computed across every bar mark-to-market snapshot.',
  },
  recoveryFactor: {
    label: 'Recovery Factor',
    formula: 'Net P&L ÷ Max Drawdown ($)',
    convention: 'Reported as ∞ when max drawdown is zero and net P&L is positive.',
  },
  sharpeRatio: {
    label: 'Annualised Sharpe',
    formula: '((mean(r) − r_f/N) ÷ std(r)) × √N',
    convention: 'Computed from periodic equity returns using sample std dev and bar frequency annualisation N.',
  },
  sortinoRatio: {
    label: 'Annualised Sortino',
    formula: '((mean(r) − r_f/N) ÷ downsideDev(r)) × √N',
    convention: 'Downside deviation uses target return r_f/N over all periods (root mean squared shortfall).',
  },
  payoffRatio: {
    label: 'Payoff Ratio',
    formula: 'Average Win ÷ |Average Loss|',
    convention: 'Undefined when there are no losing or winning closed trades.',
  },
  avgRMultiple: {
    label: 'Avg R-Multiple',
    formula: 'mean(Trade Net P&L ÷ Initial Planned Stop Risk $)',
    convention: 'Computed only for trades with an explicit protective stop-loss attached at entry.',
  },
};

export function computePerformanceMetrics(
  trades: Trade[],
  equityCurve: EquitySnapshot[],
  config: BacktestConfig,
  timeframe: Timeframe,
  ambiguousBarsCount: number,
  dailyLossHaltCount: number,
  reconciliationDiffCents: number,
  isSyntheticData: boolean
): PerformanceMetrics {
  const initialCap = config.initialCapital;
  const finalEquity = equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].equity : initialCap;
  const netPnl = finalEquity - initialCap;
  const grossPnl = trades.reduce((acc, t) => acc + t.grossPnl, 0);
  const totalFees = trades.reduce((acc, t) => acc + t.commission + t.exchangeFee, 0);
  const totalSlippage = trades.reduce((acc, t) => acc + t.slippageCost, 0);
  const returnPct = initialCap > 0 ? (netPnl / initialCap) * 100 : 0;

  const firstBench = equityCurve.find((e) => e.benchmarkEquity !== undefined)?.benchmarkEquity;
  const lastBench = equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].benchmarkEquity : undefined;
  const benchmarkReturnPct =
    firstBench && lastBench && firstBench > 0 ? ((lastBench - firstBench) / firstBench) * 100 : 0;

  const wins = trades.filter((t) => t.netPnl > 0.0001);
  const losses = trades.filter((t) => t.netPnl < -0.0001);
  const breakevens = trades.filter((t) => Math.abs(t.netPnl) <= 0.0001);
  const tradeCount = trades.length;
  const winRatePct = tradeCount > 0 ? (wins.length / tradeCount) * 100 : 0;

  const grossWin = wins.reduce((acc, t) => acc + t.netPnl, 0);
  const grossLossAbs = Math.abs(losses.reduce((acc, t) => acc + t.netPnl, 0));
  const avgWin = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLoss = losses.length > 0 ? -grossLossAbs / losses.length : 0;
  const payoffRatio = wins.length > 0 && losses.length > 0 ? avgWin / Math.abs(avgLoss) : null;

  let profitFactor: number | null = null;
  let profitFactorLabel = 'N/A';
  if (grossLossAbs > 0) {
    profitFactor = grossWin / grossLossAbs;
    profitFactorLabel = profitFactor.toFixed(2);
  } else if (grossWin > 0) {
    profitFactor = null;
    profitFactorLabel = '∞ (0 losses)';
  }

  const expectancy = tradeCount > 0 ? trades.reduce((a, t) => a + t.netPnl, 0) / tradeCount : 0;
  const rTrades = trades.filter((t) => t.rMultiple !== null) as Array<Trade & { rMultiple: number }>;
  const avgRMultiple = rTrades.length > 0 ? mean(rTrades.map((t) => t.rMultiple)) : null;

  // Drawdown & duration across bar snapshots
  let maxDrawdownAbs = 0;
  let maxDrawdownPct = 0;
  let maxDrawdownDurationBars = 0;
  let curDdDuration = 0;
  let barsInMarket = 0;
  for (const snap of equityCurve) {
    if (snap.drawdownAbs > maxDrawdownAbs) maxDrawdownAbs = snap.drawdownAbs;
    if (snap.drawdownPct > maxDrawdownPct) maxDrawdownPct = snap.drawdownPct;
    if (snap.drawdownAbs > 0.005) {
      curDdDuration++;
      if (curDdDuration > maxDrawdownDurationBars) maxDrawdownDurationBars = curDdDuration;
    } else {
      curDdDuration = 0;
    }
    if (snap.positionQty !== 0) barsInMarket++;
  }

  let recoveryFactor: number | null = null;
  let recoveryFactorLabel = 'N/A';
  if (maxDrawdownAbs > 0.005) {
    recoveryFactor = netPnl / maxDrawdownAbs;
    recoveryFactorLabel = recoveryFactor.toFixed(2);
  } else if (netPnl > 0) {
    recoveryFactorLabel = '∞ (0 DD)';
  }

  // Periodic equity returns for Sharpe / Sortino
  const { factor: annFactor, note: annNote } = annualisationBarsPerYear(timeframe);
  const returns: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1].equity;
    if (prev > 0) {
      returns.push((equityCurve[i].equity - prev) / prev);
    }
  }
  const rfPerBar = config.riskFreeRatePct / 100 / annFactor;
  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;
  if (returns.length >= 10) {
    const excess = returns.map((r) => r - rfPerBar);
    const exMean = mean(excess);
    const exStd = stdDev(excess, true);
    if (exStd > 1e-12) {
      sharpeRatio = (exMean / exStd) * Math.sqrt(annFactor);
    }
    const downSq = excess.reduce((acc, e) => acc + (e < 0 ? e * e : 0), 0);
    const downDev = Math.sqrt(downSq / excess.length);
    if (downDev > 1e-12) {
      sortinoRatio = (exMean / downDev) * Math.sqrt(annFactor);
    }
  }

  // Streaks
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;
  let curW = 0;
  let curL = 0;
  for (const t of trades) {
    if (t.netPnl > 0.0001) {
      curW++;
      curL = 0;
      if (curW > maxConsecutiveWins) maxConsecutiveWins = curW;
    } else if (t.netPnl < -0.0001) {
      curL++;
      curW = 0;
      if (curL > maxConsecutiveLosses) maxConsecutiveLosses = curL;
    } else {
      curW = 0;
      curL = 0;
    }
  }

  const avgHoldingMinutes = tradeCount > 0 ? mean(trades.map((t) => t.holdingMinutes)) : 0;
  const avgMaeCurrency = tradeCount > 0 ? mean(trades.map((t) => t.maeCurrency)) : 0;
  const avgMfeCurrency = tradeCount > 0 ? mean(trades.map((t) => t.mfeCurrency)) : 0;
  const exposurePct = equityCurve.length > 0 ? (barsInMarket / equityCurve.length) * 100 : 0;

  const warnings: string[] = [];
  if (isSyntheticData) {
    warnings.push('Synthetic benchmark dataset — results demonstrate engine mechanics, not live market edge.');
  }
  if (tradeCount === 0) {
    warnings.push('Zero closed trades recorded over the selected window.');
  } else if (tradeCount < 30) {
    warnings.push(`Small sample size (n=${tradeCount} < 30 trades) — confidence intervals are wide.`);
  }
  if (ambiguousBarsCount > 0) {
    warnings.push(`${ambiguousBarsCount} bar(s) touched both stop and target intrabar; resolved via "${config.ambiguousBarRule}".`);
  }
  if (Math.abs(reconciliationDiffCents) > 1) {
    warnings.push(`Ledger reconciliation discrepancy detected: $${(reconciliationDiffCents / 100).toFixed(2)}.`);
  }
  if (config.commissionPerSide === 0 && config.exchangeFeePerSide === 0 && config.slippageTicks === 0) {
    warnings.push('Frictionless run (zero commissions, fees, and slippage) — likely overstates live performance.');
  }

  return {
    netPnl,
    grossPnl,
    totalFees,
    totalSlippage,
    returnPct,
    benchmarkReturnPct,
    tradeCount,
    winningTrades: wins.length,
    losingTrades: losses.length,
    breakevenTrades: breakevens.length,
    winRatePct,
    avgWin,
    avgLoss,
    payoffRatio,
    profitFactor,
    profitFactorLabel,
    expectancy,
    avgRMultiple,
    maxDrawdownAbs,
    maxDrawdownPct,
    maxDrawdownDurationBars,
    recoveryFactor,
    recoveryFactorLabel,
    sharpeRatio,
    sortinoRatio,
    annualisationFactor: annFactor,
    annualisationNote: annNote,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    avgHoldingMinutes,
    avgMaeCurrency,
    avgMfeCurrency,
    ambiguousBarsCount,
    dailyLossHaltCount,
    reconciled: Math.abs(reconciliationDiffCents) <= 1,
    reconciliationDiffCents,
    exposurePct,
    warnings,
  };
}

export function buildBreakdowns(trades: Trade[]) {
  const group = (keyFn: (t: Trade) => string) => {
    const map = new Map<string, { label: string; count: number; wins: number; netPnl: number; fees: number }>();
    for (const t of trades) {
      const k = keyFn(t);
      const cur = map.get(k) || { label: k, count: 0, wins: 0, netPnl: 0, fees: 0 };
      cur.count += 1;
      if (t.netPnl > 0) cur.wins += 1;
      cur.netPnl += t.netPnl;
      cur.fees += t.totalFees;
      map.set(k, cur);
    }
    return Array.from(map.values()).map((r) => ({
      ...r,
      winRatePct: r.count > 0 ? (r.wins / r.count) * 100 : 0,
      expectancy: r.count > 0 ? r.netPnl / r.count : 0,
    }));
  };

  const weekdayOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sun'];
  const byWeekday = group((t) => t.weekday).sort(
    (a, b) => weekdayOrder.indexOf(a.label) - weekdayOrder.indexOf(b.label)
  );
  const byDirection = group((t) => t.side === 'long' ? 'Long' : 'Short');
  const bySession = group((t) => t.sessionId);
  const byVolatility = group((t) =>
    t.volatilityRegime === 'high' ? 'High Vol' : t.volatilityRegime === 'low' ? 'Low Vol' : 'Normal Vol'
  );
  const byMonth = group((t) => t.exitTimeUtc.slice(0, 7)).sort((a, b) => a.label.localeCompare(b.label));

  return { byWeekday, byDirection, bySession, byVolatility, byMonth };
}

export function buildTradePnlHistogram(trades: Trade[], bins = 12): Array<{ label: string; count: number; positive: boolean }> {
  if (trades.length === 0) return [];
  const vals = trades.map((t) => t.netPnl);
  const minV = [...vals].reduce((a, b) => Math.min(a, b), Infinity);
  const maxV = [...vals].reduce((a, b) => Math.max(a, b), -Infinity);
  if (maxV - minV < 0.01) {
    return [{ label: `$${minV.toFixed(0)}`, count: vals.length, positive: minV >= 0 }];
  }
  const width = (maxV - minV) / bins;
  const counts = Array.from({ length: bins }, (_, i) => ({
    lo: minV + i * width,
    hi: minV + (i + 1) * width,
    count: 0,
  }));
  for (const v of vals) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor((v - minV) / width)));
    counts[idx].count += 1;
  }
  return counts.map((c) => {
    const mid = (c.lo + c.hi) / 2;
    return {
      label: `$${Math.round(mid)}`,
      count: c.count,
      positive: mid >= 0,
    };
  });
}
