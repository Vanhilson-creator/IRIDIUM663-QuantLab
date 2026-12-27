import {
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar,
  ResearchReport,
  Trade,
} from '../types/quant';
import { formatCurrency, formatNumber, formatPct } from './math';

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function tradesToCsv(trades: Trade[]): string {
  const header = [
    'trade_id',
    'symbol',
    'side',
    'qty',
    'entry_time_utc',
    'exit_time_utc',
    'entry_price',
    'exit_price',
    'points',
    'gross_pnl',
    'commission',
    'exchange_fee',
    'slippage_cost',
    'total_fees',
    'swap',
    'net_pnl',
    'mae_currency',
    'mfe_currency',
    'r_multiple',
    'holding_minutes',
    'exit_reason',
    'ambiguous_bar',
    'session',
    'volatility_regime',
  ];
  const rows = trades.map((t) =>
    [
      t.id,
      t.symbol,
      t.side,
      t.quantity,
      t.entryTimeUtc,
      t.exitTimeUtc,
      t.entryPrice,
      t.exitPrice,
      t.points,
      t.grossPnl.toFixed(2),
      t.commission.toFixed(2),
      t.exchangeFee.toFixed(2),
      t.slippageCost.toFixed(2),
      t.totalFees.toFixed(2),
      (t.swap ?? 0).toFixed(2),
      t.netPnl.toFixed(2),
      t.maeCurrency.toFixed(2),
      t.mfeCurrency.toFixed(2),
      t.rMultiple ?? '',
      t.holdingMinutes,
      `"${t.exitReason.replace(/"/g, '""')}"`,
      t.ambiguousBar,
      t.sessionId,
      t.volatilityRegime,
    ].join(',')
  );
  return [header.join(','), ...rows].join('\n');
}

export function barsToCsv(bars: Bar[]): string {
  const header = 'timestamp_utc,open,high,low,close,volume,session_id,contract_code,quality_flags';
  const rows = bars.map(
    (b) =>
      `${b.timestampUtc},${b.open},${b.high},${b.low},${b.close},${b.volume},${b.sessionId},${b.contractCode || ''},"${(b.qualityFlags || []).join('|')}"`
  );
  return [header, ...rows].join('\n');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateHtmlReport(
  report: ResearchReport,
  run: BacktestRunSummary,
  artifacts: BacktestRunArtifacts | null
): string {
  const m = run.metrics;
  const isCfd = run.spreadSource !== undefined;
  const isEquity = Boolean(run.provider === 'alpaca' || run.assetClass === 'equity' || run.assetClass === 'etf' || run.equityExecutionSummary);
  const eqSum = run.equityExecutionSummary;
  const trades = artifacts?.trades || [];
  const totalSwap = trades.reduce((acc, t) => acc + (t.swap ?? 0), 0);
  const fmtPx = (px: number) => (Math.abs(px) > 0 && Math.abs(px) < 10 ? px.toFixed(5) : px.toFixed(2));
  const tradesRows = trades
    .slice(0, 120)
    .map(
      (t) => `<tr>
        <td>${escapeHtml(t.id)}</td>
        <td>${escapeHtml(t.side.toUpperCase())}</td>
        <td>${t.quantity}</td>
        <td>${escapeHtml(t.entryTimeUtc.slice(0, 16).replace('T', ' '))}</td>
        <td>${escapeHtml(t.exitTimeUtc.slice(0, 16).replace('T', ' '))}</td>
        <td class="num">${fmtPx(t.entryPrice)}</td>
        <td class="num">${fmtPx(t.exitPrice)}</td>
        <td class="num">${formatCurrency(t.totalFees)}</td>
        ${isCfd || isEquity || Math.abs(totalSwap) > 0.0001 ? `<td class="num ${(t.swap ?? 0) >= 0 ? '' : 'neg'}">${formatCurrency(t.swap ?? 0, true)}</td>` : ''}
        <td class="num ${t.netPnl >= 0 ? 'pos' : 'neg'}">${formatCurrency(t.netPnl, true)}</td>
        <td>${escapeHtml(t.exitReason)}</td>
      </tr>`
    )
    .join('\n');

  const spreadPolicyText = isCfd
    ? `${(run.spreadSource || run.config.spreadSource || 'bar').toUpperCase()}${
        run.config.spreadSource === 'floor' && run.config.spreadFloor !== undefined
          ? ` (floor ${run.config.spreadFloor})`
          : ''
      }${
        run.config.spreadSource === 'fixed' && run.config.fixedSpread !== undefined
          ? ` (${run.config.fixedSpread})`
          : ''
      } ×${run.spreadMultiplier ?? run.config.spreadMultiplier ?? 1}`
    : '';

  const warningsHtml = m.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('');
  const eqLimitsHtml = isEquity && eqSum?.modelingLimitations?.length
    ? `<h2>3a. Equity Historical-Bar Modeling Limitations</h2><ul>${eqSum.modelingLimitations.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(report.title)} — IRIDIUM663 QUANT LAB</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0F172A; max-width: 1020px; margin: 32px auto; padding: 0 24px; line-height: 1.5; }
  header { border-bottom: 2px solid ${isEquity ? '#818CF8' : isCfd ? '#38BDF8' : '#FF9900'}; padding-bottom: 12px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-end; }
  h1 { font-size: 22px; margin: 0; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: #334155; border-bottom: 1px solid #CBD5E1; padding-bottom: 4px; margin-top: 28px; }
  .meta { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: #475569; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 14px 0; }
  .kpi { border: 1px solid #CBD5E1; padding: 10px 12px; border-radius: 3px; }
  .kpi .lbl { font-size: 11px; color: #64748B; }
  .kpi .val { font-family: ui-monospace, Menlo, monospace; font-size: 16px; font-weight: 600; margin-top: 2px; }
  .pos { color: #15803D; }
  .neg { color: #B91C1C; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; font-family: ui-monospace, Menlo, monospace; margin-top: 10px; }
  th, td { border-bottom: 1px solid #E2E8F0; padding: 5px 6px; text-align: left; }
  th { background: #F1F5F9; font-weight: 600; }
  .num { text-align: right; }
  .caution { background: #FFFBEB; border: 1px solid #FCD34D; padding: 10px 14px; font-size: 12px; margin: 14px 0; }
  @media print { body { margin: 10px; } }
</style>
</head>
<body>
<header>
  <div>
    <div class="meta">IRIDIUM663 QUANT LAB · ${isEquity ? 'US EQUITIES & ETFS ' : isCfd ? 'CFD ' : ''}RESEARCH REPORT</div>
    <h1>${escapeHtml(report.title)}</h1>
  </div>
  <div class="meta" style="text-align:right">
    Run ID: ${escapeHtml(run.id)}<br/>
    Generated: ${escapeHtml(report.createdAtUtc.slice(0, 19).replace('T', ' '))}Z
  </div>
</header>

<div class="caution">
  <strong>Statistical Caution (Blueprint §5.4):</strong> A strategy's backtest is evidence conditional on its data, assumptions, and testing process; it is not proof of future profitability.
  ${warningsHtml ? `<ul>${warningsHtml}</ul>` : ''}
</div>

<h2>1. Hypothesis</h2>
<p>${escapeHtml(report.hypothesisText)}</p>

<h2>2. Data & Reproducibility Manifest</h2>
<table>
  <tr><th>Dataset</th><td>${escapeHtml(run.datasetName)} (${escapeHtml(run.sourceType)})</td><th>Timeframe / Symbol</th><td>${escapeHtml(run.symbol)} · ${escapeHtml(run.timeframe)}</td></tr>
  <tr><th>Dataset Fingerprint</th><td>${escapeHtml(run.datasetFingerprint)}</td><th>Strategy Code Hash</th><td>${escapeHtml(run.strategyCodeHash)}</td></tr>
  <tr><th>Strategy Version</th><td>${escapeHtml(run.strategyName)} v${escapeHtml(run.strategyVersion)}</td><th>Engine Version</th><td>${escapeHtml(run.engineVersion)}</td></tr>
  <tr><th>Execution Timing</th><td>${escapeHtml(run.config.executionTiming)}</td><th>Same-Bar Ambiguity</th><td>${escapeHtml(run.config.ambiguousBarRule)}</td></tr>
  <tr><th>Costs</th><td>${
    isEquity && eqSum
      ? `US Equities · Comm ${formatCurrency(eqSum.commissions)} · Reg (SEC/TAF/CAT) ${formatCurrency(eqSum.regFees)} · Div ${formatCurrency(eqSum.dividendsNet, true)} · Borrow ${formatCurrency(eqSum.borrowCost)}`
      : isCfd
      ? `CFD Bid/Ask · Spread: ${escapeHtml(spreadPolicyText)} · Comm $${run.config.commissionPerSide}/lot/side · Total Swap ${formatCurrency(totalSwap, true)}`
      : `Comm $${run.config.commissionPerSide}/side · Exch $${run.config.exchangeFeePerSide}/side · Slip ${run.config.slippageTicks} ticks`
  }</td><th>Seed</th><td>${run.config.randomSeed}</td></tr>
  ${isEquity ? `<tr><th>Alpaca Provenance</th><td>Feed: ${escapeHtml((run.alpacaFeed || 'sip').toUpperCase())} · Adj: ${escapeHtml(run.alpacaAdjustment || 'raw')} · Session: ${escapeHtml(run.equitySession || 'RTH')}</td><th>Margin / Holdout</th><td>Rule 4210 (No $25k PDT) · ${run.holdoutEnforced ? `Holdout sealed (${run.holdoutExcludedCount ?? 0} bars excl.)` : 'Full/Unsealed'}</td></tr>` : ''}
  ${isCfd ? `<tr><th>Desk Mode</th><td>CFD (Bid/Ask · Instrument ${escapeHtml(run.instrumentId)})</td><th>Total Swap Drag</th><td class="${totalSwap >= 0 ? 'pos' : 'neg'}">${formatCurrency(totalSwap, true)}</td></tr>` : ''}
</table>

<h2>3. Results & Reconciliation</h2>
<div class="grid">
  <div class="kpi"><div class="lbl">Net P&L</div><div class="val ${m.netPnl >= 0 ? 'pos' : 'neg'}">${formatCurrency(m.netPnl, true)}</div></div>
  <div class="kpi"><div class="lbl">Return %</div><div class="val ${m.returnPct >= 0 ? 'pos' : 'neg'}">${formatPct(m.returnPct, 2, true)}</div></div>
  <div class="kpi"><div class="lbl">Sharpe Ratio</div><div class="val">${formatNumber(m.sharpeRatio)}</div></div>
  <div class="kpi"><div class="lbl">Sortino Ratio</div><div class="val">${formatNumber(m.sortinoRatio)}</div></div>
  <div class="kpi"><div class="lbl">Max Drawdown</div><div class="val neg">${formatPct(m.maxDrawdownPct, 2)} (${formatCurrency(m.maxDrawdownAbs)})</div></div>
  <div class="kpi"><div class="lbl">Profit Factor</div><div class="val">${escapeHtml(m.profitFactorLabel)}</div></div>
  <div class="kpi"><div class="lbl">Win Rate (n=${m.tradeCount})</div><div class="val">${formatPct(m.winRatePct, 1)}</div></div>
  <div class="kpi"><div class="lbl">Ledger Reconciled</div><div class="val ${m.reconciled ? 'pos' : 'neg'}">${m.reconciled ? `YES (${m.reconciliationDiffCents}¢ diff)` : `CHECK (${m.reconciliationDiffCents}¢ diff)`}</div></div>
</div>
${
  m.reconciliation
    ? `<p class="meta">Equity Proof: Start ${formatCurrency(m.reconciliation.startingCapital)} + Closed ${formatCurrency(m.reconciliation.closedNetPnl, true)} + Open ${formatCurrency(m.reconciliation.openUnrealisedPnl, true)} + Other Cash ${formatCurrency(m.reconciliation.otherCashItems, true)} = ${formatCurrency(m.reconciliation.expectedFinalEquity)} (Actual ${formatCurrency(m.reconciliation.finalEquity)} · Fill Fees ${formatCurrency(m.reconciliation.fillFeeSum)} vs Accounted ${formatCurrency(m.reconciliation.accountedFeeSum)} · Costs Once: ${m.reconciliation.costsChargedOnce ? 'YES' : 'NO'}).</p>`
    : ''
}
${eqLimitsHtml}
${
  m.healthReport
    ? `<h2>3b. Data & Run Health (${escapeHtml(m.healthReport.overall.toUpperCase())})</h2>
      <table>
        <thead><tr><th>Status</th><th>Check</th><th>Summary</th></tr></thead>
        <tbody>${m.healthReport.items
          .map(
            (item) => `<tr>
              <td class="${item.status === 'passed' ? 'pos' : item.status === 'failed' ? 'neg' : ''}"><strong>${escapeHtml(item.status.replace('_', ' ').toUpperCase())}</strong></td>
              <td>${escapeHtml(item.label)}</td>
              <td>${escapeHtml(item.summary)}</td>
            </tr>`
          )
          .join('\n')}</tbody>
      </table>`
    : ''
}

<h2>4. Methodology & Explicit Assumptions</h2>
<p><strong>Methodology:</strong> ${escapeHtml(report.methodologyText)}</p>
<p><strong>Assumptions:</strong> ${escapeHtml(report.assumptionsText)}</p>
<p><strong>Annualisation Basis:</strong> ${escapeHtml(m.annualisationNote)} (risk-free rate: ${run.config.riskFreeRatePct}%).</p>

<h2>5. Limitations</h2>
<p>${escapeHtml(report.limitationsText)}</p>

<h2>6. Conclusion</h2>
<p>${escapeHtml(report.conclusionText)}</p>

<h2>7. Trade Ledger Sample (first ${Math.min(120, trades.length)} of ${trades.length})</h2>
<table>
  <thead><tr><th>ID</th><th>Side</th><th>Qty</th><th>Entry UTC</th><th>Exit UTC</th><th class="num">Entry</th><th class="num">Exit</th><th class="num">Fees</th>${isCfd || Math.abs(totalSwap) > 0.0001 ? '<th class="num">Swap</th>' : ''}<th class="num">Net P&L</th><th>Exit Reason</th></tr></thead>
  <tbody>${tradesRows}</tbody>
</table>
</body>
</html>`;
}
