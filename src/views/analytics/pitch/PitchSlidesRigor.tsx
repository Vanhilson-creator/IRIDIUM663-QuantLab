import React from 'react';
import { SCORECARD_CRITERIA_LABEL, type PitchDeckMeta } from '../../../core/analytics';
import { fmtNum, fmtPct, fmtUsd, type PitchPalette } from './pitchStyles';
import type { PitchDeckData } from './usePitchDeckData';

interface RigorProps {
  data: PitchDeckData;
  meta: PitchDeckMeta;
  palette: PitchPalette;
}

export const SlideWhyItMightFail: React.FC<RigorProps> = ({ data, meta, palette }) => {
  const items = data.failureModes;

  const badgeColor = (status: string) =>
    status === 'FAIL' ? palette.loss : status === 'WARNING' ? palette.accent : palette.muted;

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-5">
      <div className="space-y-4">
        <div className="space-y-1 pb-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
            06 · Why It Might Fail
          </div>
          <h2 className="text-[24px] md:text-[26px] font-bold tracking-[-0.015em]" style={{ color: palette.text }}>
            {items.length > 0
              ? `${items.length} measured fragility or disclosure item${items.length === 1 ? '' : 's'} to monitor`
              : 'No automated flags triggered — execution & regime risks still apply'}
          </h2>
        </div>

        {items.length > 0 ? (
          <div style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
            <table className="w-full text-[12.5px]" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: palette.surfaceAlt, borderBottom: `1px solid ${palette.border}`, color: palette.accent }}>
                  <th className="px-3.5 py-2 text-left text-[10.5px] font-num uppercase w-[230px]">Risk / Fragility</th>
                  <th className="px-3.5 py-2 text-left text-[10.5px] font-num uppercase">Measured Evidence</th>
                  <th className="px-3.5 py-2 text-center text-[10.5px] font-num uppercase w-[90px]">Flag</th>
                </tr>
              </thead>
              <tbody>
                {items.slice(0, 7).map((f, idx) => (
                  <tr key={`${f.title}-${idx}`} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                    <td className="px-3.5 py-2.5 font-semibold" style={{ color: palette.text }}>{f.title}</td>
                    <td className="px-3.5 py-2.5" style={{ color: palette.muted }}>{f.detail}</td>
                    <td className="px-3.5 py-2.5 text-center font-num font-bold text-[11px]" style={{ color: badgeColor(f.status) }}>
                      {f.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5 text-[14px] leading-[1.6]" style={{ background: palette.surface, border: `1px solid ${palette.border}`, color: palette.muted }}>
            Live market slippage, structural regime shifts, unmodeled liquidity constraints, and correlation breaks can still degrade live performance relative to historical simulations.
          </div>
        )}

        {meta.whyItMightFailNote.trim() && (
          <div className="p-4 text-[13px] leading-[1.6]" style={{ background: palette.surfaceAlt, border: `1px solid ${palette.border}`, color: palette.text }}>
            <strong className="font-num text-[10.5px] uppercase tracking-[0.05em] block mb-1" style={{ color: palette.accent }}>
              Manager Risk Note
            </strong>
            {meta.whyItMightFailNote.trim()}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 text-[10.5px] font-num" style={{ borderTop: `1px solid ${palette.rule}`, color: palette.muted }}>
        <span>Balanced disclosure of measured weaknesses</span>
        <span>See Appendix B for cost stress &amp; concentration tables</span>
      </div>
    </div>
  );
};

export const SlideEvidence: React.FC<{ data: PitchDeckData; palette: PitchPalette }> = ({ data, palette }) => {
  const { psrRes, dsrRes, variantPool, savedConf, wf, holdoutLock, holdoutToIsRatio, scorecard } = data;
  const bs = savedConf?.bsResult;

  const levelColor =
    scorecard.level === 'Strong'
      ? palette.gain
      : scorecard.level === 'Preliminary'
      ? palette.accent
      : palette.loss;

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-5">
      <div className="space-y-4">
        <div className="space-y-1 pb-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
            07 · Evidence
          </div>
          <h2 className="text-[24px] md:text-[26px] font-bold tracking-[-0.015em]" style={{ color: palette.text }}>
            Evidence Scorecard: <span style={{ color: levelColor }}>{scorecard.level}</span>{' '}
            <span className="font-normal font-num text-[15px]" style={{ color: palette.muted }}>
              ({scorecard.counts.pass} pass · {scorecard.counts.warning} warn · {scorecard.counts.fail} fail · {scorecard.counts.missing} missing)
            </span>
          </h2>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-px" style={{ background: palette.border, border: `1px solid ${palette.border}` }}>
          {[
            {
              label: 'PSR (vs SR* = 0)',
              value: data.psrPct !== null ? fmtPct(data.psrPct, 1) : 'Not available',
              sub: psrRes.status === 'ok' ? `T = ${psrRes.t} daily periods` : psrRes.reason,
            },
            {
              label: 'DSR (Deflated Sharpe)',
              value: data.dsrPct !== null ? fmtPct(data.dsrPct, 1) : 'Not available',
              sub: dsrRes.status === 'ok' ? `N=${dsrRes.trialsN}, V=${dsrRes.varianceV.toFixed(5)}, T=${dsrRes.periodsT}` : dsrRes.reason,
            },
            {
              label: 'Walk-Forward Efficiency',
              value: wf.walkForwardEfficiency !== null ? fmtNum(wf.walkForwardEfficiency) : 'Not run',
              sub: wf.pctOosProfitable !== null ? `${fmtPct(wf.pctOosProfitable, 0)} OOS windows positive` : 'Run Walk-Forward in Optimize',
            },
            {
              label: 'Bootstrap Expectancy 95% CI',
              value: bs ? fmtUsd(bs.expectancyUsd.low95, true) : 'Not run',
              sub: bs ? `to ${fmtUsd(bs.expectancyUsd.high95, true)}` : 'Run in Confidence tab',
            },
          ].map((k) => (
            <div key={k.label} className="p-4" style={{ background: palette.surface }}>
              <div className="text-[10px] font-num uppercase tracking-[0.05em]" style={{ color: palette.muted }}>
                {k.label}
              </div>
              <div className="text-[22px] font-bold font-num tabular-nums mt-1.5" style={{ color: palette.text }}>
                {k.value}
              </div>
              <div className="text-[10.5px] font-num mt-1.5" style={{ color: palette.dim }}>
                {k.sub}
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-px" style={{ background: palette.border, border: `1px solid ${palette.border}` }}>
          <div className="px-4 py-3" style={{ background: palette.surface }}>
            <div className="text-[9.5px] font-num uppercase" style={{ color: palette.muted }}>Holdout Status</div>
            <div className="text-[13px] font-num font-bold mt-1" style={{ color: holdoutLock.sealed ? palette.gain : palette.accent }}>
              {data.holdoutStatus}
            </div>
          </div>
          <div className="px-4 py-3" style={{ background: palette.surface }}>
            <div className="text-[9.5px] font-num uppercase" style={{ color: palette.muted }}>Holdout / IS Ratio</div>
            <div className="text-[13px] font-num font-bold mt-1" style={{ color: palette.text }}>
              {holdoutToIsRatio !== null ? `${holdoutToIsRatio.toFixed(2)}x` : 'Not evaluated'}
            </div>
          </div>
          <div className="px-4 py-3" style={{ background: palette.surface }}>
            <div className="text-[9.5px] font-num uppercase" style={{ color: palette.muted }}>Deduplicated Reruns</div>
            <div className="text-[13px] font-num font-bold mt-1" style={{ color: palette.text }}>
              {variantPool.deduplicatedCount} excluded · {data.paramClassification}
            </div>
          </div>
        </div>

        <div className="p-3.5 text-[11.5px] leading-[1.55]" style={{ background: palette.surfaceAlt, border: `1px solid ${palette.border}`, color: palette.muted }}>
          <strong style={{ color: palette.text }}>Methodological Note on N:</strong> N is the raw number of logged variants, not an estimate of independent trials. Correlated variants make this an approximation, and it is unreliable when N is very small. Trials not logged are not counted.
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 text-[10.5px] font-num" style={{ borderTop: `1px solid ${palette.rule}`, color: palette.muted }}>
        <span>{SCORECARD_CRITERIA_LABEL}</span>
        <span>See Appendix C for complete check-by-check table</span>
      </div>
    </div>
  );
};
