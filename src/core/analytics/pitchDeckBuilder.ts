/**
 * Pure Investor Pitch Tear Sheet & Presentation Deck logic.
 *
 * Provides:
 *   1. Editable Pitch Deck metadata persisted in localStorage per strategy — NO invented claims or terms.
 *   2. Hard export gate separating "Investor" (strictly gated) from "Internal draft" (always allowed, watermarked).
 *   3. Exact Closed-Trade vs Open-Position P&L reconciliation + non-blank date range resolution.
 *   4. Interactive investor capital allocation & fee drag model (with High-Water Mark).
 *   5. Monthly returns matrix (Year x Month + YTD).
 *   6. Institutional due-diligence Q&A items populated strictly from measured run data.
 *   7. Standalone self-contained 16:9 interactive HTML presentation exporter (1 slide per printed page).
 *
 * Language discipline: never use prohibited promotional claims. All simulated/historical metrics
 * carry explicit hypothetical performance disclosures.
 */
import type { BacktestRunSummary, Bar, DatasetManifest, EquitySnapshot, Trade } from '../../types/quant';
import type { EvidenceScorecardResult } from './evidenceScorecard';

export const PITCH_META_KEY = 'iridium663_pitch_meta_v2';

export type PitchExportMode = 'investor' | 'internal_draft';

export interface PitchDeckMeta {
  firmName: string;
  presenterName: string;
  presenterTitle: string;
  contactEmail: string;
  teamBio: string;
  thesisHeadline: string;
  executiveSummary: string;
  edgeHypothesis: string;
  whyItMightFailNote: string;
  targetRaiseLabel: string;
  minAllocationUsd: number | null;
  mgmtFeeAnnualPct: number | null;
  perfFeePct: number | null;
  liquidityTerms: string;
  custodianBroker: string;
  riskGovernanceNote: string;
  allocationUseNote: string;
  updatedAtUtc: string;
}

/**
 * Intentionally blank defaults — NEVER invent raise targets, minimums, fees,
 * redemption terms, custodian names, credentials, or risk governance claims.
 */
export const DEFAULT_PITCH_META: PitchDeckMeta = {
  firmName: '',
  presenterName: '',
  presenterTitle: '',
  contactEmail: '',
  teamBio: '',
  thesisHeadline: '',
  executiveSummary: '',
  edgeHypothesis: '',
  whyItMightFailNote: '',
  targetRaiseLabel: '',
  minAllocationUsd: null,
  mgmtFeeAnnualPct: null,
  perfFeePct: null,
  liquidityTerms: '',
  custodianBroker: '',
  riskGovernanceNote: '',
  allocationUseNote: '',
  updatedAtUtc: '',
};

export function loadPitchMeta(strategyId: string): PitchDeckMeta {
  if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_PITCH_META };
  try {
    const raw = window.localStorage.getItem(PITCH_META_KEY);
    if (!raw) return { ...DEFAULT_PITCH_META };
    const map = JSON.parse(raw) as Record<string, Partial<PitchDeckMeta>>;
    const saved = map[strategyId];
    return saved ? { ...DEFAULT_PITCH_META, ...saved } : { ...DEFAULT_PITCH_META };
  } catch {
    return { ...DEFAULT_PITCH_META };
  }
}

export function savePitchMeta(strategyId: string, meta: PitchDeckMeta): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(PITCH_META_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, PitchDeckMeta>) : {};
    map[strategyId] = { ...meta, updatedAtUtc: new Date().toISOString() };
    window.localStorage.setItem(PITCH_META_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export interface PitchExportGateInput {
  sourceType: BacktestRunSummary['sourceType'] | string;
  evidenceLevel: EvidenceScorecardResult['level'];
  expectancyUsd: number | null;
  tradeCount: number;
  hasBootstrap: boolean;
  hasMonteCarlo: boolean;
  hasWalkForward: boolean;
  hasCostStress: boolean;
}

export interface PitchExportGateResult {
  canExportInvestor: boolean;
  blockers: string[];
}

/**
 * Blocks "Investor" export with explicit reasons when:
 *   - Data is synthetic
 *   - Evidence Scorecard level is Insufficient
 *   - Expectancy per trade is not positive
 *   - Key validation tests have not been run (bootstrap, Monte Carlo, walk-forward, cost stress)
 */
export function evaluatePitchExportGate(input: PitchExportGateInput): PitchExportGateResult {
  const blockers: string[] = [];

  if (input.sourceType === 'synthetic') {
    blockers.push('Data source is synthetic (test fixture data cannot be exported for investors).');
  }
  if (input.evidenceLevel === 'Insufficient') {
    blockers.push('Evidence Scorecard level is Insufficient.');
  }
  if (input.tradeCount === 0) {
    blockers.push('Zero closed trades recorded in this run.');
  }
  if (input.expectancyUsd === null || !Number.isFinite(input.expectancyUsd) || input.expectancyUsd <= 0) {
    blockers.push(
      input.expectancyUsd === null || !Number.isFinite(input.expectancyUsd)
        ? 'Expectancy per trade is unavailable.'
        : `Expectancy per trade is not positive (${fmtSignedUsd(input.expectancyUsd)}).`
    );
  }
  const missingTests: string[] = [];
  if (!input.hasBootstrap) missingTests.push('Bootstrap 95% CI');
  if (!input.hasMonteCarlo) missingTests.push('Monte Carlo drawdown');
  if (!input.hasWalkForward) missingTests.push('Walk-forward windows');
  if (!input.hasCostStress) missingTests.push('Cost stress grid');
  if (missingTests.length > 0) {
    blockers.push(`Key tests not run: ${missingTests.join(', ')}.`);
  }

  return {
    canExportInvestor: blockers.length === 0,
    blockers,
  };
}

export interface PnlReconciliation {
  initialCapital: number;
  endingEquity: number;
  closedTradePnl: number;
  openPositionPnl: number;
  otherCashItems?: number;
  openEntryFees?: number;
  openSwap?: number;
  totalAccountPnl: number;
  reconciledSum: number;
  diffCents: number;
  isReconciled: boolean;
  hasOpenPosition: boolean;
  openPositionQty: number;
}

/**
 * Separates closed-trade net P&L from end-of-window open-position unrealized P&L
 * (and open-position entry fees / swap when canonical reconciliation is provided)
 * so that closedTradePnl + openPositionPnl + otherCashItems strictly equals totalAccountPnl.
 */
export function computePnlReconciliation(input: {
  initialCapital: number;
  trades: Array<Pick<Trade, 'netPnl'>>;
  equityCurve: Array<Pick<EquitySnapshot, 'equity' | 'realisedPnl' | 'unrealisedPnl' | 'positionQty'>>;
  reportedNetPnl?: number;
  canonical?: import('../../types/quant').ReconciliationReport;
}): PnlReconciliation {
  if (input.canonical) {
    const c = input.canonical;
    const totalAccountPnl = c.finalEquity - c.startingCapital;
    const reconciledSum = c.closedNetPnl + c.openUnrealisedPnl + c.otherCashItems;
    return {
      initialCapital: c.startingCapital,
      endingEquity: c.finalEquity,
      closedTradePnl: c.closedNetPnl,
      openPositionPnl: c.openUnrealisedPnl,
      otherCashItems: c.otherCashItems,
      openEntryFees: c.openEntryFees,
      openSwap: c.openSwap,
      totalAccountPnl,
      reconciledSum,
      diffCents: c.diffCents,
      isReconciled: c.passed,
      hasOpenPosition: c.hasOpenPosition,
      openPositionQty: c.openPositionQty,
    };
  }

  const initialCapital = Number.isFinite(input.initialCapital) ? input.initialCapital : 0;
  const closedTradePnl = input.trades.reduce((acc, t) => acc + (Number.isFinite(t.netPnl) ? t.netPnl : 0), 0);
  const lastSnap = input.equityCurve.length > 0 ? input.equityCurve[input.equityCurve.length - 1] : null;
  const endingEquity = lastSnap
    ? lastSnap.equity
    : initialCapital + (Number.isFinite(input.reportedNetPnl) ? (input.reportedNetPnl as number) : closedTradePnl);

  const totalAccountPnl = endingEquity - initialCapital;
  const openPositionPnl = lastSnap && Math.abs(lastSnap.unrealisedPnl) > 1e-6
    ? lastSnap.unrealisedPnl
    : totalAccountPnl - closedTradePnl;

  // Residual between snapshot-reported unrealized and (total - closed)
  const reconciledSum = closedTradePnl + openPositionPnl;
  const diffCents = Math.round((totalAccountPnl - reconciledSum) * 100);
  const openPositionQty = lastSnap?.positionQty ?? 0;

  return {
    initialCapital,
    endingEquity,
    closedTradePnl,
    openPositionPnl,
    otherCashItems: 0,
    totalAccountPnl,
    reconciledSum,
    diffCents,
    isReconciled: Math.abs(diffCents) <= 1,
    hasOpenPosition: Math.abs(openPositionPnl) >= 0.01 || Math.abs(openPositionQty) > 0,
    openPositionQty,
  };
}

/**
 * Resolves a non-blank date range for the run by falling back across
 * config dates → dataset manifest dates → equity curve timestamps → bar timestamps.
 */
export function resolveRunDateRange(input: {
  run: Pick<BacktestRunSummary, 'config'>;
  dataset?: Pick<DatasetManifest, 'dateStartUtc' | 'dateEndUtc'>;
  equityCurve?: Array<{ timestampUtc: string }>;
  bars?: Array<{ timestampUtc: string }>;
}): { start: string; end: string; label: string } {
  const clean = (s?: string | null) => {
    const t = (s ?? '').trim();
    return t.length >= 10 ? t.slice(0, 10) : '';
  };

  const start =
    clean(input.run.config.startDateUtc) ||
    clean(input.dataset?.dateStartUtc) ||
    clean(input.equityCurve?.[0]?.timestampUtc) ||
    clean(input.bars?.[0]?.timestampUtc);

  const lastCurve = input.equityCurve && input.equityCurve.length > 0 ? input.equityCurve[input.equityCurve.length - 1] : undefined;
  const lastBar = input.bars && input.bars.length > 0 ? input.bars[input.bars.length - 1] : undefined;

  const end =
    clean(input.run.config.endDateUtc) ||
    clean(input.dataset?.dateEndUtc) ||
    clean(lastCurve?.timestampUtc) ||
    clean(lastBar?.timestampUtc);

  const label = start && end ? `${start} to ${end}` : start || end || 'Date range unavailable';
  return { start, end, label };
}

export function resolvePitchDataSourceLabel(
  sourceType: BacktestRunSummary['sourceType'] | string,
  dataset?: Pick<DatasetManifest, 'provider' | 'sourceLabel' | 'sourceType'>
): string {
  if (sourceType === 'synthetic' || dataset?.sourceType === 'synthetic') {
    return 'Synthetic data (simulation fixture only)';
  }
  if (dataset?.provider === 'dukascopy-node') return 'Dukascopy historical bid/ask';
  if (dataset?.provider === 'mt5-bridge' || dataset?.provider === 'csv-mt5') return 'MetaTrader 5 broker history';
  if (dataset?.sourceLabel?.trim()) return dataset.sourceLabel.trim();
  return sourceType === 'imported' ? 'Imported historical data' : 'Historical market data';
}

export interface AllocationModelInput {
  allocationUsd: number;
  baseInitialCapital: number;
  riskScale: number; // linear leverage/sizing multiplier e.g. 0.5x to 3.0x
  mgmtFeeAnnualPct: number; // e.g. 2.0 (%)
  perfFeePct: number; // e.g. 20.0 (%)
  highWaterMark: boolean;
  equityPoints: Array<{ timestampUtc: string; equity: number }>;
}

export interface AllocationCurvePoint {
  label: string;
  grossEquity: number;
  netEquity: number;
  grossReturnPct: number;
  netReturnPct: number;
}

export interface AllocationModelResult {
  allocationUsd: number;
  riskScale: number;
  yearsObserved: number;
  grossEndingEquity: number;
  netEndingEquity: number;
  grossPnl: number;
  netPnl: number;
  grossReturnPct: number;
  netReturnPct: number;
  grossCagrPct: number | null;
  netCagrPct: number | null;
  mgmtFeesTotal: number;
  perfFeesTotal: number;
  totalFees: number;
  grossMaxDdPct: number;
  netMaxDdPct: number;
  grossMaxDdUsd: number;
  netMaxDdUsd: number;
  curve: AllocationCurvePoint[];
}

/**
 * Pure linear scaling & annual management/performance fee simulation across the observed equity curve.
 * Does not model market impact, liquidity constraints, margin calls, or compounding differences.
 */
export function computeInvestorAllocationModel(input: AllocationModelInput): AllocationModelResult {
  const allocation = Math.max(1000, Number.isFinite(input.allocationUsd) ? input.allocationUsd : 100_000);
  const baseCap = Math.max(1, input.baseInitialCapital);
  const scale = Math.max(0.1, Math.min(10, Number.isFinite(input.riskScale) ? input.riskScale : 1));
  const mgmtRate = Math.max(0, Math.min(10, input.mgmtFeeAnnualPct)) / 100;
  const perfRate = Math.max(0, Math.min(50, input.perfFeePct)) / 100;
  const pts = input.equityPoints;

  if (pts.length < 2) {
    return {
      allocationUsd: allocation,
      riskScale: scale,
      yearsObserved: 0,
      grossEndingEquity: allocation,
      netEndingEquity: allocation,
      grossPnl: 0,
      netPnl: 0,
      grossReturnPct: 0,
      netReturnPct: 0,
      grossCagrPct: null,
      netCagrPct: null,
      mgmtFeesTotal: 0,
      perfFeesTotal: 0,
      totalFees: 0,
      grossMaxDdPct: 0,
      netMaxDdPct: 0,
      grossMaxDdUsd: 0,
      netMaxDdUsd: 0,
      curve: [],
    };
  }

  const byDay = new Map<string, number>();
  for (const p of pts) {
    byDay.set(p.timestampUtc.slice(0, 10), p.equity);
  }
  const days = Array.from(byDay.keys()).sort();
  if (days.length === 0) {
    return computeInvestorAllocationModel({ ...input, equityPoints: [] });
  }

  let prevGrossEq = allocation;
  let netEq = allocation;
  let hwm = allocation;
  let mgmtFeesTotal = 0;
  let perfFeesTotal = 0;
  let grossPeak = allocation;
  let netPeak = allocation;
  let grossMaxDdUsd = 0;
  let grossMaxDdPct = 0;
  let netMaxDdUsd = 0;
  let netMaxDdPct = 0;

  let currentYear = days[0].slice(0, 4);
  let yearStartNetBeforePerf = allocation;
  const curve: AllocationCurvePoint[] = [];

  for (let i = 0; i < days.length; i++) {
    const day = days[i];
    const baseEq = byDay.get(day)!;
    const baseCumRet = (baseEq - baseCap) / baseCap;
    const scaledGrossEq = Math.max(0, allocation * (1 + baseCumRet * scale));
    const stepPnl = scaledGrossEq - prevGrossEq;
    prevGrossEq = scaledGrossEq;

    let dtDays = 0;
    if (i > 0) {
      const prevMs = Date.parse(days[i - 1]);
      const curMs = Date.parse(day);
      dtDays = Number.isFinite(prevMs) && Number.isFinite(curMs) ? Math.max(0, (curMs - prevMs) / 86_400_000) : 1;
    }
    const mgmtFee = netEq * mgmtRate * (dtDays / 365);
    mgmtFeesTotal += mgmtFee;
    netEq = Math.max(0, netEq + stepPnl - mgmtFee);

    const year = day.slice(0, 4);
    const isLast = i === days.length - 1;
    const yearChanged = year !== currentYear;

    if (yearChanged || isLast) {
      const hurdleBase = input.highWaterMark ? hwm : yearStartNetBeforePerf;
      const gain = netEq - hurdleBase;
      if (gain > 0 && perfRate > 0) {
        const pf = gain * perfRate;
        perfFeesTotal += pf;
        netEq = Math.max(0, netEq - pf);
      }
      if (netEq > hwm) hwm = netEq;
      yearStartNetBeforePerf = netEq;
      currentYear = year;
    }

    if (scaledGrossEq > grossPeak) grossPeak = scaledGrossEq;
    const gDdUsd = grossPeak - scaledGrossEq;
    const gDdPct = grossPeak > 0 ? (gDdUsd / grossPeak) * 100 : 0;
    if (gDdUsd > grossMaxDdUsd) grossMaxDdUsd = gDdUsd;
    if (gDdPct > grossMaxDdPct) grossMaxDdPct = gDdPct;

    if (netEq > netPeak) netPeak = netEq;
    const nDdUsd = netPeak - netEq;
    const nDdPct = netPeak > 0 ? (nDdUsd / netPeak) * 100 : 0;
    if (nDdUsd > netMaxDdUsd) netMaxDdUsd = nDdUsd;
    if (nDdPct > netMaxDdPct) netMaxDdPct = nDdPct;

    curve.push({
      label: day,
      grossEquity: scaledGrossEq,
      netEquity: netEq,
      grossReturnPct: ((scaledGrossEq - allocation) / allocation) * 100,
      netReturnPct: ((netEq - allocation) / allocation) * 100,
    });
  }

  const startMs = Date.parse(days[0]);
  const endMs = Date.parse(days[days.length - 1]);
  const spanDays = Number.isFinite(startMs) && Number.isFinite(endMs) ? Math.max(0, (endMs - startMs) / 86_400_000) : 0;
  const yearsObserved = spanDays / 365.25;

  const grossEndingEquity = prevGrossEq;
  const netEndingEquity = netEq;
  const grossPnl = grossEndingEquity - allocation;
  const netPnl = netEndingEquity - allocation;
  const grossReturnPct = (grossPnl / allocation) * 100;
  const netReturnPct = (netPnl / allocation) * 100;

  const grossCagrPct =
    yearsObserved >= 0.25 && grossEndingEquity > 0
      ? (Math.pow(grossEndingEquity / allocation, 1 / yearsObserved) - 1) * 100
      : null;
  const netCagrPct =
    yearsObserved >= 0.25 && netEndingEquity > 0
      ? (Math.pow(netEndingEquity / allocation, 1 / yearsObserved) - 1) * 100
      : null;

  return {
    allocationUsd: allocation,
    riskScale: scale,
    yearsObserved,
    grossEndingEquity,
    netEndingEquity,
    grossPnl,
    netPnl,
    grossReturnPct,
    netReturnPct,
    grossCagrPct,
    netCagrPct,
    mgmtFeesTotal,
    perfFeesTotal,
    totalFees: mgmtFeesTotal + perfFeesTotal,
    grossMaxDdPct,
    netMaxDdPct,
    grossMaxDdUsd,
    netMaxDdUsd,
    curve,
  };
}

export interface MonthlyMatrixRow {
  year: number;
  months: Array<number | null>;
  ytdPnl: number;
  ytdPct: number;
  tradeCount: number;
}

export interface MonthlyReturnsMatrix {
  rows: MonthlyMatrixRow[];
  profitableMonths: number;
  totalActiveMonths: number;
  profitableMonthsPct: number | null;
  bestMonth: { label: string; netPnl: number } | null;
  worstMonth: { label: string; netPnl: number } | null;
}

export function computeMonthlyReturnsMatrix(
  trades: Array<{ exitTimeUtc: string; netPnl: number }>,
  initialCapital: number
): MonthlyReturnsMatrix {
  const cap = Math.max(1, initialCapital);
  if (trades.length === 0) {
    return {
      rows: [],
      profitableMonths: 0,
      totalActiveMonths: 0,
      profitableMonthsPct: null,
      bestMonth: null,
      worstMonth: null,
    };
  }

  const byYear = new Map<number, { months: Array<number | null>; tradeCount: number }>();
  for (const t of trades) {
    const dt = t.exitTimeUtc.slice(0, 7);
    const year = Number(dt.slice(0, 4));
    const monthIdx = Number(dt.slice(5, 7)) - 1;
    if (!Number.isFinite(year) || !Number.isFinite(monthIdx) || monthIdx < 0 || monthIdx > 11) continue;
    let row = byYear.get(year);
    if (!row) {
      row = { months: Array(12).fill(null), tradeCount: 0 };
      byYear.set(year, row);
    }
    row.months[monthIdx] = (row.months[monthIdx] ?? 0) + t.netPnl;
    row.tradeCount += 1;
  }

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const years = Array.from(byYear.keys()).sort((a, b) => a - b);
  let profitableMonths = 0;
  let totalActiveMonths = 0;
  let bestMonth: { label: string; netPnl: number } | null = null;
  let worstMonth: { label: string; netPnl: number } | null = null;

  const rows: MonthlyMatrixRow[] = years.map((year) => {
    const rec = byYear.get(year)!;
    let ytdPnl = 0;
    rec.months.forEach((val, idx) => {
      if (val === null) return;
      ytdPnl += val;
      totalActiveMonths += 1;
      if (val > 0) profitableMonths += 1;
      const label = `${monthNames[idx]} ${year}`;
      if (!bestMonth || val > bestMonth.netPnl) bestMonth = { label, netPnl: val };
      if (!worstMonth || val < worstMonth.netPnl) worstMonth = { label, netPnl: val };
    });
    return {
      year,
      months: rec.months,
      ytdPnl,
      ytdPct: (ytdPnl / cap) * 100,
      tradeCount: rec.tradeCount,
    };
  });

  return {
    rows,
    profitableMonths,
    totalActiveMonths,
    profitableMonthsPct: totalActiveMonths > 0 ? (profitableMonths / totalActiveMonths) * 100 : null,
    bestMonth,
    worstMonth,
  };
}

export interface PitchQaItem {
  id: string;
  question: string;
  answer: string;
  metricBadge: string;
}

export interface PitchQaInput {
  tradeCount: number;
  sharpeRatio: number | null;
  psrPct: number | null;
  dsrPct: number | null;
  dsrTrialsN: number | null;
  deduplicatedReruns: number;
  wfe: number | null;
  oosProfitablePct: number | null;
  holdoutSealed: boolean;
  holdoutContaminatedAtUtc: string | null;
  holdoutToIsRatio: number | null;
  expectancyUsd: number;
  expectancy2xCostsUsd: number | null;
  breakEvenExtraTicks: number | null;
  expectancyExclTop3Usd: number | null;
  expectancyExclTop1Usd: number | null;
  maxDrawdownPct: number;
  maxDrawdownAbs: number;
  mcP95DdPct: number | null;
  ulcerIndex: number | null;
  profitableYearsPct: number | null;
  yearCount: number;
  paperWeeks: number;
  paperTrades: number;
  paperLiveExpectancyUsd: number | null;
}

const fmtSignedUsd = (v: number | null): string =>
  v === null || !Number.isFinite(v) ? 'N/A' : `${v >= 0 ? '+' : '−'}$${Math.abs(v).toFixed(2)}`;

export function buildPitchQaItems(input: PitchQaInput): PitchQaItem[] {
  const dsrText =
    input.dsrPct !== null && input.dsrTrialsN !== null
      ? `Deflated Sharpe Ratio (DSR) is ${input.dsrPct.toFixed(1)}% across N=${input.dsrTrialsN} logged distinct variants (${input.deduplicatedReruns} exact rerun(s) deduplicated).`
      : 'DSR is currently marked not applicable because fewer than 2 distinct finite variants are logged for the same period/symbol.';

  const wfText =
    input.wfe !== null
      ? `Walk-forward efficiency measures ${input.wfe.toFixed(2)} with ${input.oosProfitablePct !== null ? `${input.oosProfitablePct.toFixed(0)}%` : 'N/A'} of out-of-sample windows profitable.`
      : 'Walk-forward efficiency windows have not been logged for this run yet.';

  const holdoutText = input.holdoutSealed
    ? 'The reserved holdout segment remains sealed to prevent selection bias during research.'
    : input.holdoutContaminatedAtUtc
    ? `Holdout was unsealed on ${input.holdoutContaminatedAtUtc.slice(0, 10)}; any re-tuning afterward introduces contamination risk, which is disclosed on the scorecard.`
    : input.holdoutToIsRatio !== null
    ? `Frozen holdout-to-in-sample ratio is ${input.holdoutToIsRatio.toFixed(2)}x.`
    : 'Holdout tail evaluation has not been executed yet.';

  return [
    {
      id: 'qa_overfit',
      question: 'How do you guard against overfitting and data-mining bias?',
      answer: `${dsrText} ${wfText} ${holdoutText} Note that N reflects only logged variants; unlogged ideas are not counted.`,
      metricBadge: input.dsrPct !== null ? `DSR ${input.dsrPct.toFixed(1)}%` : input.psrPct !== null ? `PSR ${input.psrPct.toFixed(1)}%` : 'Audit pending',
    },
    {
      id: 'qa_costs',
      question: 'What happens if live slippage and commissions are significantly worse than simulated?',
      answer: `Baseline expectancy is ${fmtSignedUsd(input.expectancyUsd)} per trade. Under 2x fees plus 1 extra tick of slippage per side, expectancy shifts to ${fmtSignedUsd(input.expectancy2xCostsUsd)}. Break-even extra slippage capacity is ${input.breakEvenExtraTicks !== null ? `${input.breakEvenExtraTicks.toFixed(2)} ticks/side` : 'N/A'}.`,
      metricBadge: input.expectancy2xCostsUsd !== null ? `2x Cost ${fmtSignedUsd(input.expectancy2xCostsUsd)}` : 'N/A',
    },
    {
      id: 'qa_outliers',
      question: 'Could a handful of lucky outlier trades explain the historical return?',
      answer: `Removing the single best trade leaves expectancy at ${fmtSignedUsd(input.expectancyExclTop1Usd)}. Removing the best 3 trades leaves expectancy at ${fmtSignedUsd(input.expectancyExclTop3Usd)} across ${input.tradeCount} total closed trades. Investors should examine whether positive expectancy survives outlier removal.`,
      metricBadge: input.expectancyExclTop3Usd !== null ? `Ex-Top3 ${fmtSignedUsd(input.expectancyExclTop3Usd)}` : 'N/A',
    },
    {
      id: 'qa_drawdown',
      question: 'What is the realistic downside scenario investors should prepare for?',
      answer: `Historical peak-to-trough max drawdown was ${input.maxDrawdownPct.toFixed(2)}% ($${Math.abs(input.maxDrawdownAbs).toFixed(0)})${input.ulcerIndex !== null ? ` with an Ulcer Index of ${input.ulcerIndex.toFixed(2)}` : ''}. ${input.mcP95DdPct !== null ? `Monte Carlo 95th-percentile simulated drawdown is ${input.mcP95DdPct.toFixed(2)}%.` : 'Run the Monte Carlo simulation in the Confidence tab to populate P95 drawdown estimates.'} Historical drawdowns are routinely exceeded out of sample.`,
      metricBadge: input.mcP95DdPct !== null ? `MC P95 ${input.mcP95DdPct.toFixed(1)}%` : `Max DD ${input.maxDrawdownPct.toFixed(1)}%`,
    },
    {
      id: 'qa_consistency',
      question: 'Does the strategy work across market cycles or rely on a single year?',
      answer: `Across ${input.yearCount} observed calendar year(s), ${input.profitableYearsPct !== null ? `${input.profitableYearsPct.toFixed(0)}%` : 'N/A'} finished net positive. See Appendix A (Monthly Returns Matrix) and Appendix C (Volatility Terciles) for regime sensitivity.`,
      metricBadge: input.profitableYearsPct !== null ? `${input.profitableYearsPct.toFixed(0)}% +yrs` : `${input.yearCount} yr(s)`,
    },
    {
      id: 'qa_live',
      question: 'How does forward paper or live execution compare to backtest assumptions?',
      answer:
        input.paperTrades > 0
          ? `${input.paperWeeks} week(s) logged with ${input.paperTrades} paper/live trades at ${fmtSignedUsd(input.paperLiveExpectancyUsd)} average expectancy versus ${fmtSignedUsd(input.expectancyUsd)} backtest expectancy. Ongoing forward observation is required before scaling capital.`
          : 'Zero forward paper/live trades have been logged for this strategy yet. Complete paper replay or shadow sessions in the Paper Desk and sync them to track execution drift prior to external capital allocation.',
      metricBadge: input.paperTrades > 0 ? `${input.paperTrades} live/paper` : 'Paper pending',
    },
  ];
}

export interface StandalonePitchDeckPayload {
  runId: string;
  strategyName: string;
  strategyVersion: string;
  category: string;
  symbol: string;
  timeframe: string;
  dateStart: string;
  dateEnd: string;
  datasetName: string;
  dataSourceLabel?: string;
  sourceType?: string;
  datasetFingerprint: string;
  codeHash: string;
  engineVersion: string;
  parameters: string;
  feesSummary: string;
  executionTiming: string;
  ambiguousBarRule: string;
  seed: number | string;
  initialCapital: number;
  meta: PitchDeckMeta;
  pnlReconciliation?: PnlReconciliation;
  benchmarkReturnPct?: number | null;
  strategyRulesPlain?: Array<{ label: string; value: string }>;
  failureModes?: Array<{ title: string; detail: string; status: string }>;
  metrics: {
    netPnl: number;
    returnPct: number;
    cagrPct: number | null;
    sharpeRatio: number | null;
    sortinoRatio: number | null;
    calmarRatio: number | null;
    maxDrawdownPct: number;
    maxDrawdownAbs: number;
    profitFactor: number | null;
    winRatePct: number;
    payoffRatio: number | null;
    expectancyUsd: number;
    tradeCount: number;
    exposurePct: number;
    recoveryFactorLabel: string;
    sqn: number | null;
    skewness: number | null;
    excessKurtosis: number | null;
    tailRatio: number | null;
    ulcerIndex: number | null;
  };
  rigor: {
    psrPct: number | null;
    dsrPct: number | null;
    dsrTrialsN: number | null;
    dsrSr0: number | null;
    dsrV: number | null;
    dsrT: number | null;
    deduplicatedReruns: number;
    bsExpLow95: number | null;
    bsExpHigh95: number | null;
    mcP95DdPct: number | null;
    wfe: number | null;
    oosProfitablePct: number | null;
    paramClassification: string;
    paramStabilityScore: number | null;
    holdoutStatus: string;
  };
  equityPoints: Array<{ timestampUtc: string; equity: number; drawdownPct: number; benchmarkEquity?: number }>;
  monthlyMatrix: MonthlyReturnsMatrix;
  histogram: Array<{ label: string; count: number; isPositive: boolean }>;
  concentration: Array<{ label: string; expectancyUsd: number | null; netPnl: number | null; tradeCount: number }>;
  stressRows: Array<{ label: string; expectancyUsd: number; netPnl: number }>;
  allocationSample: AllocationModelResult;
  scorecard: EvidenceScorecardResult;
  qaItems: PitchQaItem[];
  generatedAtUtc?: string;
}

function esc(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function svgEquityVsBenchmark(
  points: Array<{ timestampUtc: string; equity: number; benchmarkEquity?: number }>,
  initialCapital: number
): string {
  const w = 960;
  const h = 300;
  const padL = 68;
  const padR = 18;
  const padT = 18;
  const padB = 34;
  if (points.length < 2) {
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="display:block"><rect width="${w}" height="${h}" fill="var(--bg2)" stroke="var(--bdr)"/><text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="var(--mut)" font-size="13">Insufficient equity points</text></svg>`;
  }
  const step = Math.max(1, Math.ceil(points.length / 240));
  const sampled = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  const hasBench = sampled.some((p) => typeof p.benchmarkEquity === 'number' && Number.isFinite(p.benchmarkEquity));
  const allVals = sampled.flatMap((p) =>
    hasBench && typeof p.benchmarkEquity === 'number' ? [p.equity, p.benchmarkEquity] : [p.equity]
  );
  const minE = [...allVals].reduce((a, b) => Math.min(a, b), Infinity);
  const maxE = [...allVals].reduce((a, b) => Math.max(a, b), -Infinity);
  const span = Math.max(1, maxE - minE);
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const sx = (i: number) => padL + (i / Math.max(1, sampled.length - 1)) * pw;
  const sy = (v: number) => padT + ph - ((v - minE) / span) * ph;
  const stratPts = sampled.map((p, i) => `${sx(i).toFixed(1)},${sy(p.equity).toFixed(1)}`).join(' ');
  const benchPts = hasBench
    ? sampled
        .map((p, i) =>
          typeof p.benchmarkEquity === 'number' && Number.isFinite(p.benchmarkEquity)
            ? `${sx(i).toFixed(1)},${sy(p.benchmarkEquity).toFixed(1)}`
            : ''
        )
        .filter(Boolean)
        .join(' ')
    : '';
  const endPos = sampled[sampled.length - 1].equity >= initialCapital;
  const col = endPos ? 'var(--gain)' : 'var(--loss)';
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = minE + t * span;
    const y = sy(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="var(--rule)" stroke-dasharray="3,3"/>
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--mut)">$${Math.round(val).toLocaleString()}</text>`;
  }).join('');
  const d0 = sampled[0].timestampUtc.slice(0, 10) || 'Start';
  const dm = sampled[Math.floor(sampled.length / 2)].timestampUtc.slice(0, 10) || '';
  const d1 = sampled[sampled.length - 1].timestampUtc.slice(0, 10) || 'End';
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="display:block">
    <rect width="${w}" height="${h}" fill="var(--bg2)" stroke="var(--bdr)"/>
    ${yTicks}
    ${hasBench ? `<polyline points="${benchPts}" fill="none" stroke="var(--mut)" stroke-width="1.6" stroke-dasharray="5,4"/>` : ''}
    <polyline points="${stratPts}" fill="none" stroke="${col}" stroke-width="2.4"/>
    <text x="${padL}" y="${h - 10}" font-size="10" fill="var(--mut)">${esc(d0)}</text>
    <text x="${(padL + pw / 2).toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10" fill="var(--mut)">${esc(dm)}</text>
    <text x="${w - padR}" y="${h - 10}" text-anchor="end" font-size="10" fill="var(--mut)">${esc(d1)}</text>
    <text x="${padL + 10}" y="${padT + 14}" font-size="11" font-weight="700" fill="${col}">— Strategy ($${Math.round(sampled[sampled.length - 1].equity).toLocaleString()})</text>
    ${hasBench ? `<text x="${padL + 210}" y="${padT + 14}" font-size="11" fill="var(--mut)">-- Buy &amp; Hold Benchmark</text>` : ''}
  </svg>`;
}

function svgDrawdown(points: Array<{ timestampUtc: string; drawdownPct: number }>): string {
  const w = 960;
  const h = 250;
  const padL = 62;
  const padR = 18;
  const padT = 16;
  const padB = 34;
  if (points.length < 2) return `<svg viewBox="0 0 ${w} ${h}" width="100%"><rect width="${w}" height="${h}" fill="var(--bg2)" stroke="var(--bdr)"/></svg>`;
  const step = Math.max(1, Math.ceil(points.length / 240));
  const sampled = points.filter((_, i) => i % step === 0 || i === points.length - 1);
  const maxDd = [1, ...sampled.map((p) => Math.abs(p.drawdownPct))].reduce((a, b) => Math.max(a, b), -Infinity);
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const sx = (i: number) => padL + (i / Math.max(1, sampled.length - 1)) * pw;
  const sy = (d: number) => padT + (Math.abs(d) / maxDd) * ph;
  const poly = sampled.map((p, i) => `${sx(i).toFixed(1)},${sy(p.drawdownPct).toFixed(1)}`).join(' ');
  const yTicks = [0, 0.5, 1].map((t) => {
    const val = t * maxDd;
    const y = padT + t * ph;
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="var(--rule)" stroke-dasharray="3,3"/>
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--mut)">−${val.toFixed(1)}%</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="display:block">
    <rect width="${w}" height="${h}" fill="var(--bg2)" stroke="var(--bdr)"/>
    ${yTicks}
    <polygon points="${padL},${padT} ${poly} ${w - padR},${padT}" fill="var(--loss)" fill-opacity="0.22" stroke="var(--loss)" stroke-width="1.6"/>
    <text x="${padL}" y="${h - 10}" font-size="10" fill="var(--mut)">${esc(sampled[0].timestampUtc.slice(0, 10) || 'Start')}</text>
    <text x="${w - padR}" y="${h - 10}" text-anchor="end" font-size="10" fill="var(--mut)">${esc(sampled[sampled.length - 1].timestampUtc.slice(0, 10) || 'End')}</text>
  </svg>`;
}

function svgHist(bins: Array<{ label: string; count: number; isPositive: boolean }>): string {
  const w = 480;
  const h = 180;
  if (bins.length === 0) return '';
  const maxC = [1, ...bins.map((b) => b.count)].reduce((a, b) => Math.max(a, b), -Infinity);
  const bw = (w - 46) / bins.length;
  const rects = bins
    .map((b, i) => {
      const bh = (b.count / maxC) * (h - 40);
      const x = 34 + i * bw + 1;
      const y = h - 24 - bh;
      const fill = b.isPositive ? 'var(--gain)' : 'var(--loss)';
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(2, bw - 2).toFixed(1)}" height="${Math.max(1, bh).toFixed(1)}" fill="${fill}" fill-opacity="0.82"><title>${esc(b.label)}: ${b.count} trade(s)</title></rect>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="display:block">
    <rect width="${w}" height="${h}" fill="var(--bg2)" stroke="var(--bdr)"/>
    <text x="28" y="20" text-anchor="end" font-size="9" fill="var(--mut)">${maxC}</text>
    <text x="28" y="${h - 24}" text-anchor="end" font-size="9" fill="var(--mut)">0</text>
    ${rects}
    <text x="34" y="${h - 8}" font-size="9" fill="var(--mut)">${esc(bins[0]?.label ?? '')}</text>
    <text x="${w - 12}" y="${h - 8}" font-size="9" text-anchor="end" fill="var(--mut)">${esc(bins[bins.length - 1]?.label ?? '')}</text>
  </svg>`;
}

export function buildStandalonePitchDeckHtml(
  p: StandalonePitchDeckPayload,
  mode: PitchExportMode = 'internal_draft'
): string {
  const isDraft = mode === 'internal_draft';
  const gen = p.generatedAtUtc ?? new Date().toISOString();
  const firm = p.meta.firmName.trim() || `${p.strategyName}`;
  const dataSource = p.dataSourceLabel || (p.sourceType === 'synthetic' ? 'Synthetic data (simulation fixture only)' : p.datasetName);
  const dateLabel =
    p.dateStart && p.dateEnd
      ? `${p.dateStart.slice(0, 10)} to ${p.dateEnd.slice(0, 10)}`
      : p.equityPoints.length > 0
      ? `${p.equityPoints[0].timestampUtc.slice(0, 10)} to ${p.equityPoints[p.equityPoints.length - 1].timestampUtc.slice(0, 10)}`
      : 'Date range unavailable';

  const recon = p.pnlReconciliation ?? {
    initialCapital: p.initialCapital,
    endingEquity: p.initialCapital + p.metrics.netPnl,
    closedTradePnl: p.metrics.netPnl,
    openPositionPnl: 0,
    totalAccountPnl: p.metrics.netPnl,
    reconciledSum: p.metrics.netPnl,
    diffCents: 0,
    isReconciled: true,
    hasOpenPosition: false,
    openPositionQty: 0,
  };

  const thesis =
    p.meta.thesisHeadline.trim() ||
    `Rule-based ${p.category.replace('_', ' ')} strategy on ${p.symbol} (${p.timeframe}) across ${p.metrics.tradeCount} closed trades.`;
  const edgeText = p.meta.edgeHypothesis.trim() || p.meta.executiveSummary.trim() || '';

  const draftWm = isDraft
    ? `<div class="wm">INTERNAL DRAFT — NOT FOR INVESTOR DISTRIBUTION</div>`
    : '';
  const modeTag = isDraft ? ' · INTERNAL DRAFT' : ' · INVESTOR EDITION';

  // Build user-only Ask rows (never invent terms!)
  const askRows: Array<[string, string]> = [];
  if (p.meta.targetRaiseLabel.trim()) askRows.push(['Target Raise', p.meta.targetRaiseLabel.trim()]);
  if (p.meta.minAllocationUsd !== null && Number.isFinite(p.meta.minAllocationUsd)) {
    askRows.push(['Minimum Allocation', `$${p.meta.minAllocationUsd.toLocaleString()}`]);
  }
  if (p.meta.mgmtFeeAnnualPct !== null && Number.isFinite(p.meta.mgmtFeeAnnualPct)) {
    askRows.push(['Management Fee', `${p.meta.mgmtFeeAnnualPct}% / yr`]);
  }
  if (p.meta.perfFeePct !== null && Number.isFinite(p.meta.perfFeePct)) {
    askRows.push(['Performance Fee', `${p.meta.perfFeePct}%`]);
  }
  if (p.meta.liquidityTerms.trim()) askRows.push(['Redemption / Liquidity', p.meta.liquidityTerms.trim()]);
  if (p.meta.custodianBroker.trim()) askRows.push(['Custodian / Broker', p.meta.custodianBroker.trim()]);
  if (p.meta.allocationUseNote.trim()) askRows.push(['Mandate Notes', p.meta.allocationUseNote.trim()]);

  // Build user-only Team rows
  const teamRows: Array<[string, string]> = [];
  if (p.meta.presenterName.trim()) teamRows.push(['Lead / Presenter', p.meta.presenterName.trim()]);
  if (p.meta.presenterTitle.trim()) teamRows.push(['Role', p.meta.presenterTitle.trim()]);
  if (p.meta.firmName.trim()) teamRows.push(['Firm / Desk', p.meta.firmName.trim()]);
  if (p.meta.contactEmail.trim()) teamRows.push(['Contact', p.meta.contactEmail.trim()]);
  if (p.meta.teamBio.trim()) teamRows.push(['Background', p.meta.teamBio.trim()]);

  // Plain-English rules
  const ruleRows: Array<{ label: string; value: string }> =
    p.strategyRulesPlain && p.strategyRulesPlain.length > 0
      ? p.strategyRulesPlain
      : [
          { label: 'Instrument & Timeframe', value: `${p.symbol} · ${p.timeframe}` },
          { label: 'Execution Timing', value: p.executionTiming },
          { label: 'Ambiguous Bar Rule', value: p.ambiguousBarRule },
          { label: 'Costs & Slippage', value: p.feesSummary },
        ];
  if (p.meta.riskGovernanceNote.trim()) {
    ruleRows.push({ label: 'Risk Controls (Entered)', value: p.meta.riskGovernanceNote.trim() });
  }

  const failureItems =
    p.failureModes && p.failureModes.length > 0
      ? p.failureModes
      : p.scorecard.checks
          .filter((c) => c.status === 'FAIL' || c.status === 'WARNING')
          .slice(0, 5)
          .map((c) => ({ title: c.label, detail: `${c.measured} vs ${c.threshold} (${c.status})`, status: c.status }));

  const monthCols = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const matrixHtml = p.monthlyMatrix.rows
    .map((r) => {
      const cells = r.months
        .map((v) =>
          v === null
            ? `<td style="text-align:right;color:var(--mut)">—</td>`
            : `<td style="text-align:right;color:${v >= 0 ? 'var(--gain)' : 'var(--loss)'};font-weight:600">${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(0)}</td>`
        )
        .join('');
      return `<tr><td style="font-weight:700">${r.year}</td>${cells}<td style="text-align:right;font-weight:700;color:${r.ytdPnl >= 0 ? 'var(--gain)' : 'var(--loss)'}">${r.ytdPct >= 0 ? '+' : ''}${r.ytdPct.toFixed(1)}%</td></tr>`;
    })
    .join('');

  const concHtml = p.concentration
    .map(
      (c) => `<tr><td>${esc(c.label)}</td><td style="text-align:right">${c.tradeCount}</td><td style="text-align:right">${c.netPnl !== null ? fmtSignedUsd(c.netPnl) : 'N/A'}</td><td style="text-align:right;font-weight:700">${fmtSignedUsd(c.expectancyUsd)}</td></tr>`
    )
    .join('');

  const stressHtml = p.stressRows
    .map(
      (s) => `<tr><td>${esc(s.label)}</td><td style="text-align:right">${fmtSignedUsd(s.netPnl)}</td><td style="text-align:right;font-weight:700">${fmtSignedUsd(s.expectancyUsd)}</td></tr>`
    )
    .join('');

  const scorecardHtml = p.scorecard.checks
    .map((c) => {
      const scCol = c.status === 'PASS' ? 'var(--gain)' : c.status === 'WARNING' ? 'var(--acc)' : c.status === 'FAIL' ? 'var(--loss)' : 'var(--mut)';
      return `<tr><td>${esc(c.category)}</td><td>${esc(c.label)}</td><td style="text-align:right;font-weight:600">${esc(c.measured)}</td><td style="text-align:right;color:var(--mut)">${esc(c.threshold)}</td><td style="text-align:center;font-weight:700;color:${scCol}">${esc(c.status)}</td></tr>`;
    })
    .join('');

  const qaHtml = p.qaItems
    .map(
      (q) => `<details style="border:1px solid var(--bdr);margin-bottom:5px;padding:6px 9px;background:var(--bg2)"><summary style="cursor:pointer;font-weight:700;display:flex;justify-content:space-between;gap:10px;font-size:11.5px"><span>${esc(q.question)}</span><span style="color:var(--acc);font-family:monospace;white-space:nowrap">${esc(q.metricBadge)}</span></summary><p style="margin:5px 0 0;color:var(--mut);font-size:11px;line-height:1.45">${esc(q.answer)}</p></details>`
    )
    .join('');

  const TOTAL_SLIDES = 12;

  const benchCompareText =
    p.benchmarkReturnPct !== null && p.benchmarkReturnPct !== undefined && Number.isFinite(p.benchmarkReturnPct)
      ? `${p.metrics.returnPct >= p.benchmarkReturnPct ? 'Outperformed' : 'Trailed'} buy-and-hold benchmark (${p.benchmarkReturnPct >= 0 ? '+' : ''}${p.benchmarkReturnPct.toFixed(2)}%)`
      : `Historical strategy curve (${p.metrics.returnPct >= 0 ? '+' : ''}${p.metrics.returnPct.toFixed(2)}%)`;

  return `<!DOCTYPE html>
<html lang="en" data-pitch-theme="paper">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(p.strategyName)} — Pitch Deck${isDraft ? ' (Internal Draft)' : ''} (${esc(p.runId)})</title>
<style>
  :root, [data-pitch-theme="paper"] { --bg:#fbf9f5; --bg2:#f3efe7; --bdr:#cfc7b8; --rule:#e4ddd0; --txt:#1c1917; --mut:#57534e; --acc:#1b365d; --gain:#0b6e35; --loss:#a61d24; --warn:#b45309; }
  [data-pitch-theme="dark"] { --bg:#080a0d; --bg2:#10141a; --bdr:#2a313b; --rule:#1c222a; --txt:#f1f5f9; --mut:#94a3b8; --acc:#ffa028; --gain:#00d26a; --loss:#ff4d4d; --warn:#f59e0b; }
  * { box-sizing:border-box; border-radius:0; }
  body { margin:0; background:var(--bg); color:var(--txt); font-family:"IBM Plex Sans",system-ui,-apple-system,sans-serif; }
  .mono { font-family:"IBM Plex Mono",ui-monospace,monospace; font-variant-numeric:tabular-nums; }
  .bar { position:sticky; top:0; z-index:30; display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 20px; background:var(--bg2); border-bottom:1px solid var(--bdr); }
  .bar button { background:var(--bg); color:var(--txt); border:1px solid var(--bdr); padding:4px 10px; font-size:11px; font-weight:600; cursor:pointer; }
  .bar button:hover { border-color:var(--acc); color:var(--acc); }
  .deck { max-width:1280px; margin:18px auto; padding:0 16px; }
  .slide { position:relative; display:none; aspect-ratio:16/9; width:100%; border:1px solid var(--bdr); background:var(--bg); padding:32px 42px; overflow:hidden; flex-direction:column; justify-content:space-between; }
  .slide.active { display:flex; }
  .wm { position:absolute; top:50%; left:50%; transform:translate(-50%,-50%) rotate(-24deg); font-size:38px; font-weight:800; letter-spacing:0.1em; color:rgba(180,83,9,0.13); white-space:nowrap; pointer-events:none; z-index:5; text-transform:uppercase; }
  .kicker { font-size:10.5px; letter-spacing:0.08em; text-transform:uppercase; color:var(--acc); font-weight:700; margin-bottom:6px; }
  h1 { font-size:36px; line-height:1.1; margin:0 0 10px; font-weight:700; }
  h2 { font-size:25px; line-height:1.18; margin:0 0 10px; font-weight:700; border-bottom:1px solid var(--bdr); padding-bottom:8px; }
  p { font-size:14px; line-height:1.55; max-width:74ch; margin:0 0 8px; }
  .src-tag { font-size:10px; color:var(--mut); border:1px solid var(--rule); background:var(--bg2); padding:3px 7px; font-family:"IBM Plex Mono",monospace; }
  .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:1px; background:var(--bdr); border:1px solid var(--bdr); margin:10px 0; }
  .kpi { background:var(--bg2); padding:10px 14px; }
  .kpi .l { font-size:9.5px; text-transform:uppercase; color:var(--mut); letter-spacing:0.05em; }
  .kpi .v { font-size:20px; font-weight:700; margin-top:3px; font-family:"IBM Plex Mono",monospace; font-variant-numeric:tabular-nums; }
  .grid2 { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
  table { width:100%; border-collapse:collapse; font-size:10.5px; font-family:"IBM Plex Mono",monospace; font-variant-numeric:tabular-nums; }
  th, td { border:1px solid var(--rule); padding:4px 7px; text-align:left; vertical-align:top; }
  th { background:var(--bg2); color:var(--acc); font-size:9.5px; text-transform:uppercase; }
  .foot { padding-top:8px; border-top:1px solid var(--rule); font-size:10px; color:var(--mut); display:flex; justify-content:space-between; gap:10px; }
  .ov { display:none; max-width:1280px; margin:10px auto; padding:0 16px; grid-template-columns:repeat(4,1fr); gap:6px; }
  .ov.open { display:grid; }
  .ov button { text-align:left; padding:8px 10px; border:1px solid var(--bdr); background:var(--bg2); color:var(--txt); cursor:pointer; font-size:11px; }
  @media print {
    @page { size: 13.333in 7.5in landscape; margin: 0; }
    body { margin:0; }
    .bar, .ov { display:none !important; }
    .deck { max-width:none; margin:0; padding:0; }
    .slide { display:flex !important; width:13.333in; height:7.5in; aspect-ratio:16/9; border:none; page-break-after:always; break-after:page; padding:0.42in 0.56in; }
  }
</style>
</head>
<body>
<div class="bar">
  <div class="mono" style="font-size:11px;font-weight:700">${esc(firm)} · ${esc(p.strategyName)}${modeTag} · <span id="idx">1 / ${TOTAL_SLIDES}</span></div>
  <div style="display:flex;gap:5px">
    <button onclick="go(-1)">Prev</button>
    <button onclick="go(1)">Next</button>
    <button onclick="toggleOv()">Overview</button>
    <button onclick="toggleTheme()">Theme</button>
    <button onclick="window.print()">Print / PDF</button>
  </div>
</div>
<div class="ov" id="ov"></div>
<div class="deck">
  <!-- 01 COVER -->
  <section class="slide active" data-title="01 · Cover">
    ${draftWm}
    <div>
      <div class="kicker">01 · Cover${modeTag} · ${esc(p.symbol)} ${esc(p.timeframe)}</div>
      <h1>${esc(p.strategyName)} <span class="mono" style="font-size:22px;color:var(--mut);font-weight:400">${esc(p.strategyVersion)}</span></h1>
      <p style="font-size:19px;color:var(--acc);font-weight:600">${esc(thesis)}</p>
      <div class="src-tag" style="display:inline-block;margin-top:8px">Data source: ${esc(dataSource)} · Period: ${esc(dateLabel)}</div>
    </div>
    <div class="kpis">
      <div class="kpi"><div class="l">Total Account P&amp;L</div><div class="v" style="color:${recon.totalAccountPnl >= 0 ? 'var(--gain)' : 'var(--loss)'}">${fmtSignedUsd(recon.totalAccountPnl)}</div></div>
      <div class="kpi"><div class="l">Closed-Trade P&amp;L</div><div class="v">${fmtSignedUsd(recon.closedTradePnl)}</div></div>
      <div class="kpi"><div class="l">Open-Position P&amp;L</div><div class="v">${fmtSignedUsd(recon.openPositionPnl)}</div></div>
      <div class="kpi"><div class="l">Evidence Level</div><div class="v" style="color:var(--acc)">${esc(p.scorecard.level)}</div></div>
    </div>
    <div class="foot mono"><span>${esc(dateLabel)} · ${p.metrics.tradeCount} closed trades · ${recon.isReconciled ? 'Totals reconciled' : `Diff ${recon.diffCents}¢`}</span><span>Generated ${esc(gen.slice(0, 10))} · Slide 1 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- 02 PROBLEM & EDGE -->
  <section class="slide" data-title="02 · Problem & Edge">
    ${draftWm}
    <div>
      <div class="kicker">02 · Problem &amp; Edge</div>
      <h2>${esc(thesis)}</h2>
      ${edgeText ? `<p style="font-size:16px;margin-top:16px">${esc(edgeText)}</p>` : `<p style="color:var(--mut);margin-top:16px">Edge thesis not yet entered. Populate Thesis Headline and Edge Hypothesis in Edit Details before investor distribution.</p>`}
    </div>
    <div class="foot mono"><span>${esc(p.runId)} · ${esc(dataSource)}</span><span>Slide 2 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- 03 RULES IN PLAIN ENGLISH -->
  <section class="slide" data-title="03 · Rules">
    ${draftWm}
    <div>
      <div class="kicker">03 · Rules in Plain English</div>
      <h2>Systematic Execution Rules &amp; Cost Model</h2>
      <table><tbody>${ruleRows.map((r) => `<tr><td style="width:28%;font-weight:700;color:var(--acc)">${esc(r.label)}</td><td>${esc(r.value)}</td></tr>`).join('')}</tbody></table>
    </div>
    <div class="foot mono"><span>${esc(p.symbol)} ${esc(p.timeframe)} · Seed ${esc(String(p.seed))}</span><span>Slide 3 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- 04 RESULTS VS BENCHMARK -->
  <section class="slide" data-title="04 · Results vs Benchmark">
    ${draftWm}
    <div>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px">
        <div>
          <div class="kicker">04 · Results vs Benchmark</div>
          <h2 style="border:none;padding:0;margin:0">${esc(benchCompareText)}</h2>
        </div>
        <div class="src-tag">Data source: ${esc(dataSource)} · ${esc(dateLabel)}</div>
      </div>
      <div style="margin-top:10px">${svgEquityVsBenchmark(p.equityPoints, recon.initialCapital)}</div>
      <div class="kpis">
        <div class="kpi"><div class="l">Closed-Trade P&amp;L</div><div class="v">${fmtSignedUsd(recon.closedTradePnl)}</div></div>
        <div class="kpi"><div class="l">Open-Position P&amp;L</div><div class="v">${fmtSignedUsd(recon.openPositionPnl)}</div></div>
        <div class="kpi"><div class="l">Total Account P&amp;L</div><div class="v">${fmtSignedUsd(recon.totalAccountPnl)}</div></div>
        <div class="kpi"><div class="l">Sharpe / PF</div><div class="v">${p.metrics.sharpeRatio !== null ? p.metrics.sharpeRatio.toFixed(2) : 'N/A'} / ${p.metrics.profitFactor !== null ? p.metrics.profitFactor.toFixed(2) : 'N/A'}</div></div>
      </div>
    </div>
    <div class="foot mono"><span>Hypothetical historical simulation net of modeled costs</span><span>Slide 4 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- 05 RISK & WORST CASE -->
  <section class="slide" data-title="05 · Risk & Worst Case">
    ${draftWm}
    <div>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px">
        <div>
          <div class="kicker">05 · Risk &amp; Worst Case</div>
          <h2 style="border:none;padding:0;margin:0">Max historical drawdown was −${Math.abs(p.metrics.maxDrawdownPct).toFixed(2)}% (${p.rigor.mcP95DdPct !== null ? `MC P95: −${p.rigor.mcP95DdPct.toFixed(2)}%` : 'MC not run'})</h2>
        </div>
        <div class="src-tag">Data source: ${esc(dataSource)} · ${esc(dateLabel)}</div>
      </div>
      <div style="margin-top:10px">${svgDrawdown(p.equityPoints)}</div>
      <div class="kpis">
        <div class="kpi"><div class="l">Max Drawdown %</div><div class="v" style="color:var(--loss)">−${Math.abs(p.metrics.maxDrawdownPct).toFixed(2)}%</div></div>
        <div class="kpi"><div class="l">Max Drawdown $</div><div class="v" style="color:var(--loss)">−$${Math.abs(p.metrics.maxDrawdownAbs).toFixed(0)}</div></div>
        <div class="kpi"><div class="l">MC P95 Drawdown</div><div class="v">${p.rigor.mcP95DdPct !== null ? `−${p.rigor.mcP95DdPct.toFixed(2)}%` : 'Not run'}</div></div>
        <div class="kpi"><div class="l">Ulcer Index</div><div class="v">${p.metrics.ulcerIndex !== null ? p.metrics.ulcerIndex.toFixed(2) : 'N/A'}</div></div>
      </div>
    </div>
    <div class="foot mono"><span>Historical drawdowns are typically exceeded out of sample</span><span>Slide 5 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- 06 WHY IT MIGHT FAIL -->
  <section class="slide" data-title="06 · Why It Might Fail">
    ${draftWm}
    <div>
      <div class="kicker">06 · Why It Might Fail</div>
      <h2>Known Failure Modes &amp; Research Fragilities</h2>
      ${failureItems.length > 0
        ? `<table><thead><tr><th style="width:30%">Risk / Fragility</th><th>Measured Evidence</th><th style="width:12%;text-align:center">Status</th></tr></thead><tbody>${failureItems.map((f) => `<tr><td style="font-weight:700">${esc(f.title)}</td><td>${esc(f.detail)}</td><td style="text-align:center;font-weight:700">${esc(f.status)}</td></tr>`).join('')}</tbody></table>`
        : `<p style="color:var(--mut)">No failing or warning checks currently flagged. Live slippage, regime shifts, and unmodeled liquidity constraints remain key risks.</p>`}
      ${p.meta.whyItMightFailNote.trim() ? `<p style="margin-top:12px"><strong>Manager Note:</strong> ${esc(p.meta.whyItMightFailNote.trim())}</p>` : ''}
    </div>
    <div class="foot mono"><span>Balanced disclosure of measured weaknesses</span><span>Slide 6 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- 07 EVIDENCE -->
  <section class="slide" data-title="07 · Evidence">
    ${draftWm}
    <div>
      <div class="kicker">07 · Evidence</div>
      <h2>Evidence Scorecard level: ${esc(p.scorecard.level)} (${p.scorecard.counts.pass} pass · ${p.scorecard.counts.warning} warn · ${p.scorecard.counts.fail} fail · ${p.scorecard.counts.missing} missing)</h2>
      <div class="kpis">
        <div class="kpi"><div class="l">PSR (SR*=0)</div><div class="v">${p.rigor.psrPct !== null ? `${p.rigor.psrPct.toFixed(1)}%` : 'N/A'}</div></div>
        <div class="kpi"><div class="l">DSR (N=${p.rigor.dsrTrialsN ?? '—'})</div><div class="v">${p.rigor.dsrPct !== null ? `${p.rigor.dsrPct.toFixed(1)}%` : 'N/A'}</div></div>
        <div class="kpi"><div class="l">Walk-Forward Eff.</div><div class="v">${p.rigor.wfe !== null ? p.rigor.wfe.toFixed(2) : 'Not run'}</div></div>
        <div class="kpi"><div class="l">Holdout Status</div><div class="v" style="font-size:14px">${esc(p.rigor.holdoutStatus)}</div></div>
      </div>
      <p style="font-size:11.5px;color:var(--mut);margin-top:10px">N is the raw number of logged variants, not an estimate of independent trials. Correlated variants make this an approximation, and it is unreliable when N is very small. Trials not logged are not counted.</p>
      <p style="font-size:11px;color:var(--mut)">${esc(p.scorecard.criteriaLabel)}</p>
    </div>
    <div class="foot mono"><span>See Appendix C for complete check-by-check table</span><span>Slide 7 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- 08 TEAM -->
  <section class="slide" data-title="08 · Team">
    ${draftWm}
    <div>
      <div class="kicker">08 · Team</div>
      <h2>${teamRows.length > 0 ? esc(p.meta.presenterName.trim() || firm) : 'Team details not yet entered'}</h2>
      ${teamRows.length > 0
        ? `<table><tbody>${teamRows.map(([k, v]) => `<tr><td style="width:28%;font-weight:700;color:var(--acc)">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>`
        : `<p style="color:var(--mut)">No team bio or contact details entered yet. Fill in Team fields in Edit Details.</p>`}
    </div>
    <div class="foot mono"><span>${esc(firm)}</span><span>Slide 8 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- 09 THE ASK -->
  <section class="slide" data-title="09 · The Ask">
    ${draftWm}
    <div>
      <div class="kicker">09 · The Ask</div>
      <h2>${askRows.length > 0 ? 'Proposed Mandate Terms (Subject to Definitive Docs)' : 'Terms not yet configured'}</h2>
      ${askRows.length > 0
        ? `<table><tbody>${askRows.map(([k, v]) => `<tr><td style="width:30%;font-weight:700;color:var(--acc)">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>`
        : `<p style="color:var(--mut)">No raise target, minimum, fees, redemption terms, or custodian entered yet. Blank fields are hidden and never invented.</p>`}
    </div>
    <div class="foot mono"><span>Informational discussion only — not an offer or solicitation</span><span>Slide 9 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- APPENDIX A -->
  <section class="slide" data-title="App A · Monthly Matrix">
    ${draftWm}
    <div>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px">
        <div>
          <div class="kicker">Appendix A · Monthly &amp; Annual Returns</div>
          <h2 style="border:none;padding:0;margin:0">Monthly Net P&amp;L Matrix ($) &amp; YTD %</h2>
        </div>
        <div class="src-tag">Data source: ${esc(dataSource)}</div>
      </div>
      <table style="margin-top:10px;font-size:9.5px"><thead><tr><th>Year</th>${monthCols.map((m) => `<th style="text-align:right">${m}</th>`).join('')}<th style="text-align:right">YTD %</th></tr></thead><tbody>${matrixHtml || '<tr><td colspan="14">No closed trades.</td></tr>'}</tbody></table>
    </div>
    <div class="foot mono"><span>Profitable months: ${p.monthlyMatrix.profitableMonths}/${p.monthlyMatrix.totalActiveMonths}</span><span>Slide 10 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- APPENDIX B -->
  <section class="slide" data-title="App B · Distribution & Stress">
    ${draftWm}
    <div>
      <div class="kicker">Appendix B · Distribution, Cost Stress &amp; Concentration</div>
      <h2>Detailed Fragility Tables</h2>
      <div class="grid2">
        <div>
          <div class="mono" style="font-size:10px;color:var(--mut);margin-bottom:4px">Trade Net P&amp;L Histogram (${esc(dataSource)})</div>
          ${svgHist(p.histogram)}
        </div>
        <div>
          <table style="margin-bottom:8px"><thead><tr><th>Cost Stress</th><th style="text-align:right">Net P&amp;L</th><th style="text-align:right">Exp ($)</th></tr></thead><tbody>${stressHtml}</tbody></table>
          <table><thead><tr><th>Concentration</th><th style="text-align:right">N</th><th style="text-align:right">Net P&amp;L</th><th style="text-align:right">Exp ($)</th></tr></thead><tbody>${concHtml}</tbody></table>
        </div>
      </div>
    </div>
    <div class="foot mono"><span>${esc(p.runId)}</span><span>Slide 11 / ${TOTAL_SLIDES}</span></div>
  </section>

  <!-- APPENDIX C -->
  <section class="slide" data-title="App C · Audit, Q&A & Legal">
    ${draftWm}
    <div style="overflow:hidden">
      <div class="kicker">Appendix C · Full Scorecard, Q&amp;A, Provenance &amp; Disclosures</div>
      <table style="font-size:9px;margin-bottom:8px"><thead><tr><th>Group</th><th>Check</th><th style="text-align:right">Measured</th><th style="text-align:right">Threshold</th><th style="text-align:center">Status</th></tr></thead><tbody>${scorecardHtml}</tbody></table>
      <div style="margin-bottom:6px">${qaHtml}</div>
      <div style="border:1px solid var(--bdr);background:var(--bg2);padding:7px 10px;font-size:9.5px;line-height:1.4">
        <strong>Important Hypothetical Performance Disclosure:</strong> ${esc(p.scorecard.disclaimer)} Backtested and simulated results have inherent limitations: they are prepared with hindsight, do not reflect actual trading, and cannot account for real-world liquidity, counterparty, operational, or psychological risks. This presentation is strictly for informational discussion and does not constitute an offer to sell or a solicitation of an offer to buy any security or investment product.
      </div>
    </div>
    <div class="foot mono"><span>DATA HASH: ${esc(p.datasetFingerprint.slice(0, 16))} · CODE: ${esc(p.codeHash.slice(0, 16))} · SEED: ${esc(String(p.seed))} · RECON: ${recon.isReconciled ? 'OK' : `DIFF ${recon.diffCents}c`}</span><span>Slide 12 / ${TOTAL_SLIDES}</span></div>
  </section>
</div>
<script>
  const slides = Array.from(document.querySelectorAll('.slide'));
  const ov = document.getElementById('ov');
  let cur = 0;
  slides.forEach((s, i) => {
    const b = document.createElement('button');
    b.textContent = s.getAttribute('data-title') || ('Slide ' + (i + 1));
    b.onclick = () => { show(i); ov.classList.remove('open'); };
    ov.appendChild(b);
  });
  function show(i){ cur = Math.max(0, Math.min(slides.length-1, i)); slides.forEach((s,k)=>s.classList.toggle('active', k===cur)); document.getElementById('idx').textContent = (cur+1)+' / '+slides.length; }
  function go(d){ show(cur+d); }
  function toggleOv(){ ov.classList.toggle('open'); }
  function toggleTheme(){ const h=document.documentElement; h.setAttribute('data-pitch-theme', h.getAttribute('data-pitch-theme')==='dark'?'paper':'dark'); }
  document.addEventListener('keydown', e=>{ if(e.key==='ArrowRight'||e.key===' ') go(1); if(e.key==='ArrowLeft') go(-1); if(e.key.toLowerCase()==='t') toggleTheme(); if(e.key.toLowerCase()==='g') toggleOv(); });
</script>
</body>
</html>`;
}
