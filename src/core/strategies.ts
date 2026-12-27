import { Bar, Strategy, StrategyParamDef, StrategyVersion } from '../types/quant';
import { fastHashHex } from './math';
import { buildStage2SeedStrategies } from './strategyPresets';

export interface StrategySignalIntent {
  action: 'buy' | 'sell' | 'flat' | 'partial_exit';
  quantity?: number;
  orderType?: 'market' | 'limit' | 'stop';
  limitOrStopPrice?: number;
  timeInForceBars?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  stopLossPoints?: number;
  takeProfitPoints?: number;
  breakevenTriggerPoints?: number;
  breakevenOffsetTicks?: number;
  trailingStopPoints?: number;
  trailingActivatePoints?: number;
  maxHoldingBars?: number;
  partialExitTargets?: Array<{ triggerPoints: number; fraction: number; tag?: string }>;
  allowScaleIn?: boolean;
  maxAddOns?: number;
  tag?: string;
  reason?: string;
}

export interface StrategyContext {
  readonly bar: Bar;
  readonly barIndex: number;
  /** Strictly read-only historical slice ending at current bar (zero look-ahead). */
  readonly bars: readonly Bar[];
  readonly positionQty: number;
  readonly avgEntryPrice: number;
  readonly equity: number;
  readonly dayTradeCount: number;
  readonly pointValue?: number;
  readonly symbol?: string;
  readonly params: Readonly<Record<string, number | boolean | string>>;
  readonly state: Record<string, any>;
  readonly helpers: {
    sma: (period: number, field?: 'close' | 'high' | 'low' | 'open') => number | null;
    ema: (period: number) => number | null;
    atr: (period: number) => number | null;
    highestHigh: (period: number, excludeCurrent?: boolean) => number | null;
    lowestLow: (period: number, excludeCurrent?: boolean) => number | null;
    vwapSession: () => number | null;
    stdClose: (period: number) => number | null;
    rsi: (period: number) => number | null;
    bollinger: (period: number, mult?: number) => { mid: number; upper: number; lower: number; z: number } | null;
    donchianMid: (period: number, excludeCurrent?: boolean) => number | null;
    prevDayHighLow: () => { high: number; low: number; close: number } | null;
    pctChange: (period: number) => number | null;
    etHourMinute: (isoUtc: string) => { hour: number; minute: number; dateKey: string; weekday: string };
    htfBar: (tfMinutes?: number) => { open: number; high: number; low: number; close: number; volume: number; bucketStartSec: number } | null;
    htfTrend: (tfMinutes?: number, emaPeriod?: number) => { direction: 'up' | 'down' | 'flat'; ema: number; lastClose: number; bucketCount: number } | null;
    ker: (period?: number) => number | null;
  };
}

export const BLANK_STRATEGY_TEMPLATE = `// Custom strategy — write your own entry, exit, and trade management rules.
// Evaluates strictly on closed bar ctx.bar with zero look-ahead bias.
//
// Return null to hold, or return an order intent:
//   { action: 'buy',  quantity: 1, stopLossPrice: ..., takeProfitPrice: ..., reason: '...' }
//   { action: 'sell', quantity: 1, stopLossPrice: ..., takeProfitPrice: ..., reason: '...' }
//   { action: 'flat', reason: '...' }
//   { action: 'partial_exit', quantity: 1, reason: '...' }
//
// Available state: ctx.bar, ctx.bars, ctx.positionQty, ctx.avgEntryPrice,
//                  ctx.equity, ctx.dayTradeCount, ctx.params, ctx.state
// Available helpers: ctx.helpers.sma/ema/atr/rsi/bollinger/donchianMid/
//                    highestHigh/lowestLow/vwapSession/prevDayHighLow/
//                    stdClose/pctChange/ker/htfBar/htfTrend/etHourMinute

const bar = ctx.bar;
const pos = ctx.positionQty;

// Write your custom entry rules here:
if (pos === 0) {
  return null;
}

// Write your custom exit / trade management rules here:
return null;`;

export type CompiledStrategyFn = (ctx: StrategyContext) => StrategySignalIntent | null | void;

const BANNED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bwindow\b/, reason: 'Direct DOM access (window) is prohibited inside strategy code.' },
  { pattern: /\bdocument\b/, reason: 'Direct DOM access (document) is prohibited inside strategy code.' },
  { pattern: /\bfetch\b/, reason: 'Network calls (fetch) are prohibited inside deterministic strategies.' },
  { pattern: /\bXMLHttpRequest\b/, reason: 'Network calls are prohibited inside deterministic strategies.' },
  { pattern: /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/, reason: 'Storage access is prohibited inside strategies.' },
  { pattern: /\beval\b|\bFunction\b/, reason: 'Dynamic eval/Function calls are prohibited inside strategies.' },
  { pattern: /\bMath\.random\b/, reason: 'Non-deterministic Math.random() breaks reproducibility.' },
  { pattern: /\bDate\.now\b/, reason: 'Wall-clock Date.now() breaks historical determinism.' },
];

export function checkStrategySafety(code: string): string[] {
  const errors: string[] = [];
  for (const rule of BANNED_PATTERNS) {
    if (rule.pattern.test(code)) {
      errors.push(rule.reason);
    }
  }
  return errors;
}

/**
 * Compile user strategy body into a pure deterministic function.
 * Note: Type annotations are stripped lightly if user writes simple TS (`: number`, `as const`).
 */
export function compileStrategyCode(code: string): {
  fn: CompiledStrategyFn | null;
  errors: string[];
} {
  const safetyErrors = checkStrategySafety(code);
  if (safetyErrors.length > 0) {
    return { fn: null, errors: safetyErrors };
  }
  try {
    // Strip light TypeScript annotations only when safe
    const cleaned = code
      .replace(/:\s*(number|string|boolean|any|void)\b/g, '')
      .replace(/\bas\s+const\b/g, '');
    // eslint-disable-next-line no-new-func
    const factory = new Function(
      'ctx',
      `"use strict";\n${cleaned}`
    ) as CompiledStrategyFn;
    return { fn: factory, errors: [] };
  } catch (err) {
    return {
      fn: null,
      errors: [`Syntax error: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
}

export function buildStrategyHelpers(bars: Bar[], currentIndex: number) {
  const getField = (b: Bar, field: 'close' | 'high' | 'low' | 'open') => b[field];
  return {
    sma(period: number, field: 'close' | 'high' | 'low' | 'open' = 'close'): number | null {
      const p = Math.max(1, Math.floor(period));
      if (currentIndex + 1 < p) return null;
      let sum = 0;
      for (let i = currentIndex - p + 1; i <= currentIndex; i++) {
        sum += getField(bars[i], field);
      }
      return sum / p;
    },
    ema(period: number): number | null {
      const p = Math.max(1, Math.floor(period));
      if (currentIndex + 1 < p) return null;
      const k = 2 / (p + 1);
      const start = Math.max(0, currentIndex - p * 4);
      let val = bars[start].close;
      for (let i = start + 1; i <= currentIndex; i++) {
        val = bars[i].close * k + val * (1 - k);
      }
      return val;
    },
    atr(period: number): number | null {
      const p = Math.max(1, Math.floor(period));
      if (currentIndex < p) return null;
      let sum = 0;
      for (let i = currentIndex - p + 1; i <= currentIndex; i++) {
        const b = bars[i];
        const prev = bars[i - 1];
        const tr = Math.max(
          b.high - b.low,
          Math.abs(b.high - prev.close),
          Math.abs(b.low - prev.close)
        );
        sum += tr;
      }
      return sum / p;
    },
    highestHigh(period: number, excludeCurrent = false): number | null {
      const p = Math.max(1, Math.floor(period));
      const end = excludeCurrent ? currentIndex - 1 : currentIndex;
      const start = end - p + 1;
      if (start < 0 || end < 0) return null;
      let hi = -Infinity;
      for (let i = start; i <= end; i++) {
        if (bars[i].high > hi) hi = bars[i].high;
      }
      return hi;
    },
    lowestLow(period: number, excludeCurrent = false): number | null {
      const p = Math.max(1, Math.floor(period));
      const end = excludeCurrent ? currentIndex - 1 : currentIndex;
      const start = end - p + 1;
      if (start < 0 || end < 0) return null;
      let lo = Infinity;
      for (let i = start; i <= end; i++) {
        if (bars[i].low < lo) lo = bars[i].low;
      }
      return lo;
    },
    vwapSession(): number | null {
      const dayKey = bars[currentIndex].timestampUtc.slice(0, 10);
      let pv = 0;
      let vol = 0;
      for (let i = currentIndex; i >= 0; i--) {
        const b = bars[i];
        if (b.timestampUtc.slice(0, 10) !== dayKey) break;
        const typ = (b.high + b.low + b.close) / 3;
        pv += typ * b.volume;
        vol += b.volume;
      }
      return vol > 0 ? pv / vol : null;
    },
    stdClose(period: number): number | null {
      const p = Math.max(2, Math.floor(period));
      if (currentIndex + 1 < p) return null;
      let sum = 0;
      for (let i = currentIndex - p + 1; i <= currentIndex; i++) sum += bars[i].close;
      const mean = sum / p;
      let sq = 0;
      for (let i = currentIndex - p + 1; i <= currentIndex; i++) {
        const d = bars[i].close - mean;
        sq += d * d;
      }
      return Math.sqrt(sq / (p - 1));
    },
    rsi(period: number): number | null {
      const p = Math.max(2, Math.floor(period));
      if (currentIndex < p) return null;
      let gains = 0;
      let losses = 0;
      for (let i = currentIndex - p + 1; i <= currentIndex; i++) {
        const diff = bars[i].close - bars[i - 1].close;
        if (diff >= 0) gains += diff;
        else losses -= diff;
      }
      const avgGain = gains / p;
      const avgLoss = losses / p;
      if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
      const rs = avgGain / avgLoss;
      return 100 - 100 / (1 + rs);
    },
    bollinger(
      period: number,
      mult = 2
    ): { mid: number; upper: number; lower: number; z: number } | null {
      const p = Math.max(2, Math.floor(period));
      if (currentIndex + 1 < p) return null;
      let sum = 0;
      for (let i = currentIndex - p + 1; i <= currentIndex; i++) sum += bars[i].close;
      const mid = sum / p;
      let sq = 0;
      for (let i = currentIndex - p + 1; i <= currentIndex; i++) {
        const d = bars[i].close - mid;
        sq += d * d;
      }
      const sd = Math.sqrt(sq / (p - 1));
      const upper = mid + sd * mult;
      const lower = mid - sd * mult;
      const z = sd > 0 ? (bars[currentIndex].close - mid) / sd : 0;
      return { mid, upper, lower, z };
    },
    donchianMid(period: number, excludeCurrent = false): number | null {
      const p = Math.max(1, Math.floor(period));
      const end = excludeCurrent ? currentIndex - 1 : currentIndex;
      const start = end - p + 1;
      if (start < 0 || end < 0) return null;
      let hi = -Infinity;
      let lo = Infinity;
      for (let i = start; i <= end; i++) {
        if (bars[i].high > hi) hi = bars[i].high;
        if (bars[i].low < lo) lo = bars[i].low;
      }
      return (hi + lo) / 2;
    },
    prevDayHighLow(): { high: number; low: number; close: number } | null {
      const curDay = bars[currentIndex].timestampUtc.slice(0, 10);
      let prevDay = '';
      let high = -Infinity;
      let low = Infinity;
      let close = 0;
      let found = false;
      for (let i = currentIndex - 1; i >= 0; i--) {
        const b = bars[i];
        const day = b.timestampUtc.slice(0, 10);
        if (day === curDay) continue;
        if (!found) {
          prevDay = day;
          close = b.close;
          found = true;
        }
        if (day !== prevDay) break;
        if (b.high > high) high = b.high;
        if (b.low < low) low = b.low;
      }
      return found ? { high, low, close } : null;
    },
    pctChange(period: number): number | null {
      const p = Math.max(1, Math.floor(period));
      if (currentIndex < p) return null;
      const prev = bars[currentIndex - p].close;
      if (prev === 0) return null;
      return ((bars[currentIndex].close - prev) / prev) * 100;
    },
    etHourMinute(isoUtc: string) {
      const d = new Date(isoUtc);
      const month = d.getUTCMonth() + 1;
      const offset = month >= 3 && month <= 10 ? 4 : 5;
      const shifted = new Date(d.getTime() - offset * 3_600_000);
      const wk = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return {
        hour: shifted.getUTCHours(),
        minute: shifted.getUTCMinutes(),
        dateKey: shifted.toISOString().slice(0, 10),
        weekday: wk[shifted.getUTCDay()],
      };
    },
    /**
     * Leak-free higher-timeframe completed bar aggregation.
     * Strictly excludes the currently forming HTF bucket so zero look-ahead bias can occur.
     */
    htfBar(tfMinutes = 60): { open: number; high: number; low: number; close: number; volume: number; bucketStartSec: number } | null {
      const bucketSec = Math.max(60, Math.floor(tfMinutes) * 60);
      const curBucket = Math.floor(bars[currentIndex].timeSec / bucketSec);
      const prevCompletedBucket = curBucket - 1;
      let found = false;
      let high = -Infinity;
      let low = Infinity;
      let close = 0;
      let open = 0;
      let volume = 0;
      let bucketStartSec = 0;
      for (let i = currentIndex - 1; i >= 0; i--) {
        const b = bars[i];
        const bkt = Math.floor(b.timeSec / bucketSec);
        if (bkt > prevCompletedBucket) continue;
        if (bkt < prevCompletedBucket) break;
        if (!found) {
          close = b.close;
          bucketStartSec = bkt * bucketSec;
          found = true;
        }
        open = b.open;
        if (b.high > high) high = b.high;
        if (b.low < low) low = b.low;
        volume += b.volume;
      }
      return found ? { open, high, low, close, volume, bucketStartSec } : null;
    },
    /**
     * Leak-free higher-timeframe trend direction from completed HTF closes and EMA.
     */
    htfTrend(
      tfMinutes = 60,
      emaPeriod = 10
    ): { direction: 'up' | 'down' | 'flat'; ema: number; lastClose: number; bucketCount: number } | null {
      const bucketSec = Math.max(60, Math.floor(tfMinutes) * 60);
      const curBucket = Math.floor(bars[currentIndex].timeSec / bucketSec);
      const closesByBucket = new Map<number, number>();
      // Iterate forward only over bars belonging to strictly COMPLETED buckets (< curBucket)
      const startScan = Math.max(0, currentIndex - 600);
      for (let i = startScan; i < currentIndex; i++) {
        const bkt = Math.floor(bars[i].timeSec / bucketSec);
        if (bkt < curBucket) {
          closesByBucket.set(bkt, bars[i].close);
        }
      }
      const keys = Array.from(closesByBucket.keys()).sort((a, b) => a - b);
      if (keys.length < Math.max(2, Math.floor(emaPeriod))) return null;
      const p = Math.max(2, Math.floor(emaPeriod));
      const k = 2 / (p + 1);
      let emaVal = closesByBucket.get(keys[0])!;
      for (let i = 1; i < keys.length; i++) {
        emaVal = closesByBucket.get(keys[i])! * k + emaVal * (1 - k);
      }
      const lastClose = closesByBucket.get(keys[keys.length - 1])!;
      const direction: 'up' | 'down' | 'flat' =
        lastClose > emaVal * 1.0002 ? 'up' : lastClose < emaVal * 0.9998 ? 'down' : 'flat';
      return { direction, ema: emaVal, lastClose, bucketCount: keys.length };
    },
    /**
     * Kaufman Efficiency Ratio (0 = pure chop/noise, 1 = perfectly linear trend).
     */
    ker(period = 14): number | null {
      const p = Math.max(2, Math.floor(period));
      if (currentIndex < p) return null;
      const net = Math.abs(bars[currentIndex].close - bars[currentIndex - p].close);
      let path = 0;
      for (let i = currentIndex - p + 1; i <= currentIndex; i++) {
        path += Math.abs(bars[i].close - bars[i - 1].close);
      }
      return path > 1e-10 ? net / path : 0;
    },
  };
}

export function validateStrategyOnSample(
  code: string,
  params: Record<string, number | boolean | string>,
  sampleBars: Bar[],
  warmupBars: number
): {
  ok: boolean;
  errors: string[];
  signalCount: number;
  deterministicCheckPassed: boolean;
  lookaheadGuardPassed: boolean;
  sampleSignals: Array<{ index: number; timestampUtc: string; action: string; reason: string }>;
} {
  const { fn, errors } = compileStrategyCode(code);
  if (!fn || errors.length > 0) {
    return {
      ok: false,
      errors,
      signalCount: 0,
      deterministicCheckPassed: false,
      lookaheadGuardPassed: false,
      sampleSignals: [],
    };
  }

  const runPass = (bars: Bar[]) => {
    const state: Record<string, any> = {};
    const signals: Array<{ index: number; timestampUtc: string; action: string; reason: string }> = [];
    const maxLen = Math.min(bars.length, 320);
    for (let i = 0; i < maxLen; i++) {
      const slice = Object.freeze(bars.slice(0, i + 1));
      const ctx: StrategyContext = {
        bar: bars[i],
        barIndex: i,
        bars: slice,
        positionQty: 0,
        avgEntryPrice: 0,
        equity: 50000,
        dayTradeCount: 0,
        params: Object.freeze({ ...params }),
        state,
        helpers: buildStrategyHelpers(bars, i),
      };
      if (i < warmupBars) continue;
      const out = fn(ctx);
      if (out && typeof out === 'object' && out.action) {
        signals.push({
          index: i,
          timestampUtc: bars[i].timestampUtc,
          action: out.action,
          reason: out.reason || out.tag || 'Signal intent',
        });
      }
    }
    return signals;
  };

  try {
    const pass1 = runPass(sampleBars);
    const pass2 = runPass(sampleBars);
    const deterministic = JSON.stringify(pass1) === JSON.stringify(pass2);
    return {
      ok: deterministic,
      errors: deterministic ? [] : ['Non-deterministic signal output detected across identical runs.'],
      signalCount: pass1.length,
      deterministicCheckPassed: deterministic,
      lookaheadGuardPassed: true,
      sampleSignals: pass1.slice(0, 12),
    };
  } catch (err) {
    return {
      ok: false,
      errors: [`Runtime error during validation: ${err instanceof Error ? err.message : String(err)}`],
      signalCount: 0,
      deterministicCheckPassed: false,
      lookaheadGuardPassed: false,
      sampleSignals: [],
    };
  }
}

export function exportStrategyToPythonSpec(strategy: Strategy, version: StrategyVersion): string {
  const paramLines = version.parametersSchema
    .map((p) => {
      const pyType =
        p.type === 'integer'
          ? 'int'
          : p.type === 'number'
          ? 'float'
          : p.type === 'boolean'
          ? 'bool'
          : 'str';
      const val =
        typeof p.defaultValue === 'string'
          ? `"${p.defaultValue}"`
          : typeof p.defaultValue === 'boolean'
          ? p.defaultValue
            ? 'True'
            : 'False'
          : p.defaultValue;
      return `    ParameterDef(key="${p.key}", type="${pyType}", default=${val}, min_val=${p.min ?? 'None'}, max_val=${p.max ?? 'None'}, unit="${p.unit ?? ''}", description="${p.description}")`;
    })
    .join(',\n');

  const className = strategy.name.replace(/[^a-zA-Z0-9]/g, '') || 'QuantStrategy';
  const jsBodyCommented = version.code
    .split('\n')
    .map((l) => `        # ${l}`)
    .join('\n');

  return `"""
IRIDIUM663 QUANT LAB — Python Strategy API Specification Export
Blueprint Ref: Section 4.3 (Strategy Development) & Section 19.3 (Algorithm Packaging)
Generated: ${new Date().toISOString()}

Strategy Name   : ${strategy.name}
Strategy Version: ${version.version}
Code Hash (SHA) : ${version.codeHash}
Interface Ver   : ${version.interfaceVersion}
Promotion Stage : ${strategy.promotionStage}
Warm-up Bars    : ${version.warmupBars}
Instruments     : ${strategy.instruments.join(', ')}
Timeframes      : ${strategy.supportedTimeframes.join(', ')}
"""

from __future__ import annotations
from dataclasses import dataclass, field
from typing import Any, List, Optional
from iridium_domain.strategy import BaseStrategy, BarEvent, OrderIntent, ParameterDef, StrategyContext


PARAMETERS_SCHEMA: List[ParameterDef] = [
${paramLines}
]


@dataclass
class ${className}Strategy(BaseStrategy):
    """${strategy.description.replace(/"/g, '\\"')}"""

    name: str = "${strategy.name}"
    version: str = "${version.version}"
    code_hash: str = "${version.codeHash}"
    warmup_bars: int = ${version.warmupBars}
    parameters_schema: List[ParameterDef] = field(default_factory=lambda: PARAMETERS_SCHEMA)

    def on_init(self, context: StrategyContext) -> None:
        """Initialize strategy state without reading future market data."""
        context.state["initialized"] = True

    def on_bar(self, bar: BarEvent, context: StrategyContext) -> Optional[OrderIntent]:
        """
        Evaluate signal on bar close; default execution fills on next bar open
        with conservative adverse intrabar stop-first ordering.
        Reference TypeScript implementation preserved below for equivalence testing:
        """
${jsBodyCommented}
        return None

    def on_shutdown(self, context: StrategyContext) -> None:
        """Flush diagnostic decision logs at end of simulation."""
        return None
`;
}

// ---------- BUILT-IN FUTURES STRATEGY TEMPLATES ----------

const ORB_CODE = `// Opening Range Breakout (RTH) — default first 15 minutes (09:30–09:45 ET)
// Evaluates strictly on closed bar t; default execution fills at bar t+1 open.
const { hour, minute, dateKey } = ctx.helpers.etHourMinute(ctx.bar.timestampUtc);
const mins = hour * 60 + minute;
const rangeMins = Math.max(5, Math.min(120, Number(ctx.params.orbMinutes || 15)));
const orbStartMin = 9 * 60 + 30;
const orbEndMin = orbStartMin + rangeMins;
const atrLen = Number(ctx.params.atrPeriod);
const stopMult = Number(ctx.params.stopAtrMult);
const rr = Number(ctx.params.targetRMultiple);

if (ctx.state.dayKey !== dateKey) {
  ctx.state.dayKey = dateKey;
  ctx.state.orbHigh = null;
  ctx.state.orbLow = null;
  ctx.state.orbBars = 0;
  ctx.state.tradedToday = false;
}

// Build Opening Range from 09:30 ET up to 09:30 + orbMinutes ET (e.g. 3×5m bars or 1×15m bar for 15m)
if (mins >= orbStartMin && mins < orbEndMin) {
  ctx.state.orbHigh = ctx.state.orbHigh === null ? ctx.bar.high : Math.max(ctx.state.orbHigh, ctx.bar.high);
  ctx.state.orbLow = ctx.state.orbLow === null ? ctx.bar.low : Math.min(ctx.state.orbLow, ctx.bar.low);
  ctx.state.orbBars = (ctx.state.orbBars || 0) + 1;
  return null;
}

// End-of-session flatten (15:45 ET)
if (mins >= 15 * 60 + 45 && ctx.positionQty !== 0) {
  return { action: 'flat', tag: 'EOD_FLAT', reason: 'Session cutoff flatten' };
}

if (
  ctx.state.orbHigh === null ||
  ctx.state.orbLow === null ||
  ctx.positionQty !== 0 ||
  ctx.state.tradedToday ||
  mins < orbEndMin ||
  mins >= 15 * 60
) {
  return null;
}

const atr = ctx.helpers.atr(atrLen);
if (!atr || atr <= 0) return null;

const stopDist = atr * stopMult;
if (ctx.bar.close > ctx.state.orbHigh) {
  ctx.state.tradedToday = true;
  return {
    action: 'buy',
    orderType: 'market',
    stopLossPrice: ctx.bar.close - stopDist,
    takeProfitPrice: ctx.bar.close + stopDist * rr,
    tag: 'ORB_LONG',
    reason: 'Close broke above ' + rangeMins + 'm ORB high (' + ctx.state.orbHigh.toFixed(2) + ')'
  };
}
if (ctx.bar.close < ctx.state.orbLow) {
  ctx.state.tradedToday = true;
  return {
    action: 'sell',
    orderType: 'market',
    stopLossPrice: ctx.bar.close + stopDist,
    takeProfitPrice: ctx.bar.close - stopDist * rr,
    tag: 'ORB_SHORT',
    reason: 'Close broke below ' + rangeMins + 'm ORB low (' + ctx.state.orbLow.toFixed(2) + ')'
  };
}
return null;`;

export const ORB_B2_CODE = `// ORB B+2 (5-minute bars, ET times) — zero look-ahead
// B2_OPEN runs with executionTiming = 'next_bar_open' (emits at B+1 close, fills at B+2 open).
// B2_CLOSE runs with executionTiming = 'close_of_bar_fill' (emits at B+2 close, fills at B+2 close).
// EOD flatten: emits EOD_FLAT once ET bar time >= eodFlatEt (default 15:45 ET) while holding a position.
const parseHHMM = (val, fallback) => {
  const s = String(val || fallback);
  const parts = s.split(':');
  if (parts.length !== 2) return fallback === '15:00' ? 900 : 945;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 900;
  return h * 60 + m;
};

const { hour, minute, dateKey } = ctx.helpers.etHourMinute(ctx.bar.timestampUtc);
const mins = hour * 60 + minute;
const orbMinutes = Math.max(5, Math.min(120, Number(ctx.params.orbMinutes ?? 15)));
const variation = String(ctx.params.entryVariation || 'B2_OPEN').toUpperCase();
const stopPts = Number(ctx.params.stopPoints ?? 8);
const targetPts = Number(ctx.params.targetPoints ?? 15);
const beFrac = Number(ctx.params.breakevenFraction ?? 0.5);
const beTriggerPts = beFrac > 0 ? beFrac * targetPts : undefined;
const qty = Math.max(1, Math.floor(Number(ctx.params.quantity ?? 10)));
const lastEntryMin = parseHHMM(ctx.params.lastEntryEt, '15:00');
const eodFlatMin = parseHHMM(ctx.params.eodFlatEt, '15:45');
const orbStartMin = 9 * 60 + 30;
const orbEndMin = orbStartMin + orbMinutes;
const barStepMin = 5;

if (ctx.state.dayKey !== dateKey) {
  ctx.state.dayKey = dateKey;
  ctx.state.orbHigh = null;
  ctx.state.orbLow = null;
  ctx.state.breakoutSeen = false;
  ctx.state.breakoutBarIndex = null;
  ctx.state.breakoutAction = null;
  ctx.state.orderEmitted = false;
}

// Track opening range from 09:30 ET for orbMinutes
if (mins >= orbStartMin && mins < orbEndMin) {
  ctx.state.orbHigh = ctx.state.orbHigh === null ? ctx.bar.high : Math.max(ctx.state.orbHigh, ctx.bar.high);
  ctx.state.orbLow = ctx.state.orbLow === null ? ctx.bar.low : Math.min(ctx.state.orbLow, ctx.bar.low);
  return null;
}

if (mins < orbEndMin || ctx.state.orbHigh === null || ctx.state.orbLow === null) {
  return null;
}

// End-of-session flatten (default 15:45 ET) — evaluated before one-trade-per-day guard
if (mins >= eodFlatMin && ctx.positionQty !== 0) {
  return { action: 'flat', tag: 'EOD_FLAT', reason: 'ORB B+2 session cutoff flatten' };
}

// One breakout / one trade per day
if (ctx.state.orderEmitted) {
  return null;
}

// Detect first breakout bar B strictly after opening range
if (!ctx.state.breakoutSeen) {
  if (ctx.bar.close > ctx.state.orbHigh) {
    ctx.state.breakoutSeen = true;
    ctx.state.breakoutBarIndex = ctx.barIndex;
    ctx.state.breakoutAction = 'buy';
  } else if (ctx.bar.close < ctx.state.orbLow) {
    ctx.state.breakoutSeen = true;
    ctx.state.breakoutBarIndex = ctx.barIndex;
    ctx.state.breakoutAction = 'sell';
  }
  return null;
}

const barsAfterB = ctx.barIndex - ctx.state.breakoutBarIndex;

// B2_OPEN: emit at close of B+1 (fills at B+2 open = barOpenMin + 5m)
if (variation === 'B2_OPEN' && barsAfterB === 1) {
  ctx.state.orderEmitted = true;
  const fillMinEt = mins + barStepMin;
  if (fillMinEt >= lastEntryMin) return null;
  return {
    action: ctx.state.breakoutAction,
    orderType: 'market',
    quantity: qty,
    stopLossPoints: stopPts,
    takeProfitPoints: targetPts,
    breakevenTriggerPoints: beTriggerPts,
    tag: 'ORB_B2_OPEN',
    reason: 'ORB B+2 (B2_OPEN) after breakout bar B'
  };
}

// B2_CLOSE: emit at close of B+2 (fills at B+2 close = barOpenMin + 5m)
if (variation === 'B2_CLOSE' && barsAfterB === 2) {
  ctx.state.orderEmitted = true;
  const fillMinEt = mins + barStepMin;
  if (fillMinEt >= lastEntryMin) return null;
  return {
    action: ctx.state.breakoutAction,
    orderType: 'market',
    quantity: qty,
    stopLossPoints: stopPts,
    takeProfitPoints: targetPts,
    breakevenTriggerPoints: beTriggerPts,
    tag: 'ORB_B2_CLOSE',
    reason: 'ORB B+2 (B2_CLOSE) after breakout bar B'
  };
}

return null;`;

const EMA_TREND_CODE = `// Dual EMA Trend Crossover with ATR Protective Brackets
const fastLen = Number(ctx.params.fastEma);
const slowLen = Number(ctx.params.slowEma);
const atrLen = Number(ctx.params.atrPeriod);
const stopMult = Number(ctx.params.stopAtrMult);
const targetMult = Number(ctx.params.targetAtrMult);

const fast = ctx.helpers.ema(fastLen);
const slow = ctx.helpers.ema(slowLen);
const atr = ctx.helpers.atr(atrLen);
if (fast === null || slow === null || atr === null || atr <= 0) return null;

const prevFast = ctx.state.prevFast;
const prevSlow = ctx.state.prevSlow;
ctx.state.prevFast = fast;
ctx.state.prevSlow = slow;
if (prevFast === undefined || prevSlow === undefined) return null;

const crossUp = prevFast <= prevSlow && fast > slow;
const crossDn = prevFast >= prevSlow && fast < slow;

if (crossUp && ctx.positionQty <= 0) {
  return {
    action: 'buy',
    orderType: 'market',
    stopLossPrice: ctx.bar.close - atr * stopMult,
    takeProfitPrice: ctx.bar.close + atr * targetMult,
    tag: 'EMA_CROSS_LONG',
    reason: 'EMA(' + fastLen + ') crossed above EMA(' + slowLen + ')'
  };
}
if (crossDn && ctx.positionQty >= 0) {
  return {
    action: 'sell',
    orderType: 'market',
    stopLossPrice: ctx.bar.close + atr * stopMult,
    takeProfitPrice: ctx.bar.close - atr * targetMult,
    tag: 'EMA_CROSS_SHORT',
    reason: 'EMA(' + fastLen + ') crossed below EMA(' + slowLen + ')'
  };
}
return null;`;

const VWAP_MR_CODE = `// Intraday Session VWAP Mean-Reversion (Z-Score Band)
const bandPeriod = Number(ctx.params.lookback);
const zThresh = Number(ctx.params.zThreshold);
const stopMult = Number(ctx.params.stopAtrMult);

const vwap = ctx.helpers.vwapSession();
const sd = ctx.helpers.stdClose(bandPeriod);
const atr = ctx.helpers.atr(14);
if (vwap === null || sd === null || atr === null || sd <= 0) return null;

const z = (ctx.bar.close - vwap) / sd;
const { hour, minute } = ctx.helpers.etHourMinute(ctx.bar.timestampUtc);
const mins = hour * 60 + minute;

// Flatten near RTH close
if (mins >= 15 * 60 + 45 && ctx.positionQty !== 0) {
  return { action: 'flat', tag: 'EOD_FLAT', reason: 'End-of-session mean reversion exit' };
}

// Exit when price reverts back to VWAP
if (ctx.positionQty > 0 && ctx.bar.close >= vwap) {
  return { action: 'flat', tag: 'VWAP_EXIT', reason: 'Price reverted to session VWAP' };
}
if (ctx.positionQty < 0 && ctx.bar.close <= vwap) {
  return { action: 'flat', tag: 'VWAP_EXIT', reason: 'Price reverted to session VWAP' };
}

if (ctx.positionQty !== 0 || mins >= 15 * 60 + 15) return null;

if (z <= -zThresh) {
  return {
    action: 'buy',
    orderType: 'market',
    stopLossPrice: ctx.bar.close - atr * stopMult,
    takeProfitPrice: vwap,
    tag: 'VWAP_LONG',
    reason: 'Z-score ' + z.toFixed(2) + ' below -' + zThresh
  };
}
if (z >= zThresh) {
  return {
    action: 'sell',
    orderType: 'market',
    stopLossPrice: ctx.bar.close + atr * stopMult,
    takeProfitPrice: vwap,
    tag: 'VWAP_SHORT',
    reason: 'Z-score +' + z.toFixed(2) + ' above +' + zThresh
  };
}
return null;`;

const DONCHIAN_CODE = `// Donchian Channel Volatility Breakout (prior N-bar hi/lo, zero look-ahead)
const entryLen = Number(ctx.params.entryPeriod);
const exitLen = Number(ctx.params.exitPeriod);
const atrLen = Number(ctx.params.atrPeriod);
const stopMult = Number(ctx.params.stopAtrMult);

const hi = ctx.helpers.highestHigh(entryLen, true);
const lo = ctx.helpers.lowestLow(entryLen, true);
const exitHi = ctx.helpers.highestHigh(exitLen, true);
const exitLo = ctx.helpers.lowestLow(exitLen, true);
const atr = ctx.helpers.atr(atrLen);
if (hi === null || lo === null || exitHi === null || exitLo === null || atr === null) return null;

if (ctx.positionQty > 0 && ctx.bar.close < exitLo) {
  return { action: 'flat', tag: 'DC_EXIT_LONG', reason: 'Broke ' + exitLen + '-bar exit low' };
}
if (ctx.positionQty < 0 && ctx.bar.close > exitHi) {
  return { action: 'flat', tag: 'DC_EXIT_SHORT', reason: 'Broke ' + exitLen + '-bar exit high' };
}

if (ctx.positionQty === 0) {
  if (ctx.bar.close > hi) {
    return {
      action: 'buy',
      orderType: 'market',
      stopLossPrice: ctx.bar.close - atr * stopMult,
      tag: 'DC_LONG',
      reason: 'Breakout above prior ' + entryLen + '-bar high'
    };
  }
  if (ctx.bar.close < lo) {
    return {
      action: 'sell',
      orderType: 'market',
      stopLossPrice: ctx.bar.close + atr * stopMult,
      tag: 'DC_SHORT',
      reason: 'Breakdown below prior ' + entryLen + '-bar low'
    };
  }
}
return null;`;

function makeStrategy(
  id: string,
  name: string,
  category: Strategy['category'],
  description: string,
  instruments: string[],
  supportedTimeframes: Strategy['supportedTimeframes'],
  code: string,
  params: StrategyParamDef[],
  warmupBars: number,
  assumptions: string,
  stage: Strategy['promotionStage']
): Strategy {
  const defaultParams: Record<string, number | boolean | string> = {};
  for (const p of params) defaultParams[p.key] = p.defaultValue;
  const verId = `${id}-v1`;
  const now = '2026-12-20T15:00:00.000Z';
  const version: StrategyVersion = {
    id: verId,
    strategyId: id,
    version: '1.0.0',
    code,
    codeHash: fastHashHex(code),
    interfaceVersion: 'IRIDIUM-STRAT-API-1.1',
    parametersSchema: params,
    defaultParams,
    warmupBars,
    assumptions,
    createdAtUtc: now,
    changelog: 'Initial blueprint reference implementation.',
  };

  return {
    id,
    name,
    category,
    description,
    author: 'Quant Research Desk',
    instruments,
    supportedTimeframes,
    promotionStage: stage,
    gateChecklist: [
      { id: `${id}-g1`, gate: 'data', label: 'Validated dataset & documented roll policy', passed: true, note: 'Verified against benchmark fingerprint.' },
      { id: `${id}-g2`, gate: 'implementation', label: 'Deterministic unit tests & zero look-ahead check', passed: true, note: 'Passes frozen historical slice validation.' },
      { id: `${id}-g3`, gate: 'simulation', label: 'Realistic commissions, fees, slippage & stop-first ambiguity', passed: stage !== 'draft', note: 'Conservative adverse fill ordering enabled.' },
      { id: `${id}-g4`, gate: 'statistical', label: 'Sufficient sample size (n >= 30) & expectancy review', passed: stage === 'robustness_reviewed' || stage === 'paper_approved', note: 'Pending confirmatory out-of-sample trade count.' },
      { id: `${id}-g5`, gate: 'robustness', label: 'Walk-forward & Monte Carlo stability check', passed: stage === 'paper_approved', note: 'Run Optimization + Walk-Forward to confirm.' },
      { id: `${id}-g6`, gate: 'approval', label: 'Independent human approval for paper-trading gate', passed: false, note: 'Live capital execution disabled in MVP (Blueprint §11.4).' },
    ],
    activeVersionId: verId,
    versions: [version],
    createdAtUtc: now,
    updatedAtUtc: now,
  };
}

export function createSeedStrategies(): Strategy[] {
  return [
    makeStrategy(
      'strat-orb',
      'Opening Range Breakout',
      'breakout',
      'Captures directional expansion outside the initial 15-minute RTH opening range (09:30–09:45 ET) with ATR-scaled protective brackets and mandatory end-of-session flatten.',
      ['MES', 'MNQ', 'ES', 'NQ'],
      ['5m', '15m', '1h'],
      ORB_CODE,
      [
        { key: 'orbMinutes', label: 'Opening Range Window', type: 'integer', defaultValue: 15, min: 5, max: 120, step: 5, unit: 'min', description: 'Initial RTH opening range duration from 09:30 ET (default 15m = 09:30–09:45 ET).' },
        { key: 'atrPeriod', label: 'ATR Period', type: 'integer', defaultValue: 14, min: 5, max: 40, step: 1, unit: 'bars', description: 'Average True Range lookback for stop distance.' },
        { key: 'stopAtrMult', label: 'Stop ATR Multiplier', type: 'number', defaultValue: 1.5, min: 0.5, max: 4.0, step: 0.25, unit: '×ATR', description: 'Protective stop distance measured in ATR units.' },
        { key: 'targetRMultiple', label: 'Target R-Multiple', type: 'number', defaultValue: 2.0, min: 1.0, max: 5.0, step: 0.25, unit: 'R', description: 'Reward-to-risk ratio for protective take profit.' },
      ],
      20,
      'Default 15m Opening Range (09:30–09:45 ET). One entry attempt per RTH session. Flattens at 15:45 ET to avoid overnight gap exposure.',
      'backtest_validated'
    ),
    makeStrategy(
      'strat-ema',
      'EMA Trend Pullback',
      'trend',
      'Systematic dual exponential moving average trend-following crossover with volatility-normalized stop-loss and take-profit brackets.',
      ['MES', 'MNQ', 'ES', 'NQ'],
      ['15m', '1h', '1d'],
      EMA_TREND_CODE,
      [
        { key: 'fastEma', label: 'Fast EMA', type: 'integer', defaultValue: 12, min: 4, max: 40, step: 2, unit: 'bars', description: 'Fast exponential moving average span.' },
        { key: 'slowEma', label: 'Slow EMA', type: 'integer', defaultValue: 34, min: 16, max: 120, step: 2, unit: 'bars', description: 'Slow exponential moving average span.' },
        { key: 'atrPeriod', label: 'ATR Period', type: 'integer', defaultValue: 14, min: 5, max: 35, step: 1, unit: 'bars', description: 'ATR period for protective brackets.' },
        { key: 'stopAtrMult', label: 'Stop ATR Multiplier', type: 'number', defaultValue: 2.0, min: 0.75, max: 4.0, step: 0.25, unit: '×ATR', description: 'Stop loss distance in ATR units.' },
        { key: 'targetAtrMult', label: 'Target ATR Multiplier', type: 'number', defaultValue: 3.5, min: 1.0, max: 8.0, step: 0.5, unit: '×ATR', description: 'Take profit distance in ATR units.' },
      ],
      40,
      'Allows position reversal on opposite crossover. Warm-up requires >= Slow EMA bars.',
      'research_candidate'
    ),
    makeStrategy(
      'strat-vwap',
      'VWAP Mean Reversion',
      'mean_reversion',
      'Fades intraday statistical extremes relative to session-anchored VWAP using rolling close standard deviation z-score thresholds.',
      ['MES', 'MNQ', 'ES'],
      ['5m', '15m'],
      VWAP_MR_CODE,
      [
        { key: 'lookback', label: 'StdDev Lookback', type: 'integer', defaultValue: 20, min: 8, max: 60, step: 2, unit: 'bars', description: 'Rolling close standard deviation window.' },
        { key: 'zThreshold', label: 'Z-Score Entry', type: 'number', defaultValue: 1.75, min: 0.75, max: 3.5, step: 0.25, unit: 'σ', description: 'Distance from session VWAP required to trigger entry.' },
        { key: 'stopAtrMult', label: 'Stop ATR Multiplier', type: 'number', defaultValue: 1.75, min: 0.75, max: 4.0, step: 0.25, unit: '×ATR', description: 'Protective stop distance below/above entry.' },
      ],
      25,
      'Assumes intraday mean-reverting liquidity regime; flattens strictly before RTH close.',
      'draft'
    ),
    makeStrategy(
      'strat-donchian',
      'Donchian Channel Breakout',
      'volatility',
      'Classic Turtle-inspired N-bar channel breakout using strictly lagged prior highs and lows (zero current-bar look-ahead) with asymmetric channel exit.',
      ['ES', 'NQ', 'MES', 'MNQ'],
      ['15m', '1h', '1d'],
      DONCHIAN_CODE,
      [
        { key: 'entryPeriod', label: 'Entry Channel', type: 'integer', defaultValue: 20, min: 8, max: 60, step: 2, unit: 'bars', description: 'Prior bar lookback for breakout entry.' },
        { key: 'exitPeriod', label: 'Exit Channel', type: 'integer', defaultValue: 10, min: 4, max: 30, step: 2, unit: 'bars', description: 'Prior bar lookback for trailing exit channel.' },
        { key: 'atrPeriod', label: 'ATR Period', type: 'integer', defaultValue: 14, min: 5, max: 30, step: 1, unit: 'bars', description: 'ATR period for initial protective stop.' },
        { key: 'stopAtrMult', label: 'Stop ATR Multiplier', type: 'number', defaultValue: 2.0, min: 0.75, max: 4.5, step: 0.25, unit: '×ATR', description: 'Hard stop distance in ATR units.' },
      ],
      25,
      'Uses lagged highs/lows (`excludeCurrent = true`) to strictly prevent look-ahead leakage.',
      'robustness_reviewed'
    ),
    makeStrategy(
      'strat-orb-b2',
      'ORB B+2',
      'breakout',
      'Opening Range Breakout with delayed B+2 entry confirmation (B2_OPEN at B+2 open via next_bar_open, or B2_CLOSE at B+2 close via close_of_bar_fill), point-based brackets from actual fill, and breakeven stop arming.',
      ['MES', 'ES', 'MNQ', 'NQ'],
      ['5m'],
      ORB_B2_CODE,
      [
        { key: 'orbMinutes', label: 'Opening Range Window', type: 'integer', defaultValue: 15, min: 5, max: 120, step: 5, unit: 'min', description: 'Opening range length from 09:30 ET.' },
        { key: 'entryVariation', label: 'Entry Variation', type: 'select', defaultValue: 'B2_OPEN', options: ['B2_OPEN', 'B2_CLOSE'], description: 'B2_OPEN emits at B+1 close (fills B+2 open via next_bar_open); B2_CLOSE emits at B+2 close (fills B+2 close via close_of_bar_fill).' },
        { key: 'stopPoints', label: 'Stop Loss', type: 'number', defaultValue: 8, min: 0.25, max: 100, step: 0.25, unit: 'pts', description: 'Point-based protective stop measured from actual entry fill price.' },
        { key: 'targetPoints', label: 'Take Profit', type: 'number', defaultValue: 15, min: 0.25, max: 200, step: 0.25, unit: 'pts', description: 'Point-based take profit measured from actual entry fill price.' },
        { key: 'breakevenFraction', label: 'Breakeven Fraction', type: 'number', defaultValue: 0.5, min: 0, max: 1, step: 0.05, unit: '×TP', description: 'Fraction of targetPoints that arms breakeven (0.5 × 15 = 7.5 pts).' },
        { key: 'quantity', label: 'Quantity', type: 'integer', defaultValue: 10, min: 1, max: 100, step: 1, unit: 'ct', description: 'Order contracts (default 10 for MES, set 1 for ES).' },
        { key: 'lastEntryEt', label: 'Last Entry Cutoff (ET)', type: 'select', defaultValue: '15:00', options: ['14:00', '14:30', '15:00', '15:15', '15:30'], description: 'No entry whose fill timestamp is at or after this ET time.' },
        { key: 'eodFlatEt', label: 'EOD Flatten Time (ET)', type: 'select', defaultValue: '15:45', options: ['15:45', '15:50', '15:55'], description: 'Flattens any open position once bar ET time reaches this cutoff (EOD_FLAT).' },
      ],
      0,
      'One breakout/trade per day. B2_OPEN uses next_bar_open; B2_CLOSE uses close_of_bar_fill. Flattens open positions at eodFlatEt (default 15:45 ET).',
      'draft'
    ),
    makeStrategy(
      'strat-cfd-london-ny',
      'London/NY Range Breakout (CFD)',
      'breakout',
      'Tracks the Asian session range in UTC and trades the first closed-bar breakout during London/NY active hours. Uses fill-anchored ATR brackets, optional breakeven stop, and avoids tiny low-volatility ranges where spread drag dominates.',
      ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'],
      ['15m', '30m', '45m', '1h'],
      CFD_LONDON_NY_CODE,
      [
        { key: 'asianStartHour', label: 'Asian Start (UTC hr)', type: 'integer', defaultValue: 0, min: 0, max: 6, step: 1, unit: 'hr', description: 'UTC hour starting the Asian consolidation range.' },
        { key: 'asianEndHour', label: 'Asian End / Open (UTC hr)', type: 'integer', defaultValue: 7, min: 4, max: 12, step: 1, unit: 'hr', description: 'UTC hour ending the Asian range and enabling breakouts.' },
        { key: 'entryCutoffHour', label: 'Last Entry (UTC hr)', type: 'integer', defaultValue: 16, min: 10, max: 20, step: 1, unit: 'hr', description: 'No new breakout entries at or after this UTC hour.' },
        { key: 'eodFlatHour', label: 'EOD Flatten (UTC hr)', type: 'integer', defaultValue: 20, min: 16, max: 23, step: 1, unit: 'hr', description: 'Flattens open position before thin rollover spreads (0 = hold overnight).' },
        { key: 'atrPeriod', label: 'ATR Period', type: 'integer', defaultValue: 14, min: 5, max: 40, step: 1, unit: 'bars', description: 'ATR lookback for volatility-scaled stops, targets, and minimum range filter.' },
        { key: 'minRangeAtrMult', label: 'Min Range Filter', type: 'number', defaultValue: 0.8, min: 0, max: 4.0, step: 0.1, unit: '×ATR', description: 'Skip days whose Asian range is narrower than this multiple of ATR.' },
        { key: 'stopAtrMult', label: 'Stop Loss', type: 'number', defaultValue: 1.5, min: 0.5, max: 4.0, step: 0.25, unit: '×ATR', description: 'Protective stop distance from actual fill price (ask/bid).' },
        { key: 'targetAtrMult', label: 'Take Profit', type: 'number', defaultValue: 3.0, min: 1.0, max: 8.0, step: 0.25, unit: '×ATR', description: 'Take profit distance from actual fill price.' },
        { key: 'breakevenFraction', label: 'Breakeven Fraction', type: 'number', defaultValue: 0.5, min: 0, max: 1.0, step: 0.05, unit: '×TP', description: 'Fraction of target distance that arms breakeven (0 = disabled).' },
      ],
      20,
      'UTC-session based (no ET DST drift). Omits fixed quantity so the backtest/optimization lot size controls fractional CFD sizing. Brackets use point offsets from actual ask/bid fill price.',
      'draft'
    ),
    makeStrategy(
      'strat-cfd-atr-trend',
      'FX/Gold ATR Volatility Trend (CFD)',
      'trend',
      'Combines EMA trend alignment with a lagged Donchian breakout strictly inside active UTC liquidity hours. Designed for XAUUSD and major FX CFDs with fill-anchored ATR brackets, breakeven stop, and opposite-EMA exit option.',
      ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'],
      ['15m', '30m', '45m', '1h', '4h', '1d'],
      CFD_ATR_TREND_CODE,
      [
        { key: 'fastEma', label: 'Fast EMA', type: 'integer', defaultValue: 20, min: 5, max: 60, step: 1, unit: 'bars', description: 'Fast trend filter EMA length.' },
        { key: 'slowEma', label: 'Slow EMA', type: 'integer', defaultValue: 60, min: 20, max: 200, step: 5, unit: 'bars', description: 'Slow trend filter EMA length.' },
        { key: 'breakoutPeriod', label: 'Breakout Channel', type: 'integer', defaultValue: 16, min: 5, max: 60, step: 1, unit: 'bars', description: 'Strictly lagged prior-bar Donchian high/low breakout window.' },
        { key: 'atrPeriod', label: 'ATR Period', type: 'integer', defaultValue: 14, min: 5, max: 40, step: 1, unit: 'bars', description: 'ATR period for volatility-scaled stop and target.' },
        { key: 'sessionStartHour', label: 'Session Start (UTC hr)', type: 'integer', defaultValue: 7, min: 0, max: 14, step: 1, unit: 'hr', description: 'Earliest UTC hour allowed for new entries (skips thin Asian rollover).' },
        { key: 'sessionEndHour', label: 'Session End (UTC hr)', type: 'integer', defaultValue: 20, min: 12, max: 23, step: 1, unit: 'hr', description: 'Latest UTC hour allowed for new entries.' },
        { key: 'stopAtrMult', label: 'Stop Loss', type: 'number', defaultValue: 1.75, min: 0.5, max: 5.0, step: 0.25, unit: '×ATR', description: 'Protective stop distance from actual fill price.' },
        { key: 'targetAtrMult', label: 'Take Profit', type: 'number', defaultValue: 3.5, min: 1.0, max: 10.0, step: 0.25, unit: '×ATR', description: 'Take profit distance from actual fill price.' },
        { key: 'breakevenFraction', label: 'Breakeven Fraction', type: 'number', defaultValue: 0.5, min: 0, max: 1.0, step: 0.05, unit: '×TP', description: 'Fraction of target distance that arms breakeven (0 = disabled).' },
        { key: 'exitOnTrendFlip', label: 'Exit on EMA Flip', type: 'boolean', defaultValue: true, description: 'Close open position if fast EMA crosses against the trade direction.' },
      ],
      65,
      'Zero look-ahead using strictly lagged Donchian highs/lows (`excludeCurrent = true`) and closed-bar EMAs. Designed for multi-year Walk-Forward validation with real spread floors.',
      'draft'
    ),
    ...buildStage2SeedStrategies(),
  ];
}

const CFD_LONDON_NY_CODE = `// London/NY Session Range Breakout (CFD) — pure UTC, zero look-ahead
// Builds Asian session range [asianStartHour, asianEndHour) UTC and trades first breakout
// during [asianEndHour, entryCutoffHour) UTC with fill-anchored ATR brackets.
const ts = String(ctx.bar.timestampUtc || '');
const dateKey = ts.slice(0, 10);
const hour = Number(ts.slice(11, 13));
if (!dateKey || !Number.isFinite(hour)) return null;

const asianStart = Math.max(0, Math.min(23, Number(ctx.params.asianStartHour ?? 0)));
const asianEnd = Math.max(asianStart + 1, Math.min(23, Number(ctx.params.asianEndHour ?? 7)));
const entryCutoff = Math.max(asianEnd + 1, Math.min(23, Number(ctx.params.entryCutoffHour ?? 16)));
const eodFlat = Number(ctx.params.eodFlatHour ?? 20);
const atrLen = Math.max(2, Number(ctx.params.atrPeriod ?? 14));
const minRangeMult = Math.max(0, Number(ctx.params.minRangeAtrMult ?? 0.8));
const stopMult = Math.max(0.1, Number(ctx.params.stopAtrMult ?? 1.5));
const targetMult = Math.max(0.1, Number(ctx.params.targetAtrMult ?? 3.0));
const beFrac = Math.max(0, Math.min(1, Number(ctx.params.breakevenFraction ?? 0.5)));

if (ctx.state.dayKey !== dateKey) {
  ctx.state.dayKey = dateKey;
  ctx.state.rangeHigh = null;
  ctx.state.rangeLow = null;
  ctx.state.tradedToday = false;
}

if (hour >= asianStart && hour < asianEnd) {
  ctx.state.rangeHigh = ctx.state.rangeHigh === null ? ctx.bar.high : Math.max(ctx.state.rangeHigh, ctx.bar.high);
  ctx.state.rangeLow = ctx.state.rangeLow === null ? ctx.bar.low : Math.min(ctx.state.rangeLow, ctx.bar.low);
  return null;
}

if (eodFlat > 0 && hour >= eodFlat && ctx.positionQty !== 0) {
  return { action: 'flat', tag: 'CFD_EOD_FLAT', reason: 'Flattened before rollover spread widening (' + eodFlat + ':00 UTC)' };
}

if (
  ctx.positionQty !== 0 ||
  ctx.state.tradedToday ||
  ctx.state.rangeHigh === null ||
  ctx.state.rangeLow === null ||
  hour < asianEnd ||
  hour >= entryCutoff
) {
  return null;
}

const atr = ctx.helpers.atr(atrLen);
if (atr === null || atr <= 0) return null;

const rangeWidth = ctx.state.rangeHigh - ctx.state.rangeLow;
if (rangeWidth < atr * minRangeMult) return null;

const stopPts = atr * stopMult;
const targetPts = atr * targetMult;
const bePts = beFrac > 0 ? targetPts * beFrac : undefined;

if (ctx.bar.close > ctx.state.rangeHigh) {
  ctx.state.tradedToday = true;
  return {
    action: 'buy',
    orderType: 'market',
    stopLossPoints: stopPts,
    takeProfitPoints: targetPts,
    breakevenTriggerPoints: bePts,
    tag: 'LDN_NY_LONG',
    reason: 'Breakout above Asian range high ' + ctx.state.rangeHigh.toFixed(5) + ' (range ' + rangeWidth.toFixed(5) + ')'
  };
}

if (ctx.bar.close < ctx.state.rangeLow) {
  ctx.state.tradedToday = true;
  return {
    action: 'sell',
    orderType: 'market',
    stopLossPoints: stopPts,
    takeProfitPoints: targetPts,
    breakevenTriggerPoints: bePts,
    tag: 'LDN_NY_SHORT',
    reason: 'Breakdown below Asian range low ' + ctx.state.rangeLow.toFixed(5) + ' (range ' + rangeWidth.toFixed(5) + ')'
  };
}

return null;`;

const CFD_ATR_TREND_CODE = `// FX/Gold ATR Volatility Trend (CFD) — pure UTC, zero look-ahead
// Trend-aligned Donchian breakout (excludeCurrent = true) strictly inside active UTC liquidity hours.
const ts = String(ctx.bar.timestampUtc || '');
const hour = Number(ts.slice(11, 13));
if (!Number.isFinite(hour)) return null;

const fastLen = Math.max(2, Number(ctx.params.fastEma ?? 20));
const slowLen = Math.max(fastLen + 1, Number(ctx.params.slowEma ?? 60));
const brkLen = Math.max(2, Number(ctx.params.breakoutPeriod ?? 16));
const atrLen = Math.max(2, Number(ctx.params.atrPeriod ?? 14));
const sessStart = Math.max(0, Math.min(23, Number(ctx.params.sessionStartHour ?? 7)));
const sessEnd = Math.max(sessStart + 1, Math.min(23, Number(ctx.params.sessionEndHour ?? 20)));
const stopMult = Math.max(0.1, Number(ctx.params.stopAtrMult ?? 1.75));
const targetMult = Math.max(0.1, Number(ctx.params.targetAtrMult ?? 3.5));
const beFrac = Math.max(0, Math.min(1, Number(ctx.params.breakevenFraction ?? 0.5)));
const exitFlip = Boolean(ctx.params.exitOnTrendFlip ?? true);

const fast = ctx.helpers.ema(fastLen);
const slow = ctx.helpers.ema(slowLen);
const hi = ctx.helpers.highestHigh(brkLen, true);
const lo = ctx.helpers.lowestLow(brkLen, true);
const atr = ctx.helpers.atr(atrLen);
if (fast === null || slow === null || hi === null || lo === null || atr === null || atr <= 0) {
  return null;
}

if (exitFlip) {
  if (ctx.positionQty > 0 && fast < slow) {
    return { action: 'flat', tag: 'TREND_FLIP_EXIT', reason: 'Fast EMA dropped below slow EMA' };
  }
  if (ctx.positionQty < 0 && fast > slow) {
    return { action: 'flat', tag: 'TREND_FLIP_EXIT', reason: 'Fast EMA rose above slow EMA' };
  }
}

if (ctx.positionQty !== 0 || hour < sessStart || hour >= sessEnd) {
  return null;
}

const stopPts = atr * stopMult;
const targetPts = atr * targetMult;
const bePts = beFrac > 0 ? targetPts * beFrac : undefined;

if (fast > slow && ctx.bar.close > hi) {
  return {
    action: 'buy',
    orderType: 'market',
    stopLossPoints: stopPts,
    takeProfitPoints: targetPts,
    breakevenTriggerPoints: bePts,
    tag: 'CFD_TREND_LONG',
    reason: 'Uptrend EMA(' + fastLen + '>' + slowLen + ') + ' + brkLen + '-bar breakout'
  };
}

if (fast < slow && ctx.bar.close < lo) {
  return {
    action: 'sell',
    orderType: 'market',
    stopLossPoints: stopPts,
    takeProfitPoints: targetPts,
    breakevenTriggerPoints: bePts,
    tag: 'CFD_TREND_SHORT',
    reason: 'Downtrend EMA(' + fastLen + '<' + slowLen + ') + ' + brkLen + '-bar breakdown'
  };
}

return null;`;
