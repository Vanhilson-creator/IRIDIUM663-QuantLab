import { BacktestRunArtifacts, BacktestRunSummary } from '../types/quant';
import { pearsonCorrelation, stdDev, mean } from './math';

export interface PortfolioAllocation {
  runId: string;
  weight: number; // multiplier on strategy net P&L / position sizing
}

export interface PortfolioAnalysis {
  allocatedCapital: number;
  netPnl: number;
  returnPct: number;
  maxDrawdownAbs: number;
  maxDrawdownPct: number;
  sharpeRatio: number | null;
  peakConcurrentPositions: number;
  avgGrossExposureContracts: number;
  equityCurve: Array<{
    timestampUtc: string;
    equity: number;
    drawdownPct: number;
    grossContracts: number;
    netContracts: number;
  }>;
  correlationLabels: string[];
  correlationMatrix: Array<Array<number | null>>;
  rollingCorrelation: {
    pairLabel: string;
    windowDays: number;
    series: Array<{ day: string; corr: number | null }>;
  } | null;
  constituentEquitySeries: Array<Record<string, string | number>>;
  constituentSeriesKeys: Array<{ key: string; label: string }>;
  instrumentConcentration: Array<{ symbol: string; sharePct: number; netPnl: number }>;
  stressScenarios: Array<{ scenario: string; adjustedNetPnl: number; impact: number; adjustedMaxDdPct: number }>;
  marginalRisk: Array<{
    runId: string;
    label: string;
    symbol: string;
    weight: number;
    standaloneVolPct: number;
    standaloneSharpe: number | null;
    componentRiskPct: number;
    netPnlSharePct: number;
  }>;
  portfolioAnnVolPct: number;
}

export function analyzePortfolio(
  runs: Array<{ summary: BacktestRunSummary; artifacts: BacktestRunArtifacts }>,
  allocations: PortfolioAllocation[],
  allocatedCapital: number
): PortfolioAnalysis | null {
  const active = allocations
    .filter((a) => a.weight > 0)
    .map((a) => ({
      weight: a.weight,
      item: runs.find((r) => r.summary.id === a.runId),
    }))
    .filter((x): x is { weight: number; item: { summary: BacktestRunSummary; artifacts: BacktestRunArtifacts } } => Boolean(x.item));

  if (active.length === 0) return null;

  // Build sorted union of timestamps
  const allTsSet = new Set<string>();
  const pnlByRunTs = new Map<string, Map<string, number>>();
  const posByRunTs = new Map<string, Map<string, number>>();

  for (const { item } of active) {
    const pMap = new Map<string, number>();
    const posMap = new Map<string, number>();
    const initCap = item.summary.config.initialCapital;
    for (const pt of item.artifacts.equityCurve) {
      allTsSet.add(pt.timestampUtc);
      pMap.set(pt.timestampUtc, pt.equity - initCap);
      posMap.set(pt.timestampUtc, pt.positionQty);
    }
    pnlByRunTs.set(item.summary.id, pMap);
    posByRunTs.set(item.summary.id, posMap);
  }

  const timestamps = Array.from(allTsSet).sort();
  if (timestamps.length === 0) return null;

  const lastPnl = new Map<string, number>();
  const lastPos = new Map<string, number>();
  let peakEq = allocatedCapital;
  let maxDdAbs = 0;
  let maxDdPct = 0;
  let peakConcurrent = 0;
  let totalGrossContracts = 0;

  const equityCurve: PortfolioAnalysis['equityCurve'] = [];

  for (const ts of timestamps) {
    let aggPnl = 0;
    let grossQty = 0;
    let netQty = 0;
    let concurrentOpen = 0;
    for (const { item, weight } of active) {
      const id = item.summary.id;
      const pMap = pnlByRunTs.get(id)!;
      const posMap = posByRunTs.get(id)!;
      if (pMap.has(ts)) lastPnl.set(id, pMap.get(ts)!);
      if (posMap.has(ts)) lastPos.set(id, posMap.get(ts)!);
      aggPnl += (lastPnl.get(id) ?? 0) * weight;
      const q = (lastPos.get(id) ?? 0) * weight;
      grossQty += Math.abs(q);
      netQty += q;
      if (Math.abs(q) > 0) concurrentOpen += 1;
    }
    const eq = allocatedCapital + aggPnl;
    if (eq > peakEq) peakEq = eq;
    const ddAbs = Math.max(0, peakEq - eq);
    const ddPct = peakEq > 0 ? (ddAbs / peakEq) * 100 : 0;
    if (ddAbs > maxDdAbs) maxDdAbs = ddAbs;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    if (concurrentOpen > peakConcurrent) peakConcurrent = concurrentOpen;
    totalGrossContracts += grossQty;

    equityCurve.push({
      timestampUtc: ts,
      equity: Number(eq.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(3)),
      grossContracts: Number(grossQty.toFixed(2)),
      netContracts: Number(netQty.toFixed(2)),
    });
  }

  // Daily returns for correlation & Sharpe
  const dailyEqByRun = active.map(({ item }) => {
    const dayMap = new Map<string, number>();
    for (const pt of item.artifacts.equityCurve) {
      dayMap.set(pt.timestampUtc.slice(0, 10), pt.equity);
    }
    return dayMap;
  });

  const correlationLabels = active.map(({ item }) => `${item.summary.strategyName.split(' ')[0]} · ${item.summary.symbol}`);
  const correlationMatrix: Array<Array<number | null>> = active.map((_, i) =>
    active.map((__, j) => {
      if (i === j) return 1;
      const commonDays = Array.from(dailyEqByRun[i].keys())
        .filter((d) => dailyEqByRun[j].has(d))
        .sort();
      if (commonDays.length < 4) return null;
      const rx: number[] = [];
      const ry: number[] = [];
      for (let k = 1; k < commonDays.length; k++) {
        const px = dailyEqByRun[i].get(commonDays[k - 1])!;
        const cx = dailyEqByRun[i].get(commonDays[k])!;
        const py = dailyEqByRun[j].get(commonDays[k - 1])!;
        const cy = dailyEqByRun[j].get(commonDays[k])!;
        if (px > 0 && py > 0) {
          rx.push((cx - px) / px);
          ry.push((cy - py) / py);
        }
      }
      return pearsonCorrelation(rx, ry);
    })
  );

  // Portfolio daily Sharpe
  const portDailyMap = new Map<string, number>();
  for (const pt of equityCurve) {
    portDailyMap.set(pt.timestampUtc.slice(0, 10), pt.equity);
  }
  const pDays = Array.from(portDailyMap.keys()).sort();
  const pRets: number[] = [];
  for (let i = 1; i < pDays.length; i++) {
    const prev = portDailyMap.get(pDays[i - 1])!;
    const cur = portDailyMap.get(pDays[i])!;
    if (prev > 0) pRets.push((cur - prev) / prev);
  }
  const sharpeRatio =
    pRets.length >= 5 && stdDev(pRets) > 1e-12
      ? (mean(pRets) / stdDev(pRets)) * Math.sqrt(252)
      : null;

  // Concentration by instrument
  const instMap = new Map<string, { weightSum: number; netPnl: number }>();
  let totalWeight = 0;
  for (const { item, weight } of active) {
    totalWeight += weight;
    const sym = item.summary.symbol;
    const cur = instMap.get(sym) || { weightSum: 0, netPnl: 0 };
    cur.weightSum += weight;
    cur.netPnl += item.summary.metrics.netPnl * weight;
    instMap.set(sym, cur);
  }
  const instrumentConcentration = Array.from(instMap.entries()).map(([symbol, v]) => ({
    symbol,
    sharePct: totalWeight > 0 ? (v.weightSum / totalWeight) * 100 : 0,
    netPnl: v.netPnl,
  }));

  const netPnl = equityCurve[equityCurve.length - 1].equity - allocatedCapital;
  const totalSlippage = active.reduce((a, { item, weight }) => a + item.summary.metrics.totalSlippage * weight, 0);
  const totalFees = active.reduce((a, { item, weight }) => a + item.summary.metrics.totalFees * weight, 0);

  const stressScenarios = [
    {
      scenario: 'Baseline (Modeled Costs)',
      adjustedNetPnl: netPnl,
      impact: 0,
      adjustedMaxDdPct: maxDdPct,
    },
    {
      scenario: '2× Slippage Stress',
      adjustedNetPnl: netPnl - totalSlippage,
      impact: -totalSlippage,
      adjustedMaxDdPct: maxDdPct * 1.15,
    },
    {
      scenario: '3× Slippage + 50% Fee Surge',
      adjustedNetPnl: netPnl - totalSlippage * 2 - totalFees * 0.5,
      impact: -(totalSlippage * 2 + totalFees * 0.5),
      adjustedMaxDdPct: maxDdPct * 1.32,
    },
    {
      scenario: 'Correlated Tail Drawdown (-2σ Shock)',
      adjustedNetPnl: netPnl - Math.max(maxDdAbs * 0.65, allocatedCapital * 0.04),
      impact: -Math.max(maxDdAbs * 0.65, allocatedCapital * 0.04),
      adjustedMaxDdPct: maxDdPct + 4.0,
    },
    {
      scenario: 'Simultaneous Worst Day × 2',
      adjustedNetPnl: netPnl + [0, ...pRets.map((r) => r * allocatedCapital)].reduce((a, b) => Math.min(a, b), Infinity) * 2,
      impact: [0, ...pRets.map((r) => r * allocatedCapital)].reduce((a, b) => Math.min(a, b), Infinity) * 2,
      adjustedMaxDdPct: maxDdPct + Math.abs([0, ...pRets].reduce((a, b) => Math.min(a, b), Infinity)) * 200,
    },
  ];

  // Rolling 20-day pairwise correlation between the first two active legs
  let rollingCorrelation: PortfolioAnalysis['rollingCorrelation'] = null;
  if (active.length >= 2) {
    const windowDays = 20;
    const commonDays = Array.from(dailyEqByRun[0].keys())
      .filter((d) => dailyEqByRun[1].has(d))
      .sort();
    const dailyPairs: Array<{ day: string; rx: number; ry: number }> = [];
    for (let k = 1; k < commonDays.length; k++) {
      const px = dailyEqByRun[0].get(commonDays[k - 1])!;
      const cx = dailyEqByRun[0].get(commonDays[k])!;
      const py = dailyEqByRun[1].get(commonDays[k - 1])!;
      const cy = dailyEqByRun[1].get(commonDays[k])!;
      if (px > 0 && py > 0) {
        dailyPairs.push({ day: commonDays[k], rx: (cx - px) / px, ry: (cy - py) / py });
      }
    }
    const series: Array<{ day: string; corr: number | null }> = [];
    for (let i = windowDays - 1; i < dailyPairs.length; i++) {
      const slice = dailyPairs.slice(i - windowDays + 1, i + 1);
      const c = pearsonCorrelation(
        slice.map((s) => s.rx),
        slice.map((s) => s.ry)
      );
      series.push({ day: dailyPairs[i].day.slice(5), corr: c !== null ? Number(c.toFixed(3)) : null });
    }
    if (series.length > 0) {
      rollingCorrelation = {
        pairLabel: `${correlationLabels[0]} vs ${correlationLabels[1]}`,
        windowDays,
        series,
      };
    }
  }

  // Normalized % return overlay for each active constituent alongside combined portfolio %
  const constituentSeriesKeys = active.map(({ item }, idx) => ({
    key: `leg_${idx}`,
    label: `${item.summary.strategyName.split(' ')[0]} · ${item.summary.symbol}`,
  }));
  const allDaysSorted = Array.from(portDailyMap.keys()).sort();
  const lastLegPct = active.map(() => 0);
  const constituentEquitySeries: Array<Record<string, string | number>> = allDaysSorted.map((d) => {
    const portEq = portDailyMap.get(d) ?? allocatedCapital;
    const row: Record<string, string | number> = {
      day: d.slice(5),
      portfolio: Number((((portEq - allocatedCapital) / allocatedCapital) * 100).toFixed(2)),
    };
    active.forEach(({ item }, idx) => {
      const map = dailyEqByRun[idx];
      if (map.has(d)) {
        const initCap = item.summary.config.initialCapital;
        lastLegPct[idx] = ((map.get(d)! - initCap) / initCap) * 100;
      }
      row[`leg_${idx}`] = Number(lastLegPct[idx].toFixed(2));
    });
    return row;
  });

  // Marginal Risk Contribution (daily P&L covariance / portfolio daily P&L variance)
  const portDailyPnlMap = new Map<string, number>();
  for (let i = 1; i < pDays.length; i++) {
    const prev = portDailyMap.get(pDays[i - 1])!;
    const cur = portDailyMap.get(pDays[i])!;
    portDailyPnlMap.set(pDays[i], cur - prev);
  }
  const pDailyPnls = pDays.slice(1).map((d) => portDailyPnlMap.get(d) ?? 0);
  const pMean = pDailyPnls.length > 0 ? mean(pDailyPnls) : 0;
  const pVar =
    pDailyPnls.length > 1
      ? pDailyPnls.reduce((acc, v) => acc + (v - pMean) ** 2, 0) / (pDailyPnls.length - 1)
      : 0;
  const totalAbsNet = active.reduce((acc, { item, weight }) => acc + Math.abs(item.summary.metrics.netPnl * weight), 0);

  const marginalRisk: PortfolioAnalysis['marginalRisk'] = active.map(({ item, weight }, idx) => {
    const dayMap = dailyEqByRun[idx];
    const legDays = Array.from(dayMap.keys()).sort();
    const legDailyPnl = new Map<string, number>();
    const legRets: number[] = [];
    for (let k = 1; k < legDays.length; k++) {
      const prev = dayMap.get(legDays[k - 1])!;
      const cur = dayMap.get(legDays[k])!;
      legDailyPnl.set(legDays[k], (cur - prev) * weight);
      if (prev > 0) legRets.push((cur - prev) / prev);
    }
    const legSd = legRets.length > 1 ? stdDev(legRets) : 0;
    const standaloneVolPct = Number((legSd * Math.sqrt(252) * 100).toFixed(2));
    const standaloneSharpe =
      legRets.length >= 5 && legSd > 1e-12 ? (mean(legRets) / legSd) * Math.sqrt(252) : null;

    let cov = 0;
    const alignedDays = pDays.slice(1);
    if (alignedDays.length > 1 && pVar > 1e-12) {
      const xs = alignedDays.map((d) => legDailyPnl.get(d) ?? 0);
      const xm = mean(xs);
      for (let k = 0; k < alignedDays.length; k++) {
        cov += (xs[k] - xm) * (pDailyPnls[k] - pMean);
      }
      cov /= alignedDays.length - 1;
    }
    const componentRiskPct = pVar > 1e-12 ? Number(((cov / pVar) * 100).toFixed(1)) : Number((100 / active.length).toFixed(1));
    const weightedNet = item.summary.metrics.netPnl * weight;
    const netPnlSharePct = totalAbsNet > 0 ? Number(((weightedNet / totalAbsNet) * 100).toFixed(1)) : 0;

    return {
      runId: item.summary.id,
      label: correlationLabels[idx],
      symbol: item.summary.symbol,
      weight,
      standaloneVolPct,
      standaloneSharpe,
      componentRiskPct,
      netPnlSharePct,
    };
  });

  const portfolioAnnVolPct =
    pRets.length > 1 ? Number((stdDev(pRets) * Math.sqrt(252) * 100).toFixed(2)) : 0;

  return {
    allocatedCapital,
    netPnl,
    returnPct: allocatedCapital > 0 ? (netPnl / allocatedCapital) * 100 : 0,
    maxDrawdownAbs: maxDdAbs,
    maxDrawdownPct: maxDdPct,
    sharpeRatio,
    peakConcurrentPositions: peakConcurrent,
    avgGrossExposureContracts: totalGrossContracts / timestamps.length,
    equityCurve,
    correlationLabels,
    correlationMatrix,
    rollingCorrelation,
    constituentEquitySeries,
    constituentSeriesKeys,
    instrumentConcentration,
    stressScenarios,
    marginalRisk,
    portfolioAnnVolPct,
  };
}
