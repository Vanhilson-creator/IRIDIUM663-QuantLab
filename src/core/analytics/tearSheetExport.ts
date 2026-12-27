/**
 * Pure one-page Strategy Tear Sheet HTML generator (print-friendly PDF export).
 * Embeds lightweight inline SVG charts (equity curve, underwater drawdown, monthly returns),
 * the full Evidence Scorecard, provenance footer, and generation date. Zero external scripts.
 */
import type { EvidenceScorecardResult } from './evidenceScorecard';
import type { ReconciliationReport, RunHealthReport } from '../../types/quant';

export interface TearSheetChartPoint {
  equity: number;
  drawdownPct: number;
}

export interface TearSheetMonthlyBar {
  label: string;
  netPnl: number;
}

export interface StrategyTearSheetInput {
  runId: string;
  strategyName: string;
  strategyVersion: string;
  symbol: string;
  timeframe: string;
  datasetName: string;
  datasetFingerprint: string;
  codeHash: string;
  parameters: string;
  feesSummary: string;
  seed: number | string;
  engineVersion: string;
  netPnl: number;
  returnPct: number;
  sharpeRatio: number | null;
  maxDrawdownPct: number;
  profitFactor: number | null;
  winRatePct: number;
  tradeCount: number;
  expectancyUsd: number;
  equityPoints: TearSheetChartPoint[];
  monthlyBars: TearSheetMonthlyBar[];
  scorecard: EvidenceScorecardResult;
  generatedAtUtc?: string;
  // Optional Strategy Summary extensions (backwards-compatible)
  warnings?: Array<{ label: string; detail: string; severity: 'warn' | 'bad' }>;
  topStrengths?: Array<{ label: string; measured: string }>;
  topWeaknesses?: Array<{ label: string; measured: string; status: string }>;
  holdoutBoundaryIndex?: number | null;
  holdoutSealed?: boolean;
  holdoutLabel?: string;
  robustnessSummary?: Array<{ label: string; value: string }>;
  propSummary?: Array<{ label: string; value: string }>;
  strategyCard?: {
    rules: Array<{ label: string; value: string }>;
    parameters: Array<{ label: string; value: string }>;
    fees: Array<{ label: string; value: string }>;
  };
  nextTests?: Array<{ priority: string; status: string; title: string; action: string }>;
  healthReport?: RunHealthReport;
  reconciliation?: ReconciliationReport;
}

function esc(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildEquitySvg(
  points: TearSheetChartPoint[],
  holdoutBoundaryIndex?: number | null,
  holdoutSealed?: boolean,
  holdoutLabel?: string
): string {
  const w = 360;
  const h = 100;
  if (points.length < 2) {
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}"><rect width="${w}" height="${h}" fill="#f7f7f7" stroke="#ccc"/><text x="180" y="54" text-anchor="middle" font-size="10" fill="#666">INSUFFICIENT DATA (n=${points.length})</text></svg>`;
  }
  const plotW = holdoutSealed ? w * 0.78 : w;
  const step = points.length > 180 ? Math.ceil(points.length / 180) : 1;
  const sampled =
    step === 1
      ? points.map((p, i) => ({ p, origIdx: i }))
      : points
          .map((p, i) => ({ p, origIdx: i }))
          .filter(({ origIdx }, idx, arr) => idx % step === 0 || origIdx === points.length - 1 || (holdoutBoundaryIndex !== null && holdoutBoundaryIndex !== undefined && arr[idx - 1]?.origIdx < holdoutBoundaryIndex && origIdx >= holdoutBoundaryIndex));
  const minE = [...sampled.map((x) => x.p.equity)].reduce((a, b) => Math.min(a, b), Infinity);
  const maxE = [...sampled.map((x) => x.p.equity)].reduce((a, b) => Math.max(a, b), -Infinity);
  const span = Math.max(1, maxE - minE);
  const path = sampled
    .map((x, i) => {
      const px = (i / Math.max(1, sampled.length - 1)) * (plotW - 8) + 4;
      const py = h - 6 - ((x.p.equity - minE) / span) * (h - 14);
      return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
    })
    .join(' ');
  const endColor = sampled[sampled.length - 1].p.equity >= sampled[0].p.equity ? '#006B35' : '#A81E2B';

  let overlay = '';
  if (holdoutSealed) {
    overlay = `<rect x="${plotW.toFixed(1)}" y="0" width="${(w - plotW).toFixed(1)}" height="${h}" fill="#e5e7eb" fill-opacity="0.85"/>
      <line x1="${plotW.toFixed(1)}" y1="0" x2="${plotW.toFixed(1)}" y2="${h}" stroke="#4b5563" stroke-dasharray="3,2" stroke-width="1"/>
      <text x="${(plotW + (w - plotW) / 2).toFixed(1)}" y="${(h / 2 - 4).toFixed(1)}" text-anchor="middle" font-size="7" font-weight="700" fill="#374151">SEALED</text>
      <text x="${(plotW + (w - plotW) / 2).toFixed(1)}" y="${(h / 2 + 6).toFixed(1)}" text-anchor="middle" font-size="6.5" fill="#4b5563">${esc(holdoutLabel || 'HOLDOUT HIDDEN')}</text>`;
  } else if (holdoutBoundaryIndex !== null && holdoutBoundaryIndex !== undefined && holdoutBoundaryIndex > 0) {
    const bIdx = sampled.findIndex((x) => x.origIdx >= holdoutBoundaryIndex);
    if (bIdx > 0) {
      const bx = (bIdx / Math.max(1, sampled.length - 1)) * (plotW - 8) + 4;
      overlay = `<rect x="${bx.toFixed(1)}" y="0" width="${(w - bx).toFixed(1)}" height="${h}" fill="#b45309" fill-opacity="0.08"/>
        <line x1="${bx.toFixed(1)}" y1="0" x2="${bx.toFixed(1)}" y2="${h}" stroke="#b45309" stroke-dasharray="3,2" stroke-width="1"/>
        <text x="${(bx + 3).toFixed(1)}" y="10" font-size="6.5" font-weight="700" fill="#b45309">HOLDOUT</text>`;
    }
  }

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${w}" height="${h}" fill="#fafafa" stroke="#d1d5db"/>
    ${overlay}
    <path d="${path}" fill="none" stroke="${endColor}" stroke-width="1.6"/>
  </svg>`;
}

function buildDrawdownSvg(
  points: TearSheetChartPoint[],
  holdoutBoundaryIndex?: number | null,
  holdoutSealed?: boolean
): string {
  const w = 360;
  const h = 68;
  if (points.length < 2) {
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}"><rect width="${w}" height="${h}" fill="#f7f7f7" stroke="#ccc"/></svg>`;
  }
  const plotW = holdoutSealed ? w * 0.78 : w;
  const step = points.length > 180 ? Math.ceil(points.length / 180) : 1;
  const sampled =
    step === 1
      ? points.map((p, i) => ({ p, origIdx: i }))
      : points
          .map((p, i) => ({ p, origIdx: i }))
          .filter(({ origIdx }, idx) => idx % step === 0 || origIdx === points.length - 1);
  const maxDd = [1, ...sampled.map((x) => Math.abs(x.p.drawdownPct))].reduce((a, b) => Math.max(a, b), -Infinity);
  const poly = sampled
    .map((x, i) => {
      const px = (i / Math.max(1, sampled.length - 1)) * (plotW - 8) + 4;
      const py = 4 + (Math.abs(x.p.drawdownPct) / maxDd) * (h - 10);
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    })
    .join(' ');
  const endX = plotW - 4;
  let overlay = '';
  if (holdoutSealed) {
    overlay = `<rect x="${plotW.toFixed(1)}" y="0" width="${(w - plotW).toFixed(1)}" height="${h}" fill="#e5e7eb" fill-opacity="0.85"/>
      <line x1="${plotW.toFixed(1)}" y1="0" x2="${plotW.toFixed(1)}" y2="${h}" stroke="#4b5563" stroke-dasharray="3,2" stroke-width="1"/>`;
  } else if (holdoutBoundaryIndex !== null && holdoutBoundaryIndex !== undefined && holdoutBoundaryIndex > 0) {
    const bIdx = sampled.findIndex((x) => x.origIdx >= holdoutBoundaryIndex);
    if (bIdx > 0) {
      const bx = (bIdx / Math.max(1, sampled.length - 1)) * (plotW - 8) + 4;
      overlay = `<line x1="${bx.toFixed(1)}" y1="0" x2="${bx.toFixed(1)}" y2="${h}" stroke="#b45309" stroke-dasharray="3,2" stroke-width="1"/>`;
    }
  }
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${w}" height="${h}" fill="#fafafa" stroke="#d1d5db"/>
    ${overlay}
    <polygon points="4,4 ${poly} ${endX.toFixed(1)},4" fill="#A81E2B" fill-opacity="0.25" stroke="#A81E2B" stroke-width="1.1"/>
  </svg>`;
}

function buildMonthlySvg(bars: TearSheetMonthlyBar[]): string {
  const w = 360;
  const h = 100;
  if (bars.length === 0) {
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}"><rect width="${w}" height="${h}" fill="#f7f7f7" stroke="#ccc"/><text x="180" y="54" text-anchor="middle" font-size="10" fill="#666">NO MONTHLY DATA</text></svg>`;
  }
  const recent = bars.slice(-18);
  const maxAbs = [1, ...recent.map((b) => Math.abs(b.netPnl))].reduce((a, b) => Math.max(a, b), -Infinity);
  const bw = (w - 16) / recent.length;
  const midY = h / 2;
  const rects = recent
    .map((b, i) => {
      const bh = (Math.abs(b.netPnl) / maxAbs) * (midY - 8);
      const x = 8 + i * bw + 1;
      const y = b.netPnl >= 0 ? midY - bh : midY;
      const fill = b.netPnl >= 0 ? '#006B35' : '#A81E2B';
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(2, bw - 2).toFixed(1)}" height="${Math.max(1, bh).toFixed(1)}" fill="${fill}"/>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${w}" height="${h}" fill="#fafafa" stroke="#d1d5db"/>
    <line x1="4" y1="${midY}" x2="${w - 4}" y2="${midY}" stroke="#9ca3af" stroke-width="0.8"/>
    ${rects}
  </svg>`;
}

function buildKvTable(title: string, rows?: Array<{ label: string; value: string }>): string {
  if (!rows || rows.length === 0) return '';
  const body = rows
    .map((r) => `<tr><td style="width:42%;color:#444">${esc(r.label)}</td><td style="font-weight:600">${esc(r.value)}</td></tr>`)
    .join('');
  return `<div><div class="chart-title">${esc(title)}</div><table><tbody>${body}</tbody></table></div>`;
}

export function buildOnePageTearSheetHtml(input: StrategyTearSheetInput): string {
  const generated = input.generatedAtUtc ?? new Date().toISOString();
  const levelColor =
    input.scorecard.level === 'Strong'
      ? '#006B35'
      : input.scorecard.level === 'Preliminary'
      ? '#b45309'
      : '#A81E2B';

  const statusColor = (st: string) =>
    st === 'PASS' ? '#006B35' : st === 'WARNING' ? '#b45309' : st === 'FAIL' ? '#A81E2B' : '#4b5563';

  const rowsHtml = input.scorecard.checks
    .map(
      (c) => `<tr>
        <td>${esc(c.category)}</td>
        <td>${esc(c.label)}</td>
        <td style="text-align:right;font-weight:600">${esc(c.measured)}</td>
        <td style="text-align:right;color:#444">${esc(c.threshold)}</td>
        <td style="text-align:center;font-weight:700;color:${statusColor(c.status)}">${esc(c.status)}</td>
      </tr>`
    )
    .join('');

  const warningsHtml =
    input.warnings && input.warnings.length > 0
      ? `<div class="warn-strip">${input.warnings
          .map(
            (w) =>
              `<div class="warn-item" style="border-color:${w.severity === 'bad' ? '#A81E2B' : '#b45309'};color:${w.severity === 'bad' ? '#A81E2B' : '#92400e'}"><strong>${esc(w.label)}:</strong> ${esc(w.detail)}</div>`
          )
          .join('')}</div>`
      : '';

  const verdictSwHtml =
    (input.topStrengths && input.topStrengths.length > 0) ||
    (input.topWeaknesses && input.topWeaknesses.length > 0)
      ? `<div class="charts">
          <div>
            <div class="chart-title">Top Strengths (PASS)</div>
            <table><tbody>${
              input.topStrengths && input.topStrengths.length > 0
                ? input.topStrengths
                    .map((s) => `<tr><td>${esc(s.label)}</td><td style="text-align:right;font-weight:700;color:#006B35">${esc(s.measured)}</td></tr>`)
                    .join('')
                : `<tr><td colspan="2" style="color:#666">No passing checks yet.</td></tr>`
            }</tbody></table>
          </div>
          <div>
            <div class="chart-title">Top Weaknesses (FAIL / WARN)</div>
            <table><tbody>${
              input.topWeaknesses && input.topWeaknesses.length > 0
                ? input.topWeaknesses
                    .map((w) => `<tr><td>${esc(w.label)}</td><td style="text-align:right;font-weight:700;color:${statusColor(w.status)}">${esc(w.measured)} (${esc(w.status)})</td></tr>`)
                    .join('')
                : `<tr><td colspan="2" style="color:#666">No failed or warning checks.</td></tr>`
            }</tbody></table>
          </div>
        </div>`
      : '';

  const robustAndPropHtml =
    (input.robustnessSummary && input.robustnessSummary.length > 0) ||
    (input.propSummary && input.propSummary.length > 0)
      ? `<div class="charts">
          ${buildKvTable('Robustness Summary', input.robustnessSummary)}
          ${buildKvTable('Prop Firm Check', input.propSummary)}
        </div>`
      : '';

  const strategyCardHtml = input.strategyCard
    ? `<div class="charts">
        ${buildKvTable('Strategy Rules', input.strategyCard.rules)}
        <div>
          ${buildKvTable('Parameters', input.strategyCard.parameters)}
          ${buildKvTable('Fees & Execution', input.strategyCard.fees)}
        </div>
      </div>`
    : '';

  const nextTestsHtml =
    input.nextTests && input.nextTests.length > 0
      ? `<div class="chart-title">What to Test Next (Fixed Rules)</div>
        <table>
          <thead><tr><th style="width:10%">Priority</th><th style="width:28%">Check</th><th>Recommended Next Test</th></tr></thead>
          <tbody>${input.nextTests
            .slice(0, 8)
            .map(
              (n) => `<tr>
                <td style="font-weight:700;color:${statusColor(n.status)}">${esc(n.priority)}</td>
                <td style="font-weight:600">${esc(n.title)}</td>
                <td>${esc(n.action)}</td>
              </tr>`
            )
            .join('')}</tbody>
        </table>`
      : '';

  const noTrades = input.tradeCount === 0;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Strategy Tear Sheet — ${esc(input.strategyName)} (${esc(input.runId)})</title>
<style>
  @page { size: letter portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: "IBM Plex Mono", "Courier New", monospace; background: #fff; color: #111; margin: 0; padding: 14px; font-size: 9.5px; line-height: 1.3; }
  .hdr { display:flex; justify-content:space-between; align-items:flex-end; border-bottom:2px solid #111; padding-bottom:6px; margin-bottom:8px; }
  .hdr h1 { font-size:14px; margin:0; letter-spacing:0.04em; }
  .hdr .sub { font-size:9px; color:#444; margin-top:2px; }
  .badge { border:2px solid ${levelColor}; color:${levelColor}; padding:3px 8px; font-weight:700; font-size:11px; text-transform:uppercase; }
  .warn-strip { display:flex; flex-direction:column; gap:3px; margin-bottom:8px; }
  .warn-item { border:1px solid #b45309; background:#fffbeb; padding:3px 6px; font-size:8.5px; }
  .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:5px; margin-bottom:8px; }
  .kpi { border:1px solid #d1d5db; padding:4px 6px; }
  .kpi .l { font-size:8px; color:#555; text-transform:uppercase; }
  .kpi .v { font-size:11.5px; font-weight:700; margin-top:1px; }
  .charts { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px; }
  .chart-title { font-size:8.5px; font-weight:700; text-transform:uppercase; background:#111; color:#FFA028; padding:2px 5px; margin-bottom:2px; }
  table { width:100%; border-collapse:collapse; font-size:8.5px; margin-bottom:6px; }
  th, td { border:1px solid #d1d5db; padding:3px 5px; vertical-align:top; }
  th { background:#f3f4f6; text-align:left; font-size:8px; text-transform:uppercase; }
  .disc { border:1px solid #111; background:#f9fafb; padding:5px 7px; font-size:8.5px; font-weight:600; margin:6px 0; }
  .prov { border-top:1px solid #9ca3af; padding-top:5px; font-size:7.8px; color:#444; word-break:break-all; }
</style>
</head>
<body>
  <div class="hdr">
    <div>
      <h1>STRATEGY TEAR SHEET — ${esc(input.strategyName)} (${esc(input.strategyVersion)})</h1>
      <div class="sub">RUN: ${esc(input.runId)} · ${esc(input.symbol)} ${esc(input.timeframe)} · DATASET: ${esc(input.datasetName)} · DATE: ${esc(generated.slice(0, 10))}</div>
    </div>
    <div class="badge">EVIDENCE: ${esc(input.scorecard.level)}</div>
  </div>

  ${warningsHtml}

  <div class="kpis">
    <div class="kpi"><div class="l">Net P&amp;L</div><div class="v" style="color:${input.netPnl >= 0 ? '#006B35' : '#A81E2B'}">${noTrades ? 'N/A (0 trades)' : `${input.netPnl >= 0 ? '+' : '−'}$${Math.abs(input.netPnl).toFixed(2)}`}</div></div>
    <div class="kpi"><div class="l">Return %</div><div class="v">${input.returnPct.toFixed(2)}%</div></div>
    <div class="kpi"><div class="l">Sharpe</div><div class="v">${input.sharpeRatio !== null ? input.sharpeRatio.toFixed(2) : 'Not available'}</div></div>
    <div class="kpi"><div class="l">Max Drawdown %</div><div class="v" style="color:#A81E2B">${input.maxDrawdownPct.toFixed(2)}%</div></div>
    <div class="kpi"><div class="l">Profit Factor</div><div class="v">${input.profitFactor !== null ? input.profitFactor.toFixed(2) : 'Not available'}</div></div>
    <div class="kpi"><div class="l">Win Rate</div><div class="v">${noTrades ? 'Not available' : `${input.winRatePct.toFixed(1)}%`}</div></div>
    <div class="kpi"><div class="l">Trades</div><div class="v">${input.tradeCount}</div></div>
    <div class="kpi"><div class="l">Expectancy / Trade</div><div class="v">${noTrades ? 'Not available' : `${input.expectancyUsd >= 0 ? '+' : '−'}$${Math.abs(input.expectancyUsd).toFixed(2)}`}</div></div>
  </div>

  ${verdictSwHtml}

  <div class="charts">
    <div>
      <div class="chart-title">Equity Curve &amp; Underwater Drawdown</div>
      ${buildEquitySvg(input.equityPoints, input.holdoutBoundaryIndex, input.holdoutSealed, input.holdoutLabel)}
      ${buildDrawdownSvg(input.equityPoints, input.holdoutBoundaryIndex, input.holdoutSealed)}
    </div>
    <div>
      <div class="chart-title">Monthly Net P&amp;L (Recent 18 Months)</div>
      ${buildMonthlySvg(input.monthlyBars)}
      <div style="font-size:8px;color:#444;margin-top:4px;border:1px solid #d1d5db;padding:4px 6px;">
        <strong>Scorecard Summary:</strong> PASS ${input.scorecard.counts.pass} · WARN ${input.scorecard.counts.warning} · FAIL ${input.scorecard.counts.fail} · MISSING ${input.scorecard.counts.missing}<br/>
        <strong>Criteria Note:</strong> ${esc(input.scorecard.criteriaLabel)}
      </div>
    </div>
  </div>

  ${robustAndPropHtml}
  ${strategyCardHtml}

  <div class="chart-title">Evidence Scorecard</div>
  <table>
    <thead>
      <tr>
        <th style="width:14%">Group</th>
        <th style="width:38%">Check</th>
        <th style="width:18%;text-align:right">Measured</th>
        <th style="width:20%;text-align:right">Threshold</th>
        <th style="width:10%;text-align:center">Status</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>

  ${nextTestsHtml}

  ${
    input.healthReport
      ? `<div class="chart-title">Data &amp; Run Health (${esc(input.healthReport.overall.toUpperCase())} — PASS ${input.healthReport.counts.passed} · WARN ${input.healthReport.counts.warn} · FAIL ${input.healthReport.counts.failed} · N/C ${input.healthReport.counts.notChecked})</div>
        <table>
          <thead><tr><th style="width:14%">Status</th><th style="width:28%">Check</th><th style="width:58%">Summary</th></tr></thead>
          <tbody>${input.healthReport.items
            .map((item) => {
              const col =
                item.status === 'passed'
                  ? '#006B35'
                  : item.status === 'warn'
                    ? '#b45309'
                    : item.status === 'failed'
                      ? '#A81E2B'
                      : '#6b7280';
              return `<tr><td style="font-weight:700;color:${col}">${esc(item.status.replace('_', ' ').toUpperCase())}</td><td>${esc(item.label)}</td><td>${esc(item.summary)}</td></tr>`;
            })
            .join('')}</tbody>
        </table>`
      : ''
  }
  ${
    input.reconciliation
      ? `<div style="font-size:8px;border:1px solid #d1d5db;padding:4px 6px;margin-bottom:6px;background:#fafafa;">
          <strong>Equity Reconciliation:</strong>
          Start $${input.reconciliation.startingCapital.toFixed(2)} + Closed $${input.reconciliation.closedNetPnl.toFixed(2)} + Open $${input.reconciliation.openUnrealisedPnl.toFixed(2)} + Other Cash $${input.reconciliation.otherCashItems.toFixed(2)} = $${input.reconciliation.expectedFinalEquity.toFixed(2)}
          (Actual $${input.reconciliation.finalEquity.toFixed(2)}, diff ${input.reconciliation.diffCents}¢, costs once: ${input.reconciliation.costsChargedOnce ? 'YES' : 'NO'}).
        </div>`
      : ''
  }

  <div class="disc">${esc(input.scorecard.disclaimer)}</div>

  <div class="prov">
    <strong>PROVENANCE:</strong>
    DATA HASH: ${esc(input.datasetFingerprint.slice(0, 16))} |
    CODE REV: ${esc(input.codeHash.slice(0, 16))} |
    PARAMS: ${esc(input.parameters)} |
    FEES: ${esc(input.feesSummary)} |
    SEED: ${esc(String(input.seed))} |
    ENGINE: ${esc(input.engineVersion)} |
    GENERATED: ${esc(generated)}
  </div>
</body>
</html>`;
}
