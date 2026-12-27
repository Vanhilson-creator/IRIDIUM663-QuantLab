/**
 * Deterministic Unified Strategy Spec Compiler (Stage 1)
 *
 * Translates a validated `UnifiedStrategySpec` directly into a pure TypeScript
 * `CompiledStrategyFn` — ZERO dynamic eval, ZERO AI-written code execution.
 *
 * Works identically on:
 *   - Futures & CFD backtest engine (`runBacktest`)
 *   - Equity backtest engine (`runEquityBacktest` via `customFn`)
 */
import type { Bar, Instrument, StrategyVersion } from '../types/quant';
import {
  buildSpecReadback,
  hashStrategySpec,
  parseClockToMinutes,
  type SpecTriggerId,
  type SpecWeekday,
  type UnifiedStrategySpec,
  validateStrategySpec,
} from './strategySpec';
import type { CompiledStrategyFn, StrategyContext, StrategySignalIntent } from './strategies';

export interface ZonedClockParts {
  dateKey: string; // YYYY-MM-DD in target timezone
  weekday: SpecWeekday | 'Sat' | 'Sun';
  hour: number;
  minute: number;
  minutesOfDay: number;
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

export function getZonedClockParts(isoUtc: string, timezone = 'America/New_York'): ZonedClockParts {
  const safeTz = timezone || 'America/New_York';
  let dtf = dtfCache.get(safeTz);
  if (!dtf) {
    try {
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: safeTz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    } catch {
      dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
    }
    dtfCache.set(safeTz, dtf);
  }
  const parts = dtf.formatToParts(new Date(isoUtc));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const hour = map.hour === '24' ? 0 : Number(map.hour ?? 0);
  const minute = Number(map.minute ?? 0);
  return {
    dateKey: `${map.year}-${map.month}-${map.day}`,
    weekday: (map.weekday ?? 'Mon') as ZonedClockParts['weekday'],
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
  };
}

export interface TriggerEvaluationContext {
  ctx: StrategyContext;
  spec: UnifiedStrategySpec;
  clock: ZonedClockParts;
  isNewDay: boolean;
  dayState: Record<string, any>;
}

export interface TriggerSignal {
  side: 'buy' | 'sell';
  reason: string;
  tag?: string;
  /** Optional trigger-specific structural stop price (e.g., OR low/high, swing low/high). */
  suggestedStopPrice?: number;
  /** Optional trigger-specific limit/stop entry price for resting orders. */
  limitOrStopPrice?: number;
}

export type SpecTriggerEvaluator = (tc: TriggerEvaluationContext) => TriggerSignal | null;

const triggerRegistry = new Map<SpecTriggerId, SpecTriggerEvaluator>();

/**
 * Registers a pure, deterministic trigger evaluator for a SpecTriggerId.
 * Stage 2 registers all missing preset triggers cleanly without touching engine loops.
 */
export function registerSpecTrigger(id: SpecTriggerId, fn: SpecTriggerEvaluator): void {
  triggerRegistry.set(id, fn);
}

/** Default built-in EMA cross trigger (Stage 1 baseline). */
registerSpecTrigger('custom_ema_cross', ({ ctx, spec }) => {
  const fastP = Math.max(2, Number(spec.entry.triggerParams.fastPeriod ?? 9));
  const slowP = Math.max(fastP + 1, Number(spec.entry.triggerParams.slowPeriod ?? 21));
  if (ctx.bars.length < slowP + 2) return null;
  const fastNow = ctx.helpers.ema(fastP);
  const slowNow = ctx.helpers.ema(slowP);
  // Compute prior bar EMA strictly from past bars (no look-ahead)
  const prevFast = emaSlice(ctx.bars, ctx.barIndex - 1, fastP);
  const prevSlow = emaSlice(ctx.bars, ctx.barIndex - 1, slowP);
  if (fastNow === null || slowNow === null || prevFast === null || prevSlow === null) return null;
  if (prevFast <= prevSlow && fastNow > slowNow) {
    return { side: 'buy', tag: 'EMA_CROSS_LONG', reason: `EMA(${fastP}) crossed above EMA(${slowP})` };
  }
  if (prevFast >= prevSlow && fastNow < slowNow) {
    return { side: 'sell', tag: 'EMA_CROSS_SHORT', reason: `EMA(${fastP}) crossed below EMA(${slowP})` };
  }
  return null;
});

function emaSlice(bars: readonly Bar[], endIdx: number, period: number): number | null {
  if (endIdx + 1 < period || period <= 0) return null;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += bars[i].close;
  let val = sum / period;
  for (let i = period; i <= endIdx; i++) {
    val = bars[i].close * k + val * (1 - k);
  }
  return val;
}

function getEffectiveVolume(bar: Bar): number {
  return bar.volume > 0 ? bar.volume : bar.tickVolume ?? bar.feedVolume ?? 0;
}

function avgPriorVolume(bars: readonly Bar[], barIndex: number, lookback: number): number | null {
  if (barIndex < lookback || lookback < 1) return null;
  let sum = 0;
  for (let i = barIndex - lookback; i < barIndex; i++) sum += getEffectiveVolume(bars[i]);
  return sum / lookback;
}

export function resolveStopDistancePoints(
  spec: UnifiedStrategySpec,
  bar: Bar,
  ctx: StrategyContext,
  tickSize: number,
  suggestedStopPrice?: number,
  side?: 'buy' | 'sell'
): number | undefined {
  const { kind, value } = spec.management.stopLoss;
  if (kind === 'none') {
    if (suggestedStopPrice !== undefined && Number.isFinite(suggestedStopPrice)) {
      return Math.abs(bar.close - suggestedStopPrice);
    }
    return undefined;
  }
  if (kind === 'points') return value;
  if (kind === 'ticks') return value * tickSize;
  if (kind === 'pct') return bar.close * (value / 100);
  if (kind === 'atr') {
    const a = ctx.helpers.atr(14);
    if (a !== null && a > 0) return a * value;
    // Fallback strictly to bar range when ATR still warming up? No — skip trade deterministically.
    return undefined;
  }
  if (suggestedStopPrice !== undefined && side) {
    const dist = side === 'buy' ? bar.close - suggestedStopPrice : suggestedStopPrice - bar.close;
    if (dist > 0) return dist;
  }
  return undefined;
}

export function resolveTargetDistancePoints(
  spec: UnifiedStrategySpec,
  bar: Bar,
  ctx: StrategyContext,
  tickSize: number,
  stopPoints?: number
): number | undefined {
  if (spec.management.exitMode === 'eod_flatten_only') return undefined;
  const { kind, value } = spec.management.takeProfit;
  if (kind === 'none') return undefined;
  if (kind === 'points') return value;
  if (kind === 'ticks') return value * tickSize;
  if (kind === 'pct') return bar.close * (value / 100);
  if (kind === 'atr') {
    const a = ctx.helpers.atr(14);
    return a !== null && a > 0 ? a * value : undefined;
  }
  if (kind === 'r_multiple') {
    return stopPoints !== undefined && stopPoints > 0 ? stopPoints * value : undefined;
  }
  return undefined;
}

function resolveQuantity(
  spec: UnifiedStrategySpec,
  equity: number,
  pointValue: number,
  stopPoints: number | undefined,
  isCfd: boolean
): number {
  const { riskMode, fixedSize, riskPctEquity, riskFixedUsd } = spec.risk;
  if (riskMode === 'fixed_size' || !stopPoints || stopPoints <= 0 || pointValue <= 0) {
    return isCfd ? Math.max(0.01, fixedSize) : Math.max(1, Math.floor(fixedSize));
  }
  const dollarRisk =
    riskMode === 'pct_equity' ? (equity * riskPctEquity) / 100 : riskFixedUsd;
  const riskPerUnit = stopPoints * pointValue;
  if (!Number.isFinite(riskPerUnit) || riskPerUnit <= 0) {
    return isCfd ? Math.max(0.01, fixedSize) : Math.max(1, Math.floor(fixedSize));
  }
  const raw = dollarRisk / riskPerUnit;
  return isCfd ? Math.max(0.01, Number(raw.toFixed(2))) : Math.max(1, Math.floor(raw));
}

function passesSetupFilters(
  spec: UnifiedStrategySpec,
  ctx: StrategyContext,
  clock: ZonedClockParts,
  signalSide: 'buy' | 'sell'
): boolean {
  // Direction filter
  if (spec.entry.direction === 'long_only' && signalSide !== 'buy') return false;
  if (spec.entry.direction === 'short_only' && signalSide !== 'sell') return false;

  // Session filter
  if (spec.setup.session === 'RTH' && ctx.bar.sessionId !== 'RTH') return false;
  if (spec.setup.session === 'ETH' && ctx.bar.sessionId !== 'ETH') return false;

  // Weekday filter
  if (clock.weekday === 'Sat' || clock.weekday === 'Sun') {
    // Allow weekend bar only if session is ALL or ETH
    if (spec.setup.session === 'RTH') return false;
  } else if (!spec.setup.allowedWeekdays.includes(clock.weekday)) {
    return false;
  }

  // Entry time window filter
  const ws = spec.setup.entryWindowStart ? parseClockToMinutes(spec.setup.entryWindowStart) : null;
  const we = spec.setup.entryWindowEnd ? parseClockToMinutes(spec.setup.entryWindowEnd) : null;
  if (ws !== null && clock.minutesOfDay < ws) return false;
  if (we !== null && clock.minutesOfDay > we) return false;

  // Trend filter
  const tf = spec.setup.trendFilter;
  if (tf.kind === 'ema_above') {
    const e = ctx.helpers.ema(tf.slowPeriod);
    if (e === null || ctx.bar.close <= e) return false;
  } else if (tf.kind === 'ema_below') {
    const e = ctx.helpers.ema(tf.slowPeriod);
    if (e === null || ctx.bar.close >= e) return false;
  } else if (tf.kind === 'ema_aligned') {
    const fast = ctx.helpers.ema(tf.fastPeriod);
    const slow = ctx.helpers.ema(tf.slowPeriod);
    if (fast === null || slow === null) return false;
    if (signalSide === 'buy' && fast <= slow) return false;
    if (signalSide === 'sell' && fast >= slow) return false;
  } else if (tf.kind === 'htf_aligned') {
    const ht = ctx.helpers.htfTrend(tf.htfMinutes, tf.fastPeriod);
    if (!ht) return false;
    if (signalSide === 'buy' && ht.direction !== 'up') return false;
    if (signalSide === 'sell' && ht.direction !== 'down') return false;
  }

  // Volume filter
  const vf = spec.setup.volumeFilter;
  if (vf.kind === 'min_volume') {
    if (getEffectiveVolume(ctx.bar) < vf.minVolume) return false;
  } else if (vf.kind === 'relative_volume') {
    const avgV = avgPriorVolume(ctx.bars, ctx.barIndex, vf.lookbackBars);
    if (avgV === null || avgV <= 0) return false;
    if (getEffectiveVolume(ctx.bar) < avgV * vf.minRelativeMult) return false;
  }

  // Volatility filter
  const volf = spec.setup.volatilityFilter;
  if (volf.kind === 'atr_range') {
    const a = ctx.helpers.atr(volf.period);
    if (a === null) return false;
    if (volf.minValue > 0 && a < volf.minValue) return false;
    if (volf.maxValue > 0 && a > volf.maxValue) return false;
  } else if (volf.kind === 'bb_width') {
    const bb = ctx.helpers.bollinger(volf.period, 2);
    if (!bb || bb.mid <= 0) return false;
    const widthPct = ((bb.upper - bb.lower) / bb.mid) * 100;
    if (volf.minValue > 0 && widthPct < volf.minValue) return false;
    if (volf.maxValue > 0 && widthPct > volf.maxValue) return false;
  }

  return true;
}

function getEodFlattenMinutes(spec: UnifiedStrategySpec): number | null {
  if (spec.management.exitMode === 'target_only') return null;
  if (spec.management.timeExit.exitClockTime) {
    return parseClockToMinutes(spec.management.timeExit.exitClockTime);
  }
  // Default session flatten clock (15:55 in setup timezone for RTH, or 16:55 for futures ETH)
  if (spec.setup.session === 'RTH' || spec.setup.session === 'NY') return 15 * 60 + 55;
  if (spec.setup.session === 'LONDON') return 11 * 60 + 55;
  return 15 * 60 + 55;
}

export interface CompileSpecOptions {
  tickSize?: number;
  isCfd?: boolean;
}

/**
 * Compiles a UnifiedStrategySpec into a deterministic CompiledStrategyFn.
 * Throws if the spec fails safety validation (including missing stop confirmation).
 */
export function compileUnifiedStrategySpec(
  spec: UnifiedStrategySpec,
  options?: CompileSpecOptions
): CompiledStrategyFn {
  const validation = validateStrategySpec(spec);
  if (!validation.valid) {
    throw new Error(
      `Invalid strategy spec "${spec.name}": ${validation.errors.map((e) => e.message).join(' | ')}`
    );
  }

  const tickSize = options?.tickSize ?? 0.25;
  const isCfd = options?.isCfd ?? false;

  return (ctx: StrategyContext): StrategySignalIntent | null => {
    const clock = getZonedClockParts(ctx.bar.timestampUtc, spec.setup.timezone);
    const st = ctx.state;
    const isNewDay = st.__specDateKey !== clock.dateKey;
    if (isNewDay) {
      st.__specDateKey = clock.dateKey;
      st.__specDayState = {};
      st.__specDayEntries = 0;
    }
    const dayState = (st.__specDayState ??= {});

    // 1. Exit Mode: clock-time / EOD flatten check while holding a position
    if (ctx.positionQty !== 0) {
      const explicitClockMin = spec.management.timeExit.exitClockTime
        ? parseClockToMinutes(spec.management.timeExit.exitClockTime)
        : null;
      if (explicitClockMin !== null && clock.minutesOfDay >= explicitClockMin) {
        return {
          action: 'flat',
          tag: 'TIME_EXIT',
          reason: `Time exit at ${spec.management.timeExit.exitClockTime} ${spec.setup.timezone}`,
        };
      }
      const eodMin = getEodFlattenMinutes(spec);
      if (eodMin !== null && clock.minutesOfDay >= eodMin) {
        return {
          action: 'flat',
          tag: 'EOD_FLATTEN',
          reason: `EOD flatten (${spec.management.exitMode}) at ${clock.hour}:${String(clock.minute).padStart(2, '0')} ${spec.setup.timezone}`,
        };
      }
    }

    // 2. Entry trigger evaluation
    const evaluator = triggerRegistry.get(spec.entry.trigger);
    if (!evaluator) return null;

    const signal = evaluator({ ctx, spec, clock, isNewDay, dayState });
    if (!signal) return null;

    // 3. Enforce maxTradesPerDay at strategy layer too
    if (spec.risk.maxTradesPerDay > 0 && (st.__specDayEntries ?? 0) >= spec.risk.maxTradesPerDay) {
      return null;
    }

    // 4. Setup & filter gates (strictly no look-ahead)
    if (!passesSetupFilters(spec, ctx, clock, signal.side)) {
      return null;
    }

    // 5. Avoid re-entering when already positioned unless scaling is enabled
    const desiredSign = signal.side === 'buy' ? 1 : -1;
    if (ctx.positionQty !== 0) {
      if (Math.sign(ctx.positionQty) === desiredSign && !spec.management.scaling.enabled) {
        return null;
      }
      if (Math.sign(ctx.positionQty) !== desiredSign) {
        // Flip handled cleanly by engine
      }
    }

    // 6. Compute stop, target, R-based partial exits, breakeven, trailing, time exit
    const stopPoints = resolveStopDistancePoints(
      spec,
      ctx.bar,
      ctx,
      tickSize,
      signal.suggestedStopPrice,
      signal.side
    );
    if (spec.management.stopLoss.kind !== 'none' && (!stopPoints || stopPoints <= 0)) {
      return null;
    }

    const targetPoints = resolveTargetDistancePoints(spec, ctx.bar, ctx, tickSize, stopPoints);
    const pointValue = ctx.pointValue ?? 1;
    const qty = resolveQuantity(spec, ctx.equity, pointValue, stopPoints, isCfd);

    // Breakeven trigger in price points
    let breakevenTriggerPoints: number | undefined;
    if (spec.management.breakeven.enabled) {
      if (spec.management.breakeven.triggerUnit === 'r_multiple') {
        if (stopPoints && stopPoints > 0) {
          breakevenTriggerPoints = stopPoints * spec.management.breakeven.triggerValue;
        }
      } else if (spec.management.breakeven.triggerUnit === 'ticks') {
        breakevenTriggerPoints = spec.management.breakeven.triggerValue * tickSize;
      } else {
        breakevenTriggerPoints = spec.management.breakeven.triggerValue;
      }
    }

    // Trailing stop in price points
    let trailingStopPoints: number | undefined;
    let trailingActivatePoints: number | undefined;
    if (spec.management.trailingStop.mode !== 'none') {
      if (spec.management.trailingStop.mode === 'fixed_points') {
        trailingStopPoints = spec.management.trailingStop.value;
      } else if (spec.management.trailingStop.mode === 'fixed_ticks') {
        trailingStopPoints = spec.management.trailingStop.value * tickSize;
      } else if (spec.management.trailingStop.mode === 'atr') {
        const a = ctx.helpers.atr(14);
        if (a !== null && a > 0) trailingStopPoints = a * spec.management.trailingStop.value;
      }
      if (spec.management.trailingStop.activateAtR > 0 && stopPoints && stopPoints > 0) {
        trailingActivatePoints = stopPoints * spec.management.trailingStop.activateAtR;
      }
    }

    // Partial exit targets in price points
    const partialExitTargets =
      stopPoints && stopPoints > 0 && spec.management.partialExits.length > 0
        ? spec.management.partialExits.map((p) => ({
            triggerPoints: stopPoints * p.atR,
            fraction: p.fraction,
            tag: `PARTIAL_${p.atR}R`,
          }))
        : undefined;

    st.__specDayEntries = (st.__specDayEntries ?? 0) + 1;

    return {
      action: signal.side,
      quantity: qty,
      orderType: spec.entry.orderType,
      limitOrStopPrice: signal.limitOrStopPrice,
      timeInForceBars: spec.entry.orderExpiryBars ?? 5,
      stopLossPoints: stopPoints,
      takeProfitPoints: targetPoints,
      breakevenTriggerPoints,
      breakevenOffsetTicks: spec.management.breakeven.enabled
        ? spec.management.breakeven.offsetTicks
        : undefined,
      trailingStopPoints,
      trailingActivatePoints,
      maxHoldingBars: spec.management.timeExit.maxBarsHeld ?? undefined,
      partialExitTargets,
      allowScaleIn: spec.management.scaling.enabled || undefined,
      maxAddOns: spec.management.scaling.enabled ? spec.management.scaling.maxAddOns : undefined,
      tag: signal.tag ?? signal.side.toUpperCase(),
      reason: signal.reason,
    };
  };
}

/**
 * Helper to create a StrategyVersion backed strictly by a UnifiedStrategySpec (no dynamic JS).
 */
export function buildVersionFromSpec(
  strategyId: string,
  versionLabel: string,
  spec: UnifiedStrategySpec,
  meta?: {
    sourcePrompt?: string;
    parentVersionId?: string;
    changelog?: string;
    warmupBars?: number;
  }
): StrategyVersion {
  const specHash = hashStrategySpec(spec);
  const readback = buildSpecReadback(spec);
  return {
    id: `${strategyId}-v${versionLabel.replace(/\./g, '_')}-${specHash.slice(0, 6)}`,
    strategyId,
    version: versionLabel,
    code: `// Managed by Unified Strategy Spec (${spec.entry.trigger})\n// Deterministic compiler execution — no AI-generated code.\nreturn null;`,
    codeHash: specHash,
    interfaceVersion: '1.0',
    parametersSchema: [],
    defaultParams: { ...spec.entry.triggerParams },
    warmupBars: meta?.warmupBars ?? 20,
    assumptions: readback,
    createdAtUtc: new Date().toISOString(),
    changelog: meta?.changelog ?? 'Created from Unified Strategy Spec',
    spec,
    sourcePrompt: meta?.sourcePrompt,
    parentVersionId: meta?.parentVersionId,
    noStopConfirmed: spec.management.noStopConfirmed,
    readback,
  };
}

export function getEffectiveSpecTickSize(inst: Pick<Instrument, 'tickSize' | 'pointSize' | 'assetClass'>): number {
  if (inst.assetClass === 'cfd' && inst.pointSize && inst.pointSize > 0) return inst.pointSize;
  return inst.tickSize > 0 ? inst.tickSize : 0.01;
}
