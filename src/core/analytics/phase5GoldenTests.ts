/**
 * Phase 5 Golden Tests for Statistical Confidence & Robustness.
 * Hand-calculated and user-specified exact values. NEVER alter expected values to make a test pass.
 */
import type { GoldenTestResult } from '../../types/quant';
import { standardNormalCdf, standardNormalInv } from './normal';
import {
  collectDistinctStrategyVariants,
  computeDsr,
  computePsr,
} from './sharpeConfidence';
import { computeBootstrapCIs, computeMonteCarloSimulation } from './resampling';
import {
  computeConcentrationTests,
  computeCostStressGrid,
  computeParameterRobustness,
} from './robustnessTests';
import {
  classifyPriorOnlyVolTerciles,
  computeFullRegimeBreakdown,
  computeWalkForwardSummary,
} from './regimeAndWalkForward';
import {
  computeHoldoutSplit,
  createDefaultHoldoutLock,
  filterBarsExcludingHoldout,
  getHoldoutContaminationWarning,
  unsealHoldoutLock,
} from './holdoutLock';

function near(a: number | null | undefined, b: number, tol = 1e-6): boolean {
  return typeof a === 'number' && Number.isFinite(a) && Math.abs(a - b) <= tol;
}

function makeResult(
  id: string,
  name: string,
  expectedSummary: string,
  actualSummary: string,
  passed: boolean,
  description = ''
): GoldenTestResult {
  return {
    id,
    name,
    blueprintRef: 'TASK5-P5',
    description,
    expectedSummary,
    actualSummary,
    expectedNetPnl: 0,
    actualNetPnl: 0,
    diffCents: 0,
    passed,
    details: [description || (passed ? 'exact match' : `${expectedSummary} != ${actualSummary}`)],
  };
}

export function runPhase5GoldenTests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // GT-AN-11: Standard normal CDF symmetry & Acklam inverse round-trip
  {
    const zs = [-3.5, -1.96, -0.5, 0, 0.5, 1.96, 3.5];
    const symOk = zs.every((z) => near(standardNormalCdf(-z), 1 - standardNormalCdf(z), 1e-12));
    const ps = [0.001, 0.01, 0.025, 0.1, 0.5, 0.9, 0.975, 0.99, 0.999];
    const invOk = ps.every((p) => near(standardNormalCdf(standardNormalInv(p)), p, 1e-6));
    const cdf0 = standardNormalCdf(0);
    const cdf196 = standardNormalCdf(1.959964);
    const passed = symOk && invOk && near(cdf0, 0.5, 1e-7) && near(cdf196, 0.975, 1e-6);
    results.push(
      makeResult(
        'GT-AN-11',
        'Normal CDF symmetry Φ(z)=1-Φ(-z) & Acklam inverse round-trip',
        'sym=true inv=true Φ(0)=0.5 Φ(1.959964)=0.975',
        `sym=${symOk} inv=${invOk} Φ(0)=${cdf0.toFixed(7)} Φ(1.96)=${cdf196.toFixed(6)}`,
        passed
      )
    );
  }

  // GT-AN-12: PSR exact user test
  // SR = 0.1, SR* = 0, T = 101, skew = 0, kurt = 3 -> z = 1.0 / sqrt(1.005) = 0.9975, PSR ≈ 0.8407 (tol 0.001)
  {
    const r = computePsr({ sr: 0.1, srStar: 0, t: 101, skew: 0, kurt: 3 });
    const expectedZ = 1.0 / Math.sqrt(1.005);
    const expectedPsr = 0.8407;
    const passed =
      r.status === 'ok' &&
      near(r.zScore, expectedZ, 1e-4) &&
      near(r.psr, expectedPsr, 0.001);
    results.push(
      makeResult(
        'GT-AN-12',
        'Probabilistic Sharpe Ratio (PSR) golden test',
        `z=${expectedZ.toFixed(4)} PSR≈${expectedPsr} (±0.001)`,
        r.status === 'ok'
          ? `z=${r.zScore.toFixed(4)} PSR=${r.psr.toFixed(4)}`
          : `not_applicable: ${r.reason}`,
        passed
      )
    );
  }

  // GT-AN-13: DSR exact user test (250 periods/yr, tol 1e-5) + all "not applicable" guardrails
  {
    const sr = 2.5 / Math.sqrt(250);
    const v = 0.5 / 250;
    const d100 = computeDsr({
      sr,
      t: 1250,
      skew: -3,
      kurt: 10,
      variantSharpes: [],
      explicitTrialsN: 100,
      explicitVarianceV: v,
    });
    const d46 = computeDsr({
      sr,
      t: 1250,
      skew: -3,
      kurt: 10,
      variantSharpes: [],
      explicitTrialsN: 46,
      explicitVarianceV: v,
    });
    const gN1 = computeDsr({ sr, t: 1250, skew: 0, kurt: 3, variantSharpes: [0.1] });
    const gT1 = computeDsr({ sr, t: 1, skew: 0, kurt: 3, variantSharpes: [0.1, 0.2] });
    const gStd0 = computeDsr({
      sr,
      t: 100,
      skew: 0,
      kurt: 3,
      variantSharpes: [0.1, 0.2],
      returnStd: 0,
    });
    const gNonFin = computeDsr({
      sr,
      t: 100,
      skew: 0,
      kurt: 3,
      variantSharpes: [0.1, NaN, 0.2],
    });
    const gNegRad = computeDsr({
      sr: 1,
      t: 100,
      skew: 5,
      kurt: 1,
      variantSharpes: [0.1, 0.2],
    });

    const ok100 =
      d100.status === 'ok' &&
      near(d100.sr0, 0.113172, 1e-5) &&
      near(d100.dsr, 0.900397, 1e-5);
    const ok46 = d46.status === 'ok' && near(d46.dsr, 0.950502, 1e-5);
    const guardsOk =
      gN1.status === 'not_applicable' &&
      gT1.status === 'not_applicable' &&
      gStd0.status === 'not_applicable' &&
      gNonFin.status === 'not_applicable' &&
      gNegRad.status === 'not_applicable';

    results.push(
      makeResult(
        'GT-AN-13',
        'Deflated Sharpe Ratio (DSR, 250/yr, N=100 & N=46) + N/A guardrails',
        'N=100: SR0=0.113172 DSR=0.900397; N=46: DSR=0.950502 (±1e-5); all guards N/A',
        d100.status === 'ok' && d46.status === 'ok'
          ? `N=100: SR0=${d100.sr0.toFixed(6)} DSR=${d100.dsr.toFixed(6)}; N=46: DSR=${d46.dsr.toFixed(6)}; guards=${guardsOk}`
          : `FAILED status`,
        ok100 && ok46 && guardsOk
      )
    );
  }

  // GT-AN-14: Distinct strategy variant deduplication (exact reruns count once; selected+rejected included)
  {
    const baseRun = {
      strategyId: 'S1',
      strategyVersionId: 'V1',
      symbol: 'MES',
      timeframe: '5m' as const,
      status: 'completed' as const,
      config: { startDateUtc: '2025-01-01T00:00:00Z', endDateUtc: '2025-03-01T00:00:00Z', params: { a: 1, b: 2 } },
      metrics: { sharpeRatio: 1.5 },
    };
    const runs = [
      { ...baseRun, id: 'R1', label: 'Run 1' },
      { ...baseRun, id: 'R2', label: 'Exact Rerun' }, // duplicate
      { ...baseRun, id: 'R3', label: 'Variant B', config: { ...baseRun.config, params: { a: 2, b: 2 } }, metrics: { sharpeRatio: -0.5 } },
    ] as any;
    const exps = [
      {
        id: 'E1',
        name: 'Exp 1',
        strategyId: 'S1',
        strategyVersionId: 'V1',
        datasetId: 'D1',
        variants: [
          { id: 'v1', splitLabel: 'IS', params: { a: 3 }, sharpeRatio: 2.0 },
          { id: 'v2', splitLabel: 'IS', params: { a: 3 }, sharpeRatio: 2.0 }, // duplicate rerun
          { id: 'v3', splitLabel: 'IS', params: { a: 4 }, sharpeRatio: null }, // non-finite kept!
        ],
      },
    ] as any;
    const res = collectDistinctStrategyVariants({
      strategyId: 'S1',
      runs,
      experiments: exps,
      periodsPerYear: 250,
    });
    const hasNaN = res.variants.some((v) => !Number.isFinite(v.perPeriodSharpe));
    const dsrRefused = computeDsr({
      sr: 1.5 / Math.sqrt(250),
      t: 250,
      skew: 0,
      kurt: 3,
      variantSharpes: res.variants.map((v) => v.perPeriodSharpe),
    });
    const passed = res.variants.length === 4 && hasNaN && dsrRefused.status === 'not_applicable';
    results.push(
      makeResult(
        'GT-AN-14',
        'Variant deduplication counts exact reruns once & keeps non-finite Sharpes',
        'distinct=4 hasNaN=true dsr=not_applicable',
        `distinct=${res.variants.length} hasNaN=${hasNaN} dsr=${dsrRefused.status}`,
        passed
      )
    );
  }

  // GT-AN-15: Bootstrap CIs reproducibility with fixed seed
  {
    const pnls = [100, -50, 200, -30, 80, -40, 150, -20, 60, 110];
    const r1 = computeBootstrapCIs({ pnls, iterations: 500, seed: 42 });
    const r2 = computeBootstrapCIs({ pnls, iterations: 500, seed: 42 });
    const obsExp = 560 / 10; // 56
    const passed =
      near(r1.expectancyUsd.observed, obsExp, 1e-9) &&
      near(r1.expectancyUsd.low95, r2.expectancyUsd.low95 ?? NaN, 1e-12) &&
      near(r1.expectancyUsd.high95, r2.expectancyUsd.high95 ?? NaN, 1e-12) &&
      near(r1.winRatePct.observed, 60, 1e-9) &&
      near(r1.profitFactor.observed, 700 / 140, 1e-9);
    results.push(
      makeResult(
        'GT-AN-15',
        'Bootstrap 95% CIs deterministic fixed seed & observed anchors',
        'exp=56 WR=60% PF=5.00 exact seed match',
        `exp=${r1.expectancyUsd.observed?.toFixed(2)} WR=${r1.winRatePct.observed?.toFixed(1)}% PF=${r1.profitFactor.observed?.toFixed(2)} CI=[${r1.expectancyUsd.low95?.toFixed(2)}, ${r1.expectancyUsd.high95?.toFixed(2)}]`,
        passed
      )
    );
  }

  // GT-AN-16: Monte Carlo shuffle (final equity invariant) vs bootstrap (varies) + fixed seed
  {
    const pnls = [200, -150, 100, -80, 120, -60, 90, -110];
    const sum = pnls.reduce((a, b) => a + b, 0); // 110
    const sh1 = computeMonteCarloSimulation({
      pnls,
      initialCapital: 10000,
      mode: 'shuffle',
      iterations: 300,
      seed: 99,
      drawdownLimitPct: 3,
      accountLossLimitPct: 5,
    });
    const sh2 = computeMonteCarloSimulation({
      pnls,
      initialCapital: 10000,
      mode: 'shuffle',
      iterations: 300,
      seed: 99,
      drawdownLimitPct: 3,
      accountLossLimitPct: 5,
    });
    const bs = computeMonteCarloSimulation({
      pnls,
      initialCapital: 10000,
      mode: 'bootstrap',
      iterations: 300,
      seed: 99,
      drawdownLimitPct: 3,
      accountLossLimitPct: 5,
    });
    const passed =
      near(sh1.finalEquityP5, 10000 + sum, 1e-9) &&
      near(sh1.finalEquityP95, 10000 + sum, 1e-9) &&
      near(sh1.maxDdPctP95, sh2.maxDdPctP95 ?? NaN, 1e-12) &&
      bs.finalEquityP5 !== bs.finalEquityP95;
    results.push(
      makeResult(
        'GT-AN-16',
        'Monte Carlo shuffle invariant final equity & bootstrap dispersion',
        `shuffle P5=P95=${10000 + sum}; bootstrap P5≠P95; reproducible`,
        `shuffle=[${sh1.finalEquityP5}, ${sh1.finalEquityP95}] bs=[${bs.finalEquityP5?.toFixed(0)}, ${bs.finalEquityP95?.toFixed(0)}]`,
        passed
      )
    );
  }

  // GT-AN-17: Cost stress matrix & break-even extra slippage ticks
  {
    const trades = [
      { netPnl: 100, commission: 4, exchangeFee: 2, slippageCost: 0, quantity: 1 },
      { netPnl: -20, commission: 4, exchangeFee: 2, slippageCost: 0, quantity: 1 },
    ];
    // Total net = 80, total qty*2 = 4, tickValue = 5 -> breakEven = 80 / (4 * 5) = 4.0 ticks
    const res = computeCostStressGrid({ trades, tickValue: 5, isCfd: true, baseSpreadCostPerTrade: 2 });
    const cell2x = res.cells.find((c) => c.feeMultiplier === 2 && c.extraSlippageTicks === 1 && c.spreadMultiplier === 1);
    // extra per trade: (2-1)*6 + 1*2*5*1 = 16 -> net = 80 - 32 = 48 -> exp = 24
    const cellSpread2 = res.cells.find((c) => c.feeMultiplier === 1 && c.extraSlippageTicks === 0 && c.spreadMultiplier === 2);
    // extra per trade: 2 -> net = 80 - 4 = 76
    const passed =
      near(res.breakEvenExtraSlippageTicks, 4.0, 1e-9) &&
      near(cell2x?.netPnl, 48, 1e-9) &&
      near(cellSpread2?.netPnl, 76, 1e-9);
    results.push(
      makeResult(
        'GT-AN-17',
        'Cost stress matrix (fees, slippage, CFD spread) & break-even ticks',
        'BE=4.0t fee2x+1t net=48 spread2x net=76',
        `BE=${res.breakEvenExtraSlippageTicks?.toFixed(2)}t fee2x+1t=${cell2x?.netPnl} spread2x=${cellSpread2?.netPnl}`,
        passed
      )
    );
  }

  // GT-AN-18: Concentration tests (remove best 1, 3, 5, 5%, best month)
  {
    const trades = [
      { netPnl: 500, exitTimeUtc: '2025-01-10T10:00:00Z' },
      { netPnl: 100, exitTimeUtc: '2025-01-12T10:00:00Z' },
      { netPnl: -50, exitTimeUtc: '2025-02-05T10:00:00Z' },
      { netPnl: 20, exitTimeUtc: '2025-02-10T10:00:00Z' },
    ];
    // Total = 570, mean = 142.5. Excl best 1 (500): rem=3, net=70, exp=23.3333
    // Excl best month (2025-01 = 600, 2 trades): rem=2, net=-30, exp=-15
    const rows = computeConcentrationTests(trades);
    const excl1 = rows.find((r) => r.label === 'Excl. Best 1 Trade');
    const exclM = rows.find((r) => r.label.startsWith('Excl. Best Month'));
    const passed = near(excl1?.expectancyUsd, 70 / 3, 1e-6) && near(exclM?.expectancyUsd, -15, 1e-6);
    results.push(
      makeResult(
        'GT-AN-18',
        'Concentration tests (excl. best 1/3/5, 5%, best month)',
        'excl1=23.3333 exclMonth=-15.00',
        `excl1=${excl1?.expectancyUsd?.toFixed(4)} exclMonth=${exclM?.expectancyUsd?.toFixed(2)}`,
        passed
      )
    );
  }

  // GT-AN-19: Prior-only volatility terciles (zero look-ahead verification) & low-sample badge
  {
    const makeBars = (shockFuture: boolean) => {
      const bars = [];
      let price = 100;
      for (let i = 0; i < 80; i++) {
        const ret = i >= 60 && shockFuture ? (i % 2 === 0 ? 0.25 : -0.25) : (i % 2 === 0 ? 0.01 : -0.009) * (1 + (i % 5) * 0.2);
        price = price * (1 + ret);
        bars.push({ timeSec: 1700000000 + i * 300, close: price });
      }
      return bars;
    };
    const trades = [
      { entryTimeUtc: new Date((1700000000 + 45 * 300) * 1000).toISOString(), netPnl: 50, side: 'long' as const },
      { entryTimeUtc: new Date((1700000000 + 50 * 300) * 1000).toISOString(), netPnl: -20, side: 'short' as const },
    ];
    const a1 = classifyPriorOnlyVolTerciles(trades, makeBars(false), 15).assignments;
    const a2 = classifyPriorOnlyVolTerciles(trades, makeBars(true), 15).assignments;
    const reg = computeFullRegimeBreakdown({ trades, bars: makeBars(false), volLookbackBars: 15 });
    const zeroLookAhead =
      a1.length === 2 &&
      a2.length === 2 &&
      a1[0].tercile === a2[0].tercile &&
      near(a1[0].vol, a2[0].vol, 1e-12) &&
      a1[1].tercile === a2[1].tercile &&
      near(a1[1].vol, a2[1].vol, 1e-12);
    const lowFlagOk = reg.byDirection.buckets.every((b) => b.lowSample === true);
    results.push(
      makeResult(
        'GT-AN-19',
        'Prior-only volatility terciles (zero look-ahead) & low-sample flags',
        'identical classification when future bars shocked; lowSample=true for n<20',
        `zeroLookAhead=${zeroLookAhead} lowSampleFlag=${lowFlagOk}`,
        zeroLookAhead && lowFlagOk
      )
    );
  }

  // GT-AN-20: Walk-forward summary & parameter robustness plateau vs spike
  {
    const wf = computeWalkForwardSummary([
      {
        windowIndex: 0,
        isStartUtc: '2025-01-01',
        isEndUtc: '2025-02-01',
        oosStartUtc: '2025-02-01',
        oosEndUtc: '2025-03-01',
        bestParams: {},
        isNetPnl: 1000,
        isSharpe: 1.5,
        oosNetPnl: 500,
        oosSharpe: 1.0,
        oosTradeCount: 20,
        efficiencyRatio: 0.5,
      },
      {
        windowIndex: 1,
        isStartUtc: '2025-02-01',
        isEndUtc: '2025-03-01',
        oosStartUtc: '2025-03-01',
        oosEndUtc: '2025-04-01',
        bestParams: {},
        isNetPnl: 1000,
        isSharpe: 1.2,
        oosNetPnl: -100,
        oosSharpe: -0.2,
        oosTradeCount: 15,
        efficiencyRatio: -0.1,
      },
    ]);
    // totalIS=2000, totalOOS=400 -> WFE=0.20, pctProfitable=50%
    const plateau = computeParameterRobustness({
      xValues: [1, 2, 3],
      yValues: [1, 2, 3],
      chosenX: 2,
      chosenY: 2,
      cells: [
        { x: 1, y: 1, value: 80, tradeCount: 20 },
        { x: 2, y: 1, value: 90, tradeCount: 20 },
        { x: 3, y: 1, value: 85, tradeCount: 20 },
        { x: 1, y: 2, value: 88, tradeCount: 20 },
        { x: 2, y: 2, value: 100, tradeCount: 20 },
        { x: 3, y: 2, value: 92, tradeCount: 20 },
        { x: 1, y: 3, value: 82, tradeCount: 20 },
        { x: 2, y: 3, value: 86, tradeCount: 20 },
        { x: 3, y: 3, value: 84, tradeCount: 20 },
      ],
    });
    const spike = computeParameterRobustness({
      xValues: [1, 2, 3],
      yValues: [1, 2, 3],
      chosenX: 2,
      chosenY: 2,
      cells: [
        { x: 1, y: 1, value: -20, tradeCount: 20 },
        { x: 2, y: 1, value: 5, tradeCount: 20 },
        { x: 3, y: 1, value: -10, tradeCount: 20 },
        { x: 1, y: 2, value: 0, tradeCount: 20 },
        { x: 2, y: 2, value: 100, tradeCount: 20 },
        { x: 3, y: 2, value: 10, tradeCount: 20 },
        { x: 1, y: 3, value: -15, tradeCount: 20 },
        { x: 2, y: 3, value: 5, tradeCount: 20 },
        { x: 3, y: 3, value: -5, tradeCount: 20 },
      ],
    });
    const passed =
      near(wf.walkForwardEfficiency, 0.2, 1e-9) &&
      near(wf.pctOosProfitable, 50, 1e-9) &&
      plateau.classification === 'PLATEAU' &&
      spike.classification === 'SPIKE';
    results.push(
      makeResult(
        'GT-AN-20',
        'Walk-forward efficiency & parameter robustness plateau/spike detection',
        'WFE=0.20 OOS%=50% plateau=PLATEAU spike=SPIKE',
        `WFE=${wf.walkForwardEfficiency?.toFixed(2)} OOS%=${wf.pctOosProfitable?.toFixed(0)}% plateau=${plateau.classification} spike=${spike.classification}`,
        passed
      )
    );
  }

  // GT-AN-21: Holdout Lock split, filtering & contamination warning
  {
    const bars = Array.from({ length: 100 }, (_, i) => i);
    const lock = createDefaultHoldoutLock('DS-TEST', 20, '2026-01-01T00:00:00Z');
    const split = computeHoldoutSplit(100, 20);
    const visible = filterBarsExcludingHoldout(bars, lock);
    const unsealed = unsealHoldoutLock(lock, {
      strategyVersion: 'v1.2',
      params: { orbMin: 15 },
      nowIso: '2026-02-14T12:00:00Z',
    });
    const warn = getHoldoutContaminationWarning(unsealed);
    const afterVisible = filterBarsExcludingHoldout(bars, unsealed);
    const passed =
      split.isBarCount === 80 &&
      split.holdoutBarCount === 20 &&
      visible.length === 80 &&
      afterVisible.length === 100 &&
      warn === 'Holdout was viewed on 2026-02-14; further tuning contaminates it.';
    results.push(
      makeResult(
        'GT-AN-21',
        'Holdout Lock sealing (80/20), unseal audit & contamination warning',
        'sealed=80 unsealed=100 warning exact date',
        `sealed=${visible.length} unsealed=${afterVisible.length} warn="${warn}"`,
        passed
      )
    );
  }

  return results;
}
