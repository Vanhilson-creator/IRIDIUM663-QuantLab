/**
 * Stage 2 Golden Tests — All 8 missing strategy presets on hand-made bars with known trades,
 * zero duplicate checks, zero profitability claim checks, and no-look-ahead invariance.
 */
import type { Bar, DatasetManifest, Instrument, QualityReport, Strategy } from '../types/quant';
import { runBacktest } from './backtestEngine';
import {
  buildStage2SeedStrategies,
  getStage2StrategyPresets,
  type StrategyPresetDefinition,
} from './strategyPresets';
import { createSeedStrategies } from './strategies';
import { validateStrategySpec } from './strategySpec';
import { buildVersionFromSpec } from './strategySpecCompiler';

export interface GoldenTestResult {
  id: string;
  name: string;
  passed: boolean;
  expectedSummary: string;
  actualSummary: string;
}

function bar(isoUtc: string, o: number, h: number, l: number, c: number, v = 1000, sessionId: 'RTH' | 'ETH' = 'RTH'): Bar {
  return {
    timestampUtc: isoUtc,
    timeSec: Math.floor(Date.parse(isoUtc) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    sessionId,
  };
}

function makeQr(n: number): QualityReport {
  return {
    totalInputRows: n,
    acceptedRows: n,
    rejectedRows: 0,
    duplicateCount: 0,
    nonMonotonicCount: 0,
    missingIntervalCount: 0,
    invalidOhlcCount: 0,
    nonPositivePriceCount: 0,
    outlierVolumeCount: 0,
    qualityScore: 100,
    issues: [],
  };
}

function runPreset(preset: StrategyPresetDefinition, bars: Bar[], overrides?: Partial<StrategyPresetDefinition['spec']>, warmupOverride = 0) {
  const instrument: Instrument = {
    id: 'inst-mes-pre',
    symbol: 'MES',
    root: 'MES',
    name: 'Micro E-mini S&P 500',
    exchange: 'CME',
    assetClass: 'futures',
    currency: 'USD',
    multiplier: 5,
    tickSize: 0.25,
    tickValue: 1.25,
    defaultCommissionPerSide: 0,
    defaultExchangeFeePerSide: 0,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    rollPolicy: 'volume',
    timezone: 'America/New_York',
  };
  const dataset: DatasetManifest = {
    id: `ds-${preset.strategyId}`,
    name: `${preset.name} Fixture`,
    instrumentId: instrument.id,
    symbol: 'MES',
    sourceType: 'synthetic',
    sourceLabel: 'Hand-made fixture',
    timeframe: '5m',
    timezone: 'UTC',
    dateStartUtc: bars[0].timestampUtc,
    dateEndUtc: bars[bars.length - 1].timestampUtc,
    rowCount: bars.length,
    version: 1,
    fingerprint: `fp-${preset.strategyId}`,
    importedAtUtc: bars[0].timestampUtc,
    isContinuous: false,
    rollMethodology: 'none',
    transformLog: [],
    qualityReport: makeQr(bars.length),
    status: 'validated',
  };
  const spec = overrides
    ? {
        ...preset.spec,
        ...overrides,
        setup: overrides.setup ? { ...preset.spec.setup, ...overrides.setup } : preset.spec.setup,
        entry: overrides.entry ? { ...preset.spec.entry, ...overrides.entry } : preset.spec.entry,
        management: overrides.management ? { ...preset.spec.management, ...overrides.management } : preset.spec.management,
        risk: overrides.risk ? { ...preset.spec.risk, ...overrides.risk } : preset.spec.risk,
      }
    : preset.spec;

  const ver = buildVersionFromSpec(preset.strategyId, '1.0', spec, { warmupBars: warmupOverride });
  const strategy: Strategy = {
    id: preset.strategyId,
    name: preset.name,
    category: preset.category,
    description: preset.idea,
    author: 'Test',
    instruments: preset.instruments,
    supportedTimeframes: preset.supportedTimeframes,
    promotionStage: 'draft',
    gateChecklist: [],
    activeVersionId: ver.id,
    versions: [ver],
    createdAtUtc: bars[0].timestampUtc,
    updatedAtUtc: bars[0].timestampUtc,
  };
  return runBacktest({
    strategy,
    version: ver,
    dataset,
    instrument,
    bars,
    config: {
      strategyId: strategy.id,
      strategyVersionId: ver.id,
      datasetId: dataset.id,
      instrumentId: instrument.id,
      startDateUtc: dataset.dateStartUtc,
      endDateUtc: dataset.dateEndUtc,
      params: {},
      initialCapital: 50_000,
      positionSize: 1,
      executionTiming: 'next_bar_open',
      ambiguousBarRule: 'stop_first',
      commissionPerSide: 0,
      exchangeFeePerSide: 0,
      slippageTicks: 0,
      maxDailyLoss: 0,
      maxTradesPerDay: 0,
      sessionFilter: 'ALL',
      riskFreeRatePct: 0,
      randomSeed: 1,
    },
  });
}

function makeFixedStopMgmt() {
  return {
    exitMode: 'target_or_eod' as const,
    stopLoss: { kind: 'points' as const, value: 4 },
    noStopConfirmed: false,
    takeProfit: { kind: 'r_multiple' as const, value: 2 },
    partialExits: [],
    breakeven: { enabled: false, triggerUnit: 'r_multiple' as const, triggerValue: 1, offsetTicks: 0 },
    trailingStop: { mode: 'none' as const, value: 1, activateAtR: 0 },
    timeExit: { maxBarsHeld: null, exitClockTime: '15:55' },
    scaling: { enabled: false, maxAddOns: 1, addOnSpacingR: 0.5, addOnFraction: 0.5 },
  };
}

// Helper: advance UTC minutes from a base ISO string
function tsPlus(baseIso: string, addMinutes: number): string {
  return new Date(Date.parse(baseIso) + addMinutes * 60_000).toISOString();
}

export function runStrategyPresetsStage2Tests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];
  const presets = getStage2StrategyPresets();
  const byId = (id: string) => presets.find((p) => p.strategyId === id)!;

  // GT-PRE-01: Inventory, no duplicates, valid specs, disclosures & zero profitability claims
  {
    const allSeeds = createSeedStrategies();
    const ids = allSeeds.map((s) => s.id);
    const uniqueIds = new Set(ids);
    const stage2Seeds = buildStage2SeedStrategies();
    const legacyStillPresent =
      ids.includes('strat-orb') && ids.includes('strat-vwap') && ids.includes('strat-ema');
    const claimRe = /\b(guaranteed|profitable|proven edge|high return|always wins|beats the market)\b/i;
    const allValid = presets.every((p) => validateStrategySpec(p.spec).valid);
    const allDocumented = presets.every(
      (p) =>
        p.idea.length > 20 &&
        p.rules.length >= 2 &&
        p.expectedFailureRegimes.length >= 2 &&
        !claimRe.test(`${p.idea} ${p.rules.join(' ')} ${p.expectedFailureRegimes.join(' ')}`)
    );
    const passed =
      presets.length === 8 &&
      stage2Seeds.length === 8 &&
      ids.length === uniqueIds.size &&
      legacyStillPresent &&
      allValid &&
      allDocumented;

    results.push({
      id: 'GT-PRE-01',
      name: 'Stage 2 preset library: 8 unique missing presets, legacy intact, valid specs & zero profit claims',
      passed,
      expectedSummary: '8 presets, no duplicate IDs, legacy orb/vwap/ema intact, all valid & documented with failure regimes',
      actualSummary: `count=${presets.length} unique=${ids.length === uniqueIds.size} legacy=${legacyStillPresent} valid=${allValid} doc=${allDocumented}`,
    });
  }

  // Fixtures used for BOTH individual trade verification AND no-look-ahead test
  const fixtures: Record<string, { bars: Bar[]; expectedSide: 'long' | 'short'; expectedCount: number; triggerOverride?: Record<string, any> }> = {};

  // GT-PRE-02: ORB Break-and-Pullback (EDT 2025-05-06 = UTC-4, so 09:30 ET = 13:30 UTC)
  {
    const b: Bar[] = [
      bar('2025-05-06T13:30:00Z', 100, 102, 98, 101),  // OR bar 1 [98..102]
      bar('2025-05-06T13:35:00Z', 101, 103, 99, 102),  // OR bar 2 [98..103]
      bar('2025-05-06T13:40:00Z', 102, 103, 100, 101), // OR bar 3 [98..103]
      bar('2025-05-06T13:45:00Z', 102, 105, 102, 104.5), // Breakout above 103!
      bar('2025-05-06T13:50:00Z', 104.5, 105, 103.0, 104.0), // Retests 103 & closes > 103 -> LONG signal!
      bar('2025-05-06T13:55:00Z', 104.0, 106, 103.5, 105.0), // Fill @ 104.0
      bar('2025-05-06T14:00:00Z', 105.0, 113, 104.5, 112.0), // Hits 2R target (104 + 8 = 112)
    ];
    fixtures['strat-orb-pullback'] = { bars: b, expectedSide: 'long', expectedCount: 1 };
    const res = runPreset(byId('strat-orb-pullback'), b, { management: makeFixedStopMgmt() });
    const t = res.artifacts.trades[0];
    results.push({
      id: 'GT-PRE-02',
      name: 'ORB Break-and-Pullback hand-made bars: breakout then retest/reclaim long -> 2R target',
      passed: res.artifacts.trades.length === 1 && t.side === 'long' && t.entryPrice === 104 && t.exitPrice === 112,
      expectedSummary: '1 long trade entry=104 exit=112',
      actualSummary: `trades=${res.artifacts.trades.length} side=${t?.side} entry=${t?.entryPrice} exit=${t?.exitPrice}`,
    });
  }

  // GT-PRE-03: VWAP Pullback (rising trend above VWAP, dips to touch VWAP & reclaims)
  {
    const base = '2025-05-06T13:30:00Z';
    const b: Bar[] = [];
    // Build 10 bars rising steadily with high early volume anchoring VWAP lower (~100-101)
    b.push(bar(tsPlus(base, 0), 100, 101, 99, 100, 10000));
    for (let i = 1; i <= 8; i++) {
      const p = 101 + i * 0.5;
      b.push(bar(tsPlus(base, i * 5), p, p + 1, p - 0.25, p + 0.75, 500));
    }
    // Pullback bar touching VWAP (~101.x) and closing bullish above it
    b.push(bar(tsPlus(base, 45), 105.0, 106.0, 100.5, 105.5, 500));
    b.push(bar(tsPlus(base, 50), 105.5, 107.0, 105.0, 106.5, 500)); // entry fill @ 105.5
    b.push(bar(tsPlus(base, 55), 106.5, 114.0, 106.0, 113.5, 500)); // target 105.5 + 8 = 113.5
    fixtures['strat-vwap-pullback'] = { bars: b, expectedSide: 'long', expectedCount: 1, triggerOverride: { emaPeriod: 5 } };
    const p = byId('strat-vwap-pullback');
    const res = runPreset(p, b, {
      entry: { ...p.spec.entry, triggerParams: { emaPeriod: 5, cooldownBars: 3 } },
      management: makeFixedStopMgmt(),
    });
    const t = res.artifacts.trades[0];
    results.push({
      id: 'GT-PRE-03',
      name: 'VWAP Pullback hand-made bars: pulls back to session VWAP & closes bullish -> long target',
      passed: res.artifacts.trades.length === 1 && t.side === 'long' && t.entryPrice === 105.5 && t.exitPrice === 113.5,
      expectedSummary: '1 long trade entry=105.5 exit=113.5',
      actualSummary: `trades=${res.artifacts.trades.length} side=${t?.side} entry=${t?.entryPrice} exit=${t?.exitPrice}`,
    });
  }

  // GT-PRE-04: Previous Day High/Low Breakout
  {
    const b: Bar[] = [
      bar('2025-05-05T14:00:00Z', 99, 102, 98, 100),  // Day 1 PDH=102, PDL=98
      bar('2025-05-05T15:00:00Z', 100, 101.5, 99, 101),
      bar('2025-05-06T14:00:00Z', 101, 102, 100.5, 101.5), // inside prior range
      bar('2025-05-06T14:05:00Z', 101.5, 103.5, 101.25, 103), // breaks above PDH 102! -> LONG signal
      bar('2025-05-06T14:10:00Z', 103, 104, 102.5, 103.5), // fill @ 103
      bar('2025-05-06T14:15:00Z', 103.5, 112, 103, 111), // hits 2R target (103 + 8 = 111)
    ];
    fixtures['strat-pdhl-breakout'] = { bars: b, expectedSide: 'long', expectedCount: 1 };
    const res = runPreset(byId('strat-pdhl-breakout'), b, { management: makeFixedStopMgmt() });
    const t = res.artifacts.trades[0];
    results.push({
      id: 'GT-PRE-04',
      name: 'Previous Day High/Low Breakout hand-made bars: closes above PDH -> long 2R target',
      passed: res.artifacts.trades.length === 1 && t.side === 'long' && t.entryPrice === 103 && t.exitPrice === 111,
      expectedSummary: '1 long trade entry=103 exit=111',
      actualSummary: `trades=${res.artifacts.trades.length} side=${t?.side} entry=${t?.entryPrice} exit=${t?.exitPrice}`,
    });
  }

  // GT-PRE-05: Gap Continuation
  {
    const b: Bar[] = [
      bar('2025-05-05T19:50:00Z', 99.5, 100.5, 99, 100), // Day 1 close = 100
      bar('2025-05-06T13:30:00Z', 101, 102, 100.75, 101.5), // +1% gap up, refHigh=102
      bar('2025-05-06T13:35:00Z', 101.5, 103, 101.25, 102.5), // closes above 102 -> GAP_CONT_LONG
      bar('2025-05-06T13:40:00Z', 102.5, 104, 102, 103), // fill @ 102.5
      bar('2025-05-06T13:45:00Z', 103, 111, 102.75, 110.5), // hits 2R target (102.5 + 8 = 110.5)
    ];
    fixtures['strat-gap-continuation'] = { bars: b, expectedSide: 'long', expectedCount: 1 };
    const res = runPreset(byId('strat-gap-continuation'), b, { management: makeFixedStopMgmt() });
    const t = res.artifacts.trades[0];
    results.push({
      id: 'GT-PRE-05',
      name: 'Gap Continuation hand-made bars: +1% gap up & break above open bar high -> long 2R target',
      passed: res.artifacts.trades.length === 1 && t.side === 'long' && t.entryPrice === 102.5 && t.exitPrice === 110.5,
      expectedSummary: '1 long trade entry=102.5 exit=110.5',
      actualSummary: `trades=${res.artifacts.trades.length} side=${t?.side} entry=${t?.entryPrice} exit=${t?.exitPrice}`,
    });
  }

  // GT-PRE-06: Gap Fade
  {
    const b: Bar[] = [
      bar('2025-05-05T19:50:00Z', 99.5, 100.5, 99, 100), // Day 1 close = 100
      bar('2025-05-06T13:30:00Z', 100.75, 101, 100.5, 101), // +0.75% gap up (within 0.25%..1.5%)
      bar('2025-05-06T13:35:00Z', 101, 101.25, 100.25, 100.5), // bearish rejection above prior close 100 -> SHORT
      bar('2025-05-06T13:40:00Z', 100.5, 100.75, 99.5, 100.0), // fill @ 100.5
      bar('2025-05-06T13:45:00Z', 100.0, 100.25, 92.0, 92.5), // hits 2R short target (100.5 - 8 = 92.5)
    ];
    fixtures['strat-gap-fade'] = { bars: b, expectedSide: 'short', expectedCount: 1 };
    const res = runPreset(byId('strat-gap-fade'), b, { management: makeFixedStopMgmt() });
    const t = res.artifacts.trades[0];
    results.push({
      id: 'GT-PRE-06',
      name: 'Gap Fade hand-made bars: +0.75% gap up bearish rejection -> short fade 2R target',
      passed: res.artifacts.trades.length === 1 && t.side === 'short' && t.entryPrice === 100.5 && t.exitPrice === 92.5,
      expectedSummary: '1 short trade entry=100.5 exit=92.5',
      actualSummary: `trades=${res.artifacts.trades.length} side=${t?.side} entry=${t?.entryPrice} exit=${t?.exitPrice}`,
    });
  }

  // GT-PRE-07: True EMA Trend Pullback (fast=5, slow=12)
  {
    const base = '2025-05-06T13:30:00Z';
    const b: Bar[] = [];
    for (let i = 0; i < 16; i++) {
      const px = 100 + i * 1.0;
      b.push(bar(tsPlus(base, i * 5), px - 0.25, px + 0.5, px - 0.5, px));
    }
    // Now fast(5) > slow(12) strongly; prior close=115; pullback bar touches fast EMA (~113) and closes bullish above it
    b.push(bar(tsPlus(base, 16 * 5), 114.5, 116, 111.5, 115.5));
    b.push(bar(tsPlus(base, 17 * 5), 115.5, 116.5, 115, 116)); // fill @ 115.5
    b.push(bar(tsPlus(base, 18 * 5), 116, 124, 115.5, 123.5)); // hits 2R target (115.5 + 8 = 123.5)
    const p = byId('strat-ema-pullback-true');
    fixtures['strat-ema-pullback-true'] = { bars: b, expectedSide: 'long', expectedCount: 1, triggerOverride: { fastPeriod: 5, slowPeriod: 12, cooldownBars: 2 } };
    const res = runPreset(p, b, {
      entry: { ...p.spec.entry, triggerParams: { fastPeriod: 5, slowPeriod: 12, cooldownBars: 2 } },
      management: makeFixedStopMgmt(),
    });
    const t = res.artifacts.trades[0];
    results.push({
      id: 'GT-PRE-07',
      name: 'True EMA Trend Pullback hand-made bars: pulls back to fast EMA & reclaims bullish -> long',
      passed: res.artifacts.trades.length === 1 && t.side === 'long' && t.entryPrice === 115.5 && t.exitPrice === 123.5,
      expectedSummary: '1 long trade entry=115.5 exit=123.5',
      actualSummary: `trades=${res.artifacts.trades.length} side=${t?.side} entry=${t?.entryPrice} exit=${t?.exitPrice}`,
    });
  }

  // GT-PRE-08: RSI Mean Reversion (Futures/CFD)
  {
    const base = '2025-05-06T13:30:00Z';
    const closes = [100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89, 88, 87, 86, 89]; // RSI plunges below 30 then rebounds above 30
    const b: Bar[] = closes.map((c, idx) =>
      idx === closes.length - 1
        ? bar(tsPlus(base, idx * 5), 86.5, 89.5, 86.0, 89.0)
        : bar(tsPlus(base, idx * 5), c + 0.25, c + 0.5, c - 0.5, c)
    );
    b.push(bar(tsPlus(base, closes.length * 5), 89, 90, 88.5, 89.5)); // fill @ 89
    b.push(bar(tsPlus(base, (closes.length + 1) * 5), 89.5, 98, 89, 97)); // target 89 + 8 = 97
    const p = byId('strat-rsi-mean-rev');
    fixtures['strat-rsi-mean-rev'] = { bars: b, expectedSide: 'long', expectedCount: 1, triggerOverride: { rsiPeriod: 5, oversold: 30, overbought: 70 } };
    const res = runPreset(p, b, {
      entry: { ...p.spec.entry, triggerParams: { rsiPeriod: 5, oversold: 30, overbought: 70 } },
      management: makeFixedStopMgmt(),
    });
    const t = res.artifacts.trades[0];
    results.push({
      id: 'GT-PRE-08',
      name: 'RSI Mean Reversion (Futures/CFD) hand-made bars: crosses back above oversold 30 -> long',
      passed: res.artifacts.trades.length === 1 && t.side === 'long' && t.entryPrice === 89 && t.exitPrice === 97,
      expectedSummary: '1 long trade entry=89 exit=97',
      actualSummary: `trades=${res.artifacts.trades.length} side=${t?.side} entry=${t?.entryPrice} exit=${t?.exitPrice}`,
    });
  }

  // GT-PRE-09: Bollinger Squeeze Breakout
  {
    const base = '2025-05-06T13:30:00Z';
    const b: Bar[] = [];
    // Volatile phase (12 bars alternating +/- 3)
    for (let i = 0; i < 12; i++) {
      const c = i % 2 === 0 ? 103 : 97;
      b.push(bar(tsPlus(base, i * 5), c, c + 0.5, c - 0.5, c));
    }
    // Tight squeeze compression (10 bars right around 100, aligned to 0.25)
    for (let i = 12; i < 22; i++) {
      b.push(bar(tsPlus(base, i * 5), 100, 100.25, 99.75, 100));
    }
    // Breakout close strongly above upper band
    b.push(bar(tsPlus(base, 22 * 5), 100, 106, 100, 105));
    b.push(bar(tsPlus(base, 23 * 5), 105, 106, 104.5, 105.5)); // fill @ 105
    b.push(bar(tsPlus(base, 24 * 5), 105.5, 114, 105, 113)); // target 105 + 8 = 113
    const p = byId('strat-bb-squeeze');
    fixtures['strat-bb-squeeze'] = { bars: b, expectedSide: 'long', expectedCount: 1, triggerOverride: { bbPeriod: 8, bbMult: 2, squeezeLookback: 6, squeezeMult: 0.75 } };
    const res = runPreset(p, b, {
      entry: { ...p.spec.entry, triggerParams: { bbPeriod: 8, bbMult: 2, squeezeLookback: 6, squeezeMult: 0.75 } },
      management: makeFixedStopMgmt(),
    });
    const t = res.artifacts.trades[0];
    results.push({
      id: 'GT-PRE-09',
      name: 'Bollinger Squeeze Breakout hand-made bars: volatility compression then break above upper band -> long',
      passed: res.artifacts.trades.length === 1 && t.side === 'long' && t.entryPrice === 105 && t.exitPrice === 113,
      expectedSummary: '1 long trade entry=105 exit=113',
      actualSummary: `trades=${res.artifacts.trades.length} side=${t?.side} entry=${t?.entryPrice} exit=${t?.exitPrice}`,
    });
  }

  // GT-PRE-10: No look-ahead invariance across ALL 8 presets
  {
    const failedIds: string[] = [];
    for (const p of presets) {
      const fx = fixtures[p.strategyId];
      if (!fx) {
        failedIds.push(`${p.strategyId}(no_fixture)`);
        continue;
      }
      const cutoffIdx = fx.bars.length - 1;
      const cutoffIso = fx.bars[cutoffIdx].timestampUtc;
      const extraBars: Bar[] = [
        bar(tsPlus(cutoffIso, 5), 50, 200, 10, 195),
        bar(tsPlus(cutoffIso, 10), 195, 250, 20, 30),
        bar(tsPlus(cutoffIso, 15), 30, 300, 5, 290),
      ];
      const override = fx.triggerOverride
        ? { entry: { ...p.spec.entry, triggerParams: fx.triggerOverride }, management: makeFixedStopMgmt() }
        : { management: makeFixedStopMgmt() };
      const r1 = runPreset(p, fx.bars, override);
      const r2 = runPreset(p, [...fx.bars, ...extraBars], override);
      const prefixFills1 = r1.artifacts.fills.filter((f) => f.timestampUtc <= cutoffIso);
      const prefixFills2 = r2.artifacts.fills.filter((f) => f.timestampUtc <= cutoffIso);
      const sig1 = JSON.stringify(prefixFills1.map((f) => [f.timestampUtc, f.side, f.quantity, f.price, f.tag]));
      const sig2 = JSON.stringify(prefixFills2.map((f) => [f.timestampUtc, f.side, f.quantity, f.price, f.tag]));
      if (sig1 !== sig2 || prefixFills1.length === 0) {
        failedIds.push(p.strategyId);
      }
    }
    results.push({
      id: 'GT-PRE-10',
      name: 'No look-ahead invariance across all 8 Stage 2 presets (future-bar mutation cannot alter past fills)',
      passed: failedIds.length === 0,
      expectedSummary: '0 presets affected by future bar mutations',
      actualSummary: failedIds.length === 0 ? '8/8 invariant' : `failed: ${failedIds.join(', ')}`,
    });
  }

  return results;
}
