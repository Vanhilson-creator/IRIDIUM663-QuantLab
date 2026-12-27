import { Trade } from '../types/quant';

export interface SizingSweepRow {
  label: string;
  paramValue: number;
  netPnl: number;
  returnPct: number;
  finalEquity: number;
  maxDdAbs: number;
  maxDdPct: number;
  calmar: number | null;
  withinLimit: boolean;
  optimal: boolean;
}

export interface SizingSweepResult {
  avgRiskDollars: number;
  maxAllowedDdPct: number;
  fixedContracts: SizingSweepRow[];
  riskPctRows: SizingSweepRow[];
  fixedUsdRows: SizingSweepRow[];
}

function estimateTradeRiskDollars(trade: Trade, fallbackRisk: number): number {
  if (trade.rMultiple !== null && Number.isFinite(trade.rMultiple) && Math.abs(trade.rMultiple) > 0.05) {
    const implied = Math.abs(trade.netPnl / trade.rMultiple);
    if (Number.isFinite(implied) && implied > 1) return implied;
  }
  if (trade.maeCurrency > 10 && trade.netPnl < 0) return Math.abs(trade.netPnl);
  return Math.max(25, fallbackRisk);
}

function simulateCurve(pnls: number[], initialCapital: number): {
  netPnl: number;
  returnPct: number;
  finalEquity: number;
  maxDdAbs: number;
  maxDdPct: number;
  calmar: number | null;
} {
  let eq = initialCapital;
  let peak = initialCapital;
  let maxDdAbs = 0;
  let maxDdPct = 0;
  for (const p of pnls) {
    eq += p;
    if (eq < 0) eq = 0;
    if (eq > peak) peak = eq;
    const ddAbs = Math.max(0, peak - eq);
    const ddPct = peak > 0 ? (ddAbs / peak) * 100 : 0;
    if (ddAbs > maxDdAbs) maxDdAbs = ddAbs;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
  }
  const netPnl = eq - initialCapital;
  const returnPct = initialCapital > 0 ? (netPnl / initialCapital) * 100 : 0;
  const calmar = maxDdPct > 0.05 ? Number((returnPct / maxDdPct).toFixed(2)) : null;
  return {
    netPnl: Number(netPnl.toFixed(2)),
    returnPct: Number(returnPct.toFixed(2)),
    finalEquity: Number(eq.toFixed(2)),
    maxDdAbs: Number(maxDdAbs.toFixed(2)),
    maxDdPct: Number(maxDdPct.toFixed(2)),
    calmar,
  };
}

function markOptimal(rows: SizingSweepRow[]): SizingSweepRow[] {
  const safe = rows.filter((r) => r.withinLimit && r.netPnl > 0);
  if (safe.length === 0) return rows;
  const best = safe.reduce((a, b) => (b.netPnl > a.netPnl ? b : a));
  return rows.map((r) => (r.label === best.label ? { ...r, optimal: true } : r));
}

export function runPositionSizingSweep(
  trades: Trade[],
  initialCapital: number,
  maxAllowedDdPct = 6.0
): SizingSweepResult {
  const cap = Math.max(1000, initialCapital);
  const ddCap = Math.max(0.5, maxAllowedDdPct);
  const losses = trades.filter((t) => t.netPnl < 0);
  const avgLoss =
    losses.length > 0
      ? losses.reduce((acc, t) => acc + Math.abs(t.netPnl), 0) / losses.length
      : cap * 0.005;
  const avgRiskDollars = Math.max(25, Number(avgLoss.toFixed(2)));

  // Normalize per-trade R multiples (so scaling to any risk $ or % is mathematically exact)
  const rSeries = trades.map((t) => {
    const risk = estimateTradeRiskDollars(t, avgRiskDollars);
    return t.netPnl / risk;
  });

  // 1. Fixed Contract Multiplier Sweep (1..10x base run contracts)
  const contractMults = [1, 2, 3, 4, 5, 6, 8, 10];
  const fixedContracts = markOptimal(
    contractMults.map((m) => {
      const sim = simulateCurve(
        trades.map((t) => (t.netPnl / Math.max(1, t.quantity)) * m),
        cap
      );
      return {
        label: `${m} contract${m === 1 ? '' : 's'}`,
        paramValue: m,
        ...sim,
        withinLimit: sim.maxDdPct <= ddCap,
        optimal: false,
      };
    })
  );

  // 2. Fixed USD Risk-Per-Trade Sweep
  const usdRisks = [100, 200, 300, 500, 750, 1000, 1500, 2000];
  const fixedUsdRows = markOptimal(
    usdRisks.map((u) => {
      const sim = simulateCurve(
        rSeries.map((r) => r * u),
        cap
      );
      return {
        label: `$${u} risk / trade`,
        paramValue: u,
        ...sim,
        withinLimit: sim.maxDdPct <= ddCap,
        optimal: false,
      };
    })
  );

  // 3. Compounded % of Equity Risk-Per-Trade Sweep
  const pctRisks = [0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 2.5, 3.0];
  const riskPctRows = markOptimal(
    pctRisks.map((pct) => {
      let eq = cap;
      let peak = cap;
      let maxDdAbs = 0;
      let maxDdPct = 0;
      for (const r of rSeries) {
        const riskDollars = eq * (pct / 100);
        eq += r * riskDollars;
        if (eq < 0) eq = 0;
        if (eq > peak) peak = eq;
        const ddAbs = Math.max(0, peak - eq);
        const ddPct = peak > 0 ? (ddAbs / peak) * 100 : 0;
        if (ddAbs > maxDdAbs) maxDdAbs = ddAbs;
        if (ddPct > maxDdPct) maxDdPct = ddPct;
      }
      const netPnl = eq - cap;
      const returnPct = cap > 0 ? (netPnl / cap) * 100 : 0;
      return {
        label: `${pct.toFixed(2)}% eq / trade`,
        paramValue: pct,
        netPnl: Number(netPnl.toFixed(2)),
        returnPct: Number(returnPct.toFixed(2)),
        finalEquity: Number(eq.toFixed(2)),
        maxDdAbs: Number(maxDdAbs.toFixed(2)),
        maxDdPct: Number(maxDdPct.toFixed(2)),
        calmar: maxDdPct > 0.05 ? Number((returnPct / maxDdPct).toFixed(2)) : null,
        withinLimit: maxDdPct <= ddCap,
        optimal: false,
      };
    })
  );

  return {
    avgRiskDollars,
    maxAllowedDdPct: ddCap,
    fixedContracts,
    riskPctRows,
    fixedUsdRows,
  };
}
