import React from 'react';
import { MetricRow, Panel, SignedValue } from '../../components/terminal';
import { formatCurrency, formatNumber, formatPct } from '../../core/math';
import { BacktestRunSummary } from '../../types/quant';

interface OverfitDiagnostics {
  psrPct: number;
  dsrPct: number;
  trialsAssumed: number;
  dailyVar95Pct: number;
  dailyCvar95Pct: number;
  verdict: string;
}

interface OverviewRiskTicketProps {
  bestRun: BacktestRunSummary | null;
  bestRunDiag: OverfitDiagnostics | null;
  goldenPassed: number;
  goldenTotal: number;
  reconciledRuns: number;
  totalRuns: number;
  onReverify: () => void;
  onOpenAnalytics: (runId: string) => void;
}

export const OverviewRiskTicket: React.FC<OverviewRiskTicketProps> = ({
  bestRun,
  bestRunDiag,
  goldenPassed,
  goldenTotal,
  reconciledRuns,
  totalRuns,
  onReverify,
  onOpenAnalytics,
}) => {
  const verdictColor =
    bestRunDiag?.verdict === 'ROBUST'
      ? 'var(--t-gain)'
      : bestRunDiag?.verdict === 'LIKELY_OVERFIT'
      ? 'var(--t-loss)'
      : 'var(--t-warn)';

  return (
    <Panel
      code="STAT"
      title="Desk Risk & Overfit Ticket"
      bodyClassName="p-0"
      headerRight={
        <button
          type="button"
          onClick={onReverify}
          className="text-[10px] font-bold text-[var(--t-cyan)] hover:text-[var(--t-accent)] cursor-pointer"
        >
          RE-VERIFY
        </button>
      }
    >
      <div className="grid grid-cols-2 divide-x divide-[var(--t-rule)]">
        <div className="px-2">
          <MetricRow
            label="Top Net P&L"
            signedValue={bestRun ? bestRun.metrics.netPnl : null}
            signedFormat={(abs) => formatCurrency(abs, false)}
          />
          <MetricRow
            label="PSR (Prob > 0)"
            value={bestRunDiag ? formatPct(bestRunDiag.psrPct, 1) : '—'}
            highlight={bestRunDiag && bestRunDiag.psrPct >= 95 ? 'default' : 'warn'}
          />
          <MetricRow
            label="VaR 95% (1D)"
            signedValue={bestRunDiag ? -bestRunDiag.dailyVar95Pct : null}
            signedFormat={(abs) => `${abs.toFixed(2)}%`}
          />
          <MetricRow
            label="Golden Suite"
            value={`${goldenPassed}/${goldenTotal} PASS`}
            highlight={goldenPassed === goldenTotal ? 'default' : 'warn'}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="Best Sharpe"
            value={bestRun ? formatNumber(bestRun.metrics.sharpeRatio) : '—'}
            highlight={bestRun && (bestRun.metrics.sharpeRatio ?? 0) >= 1 ? 'default' : 'warn'}
          />
          <MetricRow
            label={`DSR (${bestRunDiag?.trialsAssumed ?? 0} trls)`}
            value={bestRunDiag ? formatPct(bestRunDiag.dsrPct, 1) : '—'}
            highlight={bestRunDiag && bestRunDiag.dsrPct >= 80 ? 'default' : 'warn'}
          />
          <MetricRow
            label="CVaR 95% (ES)"
            signedValue={bestRunDiag ? -bestRunDiag.dailyCvar95Pct : null}
            signedFormat={(abs) => `${abs.toFixed(2)}%`}
          />
          <MetricRow
            label="Reconciled"
            value={`${reconciledRuns}/${totalRuns} EXACT`}
            highlight={reconciledRuns === totalRuns ? 'default' : 'warn'}
            borderBottom={false}
          />
        </div>
      </div>

      <div className="bg-[var(--t-panel-alt)] px-2 py-1 border-t border-[var(--t-border)] flex items-center justify-between text-[10px]">
        <span className="text-[var(--t-muted)] flex items-center gap-1.5">
          <span>EVIDENCE VERDICT:</span>
          <strong style={{ color: verdictColor }}>{bestRunDiag?.verdict || 'NO RUN'}</strong>
          {bestRun && (
            <span className="text-[var(--t-dim)]">
              (<SignedValue value={bestRun.metrics.returnPct} suffix="%" decimals={2} className="text-[9.5px]" />)
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={() => {
            if (bestRun) onOpenAnalytics(bestRun.id);
          }}
          disabled={!bestRun}
          className="text-[var(--t-accent)] font-bold hover:underline disabled:opacity-40 cursor-pointer"
        >
          OPEN ANL &gt;
        </button>
      </div>
    </Panel>
  );
};
