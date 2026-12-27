/**
 * Pure Strategy Summary builder.
 *
 * Strictly reuses existing core/analytics and propSimEngine functions with ZERO
 * duplicate metric math. Missing or undefined metrics return null / "Not available"
 * with explicit reasons — never 0 or fabricated defaults.
 *
 * Holdout enforcement: when `holdoutLock.sealed` is true, equity snapshots on or
 * after the holdout boundary timestamp are excluded from the visible curve so
 * sealed holdout results are never revealed.
 */
import type {
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar,
  DatasetManifest,
  Experiment,
  Instrument,
  Strategy,
  StrategyVersion,
} from '../../types/quant';
import {
  runPropFirmSimulation,
  type PropFirmConfig,
  type PropFirmResult,
} from '../propSimEngine';
import { computeDailyReturnStats, type DailyReturnStatsSummary } from './dailyReturns';
import { computeDrawdownAnalysis } from './drawdown';
import {
  evaluateEvidenceScorecard,
  type CheckStatus,
  type EvidenceScorecardResult,
  type EvidenceThresholds,
  type PaperTradingChecklist,
  type ScorecardCheckItem,
} from './evidenceScorecard';
import {
  computeHoldoutSplit,
  getHoldoutContaminationWarning,
  type HoldoutLockState,
} from './holdoutLock';
import {
  computeFullRegimeBreakdown,
  computeWalkForwardSummary,
  type FullRegimeBreakdown,
  type WalkForwardSummaryResult,
} from './regimeAndWalkForward';
import type { BootstrapResult, MonteCarloSimulationResult } from './resampling';
import {
  computeConcentrationTests,
  computeCostStressGrid,
  computeParameterRobustness,
  type ConcentrationRow,
  type CostStressResult,
  type ParameterRobustnessResult,
} from './robustnessTests';
import {
  collectDistinctStrategyVariants,
  computeDsr,
  computePsr,
  type DsrResult,
  type LoggedVariantRecord,
  type PsrResult,
} from './sharpeConfidence';
import { buildHistogram, resolvePeriodsPerYear } from './stats';
import { computeTimeBreakdowns } from './timeBreakdowns';
import { computeTradeReturnMetrics } from './tradeMetrics';
import { computeTradeQuality } from './tradeQuality';
import type {
  AnalyticsTimezone,
  DrawdownAnalysis,
  HistogramBin,
  TimeBreakdownSummary,
  TradeQualitySummary,
  TradeReturnMetrics,
} from './types';

export interface SummaryWarningBanner {
  id: 'small_sample' | 'synthetic_data' | 'holdout_viewed' | 'reconciliation_diff' | 'no_trades';
  severity: 'warn' | 'bad';
  label: string;
  detail: string;
}

export interface SummaryEquityPoint {
  index: number;
  timestampUtc: string;
  label: string;
  equity: number;
  drawdownPct: number;
  segment: 'IS' | 'HOLDOUT';
}

export interface StrategyCardRule {
  label: string;
  value: string;
  available: boolean;
  reason?: string;
}

export interface StrategyCardData {
  rules: StrategyCardRule[];
  parameters: Array<{ key: string; label: string; value: string; description: string }>;
  feesAndExecution: Array<{ label: string; value: string }>;
  hasMissingRule: boolean;
}

export interface NextTestAction {
  checkId: string;
  priority: 'HIGH' | 'MEDIUM' | 'INFO';
  status: CheckStatus;
  title: string;
  action: string;
  measured: string;
}

export interface StrategySummaryPropCheck {
  config: PropFirmConfig;
  result: PropFirmResult | null;
  unavailableReason: string | null;
  dailyLossHeadroomUsd: number | null;
  trailingDdHeadroomUsd: number | null;
  hasWarning: boolean;
}

export interface StrategySummaryInput {
  run: BacktestRunSummary;
  artifacts: BacktestRunArtifacts | null;
  bars: Bar[];
  strategy?: Strategy;
  version?: StrategyVersion;
  dataset?: DatasetManifest;
  instrument?: Instrument;
  runs: BacktestRunSummary[];
  experiments: Experiment[];
  trialRuns?: BacktestRunSummary[];
  trialExperiments?: Experiment[];
  isCfd: boolean;
  isEquity?: boolean;
  tickValue: number;
  periodsPerYearInput?: number | null;
  timezone?: AnalyticsTimezone;
  holdoutLock: HoldoutLockState;
  thresholds: EvidenceThresholds;
  paperChecklist: PaperTradingChecklist;
  bootstrapResult?: BootstrapResult | null;
  monteCarloResult?: MonteCarloSimulationResult | null;
  propConfig: PropFirmConfig;
}

export interface StrategySummaryData {
  header: {
    runId: string;
    runLabel: string;
    strategyName: string;
    strategyVersion: string;
    instrumentSymbol: string;
    instrumentName: string;
    timeframe: string;
    dateStartUtc: string;
    dateEndUtc: string;
    dataSourceLabel: string;
    sourceType: BacktestRunSummary['sourceType'];
    lastRunAtUtc: string;
    datasetName: string;
    datasetFingerprint: string;
    codeHash: string;
    engineVersion: string;
    seed: number;
    executionTiming: string;
    ambiguousBarRule: string;
  };
  warnings: SummaryWarningBanner[];
  verdict: {
    scorecard: EvidenceScorecardResult;
    topStrengths: ScorecardCheckItem[];
    topWeaknesses: ScorecardCheckItem[];
  };
  metrics: TradeReturnMetrics;
  dailyStats: DailyReturnStatsSummary;
  drawdown: DrawdownAnalysis;
  periodsPerYear: number | null;
  hasTrades: boolean;
  noTradesReason: string | null;
  equity: {
    points: SummaryEquityPoint[];
    isBarCount: number;
    holdoutBarCount: number;
    holdoutBoundaryUtc: string | null;
    holdoutBoundaryLabel: string | null;
    holdoutSealed: boolean;
    holdoutHiddenPoints: number;
  };
  performance: {
    timeBreakdowns: TimeBreakdownSummary;
    rMultipleHistogram: HistogramBin[];
    rMultipleCount: number;
    quality: TradeQualitySummary;
    longSplit: TradeReturnMetrics['longSplit'];
    shortSplit: TradeReturnMetrics['shortSplit'];
  };
  robustness: {
    psr: PsrResult;
    dsr: DsrResult;
    variants: LoggedVariantRecord[];
    deduplicatedCount: number;
    excludedSplitCount: number;
    excludedDateMismatchCount: number;
    bootstrapResult: BootstrapResult | null;
    monteCarloResult: MonteCarloSimulationResult | null;
    costStress: CostStressResult;
    costStress2xExpectancyUsd: number | null;
    concentration: ConcentrationRow[];
    exclTop3ExpectancyUsd: number | null;
    regimes: FullRegimeBreakdown;
    walkForward: WalkForwardSummaryResult;
    walkForwardExperimentName: string | null;
    paramRobustness: ParameterRobustnessResult | null;
    paramExperimentName: string | null;
    holdoutToIsRatio: number | null;
  };
  propCheck: StrategySummaryPropCheck;
  strategyCard: StrategyCardData;
  nextTests: NextTestAction[];
  sectionsHaveWarnings: {
    performance: boolean;
    robustness: boolean;
    propFirm: boolean;
    strategyCard: boolean;
  };
}

const NEXT_TEST_RULES: Record<string, { title: string; action: string }> = {
  sample_size: {
    title: 'Expand trade sample size',
    action: 'Test over a longer historical span or additional correlated symbols to reach your minimum closed-trade count before trusting ratios.',
  },
  expectancy: {
    title: 'Diagnose negative or flat expectancy',
    action: 'Review exit reasons, cost drag, and losing weekday/hour buckets. Check whether the entry loses edge after fees and slippage.',
  },
  bootstrap_lb: {
    title: 'Confirm bootstrap expectancy interval',
    action: 'Run the 10,000-iteration Bootstrap in Analytics → Confidence. If the 95% lower bound stays below $0, reduce variance or expand the sample.',
  },
  profit_factor: {
    title: 'Strengthen gross win-to-loss ratio',
    action: 'Inspect MAE/MFE excursions to see whether stops are clipped too early or winning moves are exited before reaching their median MFE.',
  },
  mc_dd95: {
    title: 'Reduce tail drawdown risk',
    action: 'Run Monte Carlo in Analytics → Confidence and lower position size or tighten daily/trade risk caps until P95 drawdown fits your limit.',
  },
  holdout: {
    title: 'Protect or re-test the holdout tail',
    action: 'Keep the final 20% sealed during tuning. If the holdout was already viewed, validate on fresh forward data before allocating capital.',
  },
  wf_efficiency: {
    title: 'Verify walk-forward stability',
    action: 'Run Optimization in Walk-Forward mode. If OOS trails IS sharply, simplify parameter count and avoid narrow curve-fit rules.',
  },
  oos_windows: {
    title: 'Check rolling OOS consistency',
    action: 'Inspect which rolling OOS windows lost money and compare market volatility regimes to detect regime-dependent behavior.',
  },
  cost_2x: {
    title: 'Test execution friction resilience',
    action: 'Increase average hold duration, limit market orders, or target higher-expectancy setups so edge survives 2× fees and +1 tick slippage.',
  },
  excl_top3: {
    title: 'Reduce outlier-trade dependency',
    action: 'Examine the top 3 winners. If removing them turns expectancy negative, check whether the strategy relies on rare tail events.',
  },
  psr: {
    title: 'Increase track-record confidence (PSR)',
    action: 'Extend the daily return history (T) and inspect negative skewness or fat tails that widen Sharpe uncertainty.',
  },
  dsr: {
    title: 'Account for multiple testing (DSR)',
    action: 'Ensure every distinct IS variant is logged, reduce unnecessary parameter sweeps, and check whether nearby parameters form a broad plateau.',
  },
  yearly_consistency: {
    title: 'Verify multi-year regime consistency',
    action: 'Evaluate at least 2 calendar years of data so results do not reflect a single favorable market cycle.',
  },
  param_stability: {
    title: 'Test parameter neighbourhood plateau',
    action: 'Run a 2-parameter grid sweep and prefer centered plateau parameters over isolated performance spikes.',
  },
  paper_trading: {
    title: 'Log forward paper-trading sessions',
    action: 'Run the strategy on Paper Desk and compare realized slippage and expectancy against backtest estimates across your target weeks.',
  },
};

function formatRuleValue(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string') return raw.trim().length > 0 ? raw.trim() : null;
  if (typeof raw === 'boolean') return raw ? 'Enabled' : 'Disabled';
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (Array.isArray(raw)) {
    const joined = raw.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join('; ');
    return joined.trim().length > 0 ? joined : null;
  }
  if (typeof raw === 'object') {
    const entries = Object.entries(raw as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
      .map(([k, v]) => `${k}: ${String(v)}`);
    return entries.length > 0 ? entries.join(', ') : null;
  }
  return null;
}

function buildStrategyCard(
  run: BacktestRunSummary,
  strategy?: Strategy,
  version?: StrategyVersion,
  isCfd = false,
  isEquity = false
): StrategyCardData {
  const bp = version?.builderBlueprint as Record<string, unknown> | undefined;
  const params = run.config.params || {};

  const pickParam = (pattern: RegExp): string | null => {
    for (const [k, v] of Object.entries(params)) {
      if (pattern.test(k)) {
        const schema = version?.parametersSchema.find((p) => p.key === k);
        return `${schema?.label ?? k}: ${String(v)}${schema?.unit ? ` ${schema.unit}` : ''}`;
      }
    }
    return null;
  };

  const entryVal =
    formatRuleValue(bp?.entrySummary ?? bp?.entryRule ?? bp?.entry) ??
    (strategy?.description?.trim() ? strategy.description.trim() : null);

  const exitVal =
    formatRuleValue(bp?.exitSummary ?? bp?.exitRule ?? bp?.exit) ??
    (version?.assumptions?.trim() ? version.assumptions.trim() : null);

  const stopVal =
    formatRuleValue(bp?.stopSummary ?? bp?.stopLoss ?? bp?.stop) ??
    pickParam(/stop|sl_|_sl|atr.*stop/i);

  const targetVal =
    formatRuleValue(bp?.targetSummary ?? bp?.takeProfit ?? bp?.target) ??
    pickParam(/target|tp_|_tp|rr|reward/i);

  const sizingVal = `${run.config.positionSize} ${isCfd ? 'lot(s)' : isEquity ? 'share(s)' : 'contract(s)'} · Initial capital $${run.config.initialCapital.toLocaleString()}${
    run.config.maxDailyLoss > 0 ? ` · Daily loss cap $${run.config.maxDailyLoss.toLocaleString()}` : ''
  }${run.config.maxTradesPerDay > 0 ? ` · Max ${run.config.maxTradesPerDay} trades/day` : ''}`;

  const sessionVal =
    run.config.sessionFilter === 'RTH'
      ? 'Regular Trading Hours (RTH) only'
      : 'All sessions (RTH + ETH)';

  const rules: StrategyCardRule[] = [
    entryVal
      ? { label: 'Entry Rule', value: entryVal, available: true }
      : { label: 'Entry Rule', value: 'Not available', available: false, reason: 'No structured entry description saved on this strategy.' },
    exitVal
      ? { label: 'Exit Rule', value: exitVal, available: true }
      : { label: 'Exit Rule', value: 'Not available', available: false, reason: 'No structured exit description or assumptions saved.' },
    stopVal
      ? { label: 'Stop Loss', value: stopVal, available: true }
      : { label: 'Stop Loss', value: 'Not available', available: false, reason: 'Defined inside strategy code rather than a structured stop parameter.' },
    targetVal
      ? { label: 'Profit Target', value: targetVal, available: true }
      : { label: 'Profit Target', value: 'Not available', available: false, reason: 'Defined inside strategy code rather than a structured target parameter.' },
    { label: 'Position Sizing', value: sizingVal, available: true },
    { label: 'Session Rules', value: sessionVal, available: true },
  ];

  const parameters = Object.keys(params)
    .sort()
    .map((key) => {
      const def = version?.parametersSchema.find((p) => p.key === key);
      return {
        key,
        label: def?.label ?? key,
        value: `${String(params[key])}${def?.unit ? ` ${def.unit}` : ''}`,
        description: def?.description ?? 'Run parameter',
      };
    });

  const feesAndExecution: Array<{ label: string; value: string }> = isCfd
    ? [
        { label: 'Spread Model', value: `${(run.spreadSource || run.config.spreadSource || 'bar').toUpperCase()} ×${run.spreadMultiplier ?? run.config.spreadMultiplier ?? 1}` },
        ...(run.config.spreadSource === 'floor' && run.config.spreadFloor !== undefined
          ? [{ label: 'Spread Floor', value: String(run.config.spreadFloor) }]
          : []),
        ...(run.config.spreadSource === 'fixed' && run.config.fixedSpread !== undefined
          ? [{ label: 'Fixed Spread', value: String(run.config.fixedSpread) }]
          : []),
        { label: 'Commission', value: `$${run.config.commissionPerSide.toFixed(2)} / side` },
        { label: 'Execution Timing', value: run.config.executionTiming },
        { label: 'Ambiguous Bar Rule', value: run.config.ambiguousBarRule },
        { label: 'Random Seed', value: String(run.config.randomSeed || 663) },
      ]
    : isEquity
    ? [
        ...(run.alpacaFeed ? [{ label: 'Data Feed', value: run.alpacaFeed.toUpperCase() }] : []),
        ...(run.alpacaAdjustment ? [{ label: 'Adjustment', value: run.alpacaAdjustment.toUpperCase() }] : []),
        ...(run.equitySession ? [{ label: 'Session', value: run.equitySession.toUpperCase() }] : []),
        { label: 'Margin Rule', value: 'Rule 4210 (No $25k PDT)' },
        { label: 'Commission', value: `$${run.config.commissionPerSide.toFixed(2)} / side` },
        ...(run.equityExecutionSummary
          ? [
              { label: 'SEC/TAF/CAT Fees', value: `$${run.equityExecutionSummary.regFees.toFixed(2)}` },
              { label: 'Dividends + CIL', value: `$${run.equityExecutionSummary.dividendsNet.toFixed(2)}` },
              { label: 'Borrow Cost', value: `$${run.equityExecutionSummary.borrowCost.toFixed(2)}` },
            ]
          : []),
        { label: 'Holdout Lock', value: run.holdoutEnforced ? `SEALED (${run.holdoutExcludedCount ?? 0} bars excl)` : 'OPEN' },
      ]
    : [
        { label: 'Commission', value: `$${run.config.commissionPerSide.toFixed(2)} / side` },
        { label: 'Exchange Fee', value: `$${run.config.exchangeFeePerSide.toFixed(2)} / side` },
        { label: 'Slippage', value: `${run.config.slippageTicks} tick(s) / side` },
        { label: 'Execution Timing', value: run.config.executionTiming },
        { label: 'Ambiguous Bar Rule', value: run.config.ambiguousBarRule },
        { label: 'Random Seed', value: String(run.config.randomSeed || 663) },
      ];

  return {
    rules,
    parameters,
    feesAndExecution,
    hasMissingRule: rules.some((r) => !r.available),
  };
}

function buildNextTests(checks: ScorecardCheckItem[]): NextTestAction[] {
  const rank = (s: CheckStatus) => (s === 'FAIL' ? 0 : s === 'WARNING' ? 1 : s === 'MISSING' ? 2 : 3);
  return checks
    .filter((c) => c.status !== 'PASS')
    .sort((a, b) => rank(a.status) - rank(b.status))
    .map((c) => {
      const rule = NEXT_TEST_RULES[c.id];
      return {
        checkId: c.id,
        priority: c.status === 'FAIL' ? 'HIGH' : c.status === 'WARNING' ? 'MEDIUM' : 'INFO',
        status: c.status,
        title: rule?.title ?? c.label,
        action: rule?.action ?? c.detail,
        measured: c.measured,
      };
    });
}

function buildDataSourceLabel(run: BacktestRunSummary, dataset?: DatasetManifest): string {
  if (run.sourceType === 'synthetic') return 'Synthetic data';
  if (dataset?.provider === 'alpaca' || run.alpacaFeed) {
    return `Alpaca ${(run.alpacaFeed || dataset?.alpacaFeed || 'sip').toUpperCase()} (${(run.alpacaAdjustment || dataset?.alpacaAdjustment || 'raw').toUpperCase()})`;
  }
  if (dataset?.provider === 'dukascopy-node') return 'Dukascopy bid/ask';
  if (dataset?.provider === 'mt5-bridge' || dataset?.provider === 'csv-mt5') return 'MetaTrader 5';
  if (dataset?.sourceLabel) return dataset.sourceLabel;
  return run.sourceType === 'imported' ? 'Imported historical data' : 'Historical market data';
}

export function buildStrategySummary(input: StrategySummaryInput): StrategySummaryData {
  const {
    run,
    artifacts,
    bars,
    strategy,
    version,
    dataset,
    instrument,
    runs,
    experiments,
    trialRuns,
    trialExperiments,
    isCfd,
    tickValue,
    periodsPerYearInput,
    timezone = 'UTC',
    holdoutLock,
    thresholds,
    paperChecklist,
    bootstrapResult = null,
    monteCarloResult = null,
    propConfig,
  } = input;

  const isEquity = Boolean(
    input.isEquity ||
      run.assetClass === 'equity' ||
      run.assetClass === 'etf' ||
      run.alpacaFeed !== undefined ||
      dataset?.provider === 'alpaca' ||
      instrument?.assetClass === 'equity' ||
      instrument?.assetClass === 'etf'
  );
  const resolvedAssetClass = isCfd ? 'cfd' : isEquity ? 'equity' : 'futures';

  const trades = artifacts?.trades ?? [];
  const rawCurve = artifacts?.equityCurve ?? [];
  const initialCapital = run.config.initialCapital > 0 ? run.config.initialCapital : null;
  const periodsPerYear = resolvePeriodsPerYear(
    resolvedAssetClass,
    periodsPerYearInput ?? (isCfd ? null : isEquity ? 252 : 250)
  );

  // Core analytics (strictly reusing existing pure modules)
  const metrics = computeTradeReturnMetrics(trades, rawCurve, {
    assetClass: resolvedAssetClass,
    accountSize: initialCapital,
    periodsPerYear,
    riskFreeRatePerPeriod: 0,
    sortinoTargetPerPeriod: 0,
  });

  const drawdown = computeDrawdownAnalysis(rawCurve);
  const quality = computeTradeQuality(trades, 10);
  const timeBreakdowns = computeTimeBreakdowns(trades, timezone, initialCapital);

  const rValues = trades
    .map((t) => t.rMultiple)
    .filter((r): r is number => r !== null && Number.isFinite(r));
  const rMultipleHistogram = buildHistogram(rValues, 10, 2);

  // Canonical single daily return series (CME trade date for futures, UTC for non-futures)
  const storedDaily = run.metrics.dailyReturnStats;
  const dailyStats =
    storedDaily && (storedDaily.periodsPerYear === periodsPerYear || periodsPerYear === null)
      ? storedDaily
      : computeDailyReturnStats(rawCurve, {
          assetClass: resolvedAssetClass,
          periodsPerYear,
        });

  const psr = computePsr({
    sr: dailyStats.perPeriodSharpe ?? NaN,
    srStar: 0,
    t: dailyStats.periodsT,
    skew: dailyStats.skewness ?? NaN,
    kurt: dailyStats.kurtosis ?? NaN,
    returnStd: dailyStats.returnStd ?? undefined,
  });

  const variantPool =
    periodsPerYear !== null
      ? collectDistinctStrategyVariants({
          strategyId: run.strategyId,
          runs: trialRuns ?? runs,
          experiments: trialExperiments ?? experiments,
          periodsPerYear,
          matchDatasetId: run.datasetId,
          matchDateRange: {
            startUtc: run.config.startDateUtc,
            endUtc: run.config.endDateUtc,
            timeframe: run.timeframe,
            symbol: run.symbol,
          },
        })
      : { variants: [], excludedDateMismatchCount: 0, excludedSplitCount: 0, deduplicatedCount: 0 };

  const dsr = computeDsr({
    sr: dailyStats.perPeriodSharpe ?? NaN,
    t: dailyStats.periodsT,
    skew: dailyStats.skewness ?? NaN,
    kurt: dailyStats.kurtosis ?? NaN,
    variantSharpes: variantPool.variants.map((v) => v.perPeriodSharpe),
    returnStd: dailyStats.returnStd ?? undefined,
  });

  const costStress = computeCostStressGrid({
    trades,
    tickValue,
    isCfd,
    baseSpreadCostPerTrade:
      isCfd && trades.length > 0 ? Math.max(0, run.metrics.totalSlippage / trades.length) : 0,
  });
  const cell2x = costStress.cells.find(
    (c) => c.feeMultiplier === 2 && c.extraSlippageTicks === 1 && c.spreadMultiplier === 1
  );

  const concentration = computeConcentrationTests(trades);
  const exclTop3 = concentration.find((c) => c.label === 'Excl. Best 3 Trades');

  const regimes = computeFullRegimeBreakdown({
    trades,
    bars,
    timezone,
    volLookbackBars: 20,
  });

  const strategyExperiments = experiments.filter((e) => e.strategyId === run.strategyId);
  const wfExp = strategyExperiments.find(
    (e) => e.walkForwardWindows && e.walkForwardWindows.length > 0
  ) ?? null;
  const walkForward = computeWalkForwardSummary(wfExp?.walkForwardWindows ?? []);

  const optExp = strategyExperiments.find((e) => e.heatmapAxes && e.variants.length > 0) ?? null;
  let paramRobustness: ParameterRobustnessResult | null = null;
  if (optExp?.heatmapAxes) {
    const { xParam, yParam, xValues, yValues } = optExp.heatmapAxes;
    const cellMap = new Map<string, { sum: number; count: number }>();
    for (const v of optExp.variants) {
      if (v.splitLabel !== 'IS') continue;
      const k = `${Number(v.params[xParam])}|${Number(v.params[yParam])}`;
      const cur = cellMap.get(k) || { sum: 0, count: 0 };
      cur.sum += v.tradeCount > 0 ? v.netPnl / v.tradeCount : 0;
      cur.count += 1;
      cellMap.set(k, cur);
    }
    const gridCells = xValues.flatMap((x) =>
      yValues.map((y) => {
        const agg = cellMap.get(`${x}|${y}`);
        return { x, y, value: agg ? agg.sum / agg.count : null, tradeCount: agg?.count ?? 0 };
      })
    );
    const best = [...gridCells]
      .filter((c) => c.value !== null)
      .sort((a, b) => (b.value ?? -1e9) - (a.value ?? -1e9))[0];
    if (best) {
      paramRobustness = computeParameterRobustness({
        xValues,
        yValues,
        cells: gridCells,
        chosenX: best.x,
        chosenY: best.y,
      });
    }
  }

  // Holdout boundary & sealed curve masking
  const splitInfo =
    bars.length > 0
      ? computeHoldoutSplit(bars.length, holdoutLock.holdoutPct)
      : { isBarCount: 0, holdoutBarCount: 0, holdoutStartIndex: 0 };
  const holdoutBoundaryUtc =
    bars.length > 0 && splitInfo.holdoutStartIndex < bars.length
      ? bars[splitInfo.holdoutStartIndex].timestampUtc
      : null;
  const holdoutBoundaryMs = holdoutBoundaryUtc ? Date.parse(holdoutBoundaryUtc) : Infinity;

  let holdoutHiddenPoints = 0;
  const fullPoints: SummaryEquityPoint[] = [];
  for (let i = 0; i < rawCurve.length; i++) {
    const pt = rawCurve[i];
    const uw = drawdown.underwaterSeries[i];
    const ms = Date.parse(pt.timestampUtc);
    const isHoldout = Number.isFinite(holdoutBoundaryMs) && ms >= holdoutBoundaryMs;
    if (holdoutLock.sealed && isHoldout) {
      holdoutHiddenPoints++;
      continue;
    }
    fullPoints.push({
      index: i,
      timestampUtc: pt.timestampUtc,
      label: pt.timestampUtc.slice(2, 10),
      equity: pt.equity,
      drawdownPct: uw ? -uw.drawdownPct : 0,
      segment: isHoldout ? 'HOLDOUT' : 'IS',
    });
  }

  // Downsample gently for crisp laptop rendering while preserving first/last & boundary point
  const stride = Math.max(1, Math.ceil(fullPoints.length / 260));
  const points =
    stride === 1
      ? fullPoints
      : fullPoints.filter(
          (p, i) =>
            i === 0 ||
            i === fullPoints.length - 1 ||
            i % stride === 0 ||
            (i > 0 && fullPoints[i - 1].segment !== p.segment)
        );
  const boundaryPoint = !holdoutLock.sealed ? points.find((p) => p.segment === 'HOLDOUT') : undefined;

  // Holdout ratio (strictly never exposed when sealed)
  let holdoutToIsRatio: number | null = holdoutLock.sealed
    ? null
    : holdoutLock.lastHoldoutEval?.holdoutToIsRatio ?? null;
  if (holdoutToIsRatio === null && !holdoutLock.sealed) {
    const oosExp = strategyExperiments.find(
      (e) =>
        e.variants.some((v) => v.splitLabel === 'OOS') &&
        e.variants.some((v) => v.splitLabel === 'IS')
    );
    if (oosExp) {
      const bestIs = [...oosExp.variants]
        .filter((v) => v.splitLabel === 'IS')
        .sort((a, b) => b.netPnl - a.netPnl)[0];
      const oos = oosExp.variants.find((v) => v.splitLabel === 'OOS');
      if (bestIs && oos && bestIs.netPnl > 0) holdoutToIsRatio = oos.netPnl / bestIs.netPnl;
    }
  }

  const scorecard = evaluateEvidenceScorecard(
    {
      tradeCount: trades.length,
      expectancyUsd: metrics.expectancyUsd,
      bootstrapExpLower95Usd: bootstrapResult?.expectancyUsd.low95 ?? null,
      profitFactor: metrics.profitFactor,
      mcP95DrawdownPct: monteCarloResult?.maxDdPctP95 ?? null,
      holdoutLock,
      holdoutToIsRatio,
      walkForwardEfficiency: walkForward.walkForwardEfficiency,
      oosProfitablePct: walkForward.pctOosProfitable,
      expectancyAt2xCostsUsd: cell2x ? cell2x.expectancyUsd : null,
      expectancyExclTop3Usd: exclTop3?.expectancyUsd ?? null,
      psrPct: psr.status === 'ok' ? psr.psr * 100 : null,
      dsrPct: dsr.status === 'ok' ? dsr.dsr * 100 : null,
      dsrTrialsN: dsr.trialsN,
      dsrNaReason: dsr.status === 'not_applicable' ? dsr.reason : null,
      profitableYearsPct: regimes.byYear.pctProfitable,
      yearCount: regimes.byYear.buckets.length,
      paramStabilityScore: paramRobustness?.stabilityScore ?? null,
      paramClassification: paramRobustness?.classification ?? 'INSUFFICIENT',
      paperChecklist,
    },
    thresholds
  );

  // Verdict top 3 strengths & weaknesses directly from Evidence Scorecard checks
  const topStrengths = scorecard.checks.filter((c) => c.status === 'PASS').slice(0, 3);
  const topWeaknesses = [
    ...scorecard.checks.filter((c) => c.status === 'FAIL'),
    ...scorecard.checks.filter((c) => c.status === 'WARNING'),
  ].slice(0, 3);

  // Prop firm check using existing propSimEngine
  const propResult = runPropFirmSimulation(trades, propConfig);
  const propUnavailableReason =
    trades.length < 3
      ? `Requires at least 3 closed trades (found ${trades.length}).`
      : propResult === null
      ? 'Requires at least 2 distinct trading days with closed trades.'
      : null;
  const dailyLossHeadroomUsd =
    propResult && propConfig.dailyLossLimit > 0
      ? propConfig.dailyLossLimit - Math.abs(Math.min(0, propResult.worstDayPnl))
      : null;
  const trailingDdHeadroomUsd =
    drawdown.maxDrawdown && propConfig.maxDrawdown > 0
      ? propConfig.maxDrawdown - Math.abs(drawdown.maxDrawdown.depthAbs)
      : null;
  const propHasWarning = Boolean(
    propResult &&
      (propResult.dailyBreachPct >= 20 ||
        propResult.maxDdBreachPct >= 25 ||
        (dailyLossHeadroomUsd !== null && dailyLossHeadroomUsd < 0) ||
        (trailingDdHeadroomUsd !== null && trailingDdHeadroomUsd < 0))
  );

  // Prominent honesty warnings
  const warnings: SummaryWarningBanner[] = [];
  if (trades.length === 0) {
    warnings.push({
      id: 'no_trades',
      severity: 'bad',
      label: 'No Closed Trades',
      detail: 'This backtest recorded zero closed trades. Performance ratios are shown as Not available.',
    });
  } else if (trades.length < thresholds.minTradesWarn) {
    warnings.push({
      id: 'small_sample',
      severity: trades.length < 20 ? 'bad' : 'warn',
      label: `Small Sample (n = ${trades.length})`,
      detail: `Fewer than ${thresholds.minTradesWarn} closed trades produces wide uncertainty and unstable ratios.`,
    });
  }
  if (run.sourceType === 'synthetic') {
    warnings.push({
      id: 'synthetic_data',
      severity: 'warn',
      label: 'Synthetic Data',
      detail: 'This run used synthetic price data for testing, not real market fills.',
    });
  }
  const holdoutMsg = getHoldoutContaminationWarning(holdoutLock);
  if (holdoutMsg) {
    warnings.push({
      id: 'holdout_viewed',
      severity: 'warn',
      label: 'Holdout Viewed',
      detail: holdoutMsg,
    });
  }
  if (!run.metrics.reconciled) {
    warnings.push({
      id: 'reconciliation_diff',
      severity: 'bad',
      label: 'Reconciliation Diff',
      detail: `Ledger reconciliation difference of ${run.metrics.reconciliationDiffCents}¢ detected.`,
    });
  }

  const strategyCard = buildStrategyCard(run, strategy, version, isCfd, isEquity);
  const nextTests = buildNextTests(scorecard.checks);

  const robustCheckIds = new Set([
    'psr',
    'dsr',
    'bootstrap_lb',
    'mc_dd95',
    'cost_2x',
    'excl_top3',
    'wf_efficiency',
    'oos_windows',
    'param_stability',
    'holdout',
  ]);
  const robustnessHasWarning = scorecard.checks.some(
    (c) => robustCheckIds.has(c.id) && (c.status === 'FAIL' || c.status === 'WARNING')
  );
  const perfHasWarning =
    trades.length === 0 ||
    trades.length < 20 ||
    scorecard.checks.some(
      (c) =>
        (c.id === 'yearly_consistency' || c.id === 'profit_factor' || c.id === 'expectancy') &&
        (c.status === 'FAIL' || c.status === 'WARNING')
    );

  return {
    header: {
      runId: run.id,
      runLabel: run.label,
      strategyName: run.strategyName,
      strategyVersion: run.strategyVersion,
      instrumentSymbol: run.symbol,
      instrumentName: instrument?.name ?? run.symbol,
      timeframe: run.timeframe,
      dateStartUtc: run.config.startDateUtc || dataset?.dateStartUtc || rawCurve[0]?.timestampUtc || '',
      dateEndUtc: run.config.endDateUtc || dataset?.dateEndUtc || rawCurve[rawCurve.length - 1]?.timestampUtc || '',
      dataSourceLabel: buildDataSourceLabel(run, dataset),
      sourceType: run.sourceType,
      lastRunAtUtc: run.completedAtUtc || run.startedAtUtc,
      datasetName: run.datasetName,
      datasetFingerprint: run.datasetFingerprint,
      codeHash: run.strategyCodeHash,
      engineVersion: run.engineVersion,
      seed: run.config.randomSeed || 663,
      executionTiming: run.config.executionTiming,
      ambiguousBarRule: run.config.ambiguousBarRule,
    },
    warnings,
    verdict: {
      scorecard,
      topStrengths,
      topWeaknesses,
    },
    metrics,
    dailyStats,
    drawdown,
    periodsPerYear,
    hasTrades: trades.length > 0,
    noTradesReason: trades.length === 0 ? 'No closed trades in this run.' : null,
    equity: {
      points,
      isBarCount: splitInfo.isBarCount,
      holdoutBarCount: splitInfo.holdoutBarCount,
      holdoutBoundaryUtc,
      holdoutBoundaryLabel: boundaryPoint?.label ?? null,
      holdoutSealed: holdoutLock.sealed,
      holdoutHiddenPoints,
    },
    performance: {
      timeBreakdowns,
      rMultipleHistogram,
      rMultipleCount: rValues.length,
      quality,
      longSplit: metrics.longSplit,
      shortSplit: metrics.shortSplit,
    },
    robustness: {
      psr,
      dsr,
      variants: variantPool.variants,
      deduplicatedCount: variantPool.deduplicatedCount,
      excludedSplitCount: variantPool.excludedSplitCount,
      excludedDateMismatchCount: variantPool.excludedDateMismatchCount,
      bootstrapResult,
      monteCarloResult,
      costStress,
      costStress2xExpectancyUsd: cell2x ? cell2x.expectancyUsd : null,
      concentration,
      exclTop3ExpectancyUsd: exclTop3?.expectancyUsd ?? null,
      regimes,
      walkForward,
      walkForwardExperimentName: wfExp?.name ?? null,
      paramRobustness,
      paramExperimentName: optExp?.name ?? null,
      holdoutToIsRatio,
    },
    propCheck: {
      config: propConfig,
      result: propResult,
      unavailableReason: propUnavailableReason,
      dailyLossHeadroomUsd,
      trailingDdHeadroomUsd,
      hasWarning: propHasWarning,
    },
    strategyCard,
    nextTests,
    sectionsHaveWarnings: {
      performance: perfHasWarning,
      robustness: robustnessHasWarning,
      propFirm: propHasWarning,
      strategyCard: strategyCard.hasMissingRule,
    },
  };
}
