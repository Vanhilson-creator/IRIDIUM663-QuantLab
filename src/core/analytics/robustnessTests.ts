/**
 * Pure Cost Stress Matrix, Concentration Tests, and Parameter Robustness scoring.
 */
import type { Trade } from '../../types/quant';

export interface CostStressCell {
  feeMultiplier: number;
  extraSlippageTicks: number;
  spreadMultiplier: number;
  netPnl: number;
  expectancyUsd: number;
  profitFactor: number | null;
  extraCostTotal: number;
}

export interface CostStressCurvePoint {
  label: string;
  extraCostPerTrade: number;
  expectancyUsd: number;
  netPnl: number;
}

export interface CostStressResult {
  cells: CostStressCell[];
  curve: CostStressCurvePoint[];
  breakEvenExtraSlippageTicks: number | null;
  baseExpectancyUsd: number | null;
  isCfd: boolean;
}

/**
 * Re-prices trades across fee multipliers {1, 1.5, 2, 3}, extra slippage {0, 1, 2, 3} ticks,
 * and (for CFD runs) spread multipliers {1, 1.5, 2, 3}.
 *
 * Formula per trade:
 *   adjPnl = netPnl - (feeMult - 1) * baseFees - extraTicks * 2 * tickValue * qty - (spreadMult - 1) * baseSpreadCost
 * Break-even extra slippage ticks:
 *   extraTicks* = sum(netPnl) / (2 * tickValue * sum(qty))
 */
export function computeCostStressGrid(input: {
  trades: Array<Pick<Trade, 'netPnl' | 'commission' | 'exchangeFee' | 'slippageCost' | 'quantity'>>;
  tickValue: number;
  isCfd?: boolean;
  feeMultipliers?: number[];
  extraSlippageTicks?: number[];
  spreadMultipliers?: number[];
  baseSpreadCostPerTrade?: number;
}): CostStressResult {
  const {
    trades,
    tickValue,
    isCfd = false,
    feeMultipliers = [1, 1.5, 2, 3],
    extraSlippageTicks = [0, 1, 2, 3],
    spreadMultipliers = isCfd ? [1, 1.5, 2, 3] : [1],
    baseSpreadCostPerTrade = 0,
  } = input;

  if (trades.length === 0) {
    return {
      cells: [],
      curve: [],
      breakEvenExtraSlippageTicks: null,
      baseExpectancyUsd: null,
      isCfd,
    };
  }

  const baseNet = trades.reduce((a, t) => a + t.netPnl, 0);
  const totalQtySides = trades.reduce((a, t) => a + Math.max(0, t.quantity) * 2, 0);
  const breakEvenExtraSlippageTicks =
    tickValue > 0 && totalQtySides > 0 ? baseNet / (totalQtySides * tickValue) : null;

  const cells: CostStressCell[] = [];
  for (const spreadMult of spreadMultipliers) {
    for (const feeMult of feeMultipliers) {
      for (const extraTicks of extraSlippageTicks) {
        let net = 0;
        let gw = 0;
        let gl = 0;
        let extraCostTotal = 0;
        for (const t of trades) {
          const baseFees = t.commission + t.exchangeFee;
          const extraFee = (feeMult - 1) * baseFees;
          const extraSlip = extraTicks * 2 * tickValue * t.quantity;
          const extraSpread = isCfd ? (spreadMult - 1) * baseSpreadCostPerTrade : 0;
          const extra = extraFee + extraSlip + extraSpread;
          const adj = t.netPnl - extra;
          extraCostTotal += extra;
          net += adj;
          if (adj > 0) gw += adj;
          else if (adj < 0) gl += -adj;
        }
        cells.push({
          feeMultiplier: feeMult,
          extraSlippageTicks: extraTicks,
          spreadMultiplier: spreadMult,
          netPnl: net,
          expectancyUsd: net / trades.length,
          profitFactor: gl > 0 ? gw / gl : null,
          extraCostTotal,
        });
      }
    }
  }

  // Curve at baseline feeMult=1, spreadMult=1 across extra slippage ticks
  const curve: CostStressCurvePoint[] = cells
    .filter((c) => c.feeMultiplier === feeMultipliers[0] && c.spreadMultiplier === spreadMultipliers[0])
    .sort((a, b) => a.extraSlippageTicks - b.extraSlippageTicks)
    .map((c) => ({
      label: c.extraSlippageTicks === 0 ? 'Base' : `+${c.extraSlippageTicks}t`,
      extraCostPerTrade: c.extraCostTotal / trades.length,
      expectancyUsd: c.expectancyUsd,
      netPnl: c.netPnl,
    }));

  return {
    cells,
    curve,
    breakEvenExtraSlippageTicks,
    baseExpectancyUsd: baseNet / trades.length,
    isCfd,
  };
}

export interface ConcentrationRow {
  label: string;
  removedCount: number;
  remainingCount: number;
  remainingNetPnl: number;
  expectancyUsd: number | null;
  retentionPct: number | null;
}

/**
 * Concentration tests: evaluates expectancy after removing the best 1, 3, and 5 trades,
 * the best 5% of trades (ceil(0.05 * N)), and the best calendar month.
 */
export function computeConcentrationTests(
  trades: Array<Pick<Trade, 'netPnl' | 'exitTimeUtc'>>
): ConcentrationRow[] {
  const n = trades.length;
  if (n === 0) return [];

  const totalNet = trades.reduce((a, t) => a + t.netPnl, 0);
  const baseExp = totalNet / n;
  const desc = [...trades].sort((a, b) => b.netPnl - a.netPnl);

  const makeRow = (label: string, removeCount: number, removedPnl: number): ConcentrationRow => {
    const rem = n - removeCount;
    const remNet = totalNet - removedPnl;
    const exp = rem > 0 ? remNet / rem : null;
    const retention =
      exp !== null && Math.abs(baseExp) > 1e-9 && baseExp > 0 ? (exp / baseExp) * 100 : null;
    return {
      label,
      removedCount: removeCount,
      remainingCount: rem,
      remainingNetPnl: remNet,
      expectancyUsd: exp,
      retentionPct: retention,
    };
  };

  const sumTop = (k: number) => desc.slice(0, Math.min(k, n)).reduce((a, t) => a + t.netPnl, 0);
  const top5PctK = Math.max(1, Math.ceil(n * 0.05));

  // Best calendar month (UTC YYYY-MM)
  const byMonth = new Map<string, { pnl: number; count: number }>();
  for (const t of trades) {
    const mk = t.exitTimeUtc.slice(0, 7);
    const cur = byMonth.get(mk) || { pnl: 0, count: 0 };
    cur.pnl += t.netPnl;
    cur.count += 1;
    byMonth.set(mk, cur);
  }
  let bestMonth = { key: '', pnl: -Infinity, count: 0 };
  for (const [k, v] of byMonth.entries()) {
    if (v.pnl > bestMonth.pnl) bestMonth = { key: k, pnl: v.pnl, count: v.count };
  }

  const rows: ConcentrationRow[] = [
    makeRow('Baseline (All Trades)', 0, 0),
    makeRow('Excl. Best 1 Trade', Math.min(1, n), sumTop(1)),
    makeRow('Excl. Best 3 Trades', Math.min(3, n), sumTop(3)),
    makeRow('Excl. Best 5 Trades', Math.min(5, n), sumTop(5)),
    makeRow(`Excl. Best 5% (${top5PctK} trade${top5PctK === 1 ? '' : 's'})`, Math.min(top5PctK, n), sumTop(top5PctK)),
  ];

  if (bestMonth.key) {
    rows.push(
      makeRow(`Excl. Best Month (${bestMonth.key})`, bestMonth.count, bestMonth.pnl)
    );
  }
  return rows;
}

export interface ParamGridCell {
  x: number;
  y: number;
  value: number | null;
  tradeCount: number;
}

export interface ParameterRobustnessResult {
  chosenX: number;
  chosenY: number;
  chosenValue: number | null;
  neighborCount: number;
  neighborMean: number | null;
  neighborMin: number | null;
  neighborMax: number | null;
  /** Ratio of mean 1-step neighbor performance to chosen performance (capped sensibly in UI). */
  stabilityScore: number | null;
  /** Relative drop from chosen value to mean 1-step neighbor: (chosen - neighborMean) / |chosen|. */
  dropPct: number | null;
  classification: 'PLATEAU' | 'MIXED' | 'SPIKE' | 'INSUFFICIENT';
}

/**
 * Neighbourhood stability score one grid step away from chosen (x, y) parameters.
 *   - PLATEAU: stabilityScore >= 0.70 AND no neighbor flips sharply negative when chosen > 0.
 *   - SPIKE:   stabilityScore < 0.40 OR neighbor mean <= 0 when chosen > 0.
 *   - MIXED:   otherwise.
 */
export function computeParameterRobustness(input: {
  xValues: number[];
  yValues: number[];
  cells: ParamGridCell[];
  chosenX: number;
  chosenY: number;
}): ParameterRobustnessResult {
  const xs = [...new Set(input.xValues)].sort((a, b) => a - b);
  const ys = [...new Set(input.yValues)].sort((a, b) => a - b);
  const xi = xs.indexOf(input.chosenX);
  const yi = ys.indexOf(input.chosenY);

  const lookup = new Map<string, number | null>();
  for (const c of input.cells) {
    lookup.set(`${c.x}|${c.y}`, c.value);
  }

  const chosenValue = lookup.get(`${input.chosenX}|${input.chosenY}`) ?? null;
  if (xi < 0 || yi < 0 || chosenValue === null || !Number.isFinite(chosenValue)) {
    return {
      chosenX: input.chosenX,
      chosenY: input.chosenY,
      chosenValue,
      neighborCount: 0,
      neighborMean: null,
      neighborMin: null,
      neighborMax: null,
      stabilityScore: null,
      dropPct: null,
      classification: 'INSUFFICIENT',
    };
  }

  const neighbors: number[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      const nx = xs[xi + dx];
      const ny = ys[yi + dy];
      if (nx === undefined || ny === undefined) continue;
      const v = lookup.get(`${nx}|${ny}`);
      if (v !== null && v !== undefined && Number.isFinite(v)) {
        neighbors.push(v);
      }
    }
  }

  if (neighbors.length < 2) {
    return {
      chosenX: input.chosenX,
      chosenY: input.chosenY,
      chosenValue,
      neighborCount: neighbors.length,
      neighborMean: neighbors.length === 1 ? neighbors[0] : null,
      neighborMin: neighbors.length === 1 ? neighbors[0] : null,
      neighborMax: neighbors.length === 1 ? neighbors[0] : null,
      stabilityScore: null,
      dropPct: null,
      classification: 'INSUFFICIENT',
    };
  }

  const nMean = neighbors.reduce((a, b) => a + b, 0) / neighbors.length;
  const nMin = Math.min(...neighbors);
  const nMax = Math.max(...neighbors);
  const stabilityScore = chosenValue > 0 ? nMean / chosenValue : null;
  const dropPct = Math.abs(chosenValue) > 1e-9 ? ((chosenValue - nMean) / Math.abs(chosenValue)) * 100 : null;

  let classification: ParameterRobustnessResult['classification'] = 'MIXED';
  if (chosenValue <= 0) {
    classification = 'SPIKE';
  } else if (stabilityScore !== null && stabilityScore >= 0.7 && nMin > 0) {
    classification = 'PLATEAU';
  } else if (stabilityScore !== null && (stabilityScore < 0.4 || nMean <= 0)) {
    classification = 'SPIKE';
  }

  return {
    chosenX: input.chosenX,
    chosenY: input.chosenY,
    chosenValue,
    neighborCount: neighbors.length,
    neighborMean: nMean,
    neighborMin: nMin,
    neighborMax: nMax,
    stabilityScore,
    dropPct,
    classification,
  };
}
