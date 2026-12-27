import React from 'react';
import { AlertTriangle, CheckCircle2, Download, FileText } from 'lucide-react';
import { InfoPopover, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { METRIC_DOCS } from '../../core/analyticsEngine';
import { formatCurrency, formatNumber, formatPct, shortHash } from '../../core/math';
import { BacktestRunSummary } from '../../types/quant';
import { AnalyticsTab, getAnalyticsTabs } from './analyticsShared';

export interface AnalyticsHeaderProps {
  run: BacktestRunSummary;
  visibleRuns: BacktestRunSummary[];
  tradeCount: number;
  isCfd: boolean;
  totalSwap: number;
  tab: AnalyticsTab;
  onSelectRun: (runId: string) => void;
  onSelectTab: (tab: AnalyticsTab) => void;
  onDownloadCsv: () => void;
  onDownloadTearSheet: () => void;
  onOpenReports: () => void;
}

const docToInfo = (doc: { formula: string; convention: string }, whatItIs: string, read: string, trap: string) => ({
  title: whatItIs,
  whatItIs,
  formula: doc.formula,
  howToRead: read,
  commonTrap: trap,
});

export const AnalyticsHeader: React.FC<AnalyticsHeaderProps> = ({
  run,
  visibleRuns,
  tradeCount,
  isCfd,
  totalSwap,
  tab,
  onSelectRun,
  onSelectTab,
  onDownloadCsv,
  onDownloadTearSheet,
  onOpenReports,
}) => {
  const m = run.metrics;
  const kpis: Array<{
    label: string;
    value?: string;
    signedValue?: number;
    signedFormat?: (abs: number) => string;
    sublabel: string;
    valueColor?: string;
    info: ReturnType<typeof docToInfo>;
  }> = [
    {
      label: 'NET P&L',
      signedValue: m.netPnl,
      signedFormat: (abs) => formatCurrency(abs),
      sublabel: formatPct(m.returnPct, 2, true),
      info: docToInfo(
        METRIC_DOCS.netPnl,
        'Net realised profit or loss after fees, slippage, and swap.',
        'Positive values indicate profit after modeled execution friction.',
        'Absolute dollars hide account size and drawdown risk.'
      ),
    },
    {
      label: 'SHARPE',
      value: formatNumber(m.sharpeRatio),
      sublabel: `rf=${run.config.riskFreeRatePct}%`,
      valueColor: (m.sharpeRatio ?? 0) >= 1 ? 'var(--t-gain)' : 'var(--t-text)',
      info: docToInfo(
        METRIC_DOCS.sharpeRatio,
        'Annualised excess return per unit of total return volatility.',
        'Higher values indicate smoother excess return; compare across similar horizons.',
        'Penalises upside volatility and can be inflated by small samples or serial correlation.'
      ),
    },
    {
      label: 'SORTINO',
      value: formatNumber(m.sortinoRatio),
      sublabel: 'Downside dev',
      info: docToInfo(
        METRIC_DOCS.sortinoRatio,
        'Annualised excess return divided by downside deviation.',
        'Separates harmful drawdowns from upside spikes.',
        'Sensitive to sparse negative periods on short samples.'
      ),
    },
    {
      label: 'MAX DD',
      value: formatPct(m.maxDrawdownPct, 2),
      sublabel: formatCurrency(m.maxDrawdownAbs),
      valueColor: 'var(--t-loss)',
      info: docToInfo(
        METRIC_DOCS.maxDrawdownPct,
        'Largest peak-to-trough percentage decline in equity.',
        'Lower magnitude indicates shallower historical capital impairment.',
        'Historical max DD is typically exceeded out of sample.'
      ),
    },
    {
      label: 'PROFIT FACTOR',
      value: m.profitFactorLabel,
      sublabel: `Payoff ${formatNumber(m.payoffRatio)}`,
      info: docToInfo(
        METRIC_DOCS.profitFactor,
        'Gross winning trade dollars divided by gross losing trade dollars.',
        'Above 1.0 means gross gains exceed gross losses before risk adjustment.',
        'A single outlier winner can artificially inflate PF on small n.'
      ),
    },
    {
      label: 'WIN RATE',
      value: formatPct(m.winRatePct, 1),
      sublabel: `${m.winningTrades}W/${m.losingTrades}L/${m.breakevenTrades}B`,
      info: docToInfo(
        METRIC_DOCS.winRatePct,
        'Percentage of closed trades with positive net P&L.',
        'Always read alongside payoff ratio and expectancy.',
        'High win rate with rare large losses can still produce negative expectancy.'
      ),
    },
    {
      label: 'EXPECTANCY',
      signedValue: m.expectancy,
      signedFormat: (abs) => formatCurrency(abs),
      sublabel: m.avgRMultiple !== null ? `${m.avgRMultiple.toFixed(2)}R avg` : 'no R',
      info: docToInfo(
        METRIC_DOCS.expectancy,
        'Average net profit or loss per closed trade.',
        'Must exceed realistic live slippage drift to remain viable.',
        'Mean expectancy masks skewness and tail concentration.'
      ),
    },
    {
      label: 'RECOVERY',
      value: m.recoveryFactorLabel,
      sublabel: `DD ${m.maxDrawdownDurationBars} bars`,
      info: docToInfo(
        METRIC_DOCS.recoveryFactor,
        'Net profit divided by absolute maximum drawdown.',
        'Measures how many times net profit paid back the worst slump.',
        'Improves mechanically on longer backtests if max DD stays flat.'
      ),
    },
  ];

  return (
    <div className="space-y-2.5">
      {/* Command Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2 border-b border-[var(--t-border)]">
        <div className="min-w-0">
          <h1 className="text-[14px] font-bold uppercase tracking-[0.04em] text-[var(--t-accent)]">
            [ANL] Performance Analytics &amp; Ledger Audit
          </h1>
          <div className="text-[10.5px] font-num text-[var(--t-muted)] mt-0.5 truncate">
            {run.id} · {run.symbol} ({run.timeframe}) · PROV{' '}
            <span className="text-[var(--t-text)]">{run.provider || run.sourceType}</span>
            {run.contractSymbol ? ` (${run.contractSymbol})` : ''}
            {run.rollRule ? ` · ${run.rollRule}` : ''} · DATA{' '}
            <span className="text-[var(--t-text)]" title={run.fileHash ? `File SHA-256: ${run.fileHash}` : run.datasetFingerprint}>
              {shortHash(run.fileHash || run.datasetFingerprint)}
            </span>{' '}
            · CODE <span className="text-[var(--t-text)]">{shortHash(run.strategyCodeHash)}</span> · TIMING:{' '}
            <span className="text-[var(--t-cyan)]">
              {run.config.executionTiming} / {run.config.ambiguousBarRule}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={run.id}
            onChange={(e) => onSelectRun(e.target.value)}
            className="term-input max-w-[260px]"
            aria-label="Select backtest run"
          >
            {visibleRuns.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} — {r.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onDownloadCsv}
            className="term-btn-secondary inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={onDownloadTearSheet}
            className="term-btn-secondary inline-flex items-center gap-1.5 border-[var(--t-accent)] text-[var(--t-accent)]"
            title="Download printable standalone Investment Committee Tear Sheet HTML"
          >
            <Download className="w-3.5 h-3.5" /> IC Tear Sheet
          </button>
          <button
            type="button"
            onClick={onOpenReports}
            className="term-btn-primary inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" /> Report
          </button>
        </div>
      </div>

      {/* Reconciliation & Spread Policy Strip */}
      <div className="border border-[var(--t-border)] bg-[var(--t-panel)] px-[var(--t-pad-x)] py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-num">
        <div className="flex flex-wrap items-center gap-2">
          {m.reconciled ? (
            <span className="text-[var(--t-gain)] inline-flex items-center gap-1 font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" /> LEDGER RECONCILED (diff: {m.reconciliationDiffCents}¢)
            </span>
          ) : (
            <span className="text-[var(--t-loss)] inline-flex items-center gap-1 font-bold">
              <AlertTriangle className="w-3.5 h-3.5" /> RECONCILIATION DIFF: {m.reconciliationDiffCents}¢
            </span>
          )}
          <span className="text-[var(--t-dim)]">|</span>
          <span className="text-[var(--t-muted)]">
            GROSS <span className="text-[var(--t-text)]">{formatCurrency(m.grossPnl, true)}</span> − FEES{' '}
            <span className="text-[var(--t-text)]">{formatCurrency(m.totalFees)}</span> (SLIP{' '}
            <span className="text-[var(--t-text)]">{formatCurrency(m.totalSlippage)}</span>)
            {(isCfd || Math.abs(totalSwap) > 0.0001) && (
              <>
                {' '}
                · SWAP <SignedValue value={totalSwap} format={(abs) => formatCurrency(abs)} />
              </>
            )}
          </span>
          {isCfd && (
            <>
              <span className="text-[var(--t-dim)]">|</span>
              <span className="px-1.5 py-0.5 border border-[var(--t-cyan)] bg-[var(--t-panel-alt)] text-[var(--t-cyan)] text-[9.5px] font-bold">
                SPREAD: {(run.spreadSource || run.config.spreadSource || 'bar').toUpperCase()}
                {run.config.spreadSource === 'floor' && run.config.spreadFloor !== undefined
                  ? ` (floor ${run.config.spreadFloor})`
                  : ''}
                {run.config.spreadSource === 'fixed' && run.config.fixedSpread !== undefined
                  ? ` (${run.config.fixedSpread})`
                  : ''}
                {` ×${run.spreadMultiplier ?? run.config.spreadMultiplier ?? 1}`}
              </span>
            </>
          )}
        </div>
        <span className="text-[var(--t-muted)]">
          EXP: <span className="text-[var(--t-text)]">{formatPct(m.exposurePct, 1)}</span> · {m.annualisationNote}
        </span>
      </div>

      {m.tradeCount < 20 && (
        <SmallSampleBanner
          count={m.tradeCount}
          minRecommended={20}
          reason="Fewer than 20 closed trades produces noisy ratios and wide confidence intervals; treat figures as preliminary evidence only."
        />
      )}

      {m.warnings.length > 0 && (
        <div className="border border-[var(--t-warn)] bg-[var(--t-panel-alt)] px-[var(--t-pad-x)] py-1.5 text-[10.5px] font-num text-[var(--t-warn)] flex flex-wrap items-center gap-x-4 gap-y-1">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          {m.warnings.map((w, idx) => (
            <span key={idx} className="text-[var(--t-text)]">
              • {w}
            </span>
          ))}
        </div>
      )}

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-px bg-[var(--t-border)] border border-[var(--t-border)]">
        {kpis.map((k) => (
          <div key={k.label} className="bg-[var(--t-panel)] px-2.5 py-2 min-w-0">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[9.5px] font-bold uppercase tracking-[0.04em] text-[var(--t-accent)] truncate">
                {k.label}
              </span>
              <InfoPopover info={k.info} />
            </div>
            <div className="mt-1 font-num text-[14px] font-bold leading-tight truncate">
              {k.signedValue !== undefined ? (
                <SignedValue value={k.signedValue} format={k.signedFormat} className="text-[14px] font-bold" />
              ) : (
                <span style={{ color: k.valueColor || 'var(--t-text)' }}>{k.value}</span>
              )}
            </div>
            <div className="mt-0.5 font-num text-[9.5px] text-[var(--t-muted)] truncate">{k.sublabel}</div>
          </div>
        ))}
      </div>

      {/* Sub-navigation Tabs */}
      <nav
        className="flex flex-wrap items-center gap-0 border border-[var(--t-border)] bg-[var(--t-titlebar)] w-fit"
        aria-label="Analytics sections"
      >
        {getAnalyticsTabs(tradeCount).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => onSelectTab(id)}
            className={`px-2.5 py-1.5 text-[10px] font-num font-bold uppercase tracking-[0.03em] border-r border-[var(--t-border)] last:border-r-0 cursor-pointer whitespace-nowrap ${
              tab === id
                ? 'bg-[var(--t-accent)] text-[var(--t-bg)]'
                : 'text-[var(--t-muted)] hover:text-[var(--t-text)] hover:bg-[var(--t-hover)]'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
};
