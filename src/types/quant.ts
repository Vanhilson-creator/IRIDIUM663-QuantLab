import type { MacroBlackoutRule } from '../core/macroCalendar';
import type { DailyReturnStatsSummary } from '../core/analytics/dailyReturns';
import type { UnifiedStrategySpec } from '../core/strategySpec';

export type NavScreen =
  | 'overview'
  | 'data'
  | 'research'
  | 'strategies'
  | 'backtests'
  | 'summary'
  | 'analytics'
  | 'optimization'
  | 'portfolio'
  | 'reports'
  | 'settings'
  | 'paper';

export type AssetClass = 'futures' | 'equity' | 'etf' | 'fx' | 'cfd';
export type Timeframe = '1m' | '5m' | '15m' | '30m' | '45m' | '1h' | '4h' | '1d';
export type SessionType = 'RTH' | 'ETH';
export type AlpacaFeed = 'sip' | 'iex' | 'delayed_sip';
export type AlpacaAdjustment = 'raw' | 'split' | 'dividend' | 'spin-off' | 'all';
export type CorporateActionType =
  | 'forward_split'
  | 'reverse_split'
  | 'unit_split'
  | 'cash_dividend'
  | 'stock_dividend'
  | 'capital_gains_distribution'
  | 'spin_off';

export interface CorporateActionEvent {
  id: string;
  symbol: string;
  type: CorporateActionType;
  exDate: string; // YYYY-MM-DD
  payableDate?: string;
  recordDate?: string;
  processDate?: string;
  oldRate?: number; // split old share rate
  newRate?: number; // split new share rate
  rate?: number; // cash dividend per share or split ratio
  currency?: string;
  special?: boolean;
  source: 'alpaca' | 'manual';
}

export interface EquityAssetFlags {
  symbol: string;
  name: string;
  exchange: string;
  tradable: boolean;
  marginable: boolean;
  shortable: boolean;
  easyToBorrow: boolean;
  fractionable: boolean;
  snapshotAtUtc: string; // explicit note: current-day snapshot, not historical point-in-time
}

export interface Instrument {
  id: string;
  symbol: string;
  root: string;
  name: string;
  exchange: string;
  assetClass: AssetClass;
  currency: string;
  multiplier: number; // dollars per 1.00 index point (futures)
  tickSize: number; // minimum price increment
  tickValue: number; // dollars per tick (= multiplier * tickSize)
  defaultCommissionPerSide: number;
  defaultExchangeFeePerSide: number;
  rthStartEt: string; // e.g. "09:30"
  rthEndEt: string; // e.g. "16:00"
  rollPolicy: string;
  timezone: string;
  // Optional CFD contract specification fields (user-entered; no broker defaults)
  contractSize?: number; // units per 1.00 lot
  pointSize?: number; // smallest price increment
  volumeMin?: number;
  volumeStep?: number;
  volumeMax?: number;
  commissionPerLotPerSide?: number; // account currency, default 0
  swapLongPerLotPerNight?: number; // account currency, may be negative
  swapShortPerLotPerNight?: number; // account currency, may be negative
  rolloverTimeServer?: string; // e.g. "00:00"
  tripleSwapWeekday?: 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | string; // default "Wed"
  leverage?: number;
  stopOutLevelPercent?: number;
  quoteCurrency?: string; // equals account currency (no conversion yet)
  // Optional US equity / ETF specification fields
  isEtf?: boolean;
  marginable?: boolean;
  shortable?: boolean;
  easyToBorrow?: boolean;
  fractionable?: boolean;
  borrowRateAnnualPct?: number;
}

export interface ContractSpec {
  id: string;
  instrumentId: string;
  code: string; // e.g. MESZ26
  expiry: string;
  firstNotice: string;
  lastTrade: string;
  status: 'active' | 'expired' | 'upcoming';
}

export interface Bar {
  timestampUtc: string; // ISO-8601 UTC bar open time
  timeSec: number; // epoch seconds for lightweight-charts
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tickVolume?: number; // MT5 tick_volume for CFD bars
  feedVolume?: number; // Dukascopy feed volume (kept separate from MT5 tickVolume)
  bid?: number;
  ask?: number;
  spread?: number | null; // price units (= spreadPoints * pointSize or ask-bid close); null when unpaired
  spreadPoints?: number;
  spreadSource?: 'derived_ask_bid_close' | 'mt5_points' | string;
  sessionId: SessionType;
  contractCode?: string;
  isRollBoundary?: boolean;
  rollFromContract?: string;
  qualityFlags?: string[];
  vwap?: number; // Alpaca/equity bar volume-weighted average price
  tradeCount?: number; // Alpaca/equity bar trade count
}

export interface RollEvent {
  dateUtc: string; // YYYY-MM-DD or ISO timestamp when contract rolled
  barIndex?: number;
  fromContract: string;
  toContract: string;
  previousClose?: number;
  newOpen?: number;
  oldPriceAtRoll?: number; // expiring contract price measured at the SAME timestamp as newPriceAtRoll
  newPriceAtRoll?: number; // new contract price measured at the SAME timestamp as oldPriceAtRoll
  priceBasis?: 'same_timestamp' | 'adjacent_bar_legacy';
  rollGap?: number; // new - old (not a tradable price move)
  rule: string;
}

export interface RollScheduleEntry {
  barIndex: number;
  timestampUtc: string;
  fromContract: string;
  toContract: string;
  oldPrice: number; // old contract price at the roll timestamp
  newPrice: number; // new contract price at the roll timestamp
  priceDiff: number; // newPrice - oldPrice
  priceBasis?: 'same_timestamp' | 'adjacent_bar_legacy';
  multiplier?: number; // optional contract multiplier after roll (e.g. spec change)
  tickSize?: number; // optional tick size after roll (e.g. spec change)
  rule?: string;
}

export interface QualityIssue {
  rowIndex: number;
  timestampUtc: string;
  type:
    | 'duplicate_timestamp'
    | 'non_monotonic'
    | 'missing_interval'
    | 'invalid_ohlc'
    | 'non_positive_price'
    | 'outlier_volume'
    | 'zero_volume'
    | 'suspect_spike'
    | 'zero_spread'
    | 'negative_spread'
    | 'flat_bar'
    | 'incomplete_bucket'
    | 'unpaired';
  severity: 'error' | 'warning';
  detail: string;
}

export interface QualityReport {
  totalInputRows: number;
  acceptedRows: number;
  rejectedRows: number;
  duplicateCount: number;
  nonMonotonicCount: number;
  missingIntervalCount: number;
  invalidOhlcCount: number;
  nonPositivePriceCount: number;
  outlierVolumeCount: number;
  suspectSpikeCount?: number;
  suspectSpikeTimestamps?: string[];
  zeroSpreadCount?: number;
  negativeSpreadCount?: number;
  flatBarCount?: number;
  unpairedCount?: number;
  incompleteBucketCount?: number;
  incompleteBuckets?: string[];
  spreadStats?: {
    median: number;
    p95: number;
    max: number;
    unit: 'price' | 'points';
  };
  unexpectedGaps?: Array<{
    fromUtc: string;
    toUtc: string;
    gapMinutes: number;
  }>;
  weeklyOpenCheck?: {
    entries: Array<{ weekKey: string; firstBarUtc: string; weekdayUtc: string; timeUtc: string }>;
    mostCommon: string | null;
    note: string;
  };
  h1ConsistencyCheck?: {
    comparedBars: number;
    mismatchCount: number;
    thresholdPrice: number;
    mismatches: Array<{ timestampUtc: string; maxDiff: number }>;
  };
  zeroVolumeCount?: number;
  cmeMaintenanceGapsCount?: number;
  cmeWeekendGapsCount?: number;
  cmeHolidayGapsCount?: number;
  cmeEarlyCloseGapsCount?: number;
  quietMinuteGapsCount?: number;
  calendarNote?: string;
  qualityScore: number; // 0-100 deterministic heuristic from issue ratio
  issues: QualityIssue[];
}

export interface DatasetManifest {
  id: string;
  name: string;
  instrumentId: string;
  symbol: string;
  sourceType: 'synthetic' | 'imported';
  sourceLabel: string;
  provider?: 'yahoo' | 'mt5-bridge' | 'csv-mt5' | 'dukascopy-node' | 'databento' | 'alpaca' | 'synthetic';
  alpacaFeed?: AlpacaFeed;
  alpacaAdjustment?: AlpacaAdjustment;
  equitySession?: SessionType;
  corporateActions?: CorporateActionEvent[];
  equityAssetFlags?: EquityAssetFlags;
  datasetCode?: string; // e.g. 'GLBX.MDP3'
  contractSymbol?: string; // e.g. 'MES.v.0' or 'MESZ26'
  rollRule?: string; // e.g. 'volume (v.0) unadjusted'
  rollEvents?: RollEvent[];
  downloadedAtUtc?: string;
  fileHash?: string; // SHA-256 of cached raw download payload
  sourceSchema?: string; // e.g. 'ohlcv-1m'
  billableSizeBytes?: number;
  estimatedCostUsd?: number;
  libraryVersion?: string;
  priceTypesPulled?: string[];
  pullSettings?: Record<string, any>;
  priceBasis?: 'bid' | 'trade';
  serverUtcOffsetHours?: number;
  sourceDatasetHash?: string;
  resamplingRule?: string;
  spreadStats?: {
    median: number;
    p95: number;
    max: number;
    unit: 'price' | 'points';
  };
  historyDepth?: {
    earliestBarUtc: string;
    latestBarUtc: string;
    barCount: number;
    warning?: string | null;
  };
  timeframe: Timeframe;
  timezone: string;
  dateStartUtc: string;
  dateEndUtc: string;
  rowCount: number;
  version: number;
  fingerprint: string; // SHA-256 hex digest
  importedAtUtc: string;
  isContinuous: boolean;
  rollMethodology: string;
  transformLog: string[];
  suspectSpikeCount?: number;
  suspectSpikeTimestamps?: string[];
  qualityReport: QualityReport;
  status: 'validated' | 'flagged';
}

export type ParamType = 'number' | 'integer' | 'boolean' | 'select';

export interface StrategyParamDef {
  key: string;
  label: string;
  type: ParamType;
  defaultValue: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  unit?: string;
  description: string;
}

export type PromotionStage =
  | 'draft'
  | 'research_candidate'
  | 'backtest_validated'
  | 'robustness_reviewed'
  | 'paper_approved'
  | 'suspended';

export interface PromotionGateItem {
  id: string;
  label: string;
  gate: 'data' | 'implementation' | 'simulation' | 'statistical' | 'robustness' | 'approval';
  passed: boolean;
  note: string;
}

export interface StrategyVersion {
  id: string;
  strategyId: string;
  version: string;
  code: string;
  codeHash: string; // SHA-256 hex digest
  interfaceVersion: string;
  parametersSchema: StrategyParamDef[];
  defaultParams: Record<string, number | boolean | string>;
  warmupBars: number;
  assumptions: string;
  createdAtUtc: string;
  changelog: string;
  builderBlueprint?: Record<string, any>;
  spec?: UnifiedStrategySpec;
  sourcePrompt?: string;
  parentVersionId?: string;
  noStopConfirmed?: boolean;
  readback?: string;
}

export interface Strategy {
  id: string;
  name: string;
  category: 'breakout' | 'trend' | 'mean_reversion' | 'volatility' | 'custom';
  description: string;
  author: string;
  instruments: string[];
  supportedTimeframes: Timeframe[];
  promotionStage: PromotionStage;
  gateChecklist: PromotionGateItem[];
  activeVersionId: string;
  versions: StrategyVersion[];
  createdAtUtc: string;
  updatedAtUtc: string;
}

export type ExecutionTiming = 'next_bar_open' | 'close_of_bar_fill';
export type AmbiguousBarRule = 'stop_first' | 'mark_ambiguous' | 'target_first';
export type SessionFilter = 'ALL' | 'RTH';
export type SpreadSource = 'bar' | 'fixed' | 'floor';

export interface BacktestConfig {
  strategyId: string;
  strategyVersionId: string;
  datasetId: string;
  instrumentId: string;
  startDateUtc: string;
  endDateUtc: string;
  params: Record<string, number | boolean | string>;
  initialCapital: number;
  positionSize: number; // default contracts if strategy emits undefined qty
  executionTiming: ExecutionTiming;
  ambiguousBarRule: AmbiguousBarRule;
  commissionPerSide: number;
  exchangeFeePerSide: number;
  slippageTicks: number;
  maxDailyLoss: number; // 0 = disabled
  maxTradesPerDay: number; // 0 = disabled
  sessionFilter: SessionFilter;
  riskFreeRatePct: number;
  randomSeed: number;
  // Optional overrides for golden/spec-change scenarios
  multiplierOverride?: number;
  tickSizeOverride?: number;
  rollSchedule?: RollScheduleEntry[]; // full roll schedule (derived from data when omitted)
  isolateContractRolls?: boolean; // default true when bars contain contractCode transitions
  requireSameTimestampRollPrices?: boolean; // require both old & new contract prices at exact roll timestamp
  // Optional deterministic macro blackout guard rules
  macroBlackoutRules?: MacroBlackoutRule[];
  // Optional CFD spread options
  spreadSource?: SpreadSource;
  fixedSpread?: number; // price units when spreadSource === 'fixed'
  spreadFloor?: number; // price units when spreadSource === 'floor'
  spreadMultiplier?: number; // default 1.0 for stress testing
  // Optional Stage 1 unified-spec deterministic entry & risk guards (off by default -> 0 drift)
  maxConsecutiveLosses?: number; // 0 or undefined = disabled
  consecutiveLossScope?: 'day' | 'run';
  allowedWeekdays?: string[]; // e.g. ['Mon','Tue','Wed','Thu','Fri']
  entryWindowStart?: string; // HH:MM in windowTimezone (default America/New_York)
  entryWindowEnd?: string; // HH:MM in windowTimezone (default America/New_York)
  windowTimezone?: string;
}

export type OrderType = 'market' | 'limit' | 'stop' | 'stop_loss' | 'take_profit';
export type OrderSide = 'buy' | 'sell';
export type OrderStatus =
  | 'created'
  | 'submitted'
  | 'accepted'
  | 'rejected'
  | 'working'
  | 'partially_filled'
  | 'filled'
  | 'cancelled'
  | 'expired';

export interface OrderEvent {
  id: string;
  runId: string;
  orderId: string;
  eventTimeUtc: string;
  eventType: OrderStatus;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  price: number;
  tag: string;
  reason: string;
}

export interface Fill {
  id: string;
  runId: string;
  orderId: string;
  timestampUtc: string;
  side: OrderSide;
  quantity: number;
  price: number;
  commission: number;
  exchangeFee: number;
  slippageCurrency: number;
  totalFee: number;
  tag: string;
}

export interface Trade {
  id: string;
  runId: string;
  instrumentId: string;
  symbol: string;
  side: 'long' | 'short';
  entryTimeUtc: string;
  exitTimeUtc: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  commission: number;
  exchangeFee: number;
  slippageCost: number;
  swap?: number; // CFD rollover swap (account currency, may be negative)
  totalFees: number;
  netPnl: number;
  points: number;
  maePoints: number;
  mfePoints: number;
  maeCurrency: number;
  mfeCurrency: number;
  rMultiple: number | null;
  holdingBars: number;
  holdingMinutes: number;
  exitReason: string;
  ambiguousBar: boolean;
  entryHourEt: number;
  weekday: string;
  sessionId: SessionType;
  volatilityRegime: 'low' | 'normal' | 'high';
}

export interface EquitySnapshot {
  runId: string;
  timestampUtc: string;
  timeSec: number;
  cash: number;
  realisedPnl: number;
  unrealisedPnl: number;
  equity: number;
  drawdownAbs: number;
  drawdownPct: number;
  positionQty: number; // signed (+ long, - short)
  benchmarkEquity?: number;
}

export type HealthCheckStatus = 'passed' | 'warn' | 'failed' | 'not_checked';

export interface HealthCheckItem {
  id: string;
  category: 'data_gate' | 'roll' | 'reconciliation' | 'lookahead' | 'holdout' | 'provenance';
  label: string;
  status: HealthCheckStatus;
  summary: string;
  detail?: string;
}

export interface RunHealthReport {
  overall: HealthCheckStatus;
  counts: {
    passed: number;
    warn: number;
    failed: number;
    notChecked: number;
  };
  blocked: boolean;
  generatedAtUtc: string;
  items: HealthCheckItem[];
}

export interface ReconciliationReport {
  startingCapital: number;
  closedGrossPnl: number;
  closedFees: number;
  closedSlippage: number;
  closedSwap: number;
  closedNetPnl: number;
  openUnrealisedPnl: number;
  openEntryFees: number; // negative cash adjustment for fees already deducted on an open leg
  openSwap: number; // accumulated swap on still-open position
  otherCashItems: number; // openEntryFees + openSwap
  finalEquity: number;
  expectedFinalEquity: number;
  diffCents: number;
  cashDiffCents: number;
  fillFeeSum: number;
  accountedFeeSum: number;
  costsChargedOnce: boolean;
  hasOpenPosition: boolean;
  openPositionQty: number;
  passed: boolean;
  // Optional US equity breakdowns when run came from equity engine
  dividendsAndCil?: number;
  borrowCost?: number;
}

export interface PerformanceMetrics {
  netPnl: number;
  grossPnl: number;
  totalFees: number;
  totalSlippage: number;
  returnPct: number;
  benchmarkReturnPct: number;
  tradeCount: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePct: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number | null;
  profitFactor: number | null; // null represents infinite / undefined
  profitFactorLabel: string;
  expectancy: number;
  avgRMultiple: number | null;
  maxDrawdownAbs: number;
  maxDrawdownPct: number;
  maxDrawdownDurationBars: number;
  recoveryFactor: number | null;
  recoveryFactorLabel: string;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  annualisationFactor: number;
  annualisationNote: string;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgHoldingMinutes: number;
  avgMaeCurrency: number;
  avgMfeCurrency: number;
  ambiguousBarsCount: number;
  dailyLossHaltCount: number;
  reconciled: boolean;
  reconciliationDiffCents: number;
  reconciliation?: ReconciliationReport;
  healthReport?: RunHealthReport;
  exposurePct: number;
  dailyReturnStats?: DailyReturnStatsSummary;
  warnings: string[];
}

export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface BacktestRunSummary {
  id: string;
  label: string;
  strategyId: string;
  strategyName: string;
  strategyVersionId: string;
  strategyVersion: string;
  strategyCodeHash: string;
  datasetId: string;
  datasetName: string;
  datasetFingerprint: string;
  sourceType: 'synthetic' | 'imported';
  provider?: DatasetManifest['provider'];
  datasetCode?: string;
  contractSymbol?: string;
  rollRule?: string;
  rollEventsCount?: number;
  rollSchedule?: RollScheduleEntry[];
  downloadedAtUtc?: string;
  fileHash?: string;
  instrumentId: string;
  symbol: string;
  timeframe: Timeframe;
  executionTiming: ExecutionTiming;
  spreadSource?: SpreadSource;
  spreadMultiplier?: number;
  config: BacktestConfig;
  engineVersion: string;
  status: RunStatus;
  startedAtUtc: string;
  completedAtUtc: string;
  barsProcessed: number;
  totalBars: number;
  metrics: PerformanceMetrics;
  splitTag?: 'FULL' | 'IS' | 'VAL' | 'OOS';
  errorMessage?: string;
  // Optional US equity & portfolio metadata for unified Dashboard / PSR / DSR / Pitch Deck / Export
  assetClass?: AssetClass;
  alpacaFeed?: AlpacaFeed;
  alpacaAdjustment?: AlpacaAdjustment;
  equitySession?: SessionType;
  portfolioSymbols?: string[];
  holdoutEnforced?: boolean;
  holdoutExcludedCount?: number;
  equityExecutionSummary?: {
    pdtRuleApplied: false;
    accountMode: 'cash' | 'margin_4210';
    corporateActionsCount: number;
    dividendsNet: number;
    borrowCost: number;
    commissions: number;
    regFees: number;
    secFees: number;
    tafFees: number;
    catFees: number;
    spreadCost: number;
    slippageCost: number;
    haltedBars: number;
    partialFillCount: number;
    noFillCount: number;
    earlyCloseDaysSeen: number;
    intradayRoundTrips: number;
    peakMarginUtilizationPct: number;
    modelingLimitations: string[];
  };
}

export interface BacktestRunArtifacts {
  runId: string;
  orderEvents: OrderEvent[];
  fills: Fill[];
  trades: Trade[];
  equityCurve: EquitySnapshot[];
  signals: Array<{
    timeSec: number;
    timestampUtc: string;
    type: 'long_entry' | 'short_entry' | 'exit';
    price: number;
    label: string;
  }>;
  decisionLog: Array<{
    timestampUtc: string;
    barIndex: number;
    action: string;
    reason: string;
  }>;
}

export interface OptimizationVariant {
  id: string;
  params: Record<string, number | boolean | string>;
  splitLabel: 'IS' | 'VAL' | 'OOS';
  netPnl: number;
  sharpeRatio: number | null;
  maxDrawdownPct: number;
  profitFactor: number | null;
  tradeCount: number;
  winRatePct: number;
  compositeScore: number;
  dailySharpe?: number | null;
  dailySharpeAnnualized?: number | null;
  dailyReturnPeriodsT?: number;
  dailySkewness?: number | null;
  dailyKurtosis?: number | null;
}

export interface WalkForwardWindow {
  windowIndex: number;
  isStartUtc: string;
  isEndUtc: string;
  oosStartUtc: string;
  oosEndUtc: string;
  bestParams: Record<string, number | boolean | string>;
  isNetPnl: number;
  isSharpe: number | null;
  oosNetPnl: number;
  oosSharpe: number | null;
  oosTradeCount: number;
  efficiencyRatio: number | null;
}

export interface MonteCarloResult {
  iterations: number;
  seed: number;
  ruinThresholdPct: number;
  ruinProbabilityPct: number;
  medianFinalEquity: number;
  p5FinalEquity: number;
  p95FinalEquity: number;
  medianMaxDrawdownPct: number;
  p95MaxDrawdownPct: number;
  worstMaxDrawdownPct: number;
  fanSeries: Array<{
    step: number;
    p5: number;
    p25: number;
    p50: number;
    p75: number;
    p95: number;
  }>;
  drawdownHistogram: Array<{ bucket: string; count: number }>;
  assumptions: string[];
}

export interface Experiment {
  id: string;
  name: string;
  hypothesis: string;
  strategyId: string;
  strategyVersionId: string;
  datasetId: string;
  mode: 'grid' | 'random' | 'walk_forward';
  objective: 'composite' | 'sharpe' | 'net_pnl' | 'calmar';
  trainPct: number;
  valPct: number;
  testPct: number;
  totalVariantsAttempted: number;
  seed: number;
  createdAtUtc: string;
  variants: OptimizationVariant[];
  heatmapAxes?: {
    xParam: string;
    yParam: string;
    xValues: number[];
    yValues: number[];
    metric: 'sharpe' | 'netPnl' | 'profitFactor';
    cells: Array<{ x: number; y: number; value: number | null; tradeCount: number }>;
  };
  walkForwardWindows?: WalkForwardWindow[];
  stitchedOosEquity?: Array<{ timestampUtc: string; equity: number }>;
  monteCarlo?: MonteCarloResult;
  isDateStartUtc?: string;
  isDateEndUtc?: string;
  holdoutExcludedBars?: number;
  notes: string;
}

export interface Hypothesis {
  id: string;
  title: string;
  statement: string;
  instrumentId: string;
  datasetId: string;
  status: 'open' | 'supported' | 'inconclusive' | 'rejected';
  evidenceSummary: string;
  linkedRunIds: string[];
  createdAtUtc: string;
}

export interface ResearchReport {
  id: string;
  title: string;
  runId: string;
  compareRunId?: string;
  experimentId?: string;
  hypothesisText: string;
  methodologyText: string;
  assumptionsText: string;
  limitationsText: string;
  conclusionText: string;
  createdAtUtc: string;
  reproducibilityManifest: {
    engineVersion: string;
    datasetFingerprint: string;
    strategyCodeHash: string;
    strategyVersion: string;
    randomSeed: number;
    configSnapshot: BacktestConfig;
  };
}

export interface GoldenTestResult {
  id: string;
  name: string;
  blueprintRef: string;
  description: string;
  expectedSummary: string;
  actualSummary: string;
  expectedNetPnl: number | null;
  actualNetPnl: number | null;
  diffCents: number;
  passed: boolean;
  details: string[];
}

export interface WorkspaceSettings {
  defaultInitialCapital: number;
  defaultSlippageTicks: number;
  defaultRiskFreeRatePct: number;
  defaultExecutionTiming: ExecutionTiming;
  defaultAmbiguousRule: AmbiguousBarRule;
  displayTimezone: 'UTC' | 'America/New_York';
  roundingPolicy: 'tick_exact_integer';
  engineVersion: string;
  mt5ServerUtcOffsetHours?: number; // default 0 — verify via weekly-open check
  mt5SymbolMapping?: Record<string, string>; // canonical symbol -> broker MT5 symbol
  cfdDefaultInitialCapital?: number;
  cfdDefaultSpreadMultiplier?: number;
  cfdDefaultSpreadFloor?: number | null; // no forced default; null/undefined = unset
}

export interface WorkspaceMetadata {
  schemaVersion: number;
  instruments: Instrument[];
  contracts: ContractSpec[];
  datasets: DatasetManifest[];
  strategies: Strategy[];
  runs: BacktestRunSummary[];
  experiments: Experiment[];
  hypotheses: Hypothesis[];
  reports: ResearchReport[];
  /** Cleared runs/experiments, kept only so the Deflated Sharpe trial count never resets. */
  retiredTrials?: { runs: BacktestRunSummary[]; experiments: Experiment[] };
  settings: WorkspaceSettings;
  lastUpdatedUtc: string;
}

// ---------- Blueprint §19 Paper-Trading Replay & Pre-Trade Risk Gateway ----------

export interface RiskGatewayLimits {
  maxOrderQty: number;
  maxPositionQty: number;
  maxDailyLoss: number;
  maxOrdersPerSession: number;
  allowedSymbols: string[];
  staleFeedTimeoutSec: number;
  killSwitchPolicy: 'cancel_only' | 'cancel_and_flatten';
}

export interface DeploymentPackage {
  packageId: string;
  strategyId: string;
  strategyName: string;
  strategyVersionId: string;
  strategyVersion: string;
  codeHash: string;
  datasetId: string;
  datasetName: string;
  datasetFingerprint: string;
  instrumentId: string;
  symbol: string;
  params: Record<string, number | boolean | string>;
  riskLimits: RiskGatewayLimits;
  riskPolicyHash: string;
  createdAtUtc: string;
  environment: 'paper_replay';
}

export interface RiskGatewayEvent {
  id: string;
  packageId: string;
  timestampUtc: string;
  barIndex: number;
  idempotencyKey: string;
  action: 'ALLOW' | 'BLOCK';
  rule: string;
  observedValue: string;
  threshold: string;
  intentSummary: string;
}

export interface DeploymentAuditEvent {
  id: string;
  packageId: string;
  timestampUtc: string;
  eventType:
    | 'PACKAGE_SEALED'
    | 'REPLAY_STARTED'
    | 'REPLAY_PAUSED'
    | 'REPLAY_RESET'
    | 'ORDER_SUBMITTED'
    | 'ORDER_FILLED'
    | 'ORDER_CANCELLED'
    | 'RISK_BLOCKED'
    | 'KILL_SWITCH_ENGAGED'
    | 'KILL_SWITCH_RESET'
    | 'STALE_FEED_TRIGGERED';
  detail: string;
}
