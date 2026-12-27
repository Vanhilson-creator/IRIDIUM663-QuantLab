/**
 * Unified Strategy Format (Stage 1)
 *
 * Every preset and custom strategy uses this single typed schema covering:
 *   1. Setup & Filters (session, timezone, weekdays, time window, trend, volume, volatility)
 *   2. Entry (trigger, order type, expiry, direction)
 *   3. Management (exitMode, stop, target(s), partial exits, breakeven, trailing, time exit, scaling)
 *   4. Risk (risk per trade, sizing mode, max trades/day, daily loss limit, consecutive-loss lockout)
 *   5. Costs (commission, exchange fee, spread, slippage)
 *
 * The backtest engines remain 100% deterministic and never execute AI-written code.
 */
import { fastHashHex } from './math';

export type SpecSession = 'RTH' | 'ETH' | 'LONDON' | 'NY' | 'ALL';
export type SpecWeekday = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri';
export const ALL_SPEC_WEEKDAYS: readonly SpecWeekday[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export type SpecDirection = 'long_only' | 'short_only' | 'both';
export type SpecOrderType = 'market' | 'limit' | 'stop';

/**
 * Controls how open positions exit:
 * - 'target_only': stay open across sessions until target, stop, trailing, or time exit hits
 * - 'eod_flatten_only': no fixed take-profit target; flatten at session end (respects early closes)
 * - 'target_or_eod': close at whichever hits first — target set or session-end flatten
 */
export type SpecExitMode = 'target_only' | 'eod_flatten_only' | 'target_or_eod';

export type SpecTrendFilterKind = 'none' | 'ema_above' | 'ema_below' | 'ema_aligned' | 'htf_aligned';
export type SpecVolumeFilterKind = 'none' | 'min_volume' | 'relative_volume';
export type SpecVolatilityFilterKind = 'none' | 'atr_range' | 'bb_width';

export type SpecStopKind = 'none' | 'points' | 'ticks' | 'pct' | 'atr';
export type SpecTargetKind = 'none' | 'points' | 'ticks' | 'pct' | 'atr' | 'r_multiple';
export type SpecTrailingMode = 'none' | 'fixed_points' | 'fixed_ticks' | 'atr';
export type SpecRiskMode = 'fixed_size' | 'pct_equity' | 'fixed_usd';
export type SpecConsecutiveLossScope = 'day' | 'run';

export type SpecTriggerId =
  | 'opening_range_breakout'
  | 'orb_break_pullback'
  | 'vwap_pullback'
  | 'vwap_mean_reversion'
  | 'prev_day_hl_breakout'
  | 'gap_continuation'
  | 'gap_fade'
  | 'ema_trend_pullback'
  | 'rsi_mean_reversion'
  | 'bollinger_squeeze_breakout'
  | 'custom_ema_cross';

export interface SpecPartialExitRule {
  /** Fraction of initial position to close (0 < fraction <= 1). */
  fraction: number;
  /** R-multiple trigger distance measured from entry relative to initial stop distance. */
  atR: number;
}

export interface SpecSetupConfig {
  session: SpecSession;
  timezone: string;
  allowedWeekdays: SpecWeekday[];
  /** HH:MM in setup.timezone, or null for no start cutoff. */
  entryWindowStart: string | null;
  /** HH:MM in setup.timezone, or null for no end cutoff. */
  entryWindowEnd: string | null;
  trendFilter: {
    kind: SpecTrendFilterKind;
    fastPeriod: number;
    slowPeriod: number;
    htfMinutes: number;
  };
  volumeFilter: {
    kind: SpecVolumeFilterKind;
    minVolume: number;
    lookbackBars: number;
    minRelativeMult: number;
  };
  volatilityFilter: {
    kind: SpecVolatilityFilterKind;
    period: number;
    minValue: number;
    maxValue: number;
  };
}

export interface SpecEntryConfig {
  trigger: SpecTriggerId;
  /** Declarative trigger parameters (numeric/boolean/string). */
  triggerParams: Record<string, number | boolean | string>;
  orderType: SpecOrderType;
  /** Bars before resting limit/stop entry order expires (null = default 5 bars). */
  orderExpiryBars: number | null;
  direction: SpecDirection;
}

export interface SpecManagementConfig {
  exitMode: SpecExitMode;
  stopLoss: {
    kind: SpecStopKind;
    value: number;
  };
  /** Explicit user acknowledgement required when stopLoss.kind === 'none'. */
  noStopConfirmed: boolean;
  takeProfit: {
    kind: SpecTargetKind;
    value: number;
  };
  partialExits: SpecPartialExitRule[];
  breakeven: {
    enabled: boolean;
    triggerUnit: 'r_multiple' | 'points' | 'ticks';
    triggerValue: number;
    offsetTicks: number;
  };
  trailingStop: {
    mode: SpecTrailingMode;
    value: number;
    activateAtR: number;
  };
  timeExit: {
    maxBarsHeld: number | null;
    /** HH:MM in setup.timezone to flatten open position (e.g. '15:55'). */
    exitClockTime: string | null;
  };
  scaling: {
    enabled: boolean;
    maxAddOns: number;
    addOnSpacingR: number;
    addOnFraction: number;
  };
}

export interface SpecRiskConfig {
  riskMode: SpecRiskMode;
  fixedSize: number;
  riskPctEquity: number;
  riskFixedUsd: number;
  /** 0 = unlimited */
  maxTradesPerDay: number;
  /** 0 = disabled */
  dailyLossLimitUsd: number;
  /** 0 = disabled */
  maxConsecutiveLosses: number;
  consecutiveLossScope: SpecConsecutiveLossScope;
}

export interface SpecCostsConfig {
  commissionPerSide: number;
  exchangeFeePerSide: number;
  spreadPoints: number;
  slippageTicks: number;
}

export interface UnifiedStrategySpec {
  schemaVersion: '1.0';
  name: string;
  assetClasses: Array<'futures' | 'equity' | 'cfd'>;
  setup: SpecSetupConfig;
  entry: SpecEntryConfig;
  management: SpecManagementConfig;
  risk: SpecRiskConfig;
  costs: SpecCostsConfig;
}

export interface SpecValidationIssue {
  severity: 'error' | 'warning';
  section: 'setup' | 'entry' | 'management' | 'risk' | 'costs';
  field: string;
  message: string;
}

export interface SpecValidationResult {
  valid: boolean;
  errors: SpecValidationIssue[];
  warnings: SpecValidationIssue[];
  requiresNoStopConfirmation: boolean;
}

export interface SpecFieldDiff {
  section: 'setup' | 'entry' | 'management' | 'risk' | 'costs' | 'meta';
  path: string;
  label: string;
  before: string;
  after: string;
}

export interface UnsupportedCapability {
  id: string;
  label: string;
  reason: string;
  matchKeywords: string[];
}

/**
 * Honest catalog of capabilities the deterministic bar-based backtest engine cannot simulate yet.
 * Returned whenever users inspect engine limits or ask for unsupported logic in plain English.
 */
export const ENGINE_UNSUPPORTED_CAPABILITIES: readonly UnsupportedCapability[] = [
  {
    id: 'order_book_dom',
    label: 'Order Book / DOM Depth & Liquidity Imbalance',
    reason: 'Historical datasets contain OHLCV bars only, not Level-2 bid/ask book depth.',
    matchKeywords: ['order book', 'dom', 'level 2', 'l2', 'market depth', 'bid ask imbalance', 'resting liquidity'],
  },
  {
    id: 'queue_priority',
    label: 'Limit-Order Queue Priority',
    reason: 'Bar fills cannot observe FIFO position in the exchange matching queue.',
    matchKeywords: ['queue priority', 'fifo', 'queue position'],
  },
  {
    id: 'tape_footprint_delta',
    label: 'Tape / Footprint Volume Delta & CVD',
    reason: 'Aggressive buy vs sell print classification requires tick-level trade-and-quote feeds.',
    matchKeywords: ['volume delta', 'cvd', 'cumulative delta', 'footprint', 'order flow', 'tape reading', 'iceberg'],
  },
  {
    id: 'tick_intrabar_path',
    label: 'Tick-by-Tick Intra-Bar Path Simulation',
    reason: 'Intra-bar sequencing uses deterministic OHLC bar rules (conservative stop-first by default).',
    matchKeywords: ['tick by tick', 'intra-bar path', 'intrabar path', 'exact fill sequence', 'microsecond'],
  },
  {
    id: 'options_greeks',
    label: 'Options Chains, IV & Greeks',
    reason: 'The engine simulates underlying futures, equities/ETFs, and CFDs — not option contracts.',
    matchKeywords: ['option', 'options', 'gamma', 'theta', 'vega', 'delta neutral', 'iron condor', 'implied volatility', 'iv rank'],
  },
  {
    id: 'multi_leg_spreads',
    label: 'Multi-Leg Paired / Calendar Spreads',
    reason: 'Strategies evaluate one instrument series at a time rather than simultaneous multi-leg execution.',
    matchKeywords: ['pairs trade', 'calendar spread', 'butterfly', 'stat arb', 'two-leg', 'multi-leg'],
  },
  {
    id: 'news_sentiment_nlp',
    label: 'Real-Time News / Sentiment / Social NLP Triggers',
    reason: 'No historical point-in-time news sentiment feed is ingested; only fixed macro blackout windows exist.',
    matchKeywords: ['news sentiment', 'twitter', 'headline', 'earnings call transcript', 'fed speech tone', 'reddit', 'social sentiment'],
  },
  {
    id: 'broker_oco_contingency',
    label: 'Exchange-Native OCO / Bracket Contingencies',
    reason: 'Bracket exits are simulated deterministically per bar rather than broker-side contingent order trees.',
    matchKeywords: ['exchange native oco', 'contingent order', 'one cancels other across symbols'],
  },
];

const CLOCK_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseClockToMinutes(hhmm: string): number | null {
  const m = CLOCK_RE.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function createDefaultStrategySpec(
  overrides?: Partial<{
    name: string;
    assetClasses: Array<'futures' | 'equity' | 'cfd'>;
    setup: Partial<SpecSetupConfig>;
    entry: Partial<SpecEntryConfig>;
    management: Partial<SpecManagementConfig>;
    risk: Partial<SpecRiskConfig>;
    costs: Partial<SpecCostsConfig>;
  }>
): UnifiedStrategySpec {
  return {
    schemaVersion: '1.0',
    name: overrides?.name ?? 'Untitled Unified Strategy',
    assetClasses: overrides?.assetClasses ?? ['futures', 'equity'],
    setup: {
      session: 'RTH',
      timezone: 'America/New_York',
      allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      entryWindowStart: null,
      entryWindowEnd: null,
      trendFilter: {
        kind: 'none',
        fastPeriod: 20,
        slowPeriod: 50,
        htfMinutes: 60,
      },
      volumeFilter: {
        kind: 'none',
        minVolume: 0,
        lookbackBars: 20,
        minRelativeMult: 1.2,
      },
      volatilityFilter: {
        kind: 'none',
        period: 14,
        minValue: 0,
        maxValue: 0,
      },
      ...(overrides?.setup ?? {}),
    },
    entry: {
      trigger: 'custom_ema_cross',
      triggerParams: { fastPeriod: 9, slowPeriod: 21 },
      orderType: 'market',
      orderExpiryBars: 5,
      direction: 'both',
      ...(overrides?.entry ?? {}),
    },
    management: {
      exitMode: 'target_or_eod',
      stopLoss: { kind: 'atr', value: 1.5 },
      noStopConfirmed: false,
      takeProfit: { kind: 'r_multiple', value: 2.0 },
      partialExits: [],
      breakeven: {
        enabled: false,
        triggerUnit: 'r_multiple',
        triggerValue: 1.0,
        offsetTicks: 0,
      },
      trailingStop: {
        mode: 'none',
        value: 1.5,
        activateAtR: 1.0,
      },
      timeExit: {
        maxBarsHeld: null,
        exitClockTime: null,
      },
      scaling: {
        enabled: false,
        maxAddOns: 1,
        addOnSpacingR: 0.5,
        addOnFraction: 0.5,
      },
      ...(overrides?.management ?? {}),
    },
    risk: {
      riskMode: 'fixed_size',
      fixedSize: 1,
      riskPctEquity: 1.0,
      riskFixedUsd: 500,
      maxTradesPerDay: 3,
      dailyLossLimitUsd: 0,
      maxConsecutiveLosses: 0,
      consecutiveLossScope: 'day',
      ...(overrides?.risk ?? {}),
    },
    costs: {
      commissionPerSide: 0,
      exchangeFeePerSide: 0,
      spreadPoints: 0,
      slippageTicks: 1,
      ...(overrides?.costs ?? {}),
    },
  };
}

/**
 * Validates a UnifiedStrategySpec for conflicting, impossible, or unsafe configurations.
 * Enforces mandatory stop-loss OR explicit noStopConfirmed === true.
 */
export function validateStrategySpec(spec: UnifiedStrategySpec): SpecValidationResult {
  const errors: SpecValidationIssue[] = [];
  const warnings: SpecValidationIssue[] = [];
  const pushErr = (section: SpecValidationIssue['section'], field: string, message: string) =>
    errors.push({ severity: 'error', section, field, message });
  const pushWarn = (section: SpecValidationIssue['section'], field: string, message: string) =>
    warnings.push({ severity: 'warning', section, field, message });

  // 1. Setup & Filters
  if (!spec.setup.allowedWeekdays || spec.setup.allowedWeekdays.length === 0) {
    pushErr('setup', 'allowedWeekdays', 'Select at least one trading weekday.');
  }
  const winStart = spec.setup.entryWindowStart ? parseClockToMinutes(spec.setup.entryWindowStart) : null;
  const winEnd = spec.setup.entryWindowEnd ? parseClockToMinutes(spec.setup.entryWindowEnd) : null;
  if (spec.setup.entryWindowStart && winStart === null) {
    pushErr('setup', 'entryWindowStart', `Invalid start time "${spec.setup.entryWindowStart}". Use HH:MM (24-hour).`);
  }
  if (spec.setup.entryWindowEnd && winEnd === null) {
    pushErr('setup', 'entryWindowEnd', `Invalid end time "${spec.setup.entryWindowEnd}". Use HH:MM (24-hour).`);
  }
  if (winStart !== null && winEnd !== null && winStart >= winEnd) {
    pushErr(
      'setup',
      'entryWindow',
      `Entry window start (${spec.setup.entryWindowStart}) must be before end (${spec.setup.entryWindowEnd}).`
    );
  }
  if (spec.setup.trendFilter.kind === 'ema_aligned' && spec.setup.trendFilter.fastPeriod >= spec.setup.trendFilter.slowPeriod) {
    pushErr('setup', 'trendFilter', 'Trend filter fast EMA period must be smaller than slow EMA period.');
  }
  if (spec.setup.volumeFilter.kind === 'min_volume' && (!Number.isFinite(spec.setup.volumeFilter.minVolume) || spec.setup.volumeFilter.minVolume < 0)) {
    pushErr('setup', 'volumeFilter.minVolume', 'Minimum volume cannot be negative.');
  }
  if (spec.setup.volumeFilter.kind === 'relative_volume') {
    if (spec.setup.volumeFilter.lookbackBars < 2) {
      pushErr('setup', 'volumeFilter.lookbackBars', 'Relative volume lookback must be at least 2 bars.');
    }
    if (spec.setup.volumeFilter.minRelativeMult <= 0) {
      pushErr('setup', 'volumeFilter.minRelativeMult', 'Relative volume multiplier must be greater than 0.');
    }
  }
  if (spec.setup.volatilityFilter.kind !== 'none') {
    if (spec.setup.volatilityFilter.period < 2) {
      pushErr('setup', 'volatilityFilter.period', 'Volatility filter period must be at least 2 bars.');
    }
    if (
      spec.setup.volatilityFilter.maxValue > 0 &&
      spec.setup.volatilityFilter.minValue > spec.setup.volatilityFilter.maxValue
    ) {
      pushErr('setup', 'volatilityFilter', 'Volatility filter minimum cannot exceed maximum.');
    }
  }

  // 2. Entry
  if (
    (spec.entry.orderType === 'limit' || spec.entry.orderType === 'stop') &&
    spec.entry.orderExpiryBars !== null &&
    (!Number.isFinite(spec.entry.orderExpiryBars) || spec.entry.orderExpiryBars < 1)
  ) {
    pushErr('entry', 'orderExpiryBars', 'Order expiry must be at least 1 bar for limit/stop orders.');
  }

  // 3. Management & Exit Mode
  const { stopLoss, takeProfit, exitMode, partialExits, breakeven, trailingStop, timeExit, scaling } = spec.management;
  const hasStop = stopLoss.kind !== 'none';
  const hasTarget = takeProfit.kind !== 'none';
  const requiresNoStopConfirmation = !hasStop && !spec.management.noStopConfirmed;

  if (hasStop && (!Number.isFinite(stopLoss.value) || stopLoss.value <= 0)) {
    pushErr('management', 'stopLoss.value', 'Stop-loss value must be greater than 0.');
  }
  if (stopLoss.kind === 'pct' && stopLoss.value >= 100) {
    pushErr('management', 'stopLoss.value', 'Percentage stop-loss must be less than 100%.');
  }
  if (!hasStop && !spec.management.noStopConfirmed) {
    pushErr(
      'management',
      'noStopConfirmed',
      'A protective stop-loss is required unless you explicitly confirm running with no stop-loss.'
    );
  }
  if (!hasStop && spec.management.noStopConfirmed) {
    pushWarn('management', 'stopLoss', 'Running without a protective stop-loss exposes capital to uncapped adverse moves.');
  }

  if (hasTarget && (!Number.isFinite(takeProfit.value) || takeProfit.value <= 0)) {
    pushErr('management', 'takeProfit.value', 'Take-profit value must be greater than 0.');
  }

  // Exit mode conflict rules
  if (exitMode === 'target_only' && !hasTarget) {
    pushErr(
      'management',
      'exitMode',
      'Exit mode "Target Set" requires a take-profit target. Set a target or switch Exit Mode to "EOD Flatten".'
    );
  }
  if (exitMode === 'eod_flatten_only' && hasTarget) {
    pushErr(
      'management',
      'exitMode',
      'Exit mode "EOD Flatten Only" conflicts with an active take-profit target. Clear the target or switch to "Target or EOD Flatten".'
    );
  }
  if (exitMode === 'target_or_eod' && !hasTarget && !hasStop) {
    pushWarn('management', 'exitMode', 'No stop or target set — trades will exit strictly at EOD flatten.');
  }

  // R-multiple dependency checks
  const usesRMultiple =
    takeProfit.kind === 'r_multiple' ||
    partialExits.length > 0 ||
    (breakeven.enabled && breakeven.triggerUnit === 'r_multiple') ||
    (trailingStop.mode !== 'none' && trailingStop.activateAtR > 0);
  if (!hasStop && usesRMultiple) {
    pushErr(
      'management',
      'stopLoss',
      'R-multiple rules (target, partial exit, breakeven, or trailing activation) require a stop-loss to define 1R.'
    );
  }

  // Same-unit target <= stop sanity warning (no blocking for R > 0)
  if (hasStop && hasTarget && stopLoss.kind === takeProfit.kind && takeProfit.value < stopLoss.value) {
    pushWarn(
      'management',
      'takeProfit',
      `Take-profit (${takeProfit.value} ${takeProfit.kind}) is smaller than stop-loss (${stopLoss.value} ${stopLoss.kind}) — negative reward-to-risk.`
    );
  }

  // Partial exits
  let partialTotal = 0;
  let lastR = 0;
  for (let i = 0; i < partialExits.length; i++) {
    const pe = partialExits[i];
    if (!Number.isFinite(pe.fraction) || pe.fraction <= 0 || pe.fraction > 1) {
      pushErr('management', `partialExits[${i}].fraction`, `Partial exit #${i + 1} fraction must be between 0 and 1 (e.g. 0.5 for 50%).`);
    } else {
      partialTotal += pe.fraction;
    }
    if (!Number.isFinite(pe.atR) || pe.atR <= 0) {
      pushErr('management', `partialExits[${i}].atR`, `Partial exit #${i + 1} target must be greater than 0R.`);
    } else {
      if (i > 0 && pe.atR <= lastR) {
        pushWarn('management', `partialExits[${i}].atR`, 'Partial exit R levels should be strictly ascending.');
      }
      lastR = pe.atR;
      if (takeProfit.kind === 'r_multiple' && pe.atR > takeProfit.value) {
        pushErr(
          'management',
          `partialExits[${i}].atR`,
          `Partial exit #${i + 1} (${pe.atR}R) is beyond final take-profit (${takeProfit.value}R).`
        );
      }
    }
  }
  if (partialTotal > 1.0001) {
    pushErr(
      'management',
      'partialExits',
      `Partial exits total ${(partialTotal * 100).toFixed(0)}%, which exceeds 100% of the position.`
    );
  }

  // Breakeven
  if (breakeven.enabled) {
    if (!Number.isFinite(breakeven.triggerValue) || breakeven.triggerValue <= 0) {
      pushErr('management', 'breakeven.triggerValue', 'Breakeven trigger value must be greater than 0.');
    }
    if (!Number.isFinite(breakeven.offsetTicks) || breakeven.offsetTicks < 0) {
      pushErr('management', 'breakeven.offsetTicks', 'Breakeven offset ticks cannot be negative.');
    }
    if (
      breakeven.triggerUnit === 'r_multiple' &&
      takeProfit.kind === 'r_multiple' &&
      breakeven.triggerValue >= takeProfit.value
    ) {
      pushErr(
        'management',
        'breakeven.triggerValue',
        `Breakeven trigger (${breakeven.triggerValue}R) must be below final target (${takeProfit.value}R).`
      );
    }
  }

  // Trailing stop
  if (trailingStop.mode !== 'none') {
    if (!Number.isFinite(trailingStop.value) || trailingStop.value <= 0) {
      pushErr('management', 'trailingStop.value', 'Trailing stop distance must be greater than 0.');
    }
    if (!Number.isFinite(trailingStop.activateAtR) || trailingStop.activateAtR < 0) {
      pushErr('management', 'trailingStop.activateAtR', 'Trailing stop activation R cannot be negative.');
    }
  }

  // Time exit
  if (timeExit.maxBarsHeld !== null && (!Number.isFinite(timeExit.maxBarsHeld) || timeExit.maxBarsHeld < 1)) {
    pushErr('management', 'timeExit.maxBarsHeld', 'Max bars held must be at least 1.');
  }
  if (timeExit.exitClockTime !== null) {
    const exitMin = parseClockToMinutes(timeExit.exitClockTime);
    if (exitMin === null) {
      pushErr('management', 'timeExit.exitClockTime', `Invalid time exit "${timeExit.exitClockTime}". Use HH:MM.`);
    } else if (winEnd !== null && exitMin < winEnd) {
      pushErr(
        'management',
        'timeExit.exitClockTime',
        `Time exit (${timeExit.exitClockTime}) cannot be earlier than entry window end (${spec.setup.entryWindowEnd}).`
      );
    }
  }

  // Scaling
  if (scaling.enabled) {
    if (!Number.isFinite(scaling.maxAddOns) || scaling.maxAddOns < 1) {
      pushErr('management', 'scaling.maxAddOns', 'Scaling requires maxAddOns >= 1.');
    }
    if (!Number.isFinite(scaling.addOnSpacingR) || scaling.addOnSpacingR <= 0) {
      pushErr('management', 'scaling.addOnSpacingR', 'Scaling add-on spacing must be greater than 0R.');
    }
    if (!Number.isFinite(scaling.addOnFraction) || scaling.addOnFraction <= 0 || scaling.addOnFraction > 2) {
      pushErr('management', 'scaling.addOnFraction', 'Scaling add-on fraction must be between 0 and 2.');
    }
    if (!hasStop) {
      pushErr('management', 'scaling', 'Scaling in R-increments requires a defined stop-loss.');
    }
  }

  // 4. Risk
  const { risk } = spec;
  if (risk.riskMode === 'fixed_size' && (!Number.isFinite(risk.fixedSize) || risk.fixedSize <= 0)) {
    pushErr('risk', 'fixedSize', 'Fixed position size must be greater than 0.');
  }
  if (risk.riskMode === 'pct_equity') {
    if (!Number.isFinite(risk.riskPctEquity) || risk.riskPctEquity <= 0 || risk.riskPctEquity > 100) {
      pushErr('risk', 'riskPctEquity', 'Risk % of equity must be between 0 and 100.');
    } else if (risk.riskPctEquity > 5) {
      pushWarn('risk', 'riskPctEquity', `High risk per trade (${risk.riskPctEquity}% equity) significantly increases drawdown risk.`);
    }
    if (!hasStop) {
      pushErr('risk', 'riskMode', 'Percent-equity risk sizing requires a defined stop-loss.');
    }
  }
  if (risk.riskMode === 'fixed_usd') {
    if (!Number.isFinite(risk.riskFixedUsd) || risk.riskFixedUsd <= 0) {
      pushErr('risk', 'riskFixedUsd', 'Fixed dollar risk per trade must be greater than 0.');
    }
    if (!hasStop) {
      pushErr('risk', 'riskMode', 'Fixed-dollar risk sizing requires a defined stop-loss.');
    }
  }
  if (!Number.isFinite(risk.maxTradesPerDay) || risk.maxTradesPerDay < 0) {
    pushErr('risk', 'maxTradesPerDay', 'Max trades per day cannot be negative (use 0 for unlimited).');
  }
  if (!Number.isFinite(risk.dailyLossLimitUsd) || risk.dailyLossLimitUsd < 0) {
    pushErr('risk', 'dailyLossLimitUsd', 'Daily loss limit cannot be negative (use 0 for disabled).');
  }
  if (!Number.isFinite(risk.maxConsecutiveLosses) || risk.maxConsecutiveLosses < 0) {
    pushErr('risk', 'maxConsecutiveLosses', 'Max consecutive losses cannot be negative (use 0 for disabled).');
  }

  // 5. Costs
  const { costs } = spec;
  if (!Number.isFinite(costs.commissionPerSide) || costs.commissionPerSide < 0) {
    pushErr('costs', 'commissionPerSide', 'Commission per side cannot be negative.');
  }
  if (!Number.isFinite(costs.exchangeFeePerSide) || costs.exchangeFeePerSide < 0) {
    pushErr('costs', 'exchangeFeePerSide', 'Exchange fee per side cannot be negative.');
  }
  if (!Number.isFinite(costs.spreadPoints) || costs.spreadPoints < 0) {
    pushErr('costs', 'spreadPoints', 'Spread assumption cannot be negative.');
  }
  if (!Number.isFinite(costs.slippageTicks) || costs.slippageTicks < 0) {
    pushErr('costs', 'slippageTicks', 'Slippage ticks cannot be negative.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requiresNoStopConfirmation,
  };
}

function fmtExitMode(mode: SpecExitMode): string {
  if (mode === 'target_only') return 'Target Set (hold across sessions until target/stop/time exit hits)';
  if (mode === 'eod_flatten_only') return 'EOD Flatten Only (no fixed target; close at session end)';
  return 'Target or EOD Flatten (close at whichever hits first)';
}

function fmtStop(stop: SpecManagementConfig['stopLoss'], confirmed: boolean): string {
  if (stop.kind === 'none') {
    return confirmed ? 'NONE (explicitly confirmed by user)' : 'NONE (missing required confirmation)';
  }
  if (stop.kind === 'atr') return `${stop.value}× ATR`;
  if (stop.kind === 'pct') return `${stop.value}%`;
  return `${stop.value} ${stop.kind}`;
}

function fmtTarget(tp: SpecManagementConfig['takeProfit']): string {
  if (tp.kind === 'none') return 'None';
  if (tp.kind === 'r_multiple') return `${tp.value}R`;
  if (tp.kind === 'atr') return `${tp.value}× ATR`;
  if (tp.kind === 'pct') return `${tp.value}%`;
  return `${tp.value} ${tp.kind}`;
}

/**
 * Deterministic plain-English readback of a UnifiedStrategySpec.
 */
export function buildSpecReadback(spec: UnifiedStrategySpec): string {
  const lines: string[] = [];
  const winLabel =
    spec.setup.entryWindowStart || spec.setup.entryWindowEnd
      ? `${spec.setup.entryWindowStart ?? 'session open'}–${spec.setup.entryWindowEnd ?? 'session close'} ${spec.setup.timezone}`
      : 'full session';
  lines.push(
    `Setup: ${spec.setup.session} session, ${spec.setup.allowedWeekdays.join('/')} only, entries allowed during ${winLabel}.`
  );

  const filters: string[] = [];
  if (spec.setup.trendFilter.kind !== 'none') {
    filters.push(`trend=${spec.setup.trendFilter.kind}(${spec.setup.trendFilter.fastPeriod}/${spec.setup.trendFilter.slowPeriod})`);
  }
  if (spec.setup.volumeFilter.kind === 'min_volume') {
    filters.push(`volume >= ${spec.setup.volumeFilter.minVolume}`);
  } else if (spec.setup.volumeFilter.kind === 'relative_volume') {
    filters.push(`volume >= ${spec.setup.volumeFilter.minRelativeMult}× avg(${spec.setup.volumeFilter.lookbackBars})`);
  }
  if (spec.setup.volatilityFilter.kind !== 'none') {
    filters.push(
      `volatility=${spec.setup.volatilityFilter.kind}(${spec.setup.volatilityFilter.period}, ${spec.setup.volatilityFilter.minValue}–${spec.setup.volatilityFilter.maxValue || '∞'})`
    );
  }
  if (filters.length > 0) {
    lines.push(`Filters: ${filters.join('; ')}.`);
  }

  const expiryText =
    spec.entry.orderType === 'market'
      ? 'immediate next-bar fill'
      : `expires after ${spec.entry.orderExpiryBars ?? 5} bar(s)`;
  lines.push(
    `Entry: ${spec.entry.trigger} (${spec.entry.direction.replace('_', ' ')}), ${spec.entry.orderType} order (${expiryText}).`
  );

  const mgmt: string[] = [
    `Exit mode: ${fmtExitMode(spec.management.exitMode)}`,
    `Stop: ${fmtStop(spec.management.stopLoss, spec.management.noStopConfirmed)}`,
  ];
  if (spec.management.exitMode !== 'eod_flatten_only') {
    mgmt.push(`Target: ${fmtTarget(spec.management.takeProfit)}`);
  }
  if (spec.management.partialExits.length > 0) {
    const parts = spec.management.partialExits.map((p) => `${Math.round(p.fraction * 100)}% at ${p.atR}R`);
    mgmt.push(`Partials: ${parts.join(', ')}`);
  }
  if (spec.management.breakeven.enabled) {
    const u = spec.management.breakeven.triggerUnit === 'r_multiple' ? 'R' : ` ${spec.management.breakeven.triggerUnit}`;
    const off = spec.management.breakeven.offsetTicks > 0 ? ` (+${spec.management.breakeven.offsetTicks} tick)` : '';
    mgmt.push(`Breakeven at ${spec.management.breakeven.triggerValue}${u}${off}`);
  }
  if (spec.management.trailingStop.mode !== 'none') {
    mgmt.push(
      `Trailing stop: ${spec.management.trailingStop.value} (${spec.management.trailingStop.mode})${spec.management.trailingStop.activateAtR > 0 ? ` after ${spec.management.trailingStop.activateAtR}R` : ''}`
    );
  }
  if (spec.management.timeExit.maxBarsHeld !== null) {
    mgmt.push(`Max hold: ${spec.management.timeExit.maxBarsHeld} bars`);
  }
  if (spec.management.timeExit.exitClockTime) {
    mgmt.push(`Clock exit: ${spec.management.timeExit.exitClockTime} ${spec.setup.timezone}`);
  }
  if (spec.management.scaling.enabled) {
    mgmt.push(
      `Scaling: up to ${spec.management.scaling.maxAddOns} add-on(s), +${spec.management.scaling.addOnSpacingR}R spacing, ${spec.management.scaling.addOnFraction}× size`
    );
  }
  lines.push(`Management: ${mgmt.join(' · ')}.`);

  const riskParts: string[] = [];
  if (spec.risk.riskMode === 'fixed_size') riskParts.push(`fixed size ${spec.risk.fixedSize}`);
  else if (spec.risk.riskMode === 'pct_equity') riskParts.push(`${spec.risk.riskPctEquity}% equity risk/trade`);
  else riskParts.push(`$${spec.risk.riskFixedUsd} risk/trade`);
  riskParts.push(spec.risk.maxTradesPerDay > 0 ? `max ${spec.risk.maxTradesPerDay} trades/day` : 'unlimited trades/day');
  if (spec.risk.dailyLossLimitUsd > 0) riskParts.push(`daily loss halt $${spec.risk.dailyLossLimitUsd}`);
  if (spec.risk.maxConsecutiveLosses > 0) {
    riskParts.push(`stop after ${spec.risk.maxConsecutiveLosses} consecutive losses (${spec.risk.consecutiveLossScope})`);
  }
  lines.push(`Risk: ${riskParts.join(' · ')}.`);

  lines.push(
    `Costs: comm $${spec.costs.commissionPerSide}/side · exchange $${spec.costs.exchangeFeePerSide}/side · spread ${spec.costs.spreadPoints} pts · slippage ${spec.costs.slippageTicks} tick(s).`
  );

  return lines.join('\n');
}

function stableVal(v: unknown): string {
  if (v === null || v === undefined) return 'none';
  if (Array.isArray(v)) return v.map(stableVal).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/**
 * Computes a flat, human-readable list of changed fields between two UnifiedStrategySpecs.
 * Used for both AI edit confirmation dialogs (Stage 3) and side-by-side version compare (Stage 4).
 */
export function diffStrategySpecs(before: UnifiedStrategySpec, after: UnifiedStrategySpec): SpecFieldDiff[] {
  const diffs: SpecFieldDiff[] = [];
  const check = (
    section: SpecFieldDiff['section'],
    path: string,
    label: string,
    b: unknown,
    a: unknown
  ) => {
    const bs = stableVal(b);
    const as = stableVal(a);
    if (bs !== as) diffs.push({ section, path, label, before: bs, after: as });
  };

  check('meta', 'name', 'Strategy Name', before.name, after.name);
  check('meta', 'assetClasses', 'Asset Classes', before.assetClasses, after.assetClasses);

  check('setup', 'setup.session', 'Session', before.setup.session, after.setup.session);
  check('setup', 'setup.timezone', 'Timezone', before.setup.timezone, after.setup.timezone);
  check('setup', 'setup.allowedWeekdays', 'Allowed Weekdays', before.setup.allowedWeekdays, after.setup.allowedWeekdays);
  check('setup', 'setup.entryWindowStart', 'Entry Window Start', before.setup.entryWindowStart, after.setup.entryWindowStart);
  check('setup', 'setup.entryWindowEnd', 'Entry Window End', before.setup.entryWindowEnd, after.setup.entryWindowEnd);
  check('setup', 'setup.trendFilter', 'Trend Filter', before.setup.trendFilter, after.setup.trendFilter);
  check('setup', 'setup.volumeFilter', 'Volume Filter', before.setup.volumeFilter, after.setup.volumeFilter);
  check('setup', 'setup.volatilityFilter', 'Volatility Filter', before.setup.volatilityFilter, after.setup.volatilityFilter);

  check('entry', 'entry.trigger', 'Entry Trigger', before.entry.trigger, after.entry.trigger);
  check('entry', 'entry.triggerParams', 'Trigger Parameters', before.entry.triggerParams, after.entry.triggerParams);
  check('entry', 'entry.orderType', 'Order Type', before.entry.orderType, after.entry.orderType);
  check('entry', 'entry.orderExpiryBars', 'Order Expiry (bars)', before.entry.orderExpiryBars, after.entry.orderExpiryBars);
  check('entry', 'entry.direction', 'Direction', before.entry.direction, after.entry.direction);

  check('management', 'management.exitMode', 'Exit Mode', before.management.exitMode, after.management.exitMode);
  check('management', 'management.stopLoss', 'Stop-Loss', before.management.stopLoss, after.management.stopLoss);
  check('management', 'management.noStopConfirmed', 'No-Stop Confirmation', before.management.noStopConfirmed, after.management.noStopConfirmed);
  check('management', 'management.takeProfit', 'Take-Profit', before.management.takeProfit, after.management.takeProfit);
  check('management', 'management.partialExits', 'Partial Exits', before.management.partialExits, after.management.partialExits);
  check('management', 'management.breakeven', 'Breakeven Move', before.management.breakeven, after.management.breakeven);
  check('management', 'management.trailingStop', 'Trailing Stop', before.management.trailingStop, after.management.trailingStop);
  check('management', 'management.timeExit', 'Time Exit', before.management.timeExit, after.management.timeExit);
  check('management', 'management.scaling', 'Scaling / Add-Ons', before.management.scaling, after.management.scaling);

  check('risk', 'risk.riskMode', 'Sizing Mode', before.risk.riskMode, after.risk.riskMode);
  check('risk', 'risk.fixedSize', 'Fixed Size', before.risk.fixedSize, after.risk.fixedSize);
  check('risk', 'risk.riskPctEquity', 'Risk % Equity', before.risk.riskPctEquity, after.risk.riskPctEquity);
  check('risk', 'risk.riskFixedUsd', 'Risk $ Fixed', before.risk.riskFixedUsd, after.risk.riskFixedUsd);
  check('risk', 'risk.maxTradesPerDay', 'Max Trades / Day', before.risk.maxTradesPerDay, after.risk.maxTradesPerDay);
  check('risk', 'risk.dailyLossLimitUsd', 'Daily Loss Limit ($)', before.risk.dailyLossLimitUsd, after.risk.dailyLossLimitUsd);
  check('risk', 'risk.maxConsecutiveLosses', 'Max Consecutive Losses', before.risk.maxConsecutiveLosses, after.risk.maxConsecutiveLosses);
  check('risk', 'risk.consecutiveLossScope', 'Consecutive-Loss Scope', before.risk.consecutiveLossScope, after.risk.consecutiveLossScope);

  check('costs', 'costs.commissionPerSide', 'Commission / Side', before.costs.commissionPerSide, after.costs.commissionPerSide);
  check('costs', 'costs.exchangeFeePerSide', 'Exchange Fee / Side', before.costs.exchangeFeePerSide, after.costs.exchangeFeePerSide);
  check('costs', 'costs.spreadPoints', 'Spread (pts)', before.costs.spreadPoints, after.costs.spreadPoints);
  check('costs', 'costs.slippageTicks', 'Slippage (ticks)', before.costs.slippageTicks, after.costs.slippageTicks);

  return diffs;
}

/**
 * Deterministic canonical JSON hash of a UnifiedStrategySpec (for immutable versioning & DSR).
 */
export function hashStrategySpec(spec: UnifiedStrategySpec): string {
  const canonical = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(canonical);
    if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(obj).sort()) {
        out[k] = canonical(obj[k]);
      }
      return out;
    }
    return val;
  };
  return fastHashHex(JSON.stringify(canonical(spec)));
}

/**
 * Detects any requested unsupported engine capabilities in plain-English text.
 */
export function detectUnsupportedCapabilities(text: string): UnsupportedCapability[] {
  const lower = text.toLowerCase();
  return ENGINE_UNSUPPORTED_CAPABILITIES.filter((cap) =>
    cap.matchKeywords.some((kw) => lower.includes(kw))
  );
}
