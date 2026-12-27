import { Bar } from '../types/quant';

export interface AlignedPairBar {
  timeSec: number;
  timestampUtc: string;
  closeA: number;
  closeB: number;
  spread: number;
  zScore: number;
}

export interface PairsTrade {
  id: string;
  direction: 'long_spread' | 'short_spread';
  entryTimeUtc: string;
  exitTimeUtc: string;
  entryZ: number;
  exitZ: number;
  entrySpread: number;
  exitSpread: number;
  netPnl: number;
  holdingBars: number;
  exitReason: string;
}

export interface PairsBacktestParams {
  zWindow: number;
  entryZ: number;
  exitZ: number;
  stopZ: number;
  feePerLeg: number;
  notionalPerLeg: number;
}

export interface PairsAnalysisResult {
  alignedCount: number;
  hedgeBeta: number;
  interceptAlpha: number;
  rSquared: number;
  pearsonCorr: number;
  adfTStat: number;
  halfLifeBars: number | null;
  spreadMean: number;
  spreadStd: number;
  currentZ: number;
  verdict: 'MEAN_REVERTING' | 'WEAK_REVERSION' | 'NON_STATIONARY';
  series: AlignedPairBar[];
  equityCurve: Array<{ label: string; equity: number; drawdownPct: number }>;
  trades: PairsTrade[];
  metrics: {
    netPnl: number;
    returnPct: number;
    sharpeRatio: number | null;
    maxDrawdownPct: number;
    winRatePct: number;
    tradeCount: number;
    avgHoldBars: number;
  };
}

/**
 * Computes statistical arbitrage diagnostics and a deterministic two-leg Z-score backtest
 * across two timestamp-aligned instruments (Leg A = Y, Leg B = X).
 */
export function computePairsAnalysis(
  barsA: Bar[],
  barsB: Bar[],
  params: PairsBacktestParams
): PairsAnalysisResult | null {
  const mapB = new Map<number, Bar>();
  for (const b of barsB) mapB.set(b.timeSec, b);

  // Inner join on canonical UTC epoch seconds
  const joined: Array<{ timeSec: number; timestampUtc: string; closeA: number; closeB: number }> = [];
  const sortedA = [...barsA].sort((x, y) => x.timeSec - y.timeSec);
  for (const a of sortedA) {
    const b = mapB.get(a.timeSec);
    if (b && a.close > 0 && b.close > 0) {
      joined.push({ timeSec: a.timeSec, timestampUtc: a.timestampUtc, closeA: a.close, closeB: b.close });
    }
  }

  if (joined.length < Math.max(30, params.zWindow + 10)) {
    return null;
  }

  // OLS: closeA = alpha + beta * closeB
  const n = joined.length;
  let sumX = 0;
  let sumY = 0;
  for (const j of joined) {
    sumX += j.closeB;
    sumY += j.closeA;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let covXY = 0;
  let varX = 0;
  let varY = 0;
  for (const j of joined) {
    const dx = j.closeB - meanX;
    const dy = j.closeA - meanY;
    covXY += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  const hedgeBeta = varX > 0 ? covXY / varX : 1;
  const interceptAlpha = meanY - hedgeBeta * meanX;
  const denomR = Math.sqrt(varX * varY);
  const pearsonCorr = denomR > 0 ? covXY / denomR : 0;
  const rSquared = pearsonCorr * pearsonCorr;

  // Spread series & rolling Z-score (strictly causal: uses window [i - zWindow + 1 .. i])
  const spreads = joined.map((j) => j.closeA - (interceptAlpha + hedgeBeta * j.closeB));
  const spreadMean = spreads.reduce((a, b) => a + b, 0) / n;
  const spreadVar = spreads.reduce((a, s) => a + (s - spreadMean) ** 2, 0) / Math.max(1, n - 1);
  const spreadStd = Math.sqrt(Math.max(0, spreadVar));

  // ADF-style regression: delta_S_t = c + gamma * S_{t-1} + e_t
  const dLen = n - 1;
  let sx = 0;
  let sy = 0;
  for (let i = 1; i < n; i++) {
    sx += spreads[i - 1];
    sy += spreads[i] - spreads[i - 1];
  }
  const mx = sx / dLen;
  const my = sy / dLen;
  let sxx = 0;
  let sxy = 0;
  for (let i = 1; i < n; i++) {
    const dx = spreads[i - 1] - mx;
    const dy = spreads[i] - spreads[i - 1] - my;
    sxx += dx * dx;
    sxy += dx * dy;
  }
  const gamma = sxx > 0 ? sxy / sxx : 0;
  const interceptC = my - gamma * mx;
  let rss = 0;
  for (let i = 1; i < n; i++) {
    const pred = interceptC + gamma * spreads[i - 1];
    const err = spreads[i] - spreads[i - 1] - pred;
    rss += err * err;
  }
  const seGamma = sxx > 0 && dLen > 2 ? Math.sqrt((rss / (dLen - 2)) / sxx) : 0;
  const adfTStat = seGamma > 0 ? gamma / seGamma : 0;

  let halfLifeBars: number | null = null;
  if (gamma < -0.0001 && gamma > -1.999) {
    const hl = -Math.log(2) / Math.log(Math.max(1e-6, 1 + gamma));
    if (Number.isFinite(hl) && hl > 0 && hl < 10_000) halfLifeBars = Number(hl.toFixed(1));
  }

  let verdict: PairsAnalysisResult['verdict'] = 'NON_STATIONARY';
  if (adfTStat <= -2.86) verdict = 'MEAN_REVERTING';
  else if (adfTStat <= -2.1) verdict = 'WEAK_REVERSION';

  // Compute causal rolling Z-score
  const w = Math.max(10, Math.min(200, Math.floor(params.zWindow)));
  const series: AlignedPairBar[] = [];
  for (let i = 0; i < n; i++) {
    let z = 0;
    if (i >= w - 1) {
      let sum = 0;
      for (let k = i - w + 1; k <= i; k++) sum += spreads[k];
      const m = sum / w;
      let vSum = 0;
      for (let k = i - w + 1; k <= i; k++) vSum += (spreads[k] - m) ** 2;
      const sd = Math.sqrt(vSum / Math.max(1, w - 1));
      z = sd > 1e-8 ? (spreads[i] - m) / sd : 0;
    }
    series.push({
      timeSec: joined[i].timeSec,
      timestampUtc: joined[i].timestampUtc,
      closeA: joined[i].closeA,
      closeB: joined[i].closeB,
      spread: Number(spreads[i].toFixed(4)),
      zScore: Number(z.toFixed(3)),
    });
  }

  // Two-leg Z-score backtest (signal at bar i close, fill at bar i+1 spread)
  const startCapital = Math.max(10_000, params.notionalPerLeg * 2);
  let equity = startCapital;
  let peak = equity;
  let maxDdPct = 0;
  let pos: {
    direction: 'long_spread' | 'short_spread';
    entryIdx: number;
    entryTimeUtc: string;
    entryZ: number;
    entrySpread: number;
    unitNotionalScale: number;
  } | null = null;
  const trades: PairsTrade[] = [];
  const eqCurve: Array<{ label: string; equity: number; drawdownPct: number }> = [];
  const barReturns: number[] = [];
  let prevEq = equity;

  const entryZ = Math.max(0.5, Math.abs(params.entryZ));
  const exitZ = Math.max(0, Math.abs(params.exitZ));
  const stopZ = Math.max(entryZ + 0.5, Math.abs(params.stopZ));
  const roundTurnFees = Math.max(0, params.feePerLeg) * 4; // 2 legs in + 2 legs out

  for (let i = w; i < n - 1; i++) {
    const cur = series[i];
    const next = series[i + 1];

    if (pos) {
      const z = cur.zScore;
      let exitReason: string | null = null;
      if (pos.direction === 'long_spread') {
        if (z >= -exitZ) exitReason = 'Z-score reversion';
        else if (z <= -stopZ) exitReason = 'Divergence stop';
      } else {
        if (z <= exitZ) exitReason = 'Z-score reversion';
        else if (z >= stopZ) exitReason = 'Divergence stop';
      }
      if (i === n - 2 && !exitReason) exitReason = 'End-of-sample close';

      if (exitReason) {
        const diff = next.spread - pos.entrySpread;
        const signed = pos.direction === 'long_spread' ? diff : -diff;
        const grossPnl = signed * pos.unitNotionalScale;
        const netPnl = grossPnl - roundTurnFees;
        equity += netPnl;
        trades.push({
          id: `PT-${String(trades.length + 1).padStart(3, '0')}`,
          direction: pos.direction,
          entryTimeUtc: pos.entryTimeUtc,
          exitTimeUtc: next.timestampUtc,
          entryZ: pos.entryZ,
          exitZ: next.zScore,
          entrySpread: pos.entrySpread,
          exitSpread: next.spread,
          netPnl: Number(netPnl.toFixed(2)),
          holdingBars: i + 1 - pos.entryIdx,
          exitReason,
        });
        pos = null;
      }
    } else {
      if (cur.zScore <= -entryZ) {
        const denom = Math.max(1e-6, Math.abs(next.closeA) + Math.abs(hedgeBeta * next.closeB));
        pos = {
          direction: 'long_spread',
          entryIdx: i + 1,
          entryTimeUtc: next.timestampUtc,
          entryZ: cur.zScore,
          entrySpread: next.spread,
          unitNotionalScale: (params.notionalPerLeg * 2) / denom,
        };
      } else if (cur.zScore >= entryZ) {
        const denom = Math.max(1e-6, Math.abs(next.closeA) + Math.abs(hedgeBeta * next.closeB));
        pos = {
          direction: 'short_spread',
          entryIdx: i + 1,
          entryTimeUtc: next.timestampUtc,
          entryZ: cur.zScore,
          entrySpread: next.spread,
          unitNotionalScale: (params.notionalPerLeg * 2) / denom,
        };
      }
    }

    const unreal = pos
      ? (pos.direction === 'long_spread' ? next.spread - pos.entrySpread : pos.entrySpread - next.spread) *
        pos.unitNotionalScale
      : 0;
    const mtm = equity + unreal;
    if (mtm > peak) peak = mtm;
    const ddPct = peak > 0 ? ((peak - mtm) / peak) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    if (prevEq > 0) barReturns.push((mtm - prevEq) / prevEq);
    prevEq = mtm;

    if (i % Math.max(1, Math.floor((n - w) / 220)) === 0 || i === n - 2) {
      eqCurve.push({
        label: next.timestampUtc.slice(5, 16).replace('T', ' '),
        equity: Number(mtm.toFixed(2)),
        drawdownPct: Number(ddPct.toFixed(2)),
      });
    }
  }

  const netPnl = equity - startCapital;
  const returnPct = (netPnl / startCapital) * 100;
  const wins = trades.filter((t) => t.netPnl > 0).length;
  const winRatePct = trades.length > 0 ? (wins / trades.length) * 100 : 0;
  const avgHoldBars =
    trades.length > 0 ? trades.reduce((a, t) => a + t.holdingBars, 0) / trades.length : 0;

  let sharpeRatio: number | null = null;
  if (barReturns.length > 10) {
    const rMean = barReturns.reduce((a, b) => a + b, 0) / barReturns.length;
    const rVar = barReturns.reduce((a, r) => a + (r - rMean) ** 2, 0) / (barReturns.length - 1);
    const rStd = Math.sqrt(Math.max(0, rVar));
    if (rStd > 1e-10) {
      // Infer bars/year from median delta
      const dtSec = Math.max(60, series[series.length - 1].timeSec - series[series.length - 2].timeSec);
      const barsPerYear = Math.min(252 * 78, Math.max(252, Math.round((365.25 * 86400 * 0.35) / dtSec)));
      sharpeRatio = Number(((rMean / rStd) * Math.sqrt(barsPerYear)).toFixed(2));
    }
  }

  return {
    alignedCount: n,
    hedgeBeta: Number(hedgeBeta.toFixed(4)),
    interceptAlpha: Number(interceptAlpha.toFixed(4)),
    rSquared: Number(rSquared.toFixed(4)),
    pearsonCorr: Number(pearsonCorr.toFixed(4)),
    adfTStat: Number(adfTStat.toFixed(2)),
    halfLifeBars,
    spreadMean: Number(spreadMean.toFixed(4)),
    spreadStd: Number(spreadStd.toFixed(4)),
    currentZ: series[series.length - 1].zScore,
    verdict,
    series,
    equityCurve: eqCurve,
    trades,
    metrics: {
      netPnl: Number(netPnl.toFixed(2)),
      returnPct: Number(returnPct.toFixed(2)),
      sharpeRatio,
      maxDrawdownPct: Number(maxDdPct.toFixed(2)),
      winRatePct: Number(winRatePct.toFixed(1)),
      tradeCount: trades.length,
      avgHoldBars: Number(avgHoldBars.toFixed(1)),
    },
  };
}
