import React, { useState } from 'react';
import { DataTable, MetricRow, Panel, SmallSampleBanner, type DataTableColumn } from '../../components/terminal';
import {
  DSR_TRIALS_DISCLOSURE,
  type DsrResult,
  type LoggedVariantRecord,
  type PsrResult,
} from '../../core/analytics';

interface ConfidencePsrDsrPanelProps {
  periodsPerYear: number | null;
  srStarAnnualized: number;
  onChangeSrStarAnnualized: (v: number) => void;
  psrResult: PsrResult;
  dsrResult: DsrResult;
  variants: LoggedVariantRecord[];
  excludedDateMismatchCount: number;
  excludedSplitCount?: number;
  deduplicatedCount?: number;
  returnSkew: number | null;
  returnNonExcessKurt: number | null;
  returnStd: number | null;
  periodsT: number;
  grouping?: 'cme_trade_date' | 'utc_date';
}

export const ConfidencePsrDsrPanel: React.FC<ConfidencePsrDsrPanelProps> = ({
  periodsPerYear,
  srStarAnnualized,
  onChangeSrStarAnnualized,
  psrResult,
  dsrResult,
  variants,
  excludedDateMismatchCount,
  excludedSplitCount = 0,
  deduplicatedCount = 0,
  returnSkew,
  returnNonExcessKurt,
  returnStd,
  periodsT,
  grouping,
}) => {
  const [auditOpen, setAuditOpen] = useState(false);

  const auditCols: DataTableColumn<LoggedVariantRecord>[] = [
    { key: 'source', label: 'Src', align: 'left', sortValue: (r) => r.source, render: (r) => r.source.toUpperCase() },
    { key: 'label', label: 'Variant / Run', align: 'left', sortValue: (r) => r.label, render: (r) => r.label },
    { key: 'dateRangeKey', label: 'Range / Split', align: 'left', sortValue: (r) => r.dateRangeKey, render: (r) => r.dateRangeKey },
    {
      key: 'annualizedSharpe',
      label: 'Ann SR',
      align: 'right',
      sortValue: (r) => r.annualizedSharpe ?? -1e9,
      render: (r) => (r.annualizedSharpe !== null && Number.isFinite(r.annualizedSharpe) ? r.annualizedSharpe.toFixed(3) : 'NON-FINITE'),
    },
    {
      key: 'perPeriodSharpe',
      label: 'Period SR',
      align: 'right',
      sortValue: (r) => (Number.isFinite(r.perPeriodSharpe) ? r.perPeriodSharpe : -1e9),
      render: (r) => (Number.isFinite(r.perPeriodSharpe) ? r.perPeriodSharpe.toFixed(5) : 'NON-FINITE'),
    },
    {
      key: 'finite',
      label: 'State',
      align: 'center',
      sortValue: (r) => (Number.isFinite(r.perPeriodSharpe) ? 1 : 0),
      render: (r) => {
        const ok = Number.isFinite(r.perPeriodSharpe);
        return (
          <span
            className="font-num text-[9px] font-bold px-1 border"
            style={{ color: ok ? 'var(--t-gain)' : 'var(--t-loss)', borderColor: ok ? 'var(--t-gain)' : 'var(--t-loss)' }}
          >
            {ok ? 'FINITE' : 'INVALID'}
          </span>
        );
      },
    },
  ];
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
      <Panel
        code="PSR"
        title="Probabilistic Sharpe Ratio (PSR)"
        caption="Good shape: PSR well above 0.95 against SR* = 0; bad shape: below 0.80 indicating sample return noise may explain the observed Sharpe."
        info={{
          title: 'Probabilistic Sharpe Ratio (PSR)',
          whatItIs: 'Probability that the true per-period Sharpe ratio exceeds a benchmark threshold SR* after adjusting for track-record length, skewness, and kurtosis.',
          formula: 'PSR(SR*) = Φ( (SR − SR*) × √(T − 1) / √(1 − skew×SR + ((kurt − 1)/4)×SR²) ), kurt = non-excess',
          howToRead: 'Values close to 1.00 (≥ 0.95) indicate stronger statistical evidence that SR exceeds SR*. Uses Φ(z) = 1 − Φ(−z) for negative z.',
          commonTrap: 'Assuming T is number of trades rather than return periods, or forgetting negative skewness and fat tails inflate uncertainty.',
        }}
        headerRight={
          <label className="flex items-center gap-1 text-[9.5px] font-num uppercase text-[var(--t-muted)]">
            SR* (ann.)
            <input
              type="number"
              step="0.1"
              value={srStarAnnualized}
              onChange={(e) => onChangeSrStarAnnualized(Number(e.target.value) || 0)}
              className="term-input w-16 py-0.5 text-right"
            />
          </label>
        }
      >
        {periodsPerYear === null ? (
          <SmallSampleBanner
            count={periodsT}
            insufficient
            reason="Set explicit Periods / Yr in the control bar to convert Sharpe ratio to per-period frequency."
          />
        ) : psrResult.status === 'not_applicable' ? (
          <SmallSampleBanner
            count={periodsT}
            insufficient
            reason={`NOT APPLICABLE — ${psrResult.reason}`}
          />
        ) : (
          <div className="space-y-1">
            <MetricRow
              label="PSR(SR*)"
              value={
                <span
                  style={{
                    color:
                      psrResult.psr >= 0.95
                        ? 'var(--t-gain)'
                        : psrResult.psr < 0.8
                        ? 'var(--t-loss)'
                        : 'var(--t-accent)',
                  }}
                >
                  {(psrResult.psr * 100).toFixed(2)}%
                </span>
              }
            />
            <MetricRow label="z-score" value={psrResult.zScore.toFixed(4)} />
            <MetricRow label="Observed SR (per period)" value={psrResult.sr.toFixed(5)} />
            <MetricRow label="Threshold SR* (per period)" value={psrResult.srStar.toFixed(5)} />
            <MetricRow label="Periods T" value={String(psrResult.t)} />
            <MetricRow label="Skewness (γ₃)" value={returnSkew !== null ? returnSkew.toFixed(3) : '—'} />
            <MetricRow
              label="Non-Excess Kurtosis (γ₄)"
              value={returnNonExcessKurt !== null ? returnNonExcessKurt.toFixed(3) : '—'}
            />
            <MetricRow
              label="Return Std Dev (per period)"
              value={returnStd !== null ? returnStd.toFixed(5) : '—'}
            />
          </div>
        )}
      </Panel>

      <Panel
        code="DSR"
        title="Deflated Sharpe Ratio (DSR — Selection Bias)"
        caption="Good shape: DSR ≥ 0.95 across all logged variants; bad shape: low DSR showing the selected Sharpe sits inside expected noise of N trials."
        info={{
          title: 'Deflated Sharpe Ratio (Bailey & López de Prado, 2014)',
          whatItIs: 'PSR evaluated against the expected maximum Sharpe ratio SR₀ generated by chance when testing N distinct strategy variants.',
          formula:
            'SR₀ = √V × [(1−γ)Φ⁻¹(1−1/N) + γΦ⁻¹(1−1/(N×e))]; DSR = PSR(SR₀), V = sample variance of N variant per-period Sharpes.',
          howToRead:
            'Higher N or wider dispersion V raises the hurdle SR₀. Shows "not applicable" whenever N < 2, T < 2, std = 0, any variant Sharpe is non-finite, or radicand ≤ 0.',
          commonTrap: DSR_TRIALS_DISCLOSURE,
        }}
        headerRight={
          <span className="font-num text-[9.5px] px-1.5 py-0.5 border border-[var(--t-accent)] text-[var(--t-accent)]">
            TRIALS N = {variants.length}
          </span>
        }
      >
        <div className="space-y-1.5">
          {periodsPerYear === null ? (
            <SmallSampleBanner
              count={periodsT}
              insufficient
              reason="Set explicit Periods / Yr in the control bar so all variant Sharpes share the same per-period frequency."
            />
          ) : dsrResult.status === 'not_applicable' ? (
            <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2 text-[10.5px] font-num">
              <div className="text-[var(--t-accent)] font-bold uppercase mb-0.5">
                DSR: NOT APPLICABLE
              </div>
              <div className="text-[var(--t-text)]">{dsrResult.reason}</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2 pt-2 border-t border-[var(--t-rule)] text-[10px]">
                <div>
                  <div className="text-[var(--t-muted)] uppercase">N (Variants)</div>
                  <div className="text-[var(--t-text)] font-bold tabular-nums">{dsrResult.trialsN}</div>
                </div>
                <div>
                  <div className="text-[var(--t-muted)] uppercase">V (Var SR)</div>
                  <div className="text-[var(--t-text)] tabular-nums">—</div>
                </div>
                <div>
                  <div className="text-[var(--t-muted)] uppercase">SR₀ (Hurdle)</div>
                  <div className="text-[var(--t-text)] tabular-nums">—</div>
                </div>
                <div>
                  <div className="text-[var(--t-muted)] uppercase">T (Periods)</div>
                  <div className="text-[var(--t-text)] font-bold tabular-nums">{dsrResult.periodsT}</div>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-5 gap-1 border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2 font-num tabular-nums">
                <div>
                  <div className="text-[9px] text-[var(--t-muted)] uppercase">DSR</div>
                  <div
                    className="text-[14px] font-bold"
                    style={{
                      color:
                        dsrResult.dsr >= 0.95
                          ? 'var(--t-gain)'
                          : dsrResult.dsr < 0.7
                          ? 'var(--t-loss)'
                          : 'var(--t-accent)',
                    }}
                  >
                    {(dsrResult.dsr * 100).toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-[9px] text-[var(--t-muted)] uppercase">N (Trials)</div>
                  <div className="text-[12px] font-bold text-[var(--t-text)]">{dsrResult.trialsN}</div>
                </div>
                <div>
                  <div className="text-[9px] text-[var(--t-muted)] uppercase">V (Var SR)</div>
                  <div className="text-[11px] text-[var(--t-text)]">{dsrResult.varianceV.toFixed(6)}</div>
                </div>
                <div>
                  <div className="text-[9px] text-[var(--t-muted)] uppercase">SR₀ (Period)</div>
                  <div className="text-[11px] text-[var(--t-text)]">{dsrResult.sr0.toFixed(5)}</div>
                </div>
                <div>
                  <div className="text-[9px] text-[var(--t-muted)] uppercase">T (Periods)</div>
                  <div className="text-[12px] font-bold text-[var(--t-text)]">{dsrResult.periodsT}</div>
                </div>
              </div>
              <MetricRow label="DSR z-score" value={dsrResult.zScore.toFixed(4)} />
              <MetricRow label="√V (Trial SR Std Dev)" value={dsrResult.stdV.toFixed(5)} />
              <MetricRow
                label="SR₀ (Annualized)"
                value={
                  periodsPerYear
                    ? (dsrResult.sr0 * Math.sqrt(periodsPerYear)).toFixed(3)
                    : '—'
                }
              />
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[9.5px] font-num text-[var(--t-muted)]">
              {grouping ? (
                <>Series: <strong className="text-[var(--t-text)]">{grouping === 'cme_trade_date' ? 'CME trade date' : 'UTC date'}</strong> · </>
              ) : null}
              IS-only · Dedup reruns: <strong className="text-[var(--t-text)]">{deduplicatedCount}</strong>
              {excludedSplitCount > 0 ? (
                <> · VAL/OOS excluded: <strong className="text-[var(--t-text)]">{excludedSplitCount}</strong></>
              ) : null}
              {excludedDateMismatchCount > 0 ? (
                <> · Dataset/range mismatches: <strong className="text-[var(--t-text)]">{excludedDateMismatchCount}</strong></>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setAuditOpen((v) => !v)}
              className="term-btn-secondary py-0.5 px-2 text-[9px]"
            >
              {auditOpen ? 'HIDE AUDIT' : `AUDIT N=${variants.length} VARIANTS`}
            </button>
          </div>

          {auditOpen && (
            <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-1.5 max-h-52 overflow-auto">
              <DataTable rows={variants} columns={auditCols} rowKey={(r) => r.key} />
            </div>
          )}

          <div className="border-t border-[var(--t-rule)] pt-1.5 text-[9.5px] text-[var(--t-muted)] leading-snug">
            {DSR_TRIALS_DISCLOSURE}
          </div>
        </div>
      </Panel>
    </div>
  );
};
