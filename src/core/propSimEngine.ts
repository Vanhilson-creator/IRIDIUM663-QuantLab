import {
  BacktestRunSummary,
  DatasetManifest,
  Experiment,
  Strategy,
  Trade,
} from '../types/quant';
import { createRng, getEasternParts, percentile } from './math';

export type PropDrawdownMode = 'trailing_eod' | 'static';

export interface PropFirmConfig {
  accountSize: number;
  profitTarget: number;
  maxDrawdown: number;
  dailyLossLimit: number;
  drawdownMode: PropDrawdownMode;
  maxTradingDays: number;
  paths: number;
  seed?: number;
}

export interface PropFirmResult {
  tradingDaysSampled: number;
  avgDailyPnl: number;
  worstDayPnl: number;
  bestDayPnl: number;
  passRatePct: number;
  dailyBreachPct: number;
  maxDdBreachPct: number;
  timedOutPct: number;
  medianDaysToPass: number | null;
  medianFinalPnl: number;
  avgMaxDd: number;
  p5FinalEquity: number;
  p95FinalEquity: number;
  samplePaths: Array<{ day: number; p1: number; p2: number; p3: number; p4: number; p5: number; target: number; staticFloor: number }>;
  outcomeBars: Array<{ name: string; pct: number; fill: string }>;
}

/**
 * Deterministic Monte Carlo prop-firm / funded-account evaluation simulator.
 * Samples actual realised daily P&L buckets with replacement to preserve intraday sizing
 * and checks daily loss limit before max drawdown (conservative).
 */
export function runPropFirmSimulation(
  trades: Trade[],
  config: PropFirmConfig
): PropFirmResult | null {
  if (trades.length < 3) return null;

  const byDay = new Map<string, number>();
  for (const t of trades) {
    const { dateKey } = getEasternParts(t.exitTimeUtc);
    byDay.set(dateKey, (byDay.get(dateKey) ?? 0) + t.netPnl);
  }
  const dailyPnls = Array.from(byDay.values());
  if (dailyPnls.length < 2) return null;

  const rng = createRng(config.seed ?? 6631);
  const paths = Math.max(100, Math.min(3000, Math.floor(config.paths)));
  const maxDays = Math.max(5, Math.min(260, Math.floor(config.maxTradingDays)));
  const targetEq = config.accountSize + Math.abs(config.profitTarget);
  const maxDdAmt = Math.abs(config.maxDrawdown);
  const dailyLimit = Math.abs(config.dailyLossLimit);

  let passed = 0;
  let dailyBreach = 0;
  let maxDdBreach = 0;
  let timedOut = 0;

  const passDays: number[] = [];
  const finalEquities: number[] = [];
  const maxDds: number[] = [];
  const savedPaths: number[][] = [];

  for (let p = 0; p < paths; p++) {
    let eq = config.accountSize;
    let hwm = config.accountSize;
    let peakDd = 0;
    let status: 'open' | 'pass' | 'daily' | 'dd' = 'open';
    const curve: number[] | null = p < 5 ? [eq] : null;

    for (let d = 1; d <= maxDays; d++) {
      if (status !== 'open') {
        if (curve) curve.push(eq);
        continue;
      }
      const pick = dailyPnls[Math.floor(rng() * dailyPnls.length)];
      eq += pick;

      // Conservative check order: daily loss limit first
      if (dailyLimit > 0 && pick <= -dailyLimit) {
        status = 'daily';
        dailyBreach++;
      } else {
        // Compute active drawdown floor
        const floor =
          config.drawdownMode === 'trailing_eod'
            ? Math.min(config.accountSize, hwm - maxDdAmt)
            : config.accountSize - maxDdAmt;
        if (eq > hwm) hwm = eq;
        const ddNow = hwm - eq;
        if (ddNow > peakDd) peakDd = ddNow;

        if (eq <= floor) {
          status = 'dd';
          maxDdBreach++;
        } else if (eq >= targetEq) {
          status = 'pass';
          passed++;
          passDays.push(d);
        }
      }
      if (curve) curve.push(Number(eq.toFixed(0)));
    }

    if (status === 'open') timedOut++;
    finalEquities.push(eq);
    maxDds.push(peakDd);
    if (curve) savedPaths.push(curve);
  }

  const avgDailyPnl = dailyPnls.reduce((a, b) => a + b, 0) / dailyPnls.length;
  const worstDayPnl = [...dailyPnls].reduce((a, b) => Math.min(a, b), Infinity);
  const bestDayPnl = [...dailyPnls].reduce((a, b) => Math.max(a, b), -Infinity);

  const samplePaths: PropFirmResult['samplePaths'] = [];
  const plotLen = Math.min(maxDays + 1, 61);
  for (let d = 0; d < plotLen; d++) {
    samplePaths.push({
      day: d,
      p1: savedPaths[0]?.[d] ?? config.accountSize,
      p2: savedPaths[1]?.[d] ?? config.accountSize,
      p3: savedPaths[2]?.[d] ?? config.accountSize,
      p4: savedPaths[3]?.[d] ?? config.accountSize,
      p5: savedPaths[4]?.[d] ?? config.accountSize,
      target: targetEq,
      staticFloor: config.accountSize - maxDdAmt,
    });
  }

  const passRatePct = (passed / paths) * 100;
  const dailyBreachPct = (dailyBreach / paths) * 100;
  const maxDdBreachPct = (maxDdBreach / paths) * 100;
  const timedOutPct = (timedOut / paths) * 100;

  return {
    tradingDaysSampled: dailyPnls.length,
    avgDailyPnl: Number(avgDailyPnl.toFixed(2)),
    worstDayPnl: Number(worstDayPnl.toFixed(2)),
    bestDayPnl: Number(bestDayPnl.toFixed(2)),
    passRatePct: Number(passRatePct.toFixed(1)),
    dailyBreachPct: Number(dailyBreachPct.toFixed(1)),
    maxDdBreachPct: Number(maxDdBreachPct.toFixed(1)),
    timedOutPct: Number(timedOutPct.toFixed(1)),
    medianDaysToPass: passDays.length > 0 ? Math.round(percentile(passDays, 50)) : null,
    medianFinalPnl: Number((percentile(finalEquities, 50) - config.accountSize).toFixed(2)),
    avgMaxDd: Number((maxDds.reduce((a, b) => a + b, 0) / maxDds.length).toFixed(2)),
    p5FinalEquity: Number(percentile(finalEquities, 5).toFixed(2)),
    p95FinalEquity: Number(percentile(finalEquities, 95).toFixed(2)),
    samplePaths,
    outcomeBars: [
      { name: 'Passed Target', pct: Number(passRatePct.toFixed(1)), fill: '#00D66C' },
      { name: 'Max DD Breach', pct: Number(maxDdBreachPct.toFixed(1)), fill: '#FF3B5C' },
      { name: 'Daily Loss Breach', pct: Number(dailyBreachPct.toFixed(1)), fill: '#FFB300' },
      { name: 'Timed Out', pct: Number(timedOutPct.toFixed(1)), fill: '#6EA8FE' },
    ],
  };
}

export interface AttributionRow {
  label: string;
  count: number;
  winRatePct: number;
  expectancy: number;
  netPnl: number;
  avgHoldMin: number;
}

export interface StreakBucket {
  length: string;
  wins: number;
  losses: number;
}

export interface TradeAttributionResult {
  byDuration: AttributionRow[];
  byExitReason: AttributionRow[];
  maxWinStreak: number;
  maxLossStreak: number;
  avgWinStreak: number;
  avgLossStreak: number;
  streakHistogram: StreakBucket[];
}

function classifyExitReason(raw: string): string {
  const s = raw.toLowerCase();
  if (s.includes('tp1') || s.includes('partial')) return 'Partial Scale-Out (TP1)';
  if (s.includes('stop') || s.includes('sl') || s.includes('trail')) return 'Stop-Loss / Trail';
  if (s.includes('target') || s.includes('take-profit') || s.includes('tp')) return 'Take-Profit Target';
  if (s.includes('macro')) return 'Macro Blackout Flatten';
  if (s.includes('daily loss') || s.includes('risk')) return 'Daily Loss Halt';
  if (s.includes('revers')) return 'Signal Reversal';
  if (s.includes('roll')) return 'Contract Roll';
  return 'Signal / Flat / EOD';
}

function durationBucket(holdMin: number): string {
  if (holdMin < 30) return '< 30m';
  if (holdMin < 90) return '30m – 90m';
  if (holdMin < 240) return '90m – 4h';
  if (holdMin < 1440) return '4h – 1d';
  return '> 1d';
}

function aggRows(map: Map<string, { count: number; wins: number; net: number; holdSum: number }>, order?: string[]): AttributionRow[] {
  const entries = Array.from(map.entries()).map(([label, v]) => ({
    label,
    count: v.count,
    winRatePct: v.count > 0 ? Number(((v.wins / v.count) * 100).toFixed(1)) : 0,
    expectancy: v.count > 0 ? Number((v.net / v.count).toFixed(2)) : 0,
    netPnl: Number(v.net.toFixed(2)),
    avgHoldMin: v.count > 0 ? Math.round(v.holdSum / v.count) : 0,
  }));
  if (order) {
    return entries.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  }
  return entries.sort((a, b) => b.netPnl - a.netPnl);
}

/**
 * Institutional edge attribution by holding duration, exit reason, and consecutive streaks.
 */
export function computeTradeAttribution(trades: Trade[]): TradeAttributionResult {
  const durOrder = ['< 30m', '30m – 90m', '90m – 4h', '4h – 1d', '> 1d'];
  const durMap = new Map<string, { count: number; wins: number; net: number; holdSum: number }>();
  const exitMap = new Map<string, { count: number; wins: number; net: number; holdSum: number }>();

  const sorted = [...trades].sort((a, b) => Date.parse(a.exitTimeUtc) - Date.parse(b.exitTimeUtc));

  const winStreaks: number[] = [];
  const lossStreaks: number[] = [];
  let curSide: 'W' | 'L' | null = null;
  let curLen = 0;

  for (const t of sorted) {
    const holdMin = Math.max(
      0,
      Number.isFinite(t.holdingMinutes) && t.holdingMinutes > 0
        ? t.holdingMinutes
        : (Date.parse(t.exitTimeUtc) - Date.parse(t.entryTimeUtc)) / 60_000
    );
    const db = durationBucket(holdMin);
    const dRec = durMap.get(db) || { count: 0, wins: 0, net: 0, holdSum: 0 };
    dRec.count++;
    if (t.netPnl > 0) dRec.wins++;
    dRec.net += t.netPnl;
    dRec.holdSum += holdMin;
    durMap.set(db, dRec);

    const eb = classifyExitReason(t.exitReason || '');
    const eRec = exitMap.get(eb) || { count: 0, wins: 0, net: 0, holdSum: 0 };
    eRec.count++;
    if (t.netPnl > 0) eRec.wins++;
    eRec.net += t.netPnl;
    eRec.holdSum += holdMin;
    exitMap.set(eb, eRec);

    const side: 'W' | 'L' | null = t.netPnl > 0 ? 'W' : t.netPnl < 0 ? 'L' : null;
    if (side === null) continue;
    if (side === curSide) {
      curLen++;
    } else {
      if (curSide === 'W') winStreaks.push(curLen);
      if (curSide === 'L') lossStreaks.push(curLen);
      curSide = side;
      curLen = 1;
    }
  }
  if (curSide === 'W') winStreaks.push(curLen);
  if (curSide === 'L') lossStreaks.push(curLen);

  const histMap = new Map<number, { wins: number; losses: number }>();
  for (const w of winStreaks) {
    const k = Math.min(6, w);
    const r = histMap.get(k) || { wins: 0, losses: 0 };
    r.wins++;
    histMap.set(k, r);
  }
  for (const l of lossStreaks) {
    const k = Math.min(6, l);
    const r = histMap.get(k) || { wins: 0, losses: 0 };
    r.losses++;
    histMap.set(k, r);
  }
  const streakHistogram: StreakBucket[] = [1, 2, 3, 4, 5, 6]
    .filter((k) => histMap.has(k))
    .map((k) => ({
      length: k === 6 ? '6+' : String(k),
      wins: histMap.get(k)?.wins ?? 0,
      losses: histMap.get(k)?.losses ?? 0,
    }));

  return {
    byDuration: aggRows(durMap, durOrder),
    byExitReason: aggRows(exitMap),
    maxWinStreak: winStreaks.length > 0 ? [...winStreaks].reduce((a, b) => Math.max(a, b), -Infinity) : 0,
    maxLossStreak: lossStreaks.length > 0 ? [...lossStreaks].reduce((a, b) => Math.max(a, b), -Infinity) : 0,
    avgWinStreak: winStreaks.length > 0 ? Number((winStreaks.reduce((a, b) => a + b, 0) / winStreaks.length).toFixed(2)) : 0,
    avgLossStreak: lossStreaks.length > 0 ? Number((lossStreaks.reduce((a, b) => a + b, 0) / lossStreaks.length).toFixed(2)) : 0,
    streakHistogram,
  };
}

export interface AutoGateItem {
  id: string;
  label: string;
  status: 'PASS' | 'FAIL' | 'MISSING';
  observed: string;
  threshold: string;
}

export interface AutoGateAudit {
  passed: number;
  total: number;
  verdict: 'PAPER_READY' | 'RESEARCH_ONLY' | 'NEEDS_EVIDENCE';
  gates: AutoGateItem[];
}

/**
 * Automatically evaluates institutional promotion gates for a strategy from real workspace artifacts.
 */
export function evaluateStrategyGates(
  strategy: Strategy,
  datasets: DatasetManifest[],
  runs: BacktestRunSummary[],
  experiments: Experiment[]
): AutoGateAudit {
  const stratRuns = runs.filter((r) => r.strategyId === strategy.id && r.status === 'completed');
  const bestRun = [...stratRuns].sort((a, b) => b.metrics.netPnl - a.metrics.netPnl)[0] || null;
  const linkedDataset = bestRun ? datasets.find((d) => d.id === bestRun.datasetId) : null;
  const stratExps = experiments.filter((e) => e.strategyId === strategy.id);
  const oosVariants = stratExps.flatMap((e) => e.variants.filter((v) => v.splitLabel === 'OOS'));
  const bestOos =
    [...oosVariants].sort((a, b) => (b.sharpeRatio ?? -99) - (a.sharpeRatio ?? -99))[0] || null;
  const bestExp =
    [...stratExps].sort(
      (a, b) => (a.monteCarlo?.ruinProbabilityPct ?? 999) - (b.monteCarlo?.ruinProbabilityPct ?? 999)
    )[0] || null;

  const gates: AutoGateItem[] = [];

  // 1. Data quality & depth
  if (!linkedDataset) {
    gates.push({
      id: 'data',
      label: 'Validated Dataset Quality & Depth',
      status: 'MISSING',
      observed: 'No linked backtest run',
      threshold: 'Q ≥ 85 & ≥ 200 bars',
    });
  } else {
    const ok = linkedDataset.qualityReport.qualityScore >= 85 && linkedDataset.rowCount >= 200;
    gates.push({
      id: 'data',
      label: 'Validated Dataset Quality & Depth',
      status: ok ? 'PASS' : 'FAIL',
      observed: `Q${linkedDataset.qualityReport.qualityScore} · ${linkedDataset.rowCount.toLocaleString()} bars`,
      threshold: 'Q ≥ 85 & ≥ 200 bars',
    });
  }

  // 2. Sample size
  if (!bestRun) {
    gates.push({
      id: 'sample',
      label: 'Statistical Trade Sample Size',
      status: 'MISSING',
      observed: '0 completed runs',
      threshold: '≥ 30 closed trades',
    });
  } else {
    const trades = bestRun.metrics.tradeCount;
    gates.push({
      id: 'sample',
      label: 'Statistical Trade Sample Size',
      status: trades >= 30 ? 'PASS' : 'FAIL',
      observed: `${trades} trades`,
      threshold: '≥ 30 closed trades',
    });
  }

  // 3. Risk-adjusted profitability & drawdown cap
  if (!bestRun) {
    gates.push({
      id: 'edge',
      label: 'Profitability & Drawdown Cushion',
      status: 'MISSING',
      observed: 'No completed run',
      threshold: 'Net > $0, PF ≥ 1.15, DD ≤ 15%',
    });
  } else {
    const pf = bestRun.metrics.profitFactor ?? 0;
    const dd = Math.abs(bestRun.metrics.maxDrawdownPct);
    const ok = bestRun.metrics.netPnl > 0 && pf >= 1.15 && dd <= 15;
    gates.push({
      id: 'edge',
      label: 'Profitability & Drawdown Cushion',
      status: ok ? 'PASS' : 'FAIL',
      observed: `$${bestRun.metrics.netPnl.toFixed(0)} · PF ${pf.toFixed(2)} · DD ${dd.toFixed(1)}%`,
      threshold: 'Net > $0, PF ≥ 1.15, DD ≤ 15%',
    });
  }

  // 4. Out-of-sample walk-forward verification
  if (!bestOos) {
    gates.push({
      id: 'oos',
      label: 'Out-of-Sample Walk-Forward Edge',
      status: 'MISSING',
      observed: 'Run F7 OPT study first',
      threshold: 'OOS Sharpe > 0 & OOS Net > $0',
    });
  } else {
    const osr = bestOos.sharpeRatio ?? 0;
    const ok = osr > 0 && bestOos.netPnl > 0;
    gates.push({
      id: 'oos',
      label: 'Out-of-Sample Walk-Forward Edge',
      status: ok ? 'PASS' : 'FAIL',
      observed: `OOS SR ${osr.toFixed(2)} · $${bestOos.netPnl.toFixed(0)}`,
      threshold: 'OOS Sharpe > 0 & OOS Net > $0',
    });
  }

  // 5. Monte Carlo risk-of-ruin check
  if (!bestExp || !bestExp.monteCarlo) {
    gates.push({
      id: 'mc',
      label: 'Monte Carlo Ruin Survival (-20%)',
      status: 'MISSING',
      observed: 'No MC simulation stored',
      threshold: 'Ruin Prob ≤ 10%',
    });
  } else {
    const rp = bestExp.monteCarlo.ruinProbabilityPct;
    gates.push({
      id: 'mc',
      label: 'Monte Carlo Ruin Survival (-20%)',
      status: rp <= 10 ? 'PASS' : 'FAIL',
      observed: `${rp.toFixed(1)}% ruin`,
      threshold: 'Ruin Prob ≤ 10%',
    });
  }

  const passed = gates.filter((g) => g.status === 'PASS').length;
  const verdict: AutoGateAudit['verdict'] =
    passed >= 5 ? 'PAPER_READY' : passed >= 3 ? 'RESEARCH_ONLY' : 'NEEDS_EVIDENCE';

  return { passed, total: gates.length, verdict, gates };
}
