/**
 * Stage 2 — Missing Strategy Presets (Unified Strategy Format)
 *
 * Adds ONLY the 8 presets missing from the shared strategy library (zero duplicates):
 *   1. ORB Break-and-Pullback         (futures, equity)
 *   2. VWAP Pullback                  (futures, equity — notes CFD volume caveat)
 *   3. Previous Day High/Low Breakout (futures, equity, cfd)
 *   4. Gap Continuation               (equity, futures)
 *   5. Gap Fade                       (equity, futures)
 *   6. True EMA Trend Pullback        (futures, equity, cfd) [legacy strat-ema crossover kept intact]
 *   7. RSI Mean Reversion             (futures, cfd) [equity built-in rsi_mean_rev kept intact]
 *   8. Bollinger Squeeze Breakout     (futures, equity, cfd)
 *
 * Existing presets NOT duplicated here:
 *   - strat-orb (Opening Range Breakout) & equity orb_breakout
 *   - strat-vwap (VWAP Mean Reversion)
 *   - strat-ema (legacy dual EMA crossover)
 *   - equity rsi_mean_rev
 *
 * Neutral disclosures only: NO profitability or edge claims are made for any preset.
 */
import type { Bar, Strategy, Timeframe } from '../types/quant';
import {
  buildSpecReadback,
  createDefaultStrategySpec,
  type SpecTriggerId,
  type UnifiedStrategySpec,
} from './strategySpec';
import { buildVersionFromSpec, registerSpecTrigger } from './strategySpecCompiler';

export interface StrategyPresetDefinition {
  strategyId: string;
  triggerId: SpecTriggerId;
  name: string;
  category: Strategy['category'];
  assetClasses: Array<'futures' | 'equity' | 'cfd'>;
  instruments: string[];
  supportedTimeframes: Timeframe[];
  /** Neutral explanation of the mechanical idea — never claims profitability. */
  idea: string;
  /** Exact mechanical rules summarized clearly. */
  rules: string[];
  /** Regimes where this rule set is expected to fail or underperform. */
  expectedFailureRegimes: string[];
  /** Optional asset-class applicability disclosure. */
  assetClassNote?: string;
  warmupBars: number;
  spec: UnifiedStrategySpec;
}

// ---------------------------------------------------------------------------
// Pure causal helper calculations (strictly bars[0..endIdx], zero look-ahead)
// ---------------------------------------------------------------------------

function calcEmaAt(bars: readonly Bar[], endIdx: number, period: number): number | null {
  if (endIdx + 1 < period || period < 1) return null;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += bars[i].close;
  let val = sum / period;
  for (let i = period; i <= endIdx; i++) {
    val = bars[i].close * k + val * (1 - k);
  }
  return val;
}

function calcRsiAt(bars: readonly Bar[], endIdx: number, period: number): number | null {
  if (endIdx < period || period < 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) {
    const diff = bars[i].close - bars[i - 1].close;
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function calcBbWidthAt(bars: readonly Bar[], endIdx: number, period: number, mult: number): number | null {
  if (endIdx + 1 < period || period < 2) return null;
  let sum = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) sum += bars[i].close;
  const mean = sum / period;
  if (mean <= 0) return null;
  let sq = 0;
  for (let i = endIdx - period + 1; i <= endIdx; i++) {
    const d = bars[i].close - mean;
    sq += d * d;
  }
  const std = Math.sqrt(sq / period);
  return ((2 * mult * std) / mean) * 100;
}

let triggersRegistered = false;

/**
 * Idempotently registers all 8 missing deterministic preset trigger evaluators.
 */
export function registerStage2PresetTriggers(): void {
  if (triggersRegistered) return;
  triggersRegistered = true;

  // 1. ORB Break-and-Pullback
  registerSpecTrigger('orb_break_pullback', ({ ctx, spec, clock, dayState }) => {
    const orbMinutes = Math.max(5, Number(spec.entry.triggerParams.orbMinutes ?? 15));
    const retestTolPct = Math.max(0, Number(spec.entry.triggerParams.retestTolerancePct ?? 10)) / 100;
    const orStartMin = 9 * 60 + 30;
    const orEndMin = orStartMin + orbMinutes;

    if (dayState.traded) return null;

    if (clock.minutesOfDay >= orStartMin && clock.minutesOfDay < orEndMin) {
      dayState.orHigh = dayState.orHigh === undefined ? ctx.bar.high : Math.max(dayState.orHigh, ctx.bar.high);
      dayState.orLow = dayState.orLow === undefined ? ctx.bar.low : Math.min(dayState.orLow, ctx.bar.low);
      dayState.orReady = true;
      return null;
    }

    if (!dayState.orReady || clock.minutesOfDay < orEndMin) return null;

    const orHigh: number = dayState.orHigh;
    const orLow: number = dayState.orLow;
    const orRange = Math.max(1e-6, orHigh - orLow);
    const tol = orRange * retestTolPct;

    // Phase 1: record initial breakout direction (requires closed bar beyond range)
    if (!dayState.breakDir) {
      if (ctx.bar.close > orHigh) {
        dayState.breakDir = 'up';
        dayState.breakBarIndex = ctx.barIndex;
      } else if (ctx.bar.close < orLow) {
        dayState.breakDir = 'down';
        dayState.breakBarIndex = ctx.barIndex;
      }
      return null;
    }

    // Phase 2: strictly on a LATER bar, wait for pullback touching OR boundary and reclaim close
    if (ctx.barIndex <= dayState.breakBarIndex) return null;

    if (dayState.breakDir === 'up') {
      if (ctx.bar.low <= orHigh + tol && ctx.bar.close > orHigh) {
        dayState.traded = true;
        return {
          side: 'buy',
          tag: 'ORB_PB_LONG',
          suggestedStopPrice: orLow,
          reason: `ORB break-and-pullback long: retested ${orHigh.toFixed(2)} and reclaimed above range.`,
        };
      }
    } else if (dayState.breakDir === 'down') {
      if (ctx.bar.high >= orLow - tol && ctx.bar.close < orLow) {
        dayState.traded = true;
        return {
          side: 'sell',
          tag: 'ORB_PB_SHORT',
          suggestedStopPrice: orHigh,
          reason: `ORB break-and-pullback short: retested ${orLow.toFixed(2)} and rejected below range.`,
        };
      }
    }
    return null;
  });

  // 2. VWAP Pullback
  registerSpecTrigger('vwap_pullback', ({ ctx, spec, dayState }) => {
    const emaPeriod = Math.max(5, Number(spec.entry.triggerParams.emaPeriod ?? 20));
    const cooldownBars = Math.max(0, Number(spec.entry.triggerParams.cooldownBars ?? 3));
    if (ctx.barIndex < 2) return null;
    if (dayState.lastSigBar !== undefined && ctx.barIndex - dayState.lastSigBar <= cooldownBars) {
      return null;
    }
    const vwap = ctx.helpers.vwapSession();
    const ema = ctx.helpers.ema(emaPeriod);
    if (vwap === null || ema === null) return null;
    const prevBar = ctx.bars[ctx.barIndex - 1];
    const bar = ctx.bar;

    // Trend up: prior close & EMA above VWAP, bar pulls back to VWAP and closes above it
    if (prevBar.close > vwap && ema > vwap && bar.low <= vwap && bar.close > vwap && bar.close > bar.open) {
      dayState.lastSigBar = ctx.barIndex;
      return {
        side: 'buy',
        tag: 'VWAP_PB_LONG',
        reason: `VWAP pullback long: held above session VWAP (${vwap.toFixed(2)}) with EMA(${emaPeriod}) aligned up.`,
      };
    }
    // Trend down: prior close & EMA below VWAP, bar pulls back to VWAP and closes below it
    if (prevBar.close < vwap && ema < vwap && bar.high >= vwap && bar.close < vwap && bar.close < bar.open) {
      dayState.lastSigBar = ctx.barIndex;
      return {
        side: 'sell',
        tag: 'VWAP_PB_SHORT',
        reason: `VWAP pullback short: rejected session VWAP (${vwap.toFixed(2)}) with EMA(${emaPeriod}) aligned down.`,
      };
    }
    return null;
  });

  // 3. Previous Day High/Low Breakout
  registerSpecTrigger('prev_day_hl_breakout', ({ ctx, dayState }) => {
    if (ctx.barIndex < 1) return null;
    const prev = ctx.helpers.prevDayHighLow();
    if (!prev) return null;
    const prevBar = ctx.bars[ctx.barIndex - 1];
    const bar = ctx.bar;

    if (!dayState.brokeHigh && prevBar.close <= prev.high && bar.close > prev.high) {
      dayState.brokeHigh = true;
      return {
        side: 'buy',
        tag: 'PDH_BREAK',
        reason: `Previous day high breakout: closed ${bar.close.toFixed(2)} > PDH ${prev.high.toFixed(2)}.`,
      };
    }
    if (!dayState.brokeLow && prevBar.close >= prev.low && bar.close < prev.low) {
      dayState.brokeLow = true;
      return {
        side: 'sell',
        tag: 'PDL_BREAK',
        reason: `Previous day low breakout: closed ${bar.close.toFixed(2)} < PDL ${prev.low.toFixed(2)}.`,
      };
    }
    return null;
  });

  // 4. Gap Continuation
  registerSpecTrigger('gap_continuation', ({ ctx, spec, dayState }) => {
    const minGapPct = Math.max(0.01, Number(spec.entry.triggerParams.minGapPct ?? 0.3));
    const prev = ctx.helpers.prevDayHighLow();
    if (!prev || prev.close <= 0 || dayState.traded) return null;

    if (!dayState.gapChecked) {
      dayState.gapChecked = true;
      const gapPct = ((ctx.bar.open - prev.close) / prev.close) * 100;
      if (Math.abs(gapPct) >= minGapPct) {
        dayState.gapDir = gapPct > 0 ? 'up' : 'down';
        dayState.gapPct = gapPct;
        dayState.refHigh = ctx.bar.high;
        dayState.refLow = ctx.bar.low;
        dayState.gapBarIndex = ctx.barIndex;
      }
      return null;
    }

    if (!dayState.gapDir || ctx.barIndex <= dayState.gapBarIndex) return null;

    if (dayState.gapDir === 'up' && ctx.bar.close > dayState.refHigh) {
      dayState.traded = true;
      return {
        side: 'buy',
        tag: 'GAP_CONT_LONG',
        reason: `Gap continuation long (+${dayState.gapPct.toFixed(2)}% gap): broke above open bar high ${dayState.refHigh.toFixed(2)}.`,
      };
    }
    if (dayState.gapDir === 'down' && ctx.bar.close < dayState.refLow) {
      dayState.traded = true;
      return {
        side: 'sell',
        tag: 'GAP_CONT_SHORT',
        reason: `Gap continuation short (${dayState.gapPct.toFixed(2)}% gap): broke below open bar low ${dayState.refLow.toFixed(2)}.`,
      };
    }
    return null;
  });

  // 5. Gap Fade
  registerSpecTrigger('gap_fade', ({ ctx, spec, dayState }) => {
    const minGapPct = Math.max(0.01, Number(spec.entry.triggerParams.minGapPct ?? 0.25));
    const maxGapPct = Math.max(minGapPct + 0.05, Number(spec.entry.triggerParams.maxGapPct ?? 1.5));
    const prev = ctx.helpers.prevDayHighLow();
    if (!prev || prev.close <= 0 || dayState.traded) return null;

    if (!dayState.gapChecked) {
      dayState.gapChecked = true;
      const gapPct = ((ctx.bar.open - prev.close) / prev.close) * 100;
      const absGap = Math.abs(gapPct);
      if (absGap >= minGapPct && absGap <= maxGapPct) {
        dayState.gapDir = gapPct > 0 ? 'up' : 'down';
        dayState.gapPct = gapPct;
        dayState.prevClose = prev.close;
      }
      return null;
    }

    if (!dayState.gapDir) return null;
    const bar = ctx.bar;
    const prevClose: number = dayState.prevClose;

    // Fade gap up if rejection bearish bar closes below open while still above prior close
    if (dayState.gapDir === 'up' && bar.close < bar.open && bar.close > prevClose) {
      dayState.traded = true;
      return {
        side: 'sell',
        tag: 'GAP_FADE_SHORT',
        reason: `Gap fade short (+${dayState.gapPct.toFixed(2)}% gap): bearish rejection targeting prior close ${prevClose.toFixed(2)}.`,
      };
    }
    // Fade gap down if rejection bullish bar closes above open while still below prior close
    if (dayState.gapDir === 'down' && bar.close > bar.open && bar.close < prevClose) {
      dayState.traded = true;
      return {
        side: 'buy',
        tag: 'GAP_FADE_LONG',
        reason: `Gap fade long (${dayState.gapPct.toFixed(2)}% gap): bullish rejection targeting prior close ${prevClose.toFixed(2)}.`,
      };
    }
    return null;
  });

  // 6. True EMA Trend Pullback (distinct from legacy strat-ema crossover!)
  registerSpecTrigger('ema_trend_pullback', ({ ctx, spec, dayState }) => {
    const fastP = Math.max(2, Number(spec.entry.triggerParams.fastPeriod ?? 20));
    const slowP = Math.max(fastP + 1, Number(spec.entry.triggerParams.slowPeriod ?? 50));
    const cooldownBars = Math.max(0, Number(spec.entry.triggerParams.cooldownBars ?? 2));
    if (ctx.barIndex < slowP) return null;
    if (dayState.lastSigBar !== undefined && ctx.barIndex - dayState.lastSigBar <= cooldownBars) {
      return null;
    }
    const fast = calcEmaAt(ctx.bars, ctx.barIndex, fastP);
    const slow = calcEmaAt(ctx.bars, ctx.barIndex, slowP);
    if (fast === null || slow === null) return null;
    const bar = ctx.bar;
    const prev = ctx.bars[ctx.barIndex - 1];

    // Uptrend pullback: fast > slow, prior bar closed above fast EMA, current bar dips to touch fast EMA & reclaims bullish
    if (fast > slow && prev.close > fast && bar.low <= fast && bar.close > fast && bar.close > bar.open) {
      dayState.lastSigBar = ctx.barIndex;
      return {
        side: 'buy',
        tag: 'EMA_PB_LONG',
        reason: `EMA trend pullback long: EMA(${fastP})=${fast.toFixed(2)} > EMA(${slowP})=${slow.toFixed(2)}, touched & reclaimed fast EMA.`,
      };
    }
    // Downtrend pullback: fast < slow, prior bar closed below fast EMA, current bar rallies to touch fast EMA & rejects bearish
    if (fast < slow && prev.close < fast && bar.high >= fast && bar.close < fast && bar.close < bar.open) {
      dayState.lastSigBar = ctx.barIndex;
      return {
        side: 'sell',
        tag: 'EMA_PB_SHORT',
        reason: `EMA trend pullback short: EMA(${fastP})=${fast.toFixed(2)} < EMA(${slowP})=${slow.toFixed(2)}, rejected fast EMA.`,
      };
    }
    return null;
  });

  // 7. RSI Mean Reversion (shared futures/CFD preset; equity built-in rsi_mean_rev untouched)
  registerSpecTrigger('rsi_mean_reversion', ({ ctx, spec }) => {
    const period = Math.max(2, Number(spec.entry.triggerParams.rsiPeriod ?? 14));
    const oversold = Number(spec.entry.triggerParams.oversold ?? 30);
    const overbought = Number(spec.entry.triggerParams.overbought ?? 70);
    if (ctx.barIndex < period + 1) return null;
    const rsiNow = calcRsiAt(ctx.bars, ctx.barIndex, period);
    const rsiPrev = calcRsiAt(ctx.bars, ctx.barIndex - 1, period);
    if (rsiNow === null || rsiPrev === null) return null;

    if (rsiPrev <= oversold && rsiNow > oversold) {
      return {
        side: 'buy',
        tag: 'RSI_MR_LONG',
        reason: `RSI(${period}) crossed above oversold ${oversold} (${rsiPrev.toFixed(1)} → ${rsiNow.toFixed(1)}).`,
      };
    }
    if (rsiPrev >= overbought && rsiNow < overbought) {
      return {
        side: 'sell',
        tag: 'RSI_MR_SHORT',
        reason: `RSI(${period}) crossed below overbought ${overbought} (${rsiPrev.toFixed(1)} → ${rsiNow.toFixed(1)}).`,
      };
    }
    return null;
  });

  // 8. Bollinger Squeeze Breakout
  registerSpecTrigger('bollinger_squeeze_breakout', ({ ctx, spec }) => {
    const period = Math.max(5, Number(spec.entry.triggerParams.bbPeriod ?? 20));
    const mult = Math.max(0.5, Number(spec.entry.triggerParams.bbMult ?? 2.0));
    const squeezeLookback = Math.max(5, Number(spec.entry.triggerParams.squeezeLookback ?? 10));
    const squeezeMult = Math.max(0.1, Number(spec.entry.triggerParams.squeezeMult ?? 0.85));

    const minBarsNeeded = period + squeezeLookback + 1;
    if (ctx.barIndex < minBarsNeeded) return null;

    const priorWidth = calcBbWidthAt(ctx.bars, ctx.barIndex - 1, period, mult);
    if (priorWidth === null) return null;

    // Strictly causal average width across [barIndex - 1 - squeezeLookback .. barIndex - 2]
    let sumW = 0;
    let cnt = 0;
    for (let k = ctx.barIndex - 1 - squeezeLookback; k < ctx.barIndex - 1; k++) {
      const w = calcBbWidthAt(ctx.bars, k, period, mult);
      if (w !== null) {
        sumW += w;
        cnt++;
      }
    }
    if (cnt === 0) return null;
    const avgW = sumW / cnt;
    const wasSqueezed = priorWidth <= avgW * squeezeMult;
    if (!wasSqueezed) return null;

    const bb = ctx.helpers.bollinger(period, mult);
    if (!bb) return null;

    if (ctx.bar.close > bb.upper) {
      return {
        side: 'buy',
        tag: 'BB_SQZ_LONG',
        reason: `Bollinger squeeze breakout long: prior width ${priorWidth.toFixed(2)}% <= ${(avgW * squeezeMult).toFixed(2)}%, closed above upper band ${bb.upper.toFixed(2)}.`,
      };
    }
    if (ctx.bar.close < bb.lower) {
      return {
        side: 'sell',
        tag: 'BB_SQZ_SHORT',
        reason: `Bollinger squeeze breakout short: prior width ${priorWidth.toFixed(2)}% <= ${(avgW * squeezeMult).toFixed(2)}%, closed below lower band ${bb.lower.toFixed(2)}.`,
      };
    }
    return null;
  });
}

// Auto-register on import so any engine run with a Stage 2 preset works immediately
registerStage2PresetTriggers();

export function getStage2StrategyPresets(): StrategyPresetDefinition[] {
  return [
    {
      strategyId: 'strat-orb-pullback',
      triggerId: 'orb_break_pullback',
      name: 'ORB Break-and-Pullback',
      category: 'breakout',
      assetClasses: ['futures', 'equity'],
      instruments: ['MES', 'MNQ', 'ES', 'NQ', 'SPY', 'QQQ'],
      supportedTimeframes: ['5m', '15m'],
      idea: 'Waits for an opening range breakout and then requires a subsequent retest and reclaim of the broken boundary rather than chasing the first breakout bar.',
      rules: [
        'Opening range measured from 09:30 ET over the configured minutes (default 15 min).',
        'First closed bar strictly outside the range arms breakout direction.',
        'On a later bar, price must retest within tolerance of the broken edge and close back in breakout direction.',
        'Maximum 1 entry per session; Exit Mode defaults to Target (2R) or EOD flatten.',
      ],
      expectedFailureRegimes: [
        'Runaway trend days that break out and never pull back to retest (missed entries).',
        'Choppy opening sessions that whipsaw across both opening-range boundaries.',
        'Major scheduled news releases during or right after the opening range.',
      ],
      assetClassNote: 'Skipped for 24-hour FX CFDs without a single equity/NY cash open.',
      warmupBars: 20,
      spec: createDefaultStrategySpec({
        name: 'ORB Break-and-Pullback',
        assetClasses: ['futures', 'equity'],
        setup: {
          session: 'RTH',
          timezone: 'America/New_York',
          allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          entryWindowStart: '09:45',
          entryWindowEnd: '14:00',
          trendFilter: { kind: 'none', fastPeriod: 20, slowPeriod: 50, htfMinutes: 60 },
          volumeFilter: { kind: 'none', minVolume: 0, lookbackBars: 20, minRelativeMult: 1.2 },
          volatilityFilter: { kind: 'none', period: 14, minValue: 0, maxValue: 0 },
        },
        entry: {
          trigger: 'orb_break_pullback',
          triggerParams: { orbMinutes: 15, retestTolerancePct: 10 },
          orderType: 'market',
          orderExpiryBars: 5,
          direction: 'both',
        },
        management: {
          exitMode: 'target_or_eod',
          stopLoss: { kind: 'atr', value: 1.5 },
          noStopConfirmed: false,
          takeProfit: { kind: 'r_multiple', value: 2.0 },
          partialExits: [],
          breakeven: { enabled: false, triggerUnit: 'r_multiple', triggerValue: 1.0, offsetTicks: 0 },
          trailingStop: { mode: 'none', value: 1.5, activateAtR: 1.0 },
          timeExit: { maxBarsHeld: null, exitClockTime: '15:55' },
          scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
        },
        risk: {
          riskMode: 'fixed_size',
          fixedSize: 1,
          riskPctEquity: 1.0,
          riskFixedUsd: 500,
          maxTradesPerDay: 1,
          dailyLossLimitUsd: 0,
          maxConsecutiveLosses: 0,
          consecutiveLossScope: 'day',
        },
      }),
    },
    {
      strategyId: 'strat-vwap-pullback',
      triggerId: 'vwap_pullback',
      name: 'VWAP Pullback',
      category: 'trend',
      assetClasses: ['futures', 'equity'],
      instruments: ['MES', 'MNQ', 'ES', 'NQ', 'SPY', 'QQQ'],
      supportedTimeframes: ['5m', '15m'],
      idea: 'Follows intraday directional alignment relative to session VWAP by entering when price pulls back to test VWAP and closes back with the prevailing side.',
      rules: [
        'Session VWAP resets each trading session using strictly causal bars.',
        'Long requires prior close > VWAP, EMA(20) > VWAP, current low <= VWAP, bullish close > VWAP.',
        'Short mirrors symmetrically below VWAP.',
        'Cooldown prevents consecutive entries on adjacent bars.',
      ],
      expectedFailureRegimes: [
        'Balanced range-bound days where price repeatedly crosses back and forth through VWAP.',
        'Abrupt V-shaped intraday reversals that break straight through VWAP without holding.',
        'Low-volume holiday sessions where VWAP reacts sluggishly or skews early.',
      ],
      assetClassNote: 'CFDs lack centralized exchange volume; tick-volume proxies are not equivalent to true exchange VWAP.',
      warmupBars: 25,
      spec: createDefaultStrategySpec({
        name: 'VWAP Pullback',
        assetClasses: ['futures', 'equity'],
        setup: {
          session: 'RTH',
          timezone: 'America/New_York',
          allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          entryWindowStart: '09:45',
          entryWindowEnd: '15:00',
          trendFilter: { kind: 'none', fastPeriod: 20, slowPeriod: 50, htfMinutes: 60 },
          volumeFilter: { kind: 'none', minVolume: 0, lookbackBars: 20, minRelativeMult: 1.2 },
          volatilityFilter: { kind: 'none', period: 14, minValue: 0, maxValue: 0 },
        },
        entry: {
          trigger: 'vwap_pullback',
          triggerParams: { emaPeriod: 20, cooldownBars: 3 },
          orderType: 'market',
          orderExpiryBars: 5,
          direction: 'both',
        },
        management: {
          exitMode: 'target_or_eod',
          stopLoss: { kind: 'atr', value: 1.25 },
          noStopConfirmed: false,
          takeProfit: { kind: 'r_multiple', value: 2.0 },
          partialExits: [],
          breakeven: { enabled: false, triggerUnit: 'r_multiple', triggerValue: 1.0, offsetTicks: 0 },
          trailingStop: { mode: 'none', value: 1.5, activateAtR: 1.0 },
          timeExit: { maxBarsHeld: null, exitClockTime: '15:55' },
          scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
        },
        risk: {
          riskMode: 'fixed_size',
          fixedSize: 1,
          riskPctEquity: 1.0,
          riskFixedUsd: 500,
          maxTradesPerDay: 3,
          dailyLossLimitUsd: 0,
          maxConsecutiveLosses: 2,
          consecutiveLossScope: 'day',
        },
      }),
    },
    {
      strategyId: 'strat-pdhl-breakout',
      triggerId: 'prev_day_hl_breakout',
      name: 'Previous Day High/Low Breakout',
      category: 'breakout',
      assetClasses: ['futures', 'equity', 'cfd'],
      instruments: ['MES', 'MNQ', 'ES', 'NQ', 'SPY', 'QQQ', 'XAUUSD', 'EURUSD'],
      supportedTimeframes: ['5m', '15m', '1h'],
      idea: 'Watches the strictly lagged prior session high and low as reference levels and enters on the first closed-bar break outside yesterday’s range.',
      rules: [
        'Prior day high/low are computed solely from completed previous-day bars.',
        'Long triggers once per day when prior close <= PDH and current close > PDH.',
        'Short triggers once per day when prior close >= PDL and current close < PDL.',
        'Conservative ATR stop and 2R target (or EOD flatten).',
      ],
      expectedFailureRegimes: [
        'False breakouts / stop-runs just beyond PDH or PDL in mean-reverting markets.',
        'Inside-range consolidation days with no directional follow-through.',
        'Late-session breaks with too little time before EOD flatten.',
      ],
      warmupBars: 20,
      spec: createDefaultStrategySpec({
        name: 'Previous Day High/Low Breakout',
        assetClasses: ['futures', 'equity', 'cfd'],
        setup: {
          session: 'ALL',
          timezone: 'America/New_York',
          allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          entryWindowStart: null,
          entryWindowEnd: '15:00',
          trendFilter: { kind: 'none', fastPeriod: 20, slowPeriod: 50, htfMinutes: 60 },
          volumeFilter: { kind: 'none', minVolume: 0, lookbackBars: 20, minRelativeMult: 1.2 },
          volatilityFilter: { kind: 'none', period: 14, minValue: 0, maxValue: 0 },
        },
        entry: {
          trigger: 'prev_day_hl_breakout',
          triggerParams: {},
          orderType: 'market',
          orderExpiryBars: 5,
          direction: 'both',
        },
        management: {
          exitMode: 'target_or_eod',
          stopLoss: { kind: 'atr', value: 1.5 },
          noStopConfirmed: false,
          takeProfit: { kind: 'r_multiple', value: 2.0 },
          partialExits: [],
          breakeven: { enabled: false, triggerUnit: 'r_multiple', triggerValue: 1.0, offsetTicks: 0 },
          trailingStop: { mode: 'none', value: 1.5, activateAtR: 1.0 },
          timeExit: { maxBarsHeld: null, exitClockTime: null },
          scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
        },
        risk: {
          riskMode: 'fixed_size',
          fixedSize: 1,
          riskPctEquity: 1.0,
          riskFixedUsd: 500,
          maxTradesPerDay: 2,
          dailyLossLimitUsd: 0,
          maxConsecutiveLosses: 0,
          consecutiveLossScope: 'day',
        },
      }),
    },
    {
      strategyId: 'strat-gap-continuation',
      triggerId: 'gap_continuation',
      name: 'Gap Continuation',
      category: 'breakout',
      assetClasses: ['equity', 'futures'],
      instruments: ['SPY', 'QQQ', 'AAPL', 'MSFT', 'MES', 'MNQ', 'ES', 'NQ'],
      supportedTimeframes: ['5m', '15m'],
      idea: 'On days opening with a meaningful overnight gap from the prior session close, enters in the gap direction only after price breaks beyond the opening bar range.',
      rules: [
        'Compares session open to prior completed session close; requires |gap| >= minGapPct (default 0.30%).',
        'Records the first bar high/low as confirmation trigger levels.',
        'Long enters on a later close above open bar high (gap up); short mirrors below open bar low (gap down).',
        'Maximum 1 trade per day.',
      ],
      expectedFailureRegimes: [
        'Exhaustion gaps that immediately reverse and fill back toward prior close.',
        'Low-volatility overnight gaps driven by thin liquidity rather than fresh demand/supply.',
        'Post-gap opening spikes that create overly wide initial bar stops.',
      ],
      assetClassNote: 'Skipped for continuous 24h FX CFDs that rarely produce meaningful cash-session gaps.',
      warmupBars: 20,
      spec: createDefaultStrategySpec({
        name: 'Gap Continuation',
        assetClasses: ['equity', 'futures'],
        setup: {
          session: 'RTH',
          timezone: 'America/New_York',
          allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          entryWindowStart: '09:30',
          entryWindowEnd: '11:30',
          trendFilter: { kind: 'none', fastPeriod: 20, slowPeriod: 50, htfMinutes: 60 },
          volumeFilter: { kind: 'none', minVolume: 0, lookbackBars: 20, minRelativeMult: 1.2 },
          volatilityFilter: { kind: 'none', period: 14, minValue: 0, maxValue: 0 },
        },
        entry: {
          trigger: 'gap_continuation',
          triggerParams: { minGapPct: 0.3 },
          orderType: 'market',
          orderExpiryBars: 5,
          direction: 'both',
        },
        management: {
          exitMode: 'target_or_eod',
          stopLoss: { kind: 'atr', value: 1.5 },
          noStopConfirmed: false,
          takeProfit: { kind: 'r_multiple', value: 2.0 },
          partialExits: [],
          breakeven: { enabled: false, triggerUnit: 'r_multiple', triggerValue: 1.0, offsetTicks: 0 },
          trailingStop: { mode: 'none', value: 1.5, activateAtR: 1.0 },
          timeExit: { maxBarsHeld: null, exitClockTime: '15:55' },
          scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
        },
        risk: {
          riskMode: 'fixed_size',
          fixedSize: 1,
          riskPctEquity: 1.0,
          riskFixedUsd: 500,
          maxTradesPerDay: 1,
          dailyLossLimitUsd: 0,
          maxConsecutiveLosses: 0,
          consecutiveLossScope: 'day',
        },
      }),
    },
    {
      strategyId: 'strat-gap-fade',
      triggerId: 'gap_fade',
      name: 'Gap Fade',
      category: 'mean_reversion',
      assetClasses: ['equity', 'futures'],
      instruments: ['SPY', 'QQQ', 'MES', 'MNQ', 'ES', 'NQ'],
      supportedTimeframes: ['5m', '15m'],
      idea: 'On moderate overnight gaps between minGapPct and maxGapPct, fades back toward the prior session close once an early rejection bar closes against the gap.',
      rules: [
        'Requires prior completed session close and |gap| within [minGapPct, maxGapPct] (default 0.25%–1.50%).',
        'Gap up fades short on the first bearish bar closing below open while still above prior close.',
        'Gap down fades long on the first bullish bar closing above open while still below prior close.',
        'Maximum 1 trade per day; hard stop-loss caps exposure if gap runs.',
      ],
      expectedFailureRegimes: [
        'Breakaway fundamental gaps (earnings, CPI, FOMC, macro shocks) that trend away all day.',
        'Small gaps where spreads and commissions consume most of the distance to prior close.',
        'High-momentum bull/bear regimes where dips/pops get bought/sold immediately.',
      ],
      assetClassNote: 'Skipped for continuous 24h FX CFDs that rarely produce meaningful cash-session gaps.',
      warmupBars: 20,
      spec: createDefaultStrategySpec({
        name: 'Gap Fade',
        assetClasses: ['equity', 'futures'],
        setup: {
          session: 'RTH',
          timezone: 'America/New_York',
          allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          entryWindowStart: '09:30',
          entryWindowEnd: '11:30',
          trendFilter: { kind: 'none', fastPeriod: 20, slowPeriod: 50, htfMinutes: 60 },
          volumeFilter: { kind: 'none', minVolume: 0, lookbackBars: 20, minRelativeMult: 1.2 },
          volatilityFilter: { kind: 'none', period: 14, minValue: 0, maxValue: 0 },
        },
        entry: {
          trigger: 'gap_fade',
          triggerParams: { minGapPct: 0.25, maxGapPct: 1.5 },
          orderType: 'market',
          orderExpiryBars: 5,
          direction: 'both',
        },
        management: {
          exitMode: 'target_or_eod',
          stopLoss: { kind: 'atr', value: 1.5 },
          noStopConfirmed: false,
          takeProfit: { kind: 'r_multiple', value: 1.5 },
          partialExits: [],
          breakeven: { enabled: false, triggerUnit: 'r_multiple', triggerValue: 1.0, offsetTicks: 0 },
          trailingStop: { mode: 'none', value: 1.5, activateAtR: 1.0 },
          timeExit: { maxBarsHeld: null, exitClockTime: '15:55' },
          scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
        },
        risk: {
          riskMode: 'fixed_size',
          fixedSize: 1,
          riskPctEquity: 1.0,
          riskFixedUsd: 500,
          maxTradesPerDay: 1,
          dailyLossLimitUsd: 0,
          maxConsecutiveLosses: 0,
          consecutiveLossScope: 'day',
        },
      }),
    },
    {
      strategyId: 'strat-ema-pullback-true',
      triggerId: 'ema_trend_pullback',
      name: 'EMA Trend Pullback (Unified)',
      category: 'trend',
      assetClasses: ['futures', 'equity', 'cfd'],
      instruments: ['MES', 'MNQ', 'ES', 'NQ', 'SPY', 'QQQ', 'XAUUSD', 'EURUSD'],
      supportedTimeframes: ['5m', '15m', '1h', '4h', '1d'],
      idea: 'Waits for an established dual-EMA trend alignment and enters strictly on a pullback touch and reclaim of the fast EMA (distinct from the legacy dual-EMA crossover preset).',
      rules: [
        'Long requires EMA(fast) > EMA(slow), prior close > EMA(fast), current low <= EMA(fast), and bullish close > EMA(fast).',
        'Short mirrors symmetrically with EMA(fast) < EMA(slow).',
        'Default fast=20, slow=50, cooldown=2 bars.',
        'Hard ATR stop-loss and 2R target (or switch Exit Mode to EOD Flatten).',
      ],
      expectedFailureRegimes: [
        'Sideways / choppy regimes where fast and slow EMAs flatten and repeatedly intertwine.',
        'Sharp trend reversals that slice straight through both moving averages without bouncing.',
        'Parabolic trends that never pull back far enough to tag the fast EMA.',
      ],
      assetClassNote: 'Legacy "EMA Trend Pullback" (dual crossover) is preserved unchanged to protect existing backtest results.',
      warmupBars: 55,
      spec: createDefaultStrategySpec({
        name: 'EMA Trend Pullback (Unified)',
        assetClasses: ['futures', 'equity', 'cfd'],
        setup: {
          session: 'ALL',
          timezone: 'America/New_York',
          allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          entryWindowStart: null,
          entryWindowEnd: null,
          trendFilter: { kind: 'none', fastPeriod: 20, slowPeriod: 50, htfMinutes: 60 },
          volumeFilter: { kind: 'none', minVolume: 0, lookbackBars: 20, minRelativeMult: 1.2 },
          volatilityFilter: { kind: 'none', period: 14, minValue: 0, maxValue: 0 },
        },
        entry: {
          trigger: 'ema_trend_pullback',
          triggerParams: { fastPeriod: 20, slowPeriod: 50, cooldownBars: 2 },
          orderType: 'market',
          orderExpiryBars: 5,
          direction: 'both',
        },
        management: {
          exitMode: 'target_or_eod',
          stopLoss: { kind: 'atr', value: 1.5 },
          noStopConfirmed: false,
          takeProfit: { kind: 'r_multiple', value: 2.0 },
          partialExits: [],
          breakeven: { enabled: false, triggerUnit: 'r_multiple', triggerValue: 1.0, offsetTicks: 0 },
          trailingStop: { mode: 'none', value: 1.5, activateAtR: 1.0 },
          timeExit: { maxBarsHeld: null, exitClockTime: null },
          scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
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
        },
      }),
    },
    {
      strategyId: 'strat-rsi-mean-rev',
      triggerId: 'rsi_mean_reversion',
      name: 'RSI Mean Reversion (Futures/CFD)',
      category: 'mean_reversion',
      assetClasses: ['futures', 'cfd'],
      instruments: ['MES', 'MNQ', 'ES', 'NQ', 'XAUUSD', 'EURUSD', 'GBPUSD'],
      supportedTimeframes: ['5m', '15m', '1h', '4h'],
      idea: 'Fades short-term overextension once RSI crosses back out of an oversold or overbought threshold, using fixed stop-loss and target rules.',
      rules: [
        'Long enters when prior RSI(14) <= 30 and current RSI(14) > 30.',
        'Short enters when prior RSI(14) >= 70 and current RSI(14) < 70.',
        'Mandatory ATR stop-loss and 1.5R target (or hold/EOD selectable via Exit Mode).',
      ],
      expectedFailureRegimes: [
        'Strong persistent trends where RSI stays pinned overbought/oversold while price keeps moving.',
        'Macro shock moves and breakouts accompanied by expanding volatility.',
        'Low-volatility drift where RSI oscillates without ever reaching 30 or 70.',
      ],
      assetClassNote: 'Equities already include the built-in rsi_mean_rev engine preset, so this shared preset targets futures and CFDs.',
      warmupBars: 20,
      spec: createDefaultStrategySpec({
        name: 'RSI Mean Reversion (Futures/CFD)',
        assetClasses: ['futures', 'cfd'],
        setup: {
          session: 'ALL',
          timezone: 'America/New_York',
          allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          entryWindowStart: null,
          entryWindowEnd: null,
          trendFilter: { kind: 'none', fastPeriod: 20, slowPeriod: 50, htfMinutes: 60 },
          volumeFilter: { kind: 'none', minVolume: 0, lookbackBars: 20, minRelativeMult: 1.2 },
          volatilityFilter: { kind: 'none', period: 14, minValue: 0, maxValue: 0 },
        },
        entry: {
          trigger: 'rsi_mean_reversion',
          triggerParams: { rsiPeriod: 14, oversold: 30, overbought: 70 },
          orderType: 'market',
          orderExpiryBars: 5,
          direction: 'both',
        },
        management: {
          exitMode: 'target_or_eod',
          stopLoss: { kind: 'atr', value: 1.5 },
          noStopConfirmed: false,
          takeProfit: { kind: 'r_multiple', value: 1.5 },
          partialExits: [],
          breakeven: { enabled: false, triggerUnit: 'r_multiple', triggerValue: 1.0, offsetTicks: 0 },
          trailingStop: { mode: 'none', value: 1.5, activateAtR: 1.0 },
          timeExit: { maxBarsHeld: null, exitClockTime: null },
          scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
        },
        risk: {
          riskMode: 'fixed_size',
          fixedSize: 1,
          riskPctEquity: 1.0,
          riskFixedUsd: 500,
          maxTradesPerDay: 3,
          dailyLossLimitUsd: 0,
          maxConsecutiveLosses: 2,
          consecutiveLossScope: 'day',
        },
      }),
    },
    {
      strategyId: 'strat-bb-squeeze',
      triggerId: 'bollinger_squeeze_breakout',
      name: 'Bollinger Squeeze Breakout',
      category: 'volatility',
      assetClasses: ['futures', 'equity', 'cfd'],
      instruments: ['MES', 'MNQ', 'ES', 'NQ', 'SPY', 'QQQ', 'XAUUSD', 'EURUSD'],
      supportedTimeframes: ['5m', '15m', '1h', '4h'],
      idea: 'Detects volatility compression (prior Bollinger Band width below its recent causal average) and enters when price closes outside the upper or lower band.',
      rules: [
        'Prior bar BB(20, 2.0) width must be <= 0.85× the average width of the preceding 10 bars (strictly causal).',
        'Long enters when current close breaks above the upper Bollinger Band.',
        'Short enters when current close breaks below the lower Bollinger Band.',
        'Conservative ATR stop-loss and 2R target (or switch Exit Mode to EOD Flatten / Target Only).',
      ],
      expectedFailureRegimes: [
        'False squeeze breakouts ("head fakes") that immediately snap back inside the bands.',
        'Extended dead-session consolidations where repeated tiny pokes trigger noise entries.',
        'Already-expanded high-volatility regimes where squeezes rarely occur.',
      ],
      warmupBars: 35,
      spec: createDefaultStrategySpec({
        name: 'Bollinger Squeeze Breakout',
        assetClasses: ['futures', 'equity', 'cfd'],
        setup: {
          session: 'ALL',
          timezone: 'America/New_York',
          allowedWeekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          entryWindowStart: null,
          entryWindowEnd: null,
          trendFilter: { kind: 'none', fastPeriod: 20, slowPeriod: 50, htfMinutes: 60 },
          volumeFilter: { kind: 'none', minVolume: 0, lookbackBars: 20, minRelativeMult: 1.2 },
          volatilityFilter: { kind: 'none', period: 14, minValue: 0, maxValue: 0 },
        },
        entry: {
          trigger: 'bollinger_squeeze_breakout',
          triggerParams: { bbPeriod: 20, bbMult: 2.0, squeezeLookback: 10, squeezeMult: 0.85 },
          orderType: 'market',
          orderExpiryBars: 5,
          direction: 'both',
        },
        management: {
          exitMode: 'target_or_eod',
          stopLoss: { kind: 'atr', value: 1.5 },
          noStopConfirmed: false,
          takeProfit: { kind: 'r_multiple', value: 2.0 },
          partialExits: [],
          breakeven: { enabled: false, triggerUnit: 'r_multiple', triggerValue: 1.0, offsetTicks: 0 },
          trailingStop: { mode: 'none', value: 1.5, activateAtR: 1.0 },
          timeExit: { maxBarsHeld: null, exitClockTime: null },
          scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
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
        },
      }),
    },
  ];
}

/**
 * Builds Strategy objects for all 8 missing Stage 2 presets, each backed by UnifiedStrategySpec.
 */
export function buildStage2SeedStrategies(): Strategy[] {
  const now = new Date().toISOString();
  return getStage2StrategyPresets().map((preset) => {
    const version = buildVersionFromSpec(preset.strategyId, '1.0', preset.spec, {
      changelog: `${preset.name} preset created using Unified Strategy Format (no profitability claimed).`,
      warmupBars: preset.warmupBars,
    });
    const description = [
      preset.idea,
      `Rules: ${preset.rules.join(' ')}`,
      `Expected to fail: ${preset.expectedFailureRegimes.join(' ')}`,
      preset.assetClassNote ? `Note: ${preset.assetClassNote}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      id: preset.strategyId,
      name: preset.name,
      category: preset.category,
      description,
      author: 'IRIDIUM663 Preset Library',
      instruments: preset.instruments,
      supportedTimeframes: preset.supportedTimeframes,
      promotionStage: 'draft',
      gateChecklist: [
        { id: 'g1', label: 'Unified Spec Validated', gate: 'implementation', passed: true, note: buildSpecReadback(preset.spec).split('\n')[0] },
        { id: 'g2', label: 'Zero Profitability Claim', gate: 'approval', passed: true, note: 'Neutral preset; requires out-of-sample verification before any live use.' },
      ],
      activeVersionId: version.id,
      versions: [version],
      createdAtUtc: now,
      updatedAtUtc: now,
    };
  });
}

export const STAGE2_PRESET_IDS: readonly string[] = [
  'strat-orb-pullback',
  'strat-vwap-pullback',
  'strat-pdhl-breakout',
  'strat-gap-continuation',
  'strat-gap-fade',
  'strat-ema-pullback-true',
  'strat-rsi-mean-rev',
  'strat-bb-squeeze',
];
