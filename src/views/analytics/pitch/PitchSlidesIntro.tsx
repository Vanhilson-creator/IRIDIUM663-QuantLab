import React from 'react';
import type { PitchDeckMeta } from '../../../core/analytics';
import type { BacktestRunSummary, Strategy } from '../../../types/quant';
import { fmtNum, fmtPct, fmtUsd, type PitchPalette } from './pitchStyles';
import type { PitchDeckData } from './usePitchDeckData';

interface SlideProps {
  run: BacktestRunSummary;
  strategy?: Strategy;
  data: PitchDeckData;
  meta: PitchDeckMeta;
  palette: PitchPalette;
}

export const SlideCover: React.FC<SlideProps> = ({ run, strategy, data, meta, palette }) => {
  const m = run.metrics;
  const recon = data.pnlReconciliation;
  const thesis =
    meta.thesisHeadline.trim() ||
    `Rule-based ${strategy?.category?.replace('_', ' ') ?? 'systematic'} strategy on ${run.symbol} (${run.timeframe}) across ${data.trades.length} closed trades.`;

  const levelColor =
    data.scorecard.level === 'Strong'
      ? palette.gain
      : data.scorecard.level === 'Preliminary'
      ? palette.accent
      : palette.loss;

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-6">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.muted }}>
          <span>{meta.firmName.trim() || run.strategyName} · 01 Cover</span>
          <span>
            {run.symbol} · {run.timeframe} · {data.dateRange.label}
          </span>
        </div>

        <div className="pt-4 pb-5 space-y-3" style={{ borderTop: `2px solid ${palette.accent}`, borderBottom: `1px solid ${palette.border}` }}>
          <h1 className="text-[32px] md:text-[42px] font-bold leading-[1.08] tracking-[-0.02em]" style={{ color: palette.text, textWrap: 'balance' }}>
            {run.strategyName}{' '}
            <span className="font-normal font-num text-[20px] md:text-[24px]" style={{ color: palette.muted }}>
              {run.strategyVersion}
            </span>
          </h1>
          <p className="text-[17px] md:text-[20px] font-medium leading-[1.35] max-w-[66ch]" style={{ color: palette.accent }}>
            {thesis}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span
              className="text-[10.5px] font-num px-2 py-1 border"
              style={{
                background: run.sourceType === 'synthetic' ? 'rgba(166,29,36,0.12)' : palette.surfaceAlt,
                borderColor: run.sourceType === 'synthetic' ? palette.loss : palette.border,
                color: run.sourceType === 'synthetic' ? palette.loss : palette.text,
              }}
            >
              Data source: {data.dataSourceLabel}
            </span>
            <span
              className="text-[10.5px] font-num px-2 py-1 border"
              style={{ background: palette.surfaceAlt, borderColor: palette.border, color: palette.muted }}
            >
              Period: {data.dateRange.label}
            </span>
          </div>
        </div>
      </div>

      {/* Headline 4-up KPI strip with separate Closed vs Open P&L */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-px" style={{ background: palette.border, border: `1px solid ${palette.border}` }}>
        <div className="p-4" style={{ background: palette.surface }}>
          <div className="text-[10px] font-num uppercase tracking-[0.06em]" style={{ color: palette.muted }}>
            Total Account P&amp;L
          </div>
          <div className="text-[24px] md:text-[28px] font-bold font-num tabular-nums mt-1.5 leading-none" style={{ color: recon.totalAccountPnl >= 0 ? palette.gain : palette.loss }}>
            {fmtUsd(recon.totalAccountPnl, true)}
          </div>
          <div className="text-[10.5px] font-num mt-2 tabular-nums" style={{ color: palette.dim }}>
            {fmtPct(m.returnPct, 2, true)} · {recon.isReconciled ? 'Reconciled' : `Diff ${recon.diffCents}¢`}
          </div>
        </div>

        <div className="p-4" style={{ background: palette.surface }}>
          <div className="text-[10px] font-num uppercase tracking-[0.06em]" style={{ color: palette.muted }}>
            Closed-Trade P&amp;L
          </div>
          <div className="text-[24px] md:text-[28px] font-bold font-num tabular-nums mt-1.5 leading-none" style={{ color: recon.closedTradePnl >= 0 ? palette.gain : palette.loss }}>
            {fmtUsd(recon.closedTradePnl, true)}
          </div>
          <div className="text-[10.5px] font-num mt-2 tabular-nums" style={{ color: palette.dim }}>
            {data.trades.length} closed trades · Sharpe {fmtNum(m.sharpeRatio)}
          </div>
        </div>

        <div className="p-4" style={{ background: palette.surface }}>
          <div className="text-[10px] font-num uppercase tracking-[0.06em]" style={{ color: palette.muted }}>
            Open-Position P&amp;L
          </div>
          <div className="text-[24px] md:text-[28px] font-bold font-num tabular-nums mt-1.5 leading-none" style={{ color: recon.openPositionPnl === 0 ? palette.text : recon.openPositionPnl > 0 ? palette.gain : palette.loss }}>
            {fmtUsd(recon.openPositionPnl, true)}
          </div>
          <div className="text-[10.5px] font-num mt-2 tabular-nums" style={{ color: palette.dim }}>
            {recon.hasOpenPosition ? `Unrealized (${recon.openPositionQty} unit)` : 'Flat at period end'}
          </div>
        </div>

        <div className="p-4" style={{ background: palette.surface }}>
          <div className="text-[10px] font-num uppercase tracking-[0.06em]" style={{ color: palette.muted }}>
            Evidence Level
          </div>
          <div className="text-[24px] md:text-[28px] font-bold font-num tabular-nums mt-1.5 leading-none" style={{ color: levelColor }}>
            {data.scorecard.level}
          </div>
          <div className="text-[10.5px] font-num mt-2 tabular-nums" style={{ color: palette.dim }}>
            {data.scorecard.counts.pass}/{data.scorecard.counts.total} checks passing
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 text-[11px] font-num" style={{ borderTop: `1px solid ${palette.rule}`, color: palette.muted }}>
        <span>
          Closed + Open = {fmtUsd(recon.reconciledSum, true)} · Max DD: {fmtPct(-Math.abs(m.maxDrawdownPct))} · Holdout: {data.holdoutStatus}
        </span>
        <span>
          {meta.presenterName.trim() ? `${meta.presenterName.trim()}${meta.contactEmail.trim() ? ` · ${meta.contactEmail.trim()}` : ''}` : run.id}
        </span>
      </div>
    </div>
  );
};

export const SlideProblemAndEdge: React.FC<SlideProps> = ({ run, strategy, data, meta, palette }) => {
  const headline =
    meta.thesisHeadline.trim() ||
    `${run.strategyName} targets rule-based execution on ${run.symbol} (${run.timeframe})`;
  const summary = meta.executiveSummary.trim();
  const edge = meta.edgeHypothesis.trim() || strategy?.description?.trim() || '';

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-6">
      <div className="space-y-5">
        <div className="space-y-1.5 pb-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
            02 · Problem &amp; Edge
          </div>
          <h2 className="text-[26px] md:text-[30px] font-bold tracking-[-0.015em] leading-[1.15]" style={{ color: palette.text, textWrap: 'balance' }}>
            {headline}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="p-5 space-y-2.5" style={{ background: palette.surface, border: `1px solid ${palette.border}` }}>
            <div className="text-[10.5px] font-num font-bold uppercase tracking-[0.06em]" style={{ color: palette.accent }}>
              Why the Edge May Exist
            </div>
            {edge ? (
              <p className="text-[15px] leading-[1.65]" style={{ color: palette.text }}>
                {edge}
              </p>
            ) : (
              <p className="text-[13.5px] leading-[1.6]" style={{ color: palette.muted }}>
                Edge hypothesis has not been entered yet. Add your market rationale in Edit Details (who is on the other side of the trade and why the imbalance persists).
              </p>
            )}
          </div>

          <div className="p-5 space-y-2.5" style={{ background: palette.surface, border: `1px solid ${palette.border}` }}>
            <div className="text-[10.5px] font-num font-bold uppercase tracking-[0.06em]" style={{ color: palette.accent }}>
              Scope &amp; Context
            </div>
            {summary ? (
              <p className="text-[15px] leading-[1.65]" style={{ color: palette.text }}>
                {summary}
              </p>
            ) : (
              <p className="text-[13.5px] leading-[1.6]" style={{ color: palette.muted }}>
                Evaluated on {run.symbol} ({run.timeframe}) from {data.dateRange.label} using {data.dataSourceLabel}. Results are hypothetical simulations net of modeled trading costs.
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 text-[10.5px] font-num" style={{ borderTop: `1px solid ${palette.rule}`, color: palette.muted }}>
        <span>Data source: {data.dataSourceLabel}</span>
        <span>Period: {data.dateRange.label}</span>
      </div>
    </div>
  );
};

export const SlideRulesPlainEnglish: React.FC<SlideProps> = ({ run, data, meta, palette }) => {
  const rows = [
    ...data.strategyRulesPlain,
    ...(meta.riskGovernanceNote.trim()
      ? [{ label: 'Risk Controls (Entered)', value: meta.riskGovernanceNote.trim() }]
      : []),
  ];

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-5">
      <div className="space-y-4">
        <div className="space-y-1 pb-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
            03 · Rules in Plain English
          </div>
          <h2 className="text-[26px] font-bold tracking-[-0.015em]" style={{ color: palette.text }}>
            How trades enter, exit, size, and incur modeled costs
          </h2>
        </div>

        <div style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
          <table className="w-full text-[13px]" style={{ borderCollapse: 'collapse' }}>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                  <td className="px-4 py-2.5 w-[240px] font-num text-[11.5px] font-bold uppercase tracking-[0.03em] align-top" style={{ color: palette.accent, background: palette.surfaceAlt }}>
                    {r.label}
                  </td>
                  <td className="px-4 py-2.5 leading-[1.5]" style={{ color: palette.text }}>
                    {r.value}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 text-[10.5px] font-num" style={{ borderTop: `1px solid ${palette.rule}`, color: palette.muted }}>
        <span>Run {run.id} · Seed {run.config.randomSeed || 663} · Engine {run.engineVersion}</span>
        <span>Blank risk control fields are omitted — nothing is assumed.</span>
      </div>
    </div>
  );
};
