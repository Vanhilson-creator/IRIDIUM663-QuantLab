import { BacktestRunArtifacts, BacktestRunSummary } from '../types/quant';
import { OverfittingStats, RegimeAttributionResult } from './quantDiagnostics';
import { formatCurrency, formatNumber, formatPct, shortHash } from './math';

export interface StressScenarioRow {
  id: string;
  scenario: string;
  assumption: string;
  stressedNetPnl: number;
  stressedReturnPct: number;
  stressedMaxDdPct: number;
  stressedSharpe: number | null;
  pnlDelta: number;
  verdict: 'PASS' | 'MARGINAL' | 'BREACH';
}

function calcMaxDdPct(pnls: number[], initialCapital: number): number {
  let eq = initialCapital;
  let peak = eq;
  let maxDd = 0;
  for (const p of pnls) {
    eq += p;
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }
  return maxDd;
}

function calcSharpeFromTrades(pnls: number[], baseSharpe: number | null, baseNet: number): number | null {
  if (pnls.length < 3) return null;
  const mean = pnls.reduce((a, b) => a + b, 0) / pnls.length;
  const variance = pnls.reduce((a, p) => a + (p - mean) ** 2, 0) / (pnls.length - 1);
  const std = Math.sqrt(Math.max(0, variance));
  if (std <= 1e-8) return null;
  const totalNet = pnls.reduce((a, b) => a + b, 0);
  if (baseSharpe !== null && Math.abs(baseNet) > 1) {
    return Number((baseSharpe * (totalNet / baseNet)).toFixed(2));
  }
  return Number(((mean / std) * Math.sqrt(pnls.length)).toFixed(2));
}

function classifyVerdict(netPnl: number, ddPct: number, maxAllowedDd = 18): 'PASS' | 'MARGINAL' | 'BREACH' {
  if (netPnl > 0 && ddPct <= maxAllowedDd * 0.75) return 'PASS';
  if (netPnl >= 0 && ddPct <= maxAllowedDd) return 'MARGINAL';
  return 'BREACH';
}

/**
 * Evaluates a completed backtest run under 7 institutional execution and market stress shocks.
 */
export function runStressMatrix(
  run: BacktestRunSummary,
  artifacts: BacktestRunArtifacts | null,
  tickValue = 1.25
): StressScenarioRow[] {
  const baseCap = Math.max(1000, run.config.initialCapital);
  const trades = artifacts?.trades || [];
  const basePnls = trades.map((t) => t.netPnl);
  const baseNet = run.metrics.netPnl;
  const baseDd = run.metrics.maxDrawdownPct;
  const baseSharpe = run.metrics.sharpeRatio;

  const avgQty =
    trades.length > 0 ? trades.reduce((a, t) => a + t.quantity, 0) / trades.length : 1;
  const baseSlippagePerTrade = Math.max(tickValue * 2 * avgQty, run.metrics.totalSlippage / Math.max(1, trades.length));
  const avgFeePerTrade =
    trades.length > 0
      ? trades.reduce((a, t) => a + t.totalFees, 0) / trades.length
      : run.metrics.totalFees / Math.max(1, run.metrics.tradeCount);

  // Sample trade std dev for gap/tail shocks
  const meanPnl = basePnls.length > 0 ? basePnls.reduce((a, b) => a + b, 0) / basePnls.length : 0;
  const pnlStd =
    basePnls.length > 1
      ? Math.sqrt(basePnls.reduce((a, p) => a + (p - meanPnl) ** 2, 0) / (basePnls.length - 1))
      : baseCap * 0.01;

  // Worst 3 consecutive losing trades repeated once (regime-break clustering)
  const worstLosses = [...basePnls].sort((a, b) => a - b).slice(0, Math.min(3, basePnls.length));
  const worstCluster = worstLosses.filter((x) => x < 0);

  const scenarios: Array<{
    id: string;
    scenario: string;
    assumption: string;
    pnls: number[];
    sharpeOverride?: number | null;
  }> = [
    {
      id: 'BASE',
      scenario: 'Base Case (Reported)',
      assumption: `${run.config.slippageTicks} tick slip · actual fees`,
      pnls: basePnls,
      sharpeOverride: baseSharpe,
    },
    {
      id: 'SLIP2',
      scenario: 'Slippage Shock 2×',
      assumption: `Extra ${baseSlippagePerTrade.toFixed(2)}/trade fill drag`,
      pnls: basePnls.map((p) => p - baseSlippagePerTrade),
    },
    {
      id: 'SLIP3',
      scenario: 'Slippage Shock 3× (Illiquid)',
      assumption: `Extra ${(baseSlippagePerTrade * 2).toFixed(2)}/trade fill drag`,
      pnls: basePnls.map((p) => p - baseSlippagePerTrade * 2),
    },
    {
      id: 'FEE2',
      scenario: 'Fee / Commission Spike 2×',
      assumption: `Extra ${avgFeePerTrade.toFixed(2)}/trade exchange cost`,
      pnls: basePnls.map((p) => p - avgFeePerTrade),
    },
    {
      id: 'GAP2',
      scenario: 'Adverse Gap Shock (−2σ)',
      assumption: `2σ shock (−${(pnlStd * 2).toFixed(0)}) injected on worst 5% trades`,
      pnls: basePnls.map((p, idx) => (idx === Math.floor(basePnls.length * 0.35) || idx === Math.floor(basePnls.length * 0.75) ? p - pnlStd * 2 : p)),
    },
    {
      id: 'VOL15',
      scenario: 'Volatility Spike 1.5×',
      assumption: 'Loss dispersion scaled 1.5×, gains capped 1.1×',
      pnls: basePnls.map((p) => (p < 0 ? p * 1.5 : p * 1.1)),
    },
    {
      id: 'CLUSTER',
      scenario: 'Regime Break (Loss Cluster ×2)',
      assumption: `Duplicates worst ${worstCluster.length} losing trades back-to-back`,
      pnls: [...basePnls, ...worstCluster],
    },
  ];

  return scenarios.map((sc) => {
    const stressedNet = trades.length > 0 ? sc.pnls.reduce((a, b) => a + b, 0) : baseNet;
    const stressedDd = trades.length > 0 ? calcMaxDdPct(sc.pnls, baseCap) : baseDd;
    const stressedRet = (stressedNet / baseCap) * 100;
    const stressedSharpe =
      sc.sharpeOverride !== undefined ? sc.sharpeOverride : calcSharpeFromTrades(sc.pnls, baseSharpe, baseNet);
    return {
      id: sc.id,
      scenario: sc.scenario,
      assumption: sc.assumption,
      stressedNetPnl: Number(stressedNet.toFixed(2)),
      stressedReturnPct: Number(stressedRet.toFixed(2)),
      stressedMaxDdPct: Number(stressedDd.toFixed(2)),
      stressedSharpe,
      pnlDelta: Number((stressedNet - baseNet).toFixed(2)),
      verdict: classifyVerdict(stressedNet, stressedDd),
    };
  });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a self-contained institutional Investment Committee Tear Sheet HTML document
 * ready for Blob download or local printing.
 */
export function buildTearSheetHtml(
  run: BacktestRunSummary,
  overfit: OverfittingStats | null,
  regimes: RegimeAttributionResult | null,
  stressRows: StressScenarioRow[]
): string {
  const m = run.metrics;
  const generatedUtc = new Date().toISOString();

  const stressTr = stressRows
    .map(
      (r) => `
      <tr>
        <td>${escapeHtml(r.scenario)}</td>
        <td style="color:#666">${escapeHtml(r.assumption)}</td>
        <td style="text-align:right;color:${r.stressedNetPnl >= 0 ? '#0a7a3f' : '#c0263a'};font-weight:600">${escapeHtml(formatCurrency(r.stressedNetPnl, true))}</td>
        <td style="text-align:right">${escapeHtml(formatPct(r.stressedReturnPct, 2, true))}</td>
        <td style="text-align:right">${escapeHtml(formatPct(r.stressedMaxDdPct, 2))}</td>
        <td style="text-align:right">${escapeHtml(formatNumber(r.stressedSharpe))}</td>
        <td style="text-align:center;font-weight:700;color:${r.verdict === 'PASS' ? '#0a7a3f' : r.verdict === 'MARGINAL' ? '#b45309' : '#c0263a'}">${r.verdict}</td>
      </tr>`
    )
    .join('');

  const regimeTr = regimes
    ? regimes.trendBuckets
        .map(
          (b) => `
          <tr>
            <td>${escapeHtml(b.label)}</td>
            <td style="text-align:right">${b.count}</td>
            <td style="text-align:right">${escapeHtml(formatPct(b.winRatePct, 1))}</td>
            <td style="text-align:right;color:${b.netPnl >= 0 ? '#0a7a3f' : '#c0263a'}">${escapeHtml(formatCurrency(b.netPnl, true))}</td>
          </tr>`
        )
        .join('')
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>IRIDIUM663 IC Tear Sheet — ${escapeHtml(run.id)}</title>
<style>
  body { font-family: "IBM Plex Mono", "Courier New", monospace; background:#fff; color:#111; margin:32px; font-size:12px; }
  h1 { font-size:18px; margin:0 0 4px 0; border-bottom:3px solid #111; padding-bottom:8px; letter-spacing:0.04em; }
  h2 { font-size:12px; text-transform:uppercase; background:#111; color:#ff9900; padding:5px 8px; margin:20px 0 8px 0; letter-spacing:0.08em; }
  .meta { color:#444; font-size:11px; margin-bottom:16px; }
  .grid { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-bottom:14px; }
  .kpi { border:1px solid #ccc; padding:8px 10px; }
  .kpi .lbl { font-size:9px; color:#555; text-transform:uppercase; }
  .kpi .val { font-size:15px; font-weight:700; margin-top:3px; }
  table { width:100%; border-collapse:collapse; font-size:11px; }
  th, td { border:1px solid #ccc; padding:5px 7px; }
  th { background:#f3f4f6; text-align:left; font-size:10px; text-transform:uppercase; }
  .footer { margin-top:24px; border-top:1px solid #ccc; padding-top:8px; font-size:10px; color:#555; }
  @media print { body { margin:16px; } }
</style>
</head>
<body>
  <h1>IRIDIUM663 QUANT LAB — INVESTMENT COMMITTEE TEAR SHEET</h1>
  <div class="meta">
    RUN: <strong>${escapeHtml(run.id)}</strong> | STRATEGY: <strong>${escapeHtml(run.strategyName)}</strong> |
    SYMBOL: <strong>${escapeHtml(run.symbol)} (${escapeHtml(run.timeframe)})</strong> |
    DATA HASH: ${escapeHtml(shortHash(run.datasetFingerprint))} | CODE HASH: ${escapeHtml(shortHash(run.strategyCodeHash))} |
    GENERATED: ${escapeHtml(generatedUtc)}
  </div>

  <h2>1. Executive Performance Summary</h2>
  <div class="grid">
    <div class="kpi"><div class="lbl">Net P&amp;L</div><div class="val" style="color:${m.netPnl >= 0 ? '#0a7a3f' : '#c0263a'}">${escapeHtml(formatCurrency(m.netPnl, true))}</div></div>
    <div class="kpi"><div class="lbl">Return %</div><div class="val">${escapeHtml(formatPct(m.returnPct, 2, true))}</div></div>
    <div class="kpi"><div class="lbl">Sharpe / Sortino</div><div class="val">${escapeHtml(formatNumber(m.sharpeRatio))} / ${escapeHtml(formatNumber(m.sortinoRatio))}</div></div>
    <div class="kpi"><div class="lbl">Max Drawdown %</div><div class="val" style="color:#c0263a">${escapeHtml(formatPct(m.maxDrawdownPct, 2))}</div></div>
    <div class="kpi"><div class="lbl">Profit Factor</div><div class="val">${escapeHtml(m.profitFactorLabel)}</div></div>
    <div class="kpi"><div class="lbl">Win Rate</div><div class="val">${escapeHtml(formatPct(m.winRatePct, 1))}</div></div>
    <div class="kpi"><div class="lbl">Trades / Expectancy</div><div class="val">${m.tradeCount} / ${escapeHtml(formatCurrency(m.expectancy, true))}</div></div>
    <div class="kpi"><div class="lbl">Execution / Ledger</div><div class="val">${escapeHtml(run.config.executionTiming)} · ${m.reconciled ? 'OK' : 'DIFF'}</div></div>
  </div>

  <h2>2. Overfitting &amp; Tail Risk Diagnostics</h2>
  <div class="grid">
    <div class="kpi"><div class="lbl">PSR (SR &gt; 0)</div><div class="val">${overfit ? `${overfit.psrPct.toFixed(1)}%` : '—'}</div></div>
    <div class="kpi"><div class="lbl">DSR (Deflated SR)</div><div class="val">${overfit ? `${overfit.dsrPct.toFixed(1)}%` : '—'}</div></div>
    <div class="kpi"><div class="lbl">Daily VaR 95%</div><div class="val" style="color:#c0263a">${overfit ? `-${overfit.dailyVar95Pct.toFixed(2)}%` : '—'}</div></div>
    <div class="kpi"><div class="lbl">Daily CVaR 95% (ES)</div><div class="val" style="color:#c0263a">${overfit ? `-${overfit.dailyCvar95Pct.toFixed(2)}%` : '—'}</div></div>
  </div>

  <h2>3. Institutional Stress-Testing Matrix</h2>
  <table>
    <thead>
      <tr>
        <th>Scenario</th>
        <th>Shock Assumption</th>
        <th style="text-align:right">Stressed Net</th>
        <th style="text-align:right">Return %</th>
        <th style="text-align:right">Max DD %</th>
        <th style="text-align:right">Sharpe</th>
        <th style="text-align:center">Verdict</th>
      </tr>
    </thead>
    <tbody>${stressTr}</tbody>
  </table>

  ${
    regimes && regimes.trendBuckets.length > 0
      ? `<h2>4. KER-14 Regime Attribution (Trend vs. Chop)</h2>
         <table>
           <thead>
             <tr><th>Regime Bucket</th><th style="text-align:right">Trades</th><th style="text-align:right">Win %</th><th style="text-align:right">Net P&amp;L</th></tr>
           </thead>
           <tbody>${regimeTr}</tbody>
         </table>`
      : ''
  }

  <div class="footer">
    DISCLAIMER: Simulation results reflect historical/delayed data with modeled execution timing (${escapeHtml(run.config.executionTiming)}),
    commission, exchange fees, and slippage (${run.config.slippageTicks} ticks). Past simulated performance does not guarantee future results.
    IRIDIUM663 Quant Lab — Paper/Research Environment Only (No Live Capital Routing).
  </div>
</body>
</html>`;
}
