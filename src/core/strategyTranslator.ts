/**
 * Stage 3 — Plain-English Strategy Translation Contract & Deterministic Patch Applier.
 *
 * Strict safety rules:
 *   - The AI model translates natural language into typed UnifiedStrategySpec fields ONLY.
 *   - No AI-written JavaScript/Python code is ever generated or executed.
 *   - Vague phrases (e.g. "strong candle", "near VWAP") produce clarifying questions; never guessed.
 *   - Unsupported engine requests are listed verbatim in `unsupportedRequests`.
 *   - All changes require explicit user confirmation after reviewing Before/After diff + readback.
 */
import {
  ALL_SPEC_WEEKDAYS,
  buildSpecReadback,
  detectUnsupportedCapabilities,
  diffStrategySpecs,
  type SpecConsecutiveLossScope,
  type SpecDirection,
  type SpecExitMode,
  type SpecFieldDiff,
  type SpecOrderType,
  type SpecPartialExitRule,
  type SpecRiskMode,
  type SpecSession,
  type SpecStopKind,
  type SpecTargetKind,
  type SpecTrailingMode,
  type SpecTrendFilterKind,
  type SpecTriggerId,
  type SpecValidationResult,
  type SpecVolatilityFilterKind,
  type SpecVolumeFilterKind,
  type SpecWeekday,
  type UnifiedStrategySpec,
  validateStrategySpec,
} from './strategySpec';

export interface ClarifyingQuestion {
  term: string;
  question: string;
  options: string[];
}

export interface UnsupportedRequestItem {
  phrase: string;
  reason: string;
}

export interface StrategySpecPatch {
  setup?: {
    session?: SpecSession;
    timezone?: string;
    allowedWeekdays?: SpecWeekday[];
    entryWindowStart?: string | null;
    entryWindowEnd?: string | null;
    trendFilter?: Partial<UnifiedStrategySpec['setup']['trendFilter']>;
    volumeFilter?: Partial<UnifiedStrategySpec['setup']['volumeFilter']>;
    volatilityFilter?: Partial<UnifiedStrategySpec['setup']['volatilityFilter']>;
  };
  entry?: {
    trigger?: SpecTriggerId;
    triggerParams?: Record<string, number | boolean | string>;
    orderType?: SpecOrderType;
    orderExpiryBars?: number | null;
    direction?: SpecDirection;
  };
  management?: {
    exitMode?: SpecExitMode;
    stopLoss?: { kind?: SpecStopKind; value?: number };
    noStopConfirmed?: boolean;
    takeProfit?: { kind?: SpecTargetKind; value?: number };
    partialExits?: SpecPartialExitRule[];
    breakeven?: Partial<UnifiedStrategySpec['management']['breakeven']>;
    trailingStop?: Partial<UnifiedStrategySpec['management']['trailingStop']>;
    timeExit?: { maxBarsHeld?: number | null; exitClockTime?: string | null };
    scaling?: Partial<UnifiedStrategySpec['management']['scaling']>;
  };
  risk?: {
    riskMode?: SpecRiskMode;
    fixedSize?: number;
    riskPctEquity?: number;
    riskFixedUsd?: number;
    maxTradesPerDay?: number;
    dailyLossLimitUsd?: number;
    maxConsecutiveLosses?: number;
    consecutiveLossScope?: SpecConsecutiveLossScope;
  };
  costs?: {
    commissionPerSide?: number;
    exchangeFeePerSide?: number;
    spreadPoints?: number;
    slippageTicks?: number;
  };
}

export interface TranslationModelOutput {
  patch: StrategySpecPatch;
  clarifyingQuestions: ClarifyingQuestion[];
  unsupportedRequests: UnsupportedRequestItem[];
  summary: string;
}

export interface TranslationProposal {
  originalPrompt: string;
  summary: string;
  baseSpec: UnifiedStrategySpec;
  proposedSpec: UnifiedStrategySpec;
  diffs: SpecFieldDiff[];
  readback: string;
  validation: SpecValidationResult;
  clarifyingQuestions: ClarifyingQuestion[];
  unsupportedRequests: UnsupportedRequestItem[];
  /** True only when valid, zero unanswered clarifying questions, and at least one field changed. */
  canApply: boolean;
}

const VALID_SESSIONS = new Set<SpecSession>(['RTH', 'ETH', 'LONDON', 'NY', 'ALL']);
const VALID_WEEKDAYS = new Set<SpecWeekday>(ALL_SPEC_WEEKDAYS);
const VALID_ORDER_TYPES = new Set<SpecOrderType>(['market', 'limit', 'stop']);
const VALID_DIRECTIONS = new Set<SpecDirection>(['long_only', 'short_only', 'both']);
const VALID_EXIT_MODES = new Set<SpecExitMode>(['target_only', 'eod_flatten_only', 'target_or_eod']);
const VALID_STOP_KINDS = new Set<SpecStopKind>(['none', 'points', 'ticks', 'pct', 'atr']);
const VALID_TARGET_KINDS = new Set<SpecTargetKind>(['none', 'points', 'ticks', 'pct', 'atr', 'r_multiple']);
const VALID_TRAILING_MODES = new Set<SpecTrailingMode>(['none', 'fixed_points', 'fixed_ticks', 'atr']);
const VALID_TREND_KINDS = new Set<SpecTrendFilterKind>(['none', 'ema_above', 'ema_below', 'ema_aligned', 'htf_aligned']);
const VALID_VOL_KINDS = new Set<SpecVolumeFilterKind>(['none', 'min_volume', 'relative_volume']);
const VALID_VOLATILITY_KINDS = new Set<SpecVolatilityFilterKind>(['none', 'atr_range', 'bb_width']);
const VALID_RISK_MODES = new Set<SpecRiskMode>(['fixed_size', 'pct_equity', 'fixed_usd']);
const VALID_CONSEC_SCOPES = new Set<SpecConsecutiveLossScope>(['day', 'run']);
const VALID_TRIGGERS = new Set<SpecTriggerId>([
  'opening_range_breakout',
  'orb_break_pullback',
  'vwap_pullback',
  'vwap_mean_reversion',
  'prev_day_hl_breakout',
  'gap_continuation',
  'gap_fade',
  'ema_trend_pullback',
  'rsi_mean_reversion',
  'bollinger_squeeze_breakout',
  'custom_ema_cross',
]);

function cloneSpec(spec: UnifiedStrategySpec): UnifiedStrategySpec {
  return JSON.parse(JSON.stringify(spec)) as UnifiedStrategySpec;
}

/**
 * Strictly allow-listed deterministic patch applier.
 * Never mutates `baseSpec`; ignores any unknown keys or malformed values.
 */
export function applySpecPatch(baseSpec: UnifiedStrategySpec, patch: StrategySpecPatch | null | undefined): UnifiedStrategySpec {
  const next = cloneSpec(baseSpec);
  if (!patch || typeof patch !== 'object') return next;

  // 1. Setup
  if (patch.setup && typeof patch.setup === 'object') {
    const s = patch.setup;
    if (s.session && VALID_SESSIONS.has(s.session)) next.setup.session = s.session;
    if (typeof s.timezone === 'string' && s.timezone.trim()) next.setup.timezone = s.timezone.trim();
    if (Array.isArray(s.allowedWeekdays)) {
      const cleaned = s.allowedWeekdays.filter((d): d is SpecWeekday => VALID_WEEKDAYS.has(d));
      next.setup.allowedWeekdays = cleaned;
    }
    if (s.entryWindowStart === null || typeof s.entryWindowStart === 'string') {
      next.setup.entryWindowStart = s.entryWindowStart;
    }
    if (s.entryWindowEnd === null || typeof s.entryWindowEnd === 'string') {
      next.setup.entryWindowEnd = s.entryWindowEnd;
    }
    if (s.trendFilter && typeof s.trendFilter === 'object') {
      if (s.trendFilter.kind && VALID_TREND_KINDS.has(s.trendFilter.kind)) next.setup.trendFilter.kind = s.trendFilter.kind;
      if (typeof s.trendFilter.fastPeriod === 'number' && Number.isFinite(s.trendFilter.fastPeriod)) next.setup.trendFilter.fastPeriod = s.trendFilter.fastPeriod;
      if (typeof s.trendFilter.slowPeriod === 'number' && Number.isFinite(s.trendFilter.slowPeriod)) next.setup.trendFilter.slowPeriod = s.trendFilter.slowPeriod;
      if (typeof s.trendFilter.htfMinutes === 'number' && Number.isFinite(s.trendFilter.htfMinutes)) next.setup.trendFilter.htfMinutes = s.trendFilter.htfMinutes;
    }
    if (s.volumeFilter && typeof s.volumeFilter === 'object') {
      if (s.volumeFilter.kind && VALID_VOL_KINDS.has(s.volumeFilter.kind)) next.setup.volumeFilter.kind = s.volumeFilter.kind;
      if (typeof s.volumeFilter.minVolume === 'number' && Number.isFinite(s.volumeFilter.minVolume)) next.setup.volumeFilter.minVolume = s.volumeFilter.minVolume;
      if (typeof s.volumeFilter.lookbackBars === 'number' && Number.isFinite(s.volumeFilter.lookbackBars)) next.setup.volumeFilter.lookbackBars = s.volumeFilter.lookbackBars;
      if (typeof s.volumeFilter.minRelativeMult === 'number' && Number.isFinite(s.volumeFilter.minRelativeMult)) next.setup.volumeFilter.minRelativeMult = s.volumeFilter.minRelativeMult;
    }
    if (s.volatilityFilter && typeof s.volatilityFilter === 'object') {
      if (s.volatilityFilter.kind && VALID_VOLATILITY_KINDS.has(s.volatilityFilter.kind)) next.setup.volatilityFilter.kind = s.volatilityFilter.kind;
      if (typeof s.volatilityFilter.period === 'number' && Number.isFinite(s.volatilityFilter.period)) next.setup.volatilityFilter.period = s.volatilityFilter.period;
      if (typeof s.volatilityFilter.minValue === 'number' && Number.isFinite(s.volatilityFilter.minValue)) next.setup.volatilityFilter.minValue = s.volatilityFilter.minValue;
      if (typeof s.volatilityFilter.maxValue === 'number' && Number.isFinite(s.volatilityFilter.maxValue)) next.setup.volatilityFilter.maxValue = s.volatilityFilter.maxValue;
    }
  }

  // 2. Entry
  if (patch.entry && typeof patch.entry === 'object') {
    const e = patch.entry;
    if (e.trigger && VALID_TRIGGERS.has(e.trigger)) next.entry.trigger = e.trigger;
    if (e.triggerParams && typeof e.triggerParams === 'object') {
      for (const [k, v] of Object.entries(e.triggerParams)) {
        if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') {
          next.entry.triggerParams[k] = v;
        }
      }
    }
    if (e.orderType && VALID_ORDER_TYPES.has(e.orderType)) next.entry.orderType = e.orderType;
    if (e.orderExpiryBars === null || (typeof e.orderExpiryBars === 'number' && Number.isFinite(e.orderExpiryBars))) {
      next.entry.orderExpiryBars = e.orderExpiryBars;
    }
    if (e.direction && VALID_DIRECTIONS.has(e.direction)) next.entry.direction = e.direction;
  }

  // 3. Management
  if (patch.management && typeof patch.management === 'object') {
    const m = patch.management;
    if (m.exitMode && VALID_EXIT_MODES.has(m.exitMode)) next.management.exitMode = m.exitMode;
    if (m.stopLoss && typeof m.stopLoss === 'object') {
      if (m.stopLoss.kind && VALID_STOP_KINDS.has(m.stopLoss.kind)) next.management.stopLoss.kind = m.stopLoss.kind;
      if (typeof m.stopLoss.value === 'number' && Number.isFinite(m.stopLoss.value)) next.management.stopLoss.value = m.stopLoss.value;
    }
    // Note: AI can NEVER auto-confirm noStopConfirmed=true unless explicitly false (safety gate!)
    if (m.noStopConfirmed === false) next.management.noStopConfirmed = false;
    if (m.takeProfit && typeof m.takeProfit === 'object') {
      if (m.takeProfit.kind && VALID_TARGET_KINDS.has(m.takeProfit.kind)) next.management.takeProfit.kind = m.takeProfit.kind;
      if (typeof m.takeProfit.value === 'number' && Number.isFinite(m.takeProfit.value)) next.management.takeProfit.value = m.takeProfit.value;
    }
    if (Array.isArray(m.partialExits)) {
      next.management.partialExits = m.partialExits
        .filter((p) => p && typeof p.fraction === 'number' && typeof p.atR === 'number')
        .map((p) => ({ fraction: p.fraction, atR: p.atR }));
    }
    if (m.breakeven && typeof m.breakeven === 'object') {
      if (typeof m.breakeven.enabled === 'boolean') next.management.breakeven.enabled = m.breakeven.enabled;
      if (m.breakeven.triggerUnit === 'r_multiple' || m.breakeven.triggerUnit === 'points' || m.breakeven.triggerUnit === 'ticks') {
        next.management.breakeven.triggerUnit = m.breakeven.triggerUnit;
      }
      if (typeof m.breakeven.triggerValue === 'number' && Number.isFinite(m.breakeven.triggerValue)) next.management.breakeven.triggerValue = m.breakeven.triggerValue;
      if (typeof m.breakeven.offsetTicks === 'number' && Number.isFinite(m.breakeven.offsetTicks)) next.management.breakeven.offsetTicks = m.breakeven.offsetTicks;
    }
    if (m.trailingStop && typeof m.trailingStop === 'object') {
      if (m.trailingStop.mode && VALID_TRAILING_MODES.has(m.trailingStop.mode)) next.management.trailingStop.mode = m.trailingStop.mode;
      if (typeof m.trailingStop.value === 'number' && Number.isFinite(m.trailingStop.value)) next.management.trailingStop.value = m.trailingStop.value;
      if (typeof m.trailingStop.activateAtR === 'number' && Number.isFinite(m.trailingStop.activateAtR)) next.management.trailingStop.activateAtR = m.trailingStop.activateAtR;
    }
    if (m.timeExit && typeof m.timeExit === 'object') {
      if (m.timeExit.maxBarsHeld === null || (typeof m.timeExit.maxBarsHeld === 'number' && Number.isFinite(m.timeExit.maxBarsHeld))) {
        next.management.timeExit.maxBarsHeld = m.timeExit.maxBarsHeld;
      }
      if (m.timeExit.exitClockTime === null || typeof m.timeExit.exitClockTime === 'string') {
        next.management.timeExit.exitClockTime = m.timeExit.exitClockTime;
      }
    }
    if (m.scaling && typeof m.scaling === 'object') {
      if (typeof m.scaling.enabled === 'boolean') next.management.scaling.enabled = m.scaling.enabled;
      if (typeof m.scaling.maxAddOns === 'number' && Number.isFinite(m.scaling.maxAddOns)) next.management.scaling.maxAddOns = m.scaling.maxAddOns;
      if (typeof m.scaling.addOnSpacingR === 'number' && Number.isFinite(m.scaling.addOnSpacingR)) next.management.scaling.addOnSpacingR = m.scaling.addOnSpacingR;
      if (typeof m.scaling.addOnFraction === 'number' && Number.isFinite(m.scaling.addOnFraction)) next.management.scaling.addOnFraction = m.scaling.addOnFraction;
    }
  }

  // 4. Risk
  if (patch.risk && typeof patch.risk === 'object') {
    const r = patch.risk;
    if (r.riskMode && VALID_RISK_MODES.has(r.riskMode)) next.risk.riskMode = r.riskMode;
    if (typeof r.fixedSize === 'number' && Number.isFinite(r.fixedSize)) next.risk.fixedSize = r.fixedSize;
    if (typeof r.riskPctEquity === 'number' && Number.isFinite(r.riskPctEquity)) next.risk.riskPctEquity = r.riskPctEquity;
    if (typeof r.riskFixedUsd === 'number' && Number.isFinite(r.riskFixedUsd)) next.risk.riskFixedUsd = r.riskFixedUsd;
    if (typeof r.maxTradesPerDay === 'number' && Number.isFinite(r.maxTradesPerDay)) next.risk.maxTradesPerDay = r.maxTradesPerDay;
    if (typeof r.dailyLossLimitUsd === 'number' && Number.isFinite(r.dailyLossLimitUsd)) next.risk.dailyLossLimitUsd = r.dailyLossLimitUsd;
    if (typeof r.maxConsecutiveLosses === 'number' && Number.isFinite(r.maxConsecutiveLosses)) next.risk.maxConsecutiveLosses = r.maxConsecutiveLosses;
    if (r.consecutiveLossScope && VALID_CONSEC_SCOPES.has(r.consecutiveLossScope)) next.risk.consecutiveLossScope = r.consecutiveLossScope;
  }

  // 5. Costs
  if (patch.costs && typeof patch.costs === 'object') {
    const c = patch.costs;
    if (typeof c.commissionPerSide === 'number' && Number.isFinite(c.commissionPerSide)) next.costs.commissionPerSide = c.commissionPerSide;
    if (typeof c.exchangeFeePerSide === 'number' && Number.isFinite(c.exchangeFeePerSide)) next.costs.exchangeFeePerSide = c.exchangeFeePerSide;
    if (typeof c.spreadPoints === 'number' && Number.isFinite(c.spreadPoints)) next.costs.spreadPoints = c.spreadPoints;
    if (typeof c.slippageTicks === 'number' && Number.isFinite(c.slippageTicks)) next.costs.slippageTicks = c.slippageTicks;
  }

  return next;
}

/**
 * Deterministic safety-net check for commonly vague phrases so users always get asked
 * rather than silently receiving guessed numeric thresholds.
 */
const VAGUE_PHRASE_CHECKS: Array<{ pattern: RegExp; item: ClarifyingQuestion }> = [
  {
    pattern: /\bstrong\s+(candle|bar|move|breakout)\b/i,
    item: {
      term: 'strong candle',
      question: 'How would you like to define a "strong candle" numerically?',
      options: ['Body >= 1.5x ATR(14)', 'Close in top/bottom 20% of bar range', 'Volume >= 1.5x 20-bar average'],
    },
  },
  {
    pattern: /\bnear\s+(vwap|ema|sma|high|low|support|resistance)\b/i,
    item: {
      term: 'near level',
      question: 'How close to that level should price be (distance threshold)?',
      options: ['Touch or cross the level (0 buffer)', 'Within 0.25x ATR(14)', 'Within 2 ticks'],
    },
  },
  {
    pattern: /\btight\s+stop\b/i,
    item: {
      term: 'tight stop',
      question: 'What exact stop-loss distance should we use for "tight stop"?',
      options: ['0.75x ATR(14)', '4 ticks', '0.25% from entry'],
    },
  },
  {
    pattern: /\bhigh\s+volume\b/i,
    item: {
      term: 'high volume',
      question: 'What exact relative volume rule should define "high volume"?',
      options: ['>= 1.5x 20-bar avg volume', '>= 2.0x 20-bar avg volume', '>= 1,000 contracts/shares per bar'],
    },
  },
  {
    pattern: /\b(good|nice|clear)\s+trend\b/i,
    item: {
      term: 'good trend',
      question: 'Which deterministic trend filter should define a "good trend"?',
      options: ['EMA(20) > EMA(50) for longs / < for shorts', 'Close above/below EMA(50)', '60m HTF EMA(20) aligned'],
    },
  },
];

export function buildTranslationProposal(
  baseSpec: UnifiedStrategySpec,
  originalPrompt: string,
  modelOutput: TranslationModelOutput
): TranslationProposal {
  const proposedSpec = applySpecPatch(baseSpec, modelOutput.patch);
  const validation = validateStrategySpec(proposedSpec);
  const diffs = diffStrategySpecs(baseSpec, proposedSpec);
  const readback = buildSpecReadback(proposedSpec);

  // Merge AI clarifying questions with deterministic vague-phrase guard (deduplicated by term)
  const qMap = new Map<string, ClarifyingQuestion>();
  for (const q of modelOutput.clarifyingQuestions ?? []) {
    if (q && q.term && q.question) {
      qMap.set(q.term.toLowerCase(), {
        term: q.term,
        question: q.question,
        options: Array.isArray(q.options) ? q.options.filter((o) => typeof o === 'string') : [],
      });
    }
  }
  for (const check of VAGUE_PHRASE_CHECKS) {
    if (check.pattern.test(originalPrompt)) {
      const key = check.item.term.toLowerCase();
      if (!qMap.has(key) && !Array.from(qMap.keys()).some((k) => k.includes(key.split(' ')[0]))) {
        qMap.set(key, check.item);
      }
    }
  }
  const clarifyingQuestions = Array.from(qMap.values());

  // Merge AI unsupported items with deterministic engine-limits catalog
  const uMap = new Map<string, UnsupportedRequestItem>();
  for (const u of modelOutput.unsupportedRequests ?? []) {
    if (u && u.phrase && u.reason) {
      uMap.set(u.phrase.toLowerCase(), { phrase: u.phrase, reason: u.reason });
    }
  }
  for (const cap of detectUnsupportedCapabilities(originalPrompt)) {
    const key = cap.label.toLowerCase();
    if (!uMap.has(key)) {
      uMap.set(key, { phrase: cap.label, reason: cap.reason });
    }
  }
  const unsupportedRequests = Array.from(uMap.values());

  const canApply = validation.valid && clarifyingQuestions.length === 0 && diffs.length > 0;

  return {
    originalPrompt,
    summary: modelOutput.summary || 'Translated plain-English edit proposal.',
    baseSpec: cloneSpec(baseSpec),
    proposedSpec,
    diffs,
    readback,
    validation,
    clarifyingQuestions,
    unsupportedRequests,
    canApply,
  };
}

/**
 * JSON Schema (lowercase types) sent to Gemini Interactions API `response_format`.
 */
export const TRANSLATION_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    patchJson: {
      type: 'string',
      description: 'JSON object string containing ONLY explicitly requested UnifiedStrategySpec field changes.',
    },
    clarifyingQuestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          term: { type: 'string' },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
        },
        required: ['term', 'question', 'options'],
      },
    },
    unsupportedRequests: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          phrase: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['phrase', 'reason'],
      },
    },
  },
  required: ['summary', 'patchJson', 'clarifyingQuestions', 'unsupportedRequests'],
};
