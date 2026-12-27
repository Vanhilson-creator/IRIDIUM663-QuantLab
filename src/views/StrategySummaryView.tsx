import React, { useEffect, useMemo, useState } from 'react';
import { mergeById } from '../core/deskScope';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileBarChart2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { DataRunHealthPanel, InfoPopover, Panel, ProvenanceFooter } from '../components/terminal';
import {
  buildOnePageTearSheetHtml,
  buildStrategySummary,
  getOrCreateHoldoutLock,
  loadEvidenceThresholds,
  loadPaperChecklist,
  loadSavedConfidence,
} from '../core/analytics';
import type { PropFirmConfig } from '../core/propSimEngine';
import { downloadTextFile } from '../core/reportExporter';
import { formatCurrency, formatPct, formatUtcShort } from '../core/math';
import type { BacktestRunArtifacts, Bar } from '../types/quant';
import { SummaryEquitySection, SummaryPerformanceSection } from './summary/SummaryCharts';
import {
  SummaryNextTestsSection,
  SummaryPropSection,
  SummaryRobustnessSection,
  SummaryStrategyCardSection,
} from './summary/SummarySections';
import { SUMMARY_INFO } from './summary/summaryInfoDocs';

export interface StrategySummaryViewProps {
  envMode?: 'futures' | 'cfd' | 'equity';
  onOpenBacktests?: () => void;
  onOpenAnalytics?: (runId: string) => void;
}

const DEFAULT_PROP_CONFIG: PropFirmConfig = {
  accountSize: 50_000,
  profitTarget: 3_000,
  maxDrawdown: 2_000,
  dailyLossLimit: 1_000,
  drawdownMode: 'trailing_eod',
  maxTradingDays: 40,
  paths: 800,
  seed: 6631,
};

export const StrategySummaryView: React.FC<StrategySummaryViewProps> = ({
  envMode = 'futures',
  onOpenBacktests,
  onOpenAnalytics,
}) => {
  const { meta, selectedRunId, setSelectedRunId, getArtifacts, getBars, setNavScreen, pushToast } = useWorkspace();
  const [artifacts, setArtifacts] = useState<BacktestRunArtifacts | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);
  const [loading, setLoading] = useState(false);
  const [propConfig, setPropConfig] = useState<PropFirmConfig>(DEFAULT_PROP_CONFIG);
  const [cfdPeriodsInput, setCfdPeriodsInput] = useState<string>('');

  const isCfdRunRecord = (r: (typeof meta.runs)[number]): boolean => {
    if (r.spreadSource !== undefined) return true;
    const inst = meta.instruments.find((i) => i.id === r.instrumentId);
    return inst?.assetClass === 'cfd';
  };
  const isEquityRunRecord = (r: (typeof meta.runs)[number]): boolean => {
    if (r.assetClass === 'equity' || r.assetClass === 'etf' || r.alpacaFeed !== undefined || r.equityExecutionSummary !== undefined) return true;
    const inst = meta.instruments.find((i) => i.id === r.instrumentId);
    return inst?.assetClass === 'equity' || inst?.assetClass === 'etf';
  };

  const completedRuns = useMemo(() => {
    const base = meta.runs.filter((r) => r.status === 'completed');
    if (envMode === 'cfd') return base.filter(isCfdRunRecord);
    if (envMode === 'equity') return base.filter(isEquityRunRecord);
    return base.filter((r) => !isCfdRunRecord(r) && !isEquityRunRecord(r));
  }, [envMode, meta.runs, meta.instruments]);

  const run = completedRuns.find((r) => r.id === selectedRunId) || completedRuns[0] || null;

  useEffect(() => {
    let mounted = true;
    if (!run) {
      setArtifacts(null);
      setBars([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    Promise.all([getArtifacts(run.id), getBars(run.datasetId)])
      .then(([art, b]) => {
        if (!mounted) return;
        setArtifacts(art);
        setBars(b);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [run?.id, run?.datasetId, getArtifacts, getBars]);

  const summary = useMemo(() => {
    if (!run) return null;
    const instrument = meta.instruments.find((i) => i.id === run.instrumentId);
    const dataset = meta.datasets.find((d) => d.id === run.datasetId);
    const strategy = meta.strategies.find((s) => s.id === run.strategyId);
    const version =
      strategy?.versions.find((v) => v.id === run.strategyVersionId) ||
      strategy?.versions.find((v) => v.version === run.strategyVersion) ||
      strategy?.versions[0];
    const isCfd = Boolean(
      envMode === 'cfd' || run.spreadSource !== undefined || instrument?.assetClass === 'cfd'
    );
    const isEquity = Boolean(
      !isCfd &&
        (envMode === 'equity' ||
          run.assetClass === 'equity' ||
          run.assetClass === 'etf' ||
          run.alpacaFeed !== undefined ||
          dataset?.provider === 'alpaca' ||
          instrument?.assetClass === 'equity' ||
          instrument?.assetClass === 'etf')
    );
    const tickValue = isCfd
      ? (() => {
          const pt = instrument?.pointSize ?? instrument?.tickSize ?? 0.0001;
          const cs = instrument?.contractSize ?? 1;
          return pt * cs > 0 ? pt * cs : instrument?.tickValue || 1;
        })()
      : isEquity
      ? instrument?.tickSize || 0.01
      : instrument?.tickValue || 1.25;

    const holdoutLock = getOrCreateHoldoutLock(run.datasetId);
    const thresholds = loadEvidenceThresholds();
    const paperChecklist = loadPaperChecklist(run.strategyId);
    const savedConf = loadSavedConfidence(run.id);

    const parsedCfdPeriods =
      isCfd && cfdPeriodsInput.trim() !== '' && Number.isFinite(Number(cfdPeriodsInput))
        ? Number(cfdPeriodsInput)
        : null;

    return buildStrategySummary({
      run,
      artifacts,
      bars,
      strategy,
      version,
      dataset,
      instrument,
      runs: meta.runs,
      experiments: meta.experiments,
      trialRuns: mergeById(meta.runs, meta.retiredTrials?.runs),
      trialExperiments: mergeById(meta.experiments, meta.retiredTrials?.experiments),
      isCfd,
      isEquity,
      tickValue,
      periodsPerYearInput: isCfd ? parsedCfdPeriods : isEquity ? 252 : 250,
      timezone: 'UTC',
      holdoutLock,
      thresholds,
      paperChecklist,
      bootstrapResult: savedConf?.bsResult ?? null,
      monteCarloResult: savedConf?.mcResult ?? null,
      propConfig,
    });
  }, [run, artifacts, bars, meta.instruments, meta.datasets, meta.strategies, meta.runs, meta.experiments, meta.retiredTrials, envMode, cfdPeriodsInput, propConfig]);

  const handleExportTearSheet = () => {
    if (!summary || !run) return;
    const { header, metrics, drawdown, equity, performance, robustness, propCheck, strategyCard, verdict, warnings, nextTests } = summary;
    const paramsStr =
      strategyCard.parameters.length > 0
        ? strategyCard.parameters.map((p) => `${p.key}=${p.value}`).join(', ')
        : 'none';
    const feesStr = strategyCard.feesAndExecution.map((f) => `${f.label}: ${f.value}`).join(' · ');

    const boundaryIdx = !equity.holdoutSealed
      ? equity.points.findIndex((p) => p.segment === 'HOLDOUT')
      : -1;
    const totalBars = equity.isBarCount + equity.holdoutBarCount;
    const holdoutPct = totalBars > 0 ? Math.round((equity.holdoutBarCount / totalBars) * 100) : 20;

    const html = buildOnePageTearSheetHtml({
      runId: header.runId,
      strategyName: header.strategyName,
      strategyVersion: header.strategyVersion,
      symbol: header.instrumentSymbol,
      timeframe: header.timeframe,
      datasetName: header.datasetName,
      datasetFingerprint: header.datasetFingerprint,
      codeHash: header.codeHash,
      parameters: paramsStr,
      feesSummary: feesStr,
      seed: header.seed,
      engineVersion: header.engineVersion,
      netPnl: metrics.netProfit,
      returnPct: run.config.initialCapital > 0 ? (metrics.netProfit / run.config.initialCapital) * 100 : 0,
      sharpeRatio: metrics.sharpe,
      maxDrawdownPct: drawdown.maxDrawdown ? drawdown.maxDrawdown.depthPct : 0,
      profitFactor: metrics.profitFactor,
      winRatePct: metrics.winRate !== null ? metrics.winRate * 100 : 0,
      tradeCount: metrics.tradeCount,
      expectancyUsd: metrics.expectancyUsd ?? 0,
      equityPoints: equity.points.map((p) => ({ equity: p.equity, drawdownPct: Math.abs(p.drawdownPct) })),
      monthlyBars: performance.timeBreakdowns.monthlyReturns.map((m) => ({
        label: m.key,
        netPnl: m.netPnl,
      })),
      scorecard: verdict.scorecard,
      warnings: warnings.map((w) => ({ label: w.label, detail: w.detail, severity: w.severity })),
      topStrengths: verdict.topStrengths.map((s) => ({ label: s.label, measured: s.measured })),
      topWeaknesses: verdict.topWeaknesses.map((w) => ({ label: w.label, measured: w.measured, status: w.status })),
      holdoutBoundaryIndex: boundaryIdx >= 0 ? boundaryIdx : null,
      holdoutSealed: equity.holdoutSealed,
      holdoutLabel: `${holdoutPct}% HIDDEN`,
      robustnessSummary: [
        { label: 'PSR (SR*=0)', value: robustness.psr.status === 'ok' ? `${(robustness.psr.psr * 100).toFixed(1)}%` : `Not available (${robustness.psr.reason})` },
        {
          label: 'DSR (multiple testing)',
          value:
            robustness.dsr.status === 'ok'
              ? `${(robustness.dsr.dsr * 100).toFixed(1)}% (N=${robustness.dsr.trialsN}, V=${robustness.dsr.varianceV.toFixed(5)}, SR0=${robustness.dsr.sr0.toFixed(4)}, T=${robustness.dsr.periodsT})`
              : `Not available (${robustness.dsr.reason})`,
        },
        {
          label: 'Bootstrap 95% Exp CI',
          value: robustness.bootstrapResult
            ? `[${formatCurrency(robustness.bootstrapResult.expectancyUsd.low95 ?? 0, true)}, ${formatCurrency(robustness.bootstrapResult.expectancyUsd.high95 ?? 0, true)}]`
            : 'Not available',
        },
        {
          label: 'Monte Carlo P95 DD',
          value: robustness.monteCarloResult?.maxDdPctP95 != null ? formatPct(robustness.monteCarloResult.maxDdPctP95, 2) : 'Not available',
        },
        {
          label: 'Break-even Extra Ticks',
          value: robustness.costStress.breakEvenExtraSlippageTicks != null ? robustness.costStress.breakEvenExtraSlippageTicks.toFixed(2) : 'Not available',
        },
        {
          label: 'Excl. Best 3 Expectancy',
          value: robustness.exclTop3ExpectancyUsd != null ? formatCurrency(robustness.exclTop3ExpectancyUsd, true) : 'Not available',
        },
        {
          label: 'Walk-Forward Efficiency',
          value: robustness.walkForward.walkForwardEfficiency != null ? `${(robustness.walkForward.walkForwardEfficiency * 100).toFixed(0)}%` : 'Not available',
        },
        {
          label: 'Parameter Stability',
          value: robustness.paramRobustness && robustness.paramRobustness.classification !== 'INSUFFICIENT'
            ? `${robustness.paramRobustness.classification} (${robustness.paramRobustness.stabilityScore?.toFixed(2) ?? 'N/A'})`
            : 'Not available',
        },
      ],
      propSummary: propCheck.result
        ? [
            { label: 'Account / Target', value: `$${propConfig.accountSize.toLocaleString()} / +$${propConfig.profitTarget.toLocaleString()}` },
            { label: 'Max DD / Daily Loss', value: `$${propConfig.maxDrawdown.toLocaleString()} (${propConfig.drawdownMode}) / $${propConfig.dailyLossLimit.toLocaleString()}` },
            { label: 'Pass Probability', value: `${propCheck.result.passRatePct.toFixed(1)}%` },
            { label: 'Daily Breach Prob', value: `${propCheck.result.dailyBreachPct.toFixed(1)}%` },
            { label: 'Max DD Breach Prob', value: `${propCheck.result.maxDdBreachPct.toFixed(1)}%` },
            { label: 'Daily Loss Headroom', value: propCheck.dailyLossHeadroomUsd != null ? formatCurrency(propCheck.dailyLossHeadroomUsd, true) : 'Not available' },
            { label: 'Trailing DD Headroom', value: propCheck.trailingDdHeadroomUsd != null ? formatCurrency(propCheck.trailingDdHeadroomUsd, true) : 'Not available' },
          ]
        : [{ label: 'Status', value: `Not available — ${propCheck.unavailableReason || 'Insufficient data'}` }],
      strategyCard: {
        rules: strategyCard.rules.map((r) => ({ label: r.label, value: r.available ? r.value : `Not available (${r.reason || ''})` })),
        parameters: strategyCard.parameters.map((p) => ({ label: p.label, value: p.value })),
        fees: strategyCard.feesAndExecution,
      },
      nextTests: nextTests.map((n) => ({
        priority: n.priority,
        status: n.status,
        title: n.title,
        action: n.action,
      })),
      healthReport: run.metrics.healthReport,
      reconciliation: run.metrics.reconciliation,
    });

    downloadTextFile(`${run.id}_Strategy_Summary_TearSheet.html`, html, 'text/html');
    pushToast(`Exported tear sheet for ${run.id}`, 'success');
  };

  if (completedRuns.length === 0) {
    return (
      <Panel code="SUM" title="Strategy Summary" collapsible={false}>
        <div className="py-14 flex flex-col items-center justify-center text-center gap-3">
          <FileBarChart2 className="w-8 h-8 text-[var(--t-muted)]" />
          <div className="text-[13px] font-bold text-[var(--t-text)]">No completed backtest runs yet</div>
          <p className="text-[11px] text-[var(--t-muted)] max-w-md">
            Run a backtest first to view a 10-second Strategy Summary with Evidence Scorecard verdict, equity curve, robustness checks, prop firm headroom, and next research steps.
          </p>
          <button
            type="button"
            onClick={() => (onOpenBacktests ? onOpenBacktests() : setNavScreen('backtests'))}
            className="term-btn-primary inline-flex items-center gap-1.5"
          >
            <span>Open Backtester</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </Panel>
    );
  }

  if (!summary || !run) {
    return (
      <Panel code="SUM" title="Strategy Summary" collapsible={false}>
        <div className="py-10 text-center text-[11px] text-[var(--t-muted)]">Loading run summary...</div>
      </Panel>
    );
  }

  const { header, warnings, verdict, metrics, drawdown, hasTrades, noTradesReason } = summary;
  const level = verdict.scorecard.level;
  const VerdictIcon = level === 'Strong' ? ShieldCheck : level === 'Preliminary' ? ShieldQuestion : ShieldAlert;
  const verdictColor = level === 'Strong' ? 'var(--t-gain)' : level === 'Preliminary' ? 'var(--t-warn)' : 'var(--t-loss)';
  const isCfdRun = Boolean(envMode === 'cfd' || run.spreadSource !== undefined);

  const headlineCards: Array<{
    key: string;
    label: string;
    value: string;
    sub?: string;
    color?: string;
    info: typeof SUMMARY_INFO.netPnl;
  }> = [
    {
      key: 'netPnl',
      label: 'Net P&L',
      value: hasTrades ? formatCurrency(metrics.netProfit, true) : 'Not available',
      sub: hasTrades && run.config.initialCapital > 0
        ? formatPct((metrics.netProfit / run.config.initialCapital) * 100, 2)
        : noTradesReason || undefined,
      color: hasTrades ? (metrics.netProfit >= 0 ? 'var(--t-gain)' : 'var(--t-loss)') : 'var(--t-muted)',
      info: SUMMARY_INFO.netPnl,
    },
    {
      key: 'expectancy',
      label: 'Expectancy / Trade',
      value: metrics.expectancyUsd !== null ? formatCurrency(metrics.expectancyUsd, true) : 'Not available',
      sub: metrics.expectancyR !== null
        ? `${metrics.expectancyR >= 0 ? '+' : ''}${metrics.expectancyR.toFixed(2)} R`
        : hasTrades ? 'R-multiple not recorded' : noTradesReason || undefined,
      color: metrics.expectancyUsd !== null ? (metrics.expectancyUsd >= 0 ? 'var(--t-gain)' : 'var(--t-loss)') : 'var(--t-muted)',
      info: SUMMARY_INFO.expectancy,
    },
    {
      key: 'profitFactor',
      label: 'Profit Factor',
      value: metrics.profitFactor !== null ? metrics.profitFactor.toFixed(2) : 'Not available',
      sub: metrics.profitFactor === null
        ? metrics.insufficientReasons.profitFactor || (hasTrades ? 'No losing trades' : 'No closed trades')
        : 'Gross win / gross loss',
      color: metrics.profitFactor !== null
        ? metrics.profitFactor >= 1.3 ? 'var(--t-gain)' : metrics.profitFactor >= 1.0 ? 'var(--t-warn)' : 'var(--t-loss)'
        : 'var(--t-muted)',
      info: SUMMARY_INFO.profitFactor,
    },
    {
      key: 'winRate',
      label: 'Win Rate',
      value: metrics.winRate !== null ? formatPct(metrics.winRate * 100, 1) : 'Not available',
      sub: hasTrades ? `${metrics.winningTrades}W · ${metrics.losingTrades}L · ${metrics.breakevenTrades}BE` : noTradesReason || undefined,
      color: 'var(--t-text)',
      info: SUMMARY_INFO.winRate,
    },
    {
      key: 'maxDrawdown',
      label: 'Max Drawdown',
      value: drawdown.maxDrawdown ? `−${drawdown.maxDrawdown.depthPct.toFixed(2)}%` : hasTrades ? '0.00%' : 'Not available',
      sub: drawdown.maxDrawdown ? formatCurrency(-Math.abs(drawdown.maxDrawdown.depthAbs), false) : hasTrades ? 'No peak-to-trough drop' : 'No equity path',
      color: drawdown.maxDrawdown && drawdown.maxDrawdown.depthPct > 0 ? 'var(--t-loss)' : 'var(--t-muted)',
      info: SUMMARY_INFO.maxDrawdown,
    },
    {
      key: 'sharpe',
      label: 'Sharpe (Daily Ann.)',
      value: metrics.sharpe !== null ? metrics.sharpe.toFixed(2) : 'Not available',
      sub: metrics.sharpe !== null
        ? `${metrics.periodsPerYearUsed} periods/yr`
        : isCfdRun && !cfdPeriodsInput.trim()
        ? 'Enter CFD periods/yr above'
        : metrics.insufficientReasons.sharpe || 'Insufficient daily returns',
      color: metrics.sharpe !== null
        ? metrics.sharpe >= 1.0 ? 'var(--t-gain)' : metrics.sharpe >= 0 ? 'var(--t-text)' : 'var(--t-loss)'
        : 'var(--t-muted)',
      info: SUMMARY_INFO.sharpe,
    },
    {
      key: 'tradeCount',
      label: 'Trades',
      value: String(metrics.tradeCount),
      sub: metrics.tradeCount < 30 ? 'Small sample (< 30)' : `${metrics.maxConsecutiveLosses} max losing streak`,
      color: metrics.tradeCount === 0 ? 'var(--t-loss)' : metrics.tradeCount < 30 ? 'var(--t-warn)' : 'var(--t-text)',
      info: SUMMARY_INFO.tradeCount,
    },
  ];

  return (
    <div className="space-y-2.5 max-w-[1600px] mx-auto">
      {/* 1. HEADER */}
      <header className="bg-[var(--t-panel)] border border-[var(--t-border)] px-3 py-2.5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-num text-[10px] font-bold uppercase tracking-wider text-[var(--t-accent)]">
                [SUMMARY]
              </span>
              <h1 className="text-[15px] font-bold text-[var(--t-text)] tracking-tight truncate">
                {header.strategyName}
              </h1>
              <span className="font-num text-[11px] font-semibold text-[var(--t-cyan)]">
                {header.strategyVersion}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-[10.5px] font-num text-[var(--t-muted)]">
              <span><strong className="text-[var(--t-text)]">{header.instrumentSymbol}</strong> · {header.timeframe}</span>
              <span>{header.dateStartUtc ? header.dateStartUtc.slice(0, 10) : '—'} → {header.dateEndUtc ? header.dateEndUtc.slice(0, 10) : '—'}</span>
              <span>Source: <strong className={header.sourceType === 'synthetic' ? 'text-[var(--t-warn)]' : 'text-[var(--t-text)]'}>{header.dataSourceLabel}</strong></span>
              <span>Last run: {header.lastRunAtUtc ? formatUtcShort(header.lastRunAtUtc) : '—'}</span>
              {loading && <span className="text-[var(--t-cyan)]">Refreshing...</span>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <select
              aria-label="Select backtest run"
              value={run.id}
              onChange={(e) => setSelectedRunId(e.target.value)}
              className="term-input font-num text-[10.5px] max-w-[290px]"
            >
              {completedRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} · {r.strategyName} · {r.symbol} {r.timeframe}
                </option>
              ))}
            </select>

            {isCfdRun && (
              <input
                type="number"
                value={cfdPeriodsInput}
                onChange={(e) => setCfdPeriodsInput(e.target.value)}
                placeholder="Periods/yr"
                title="Annualization factor required for CFD Sharpe"
                className="term-input font-num text-[10.5px] w-24"
              />
            )}

            <button
              type="button"
              onClick={handleExportTearSheet}
              className="term-btn-primary inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Tear Sheet</span>
            </button>

            {onOpenAnalytics && (
              <button
                type="button"
                onClick={() => onOpenAnalytics(run.id)}
                className="term-btn-secondary"
              >
                Deep Audit
              </button>
            )}
          </div>
        </div>
      </header>

      {/* HONESTY WARNING STRIP */}
      {warnings.length > 0 && (
        <div className="space-y-1">
          {warnings.map((w) => {
            const color = w.severity === 'bad' ? 'var(--t-loss)' : 'var(--t-warn)';
            const Icon = w.severity === 'bad' ? XCircle : AlertTriangle;
            return (
              <div
                key={w.id}
                className="flex items-start gap-2 px-3 py-1.5 border bg-[var(--t-panel-alt)] text-[10.5px]"
                style={{ borderColor: color }}
              >
                <Icon className="w-4 h-4 shrink-0 mt-0.5" style={{ color }} />
                <div>
                  <strong className="uppercase tracking-wide" style={{ color }}>{w.label}:</strong>{' '}
                  <span className="text-[var(--t-text)]">{w.detail}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 2. VERDICT HERO */}
      <section className="bg-[var(--t-panel)] border border-[var(--t-border)] p-3">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
          <div className="lg:col-span-4 border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-3 flex flex-col justify-between gap-2">
            <div>
              <div className="text-[9.5px] uppercase font-bold text-[var(--t-muted)] tracking-wider">
                Evidence Scorecard Verdict
              </div>
              <div className="flex items-center gap-2 mt-1.5">
                <VerdictIcon className="w-6 h-6 shrink-0" style={{ color: verdictColor }} />
                <span className="text-[22px] font-bold uppercase tracking-tight leading-none" style={{ color: verdictColor }}>
                  {level}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-1 font-num text-[10px] pt-2 border-t border-[var(--t-rule)]">
              <div><div className="text-[var(--t-muted)] text-[8.5px]">PASS</div><div className="font-bold text-[var(--t-gain)]">{verdict.scorecard.counts.pass}</div></div>
              <div><div className="text-[var(--t-muted)] text-[8.5px]">WARN</div><div className="font-bold text-[var(--t-warn)]">{verdict.scorecard.counts.warning}</div></div>
              <div><div className="text-[var(--t-muted)] text-[8.5px]">FAIL</div><div className="font-bold text-[var(--t-loss)]">{verdict.scorecard.counts.fail}</div></div>
              <div><div className="text-[var(--t-muted)] text-[8.5px]">MISS</div><div className="font-bold text-[var(--t-muted)]">{verdict.scorecard.counts.missing}</div></div>
            </div>
          </div>

          <div className="lg:col-span-4 border border-[var(--t-rule)] p-2.5">
            <div className="text-[10px] font-bold uppercase text-[var(--t-gain)] flex items-center gap-1.5 mb-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Top 3 Strengths</span>
            </div>
            {verdict.topStrengths.length === 0 ? (
              <div className="text-[10.5px] text-[var(--t-muted)]">No passing scorecard checks yet.</div>
            ) : (
              <ul className="space-y-1.5 text-[10.5px]">
                {verdict.topStrengths.map((s) => (
                  <li key={s.id} className="flex items-start justify-between gap-2 border-b border-[var(--t-rule)] last:border-b-0 pb-1 last:pb-0">
                    <span className="text-[var(--t-text)]">{s.label}</span>
                    <span className="font-num font-bold shrink-0" style={{ color: 'var(--t-gain)' }}>{s.measured}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="lg:col-span-4 border border-[var(--t-rule)] p-2.5">
            <div className="text-[10px] font-bold uppercase text-[var(--t-loss)] flex items-center gap-1.5 mb-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Top 3 Weaknesses</span>
            </div>
            {verdict.topWeaknesses.length === 0 ? (
              <div className="text-[10.5px] text-[var(--t-muted)]">No failed or warning checks.</div>
            ) : (
              <ul className="space-y-1.5 text-[10.5px]">
                {verdict.topWeaknesses.map((w) => (
                  <li key={w.id} className="flex items-start justify-between gap-2 border-b border-[var(--t-rule)] last:border-b-0 pb-1 last:pb-0">
                    <span className="text-[var(--t-text)]">{w.label}</span>
                    <span
                      className="font-num font-bold shrink-0"
                      style={{ color: w.status === 'FAIL' ? 'var(--t-loss)' : 'var(--t-warn)' }}
                    >
                      {w.measured} ({w.status})
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <div className="mt-2 pt-1.5 border-t border-[var(--t-rule)] text-[9.5px] text-[var(--t-muted)] flex flex-wrap justify-between gap-2">
          <span>{verdict.scorecard.criteriaLabel}</span>
          <span>{verdict.scorecard.disclaimer}</span>
        </div>
      </section>

      {/* 3. HEADLINE METRIC CARDS (7 crisp metrics) */}
      <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2">
        {headlineCards.map((c) => (
          <div
            key={c.key}
            className="bg-[var(--t-panel)] border border-[var(--t-border)] px-2.5 py-2 flex flex-col justify-between min-w-0"
          >
            <div className="flex items-center justify-between gap-1 text-[9.5px] uppercase font-bold text-[var(--t-muted)]">
              <span className="truncate">{c.label}</span>
              <InfoPopover info={c.info} align="right" />
            </div>
            <div
              className="font-num text-[17px] font-bold tracking-tight mt-1 truncate"
              style={{ color: c.color || 'var(--t-text)' }}
              title={c.value}
            >
              {c.value}
            </div>
            {c.sub && (
              <div className="text-[9.5px] font-num text-[var(--t-dim)] mt-0.5 truncate" title={c.sub}>
                {c.sub}
              </div>
            )}
          </div>
        ))}
      </section>

      {/* 4. EQUITY CURVE & UNDERWATER DRAWDOWN */}
      <SummaryEquitySection summary={summary} />

      {/* 4b. DATA & RUN HEALTH PANEL */}
      <DataRunHealthPanel
        key={`health-${run.id}`}
        healthReport={run.metrics.healthReport}
        reconciliation={run.metrics.reconciliation}
        legacyReconciled={run.metrics.reconciled}
        legacyDiffCents={run.metrics.reconciliationDiffCents}
      />

      {/* 5–8. COLLAPSIBLE DEEP-DIVE SECTIONS (auto-expanded only if warning; keyed by run.id) */}
      <SummaryPerformanceSection key={`perf-${run.id}`} summary={summary} />
      <SummaryRobustnessSection key={`rob-${run.id}`} summary={summary} />
      <SummaryPropSection
        key={`prop-${run.id}`}
        summary={summary}
        propConfig={propConfig}
        onChangePropConfig={setPropConfig}
      />
      <SummaryStrategyCardSection key={`card-${run.id}`} summary={summary} />

      {/* 9. WHAT TO TEST NEXT */}
      <SummaryNextTestsSection summary={summary} />

      <ProvenanceFooter
        extra={`Dataset SHA-256: ${header.datasetFingerprint.slice(0, 16)} · Code Hash: ${header.codeHash.slice(0, 16)} · Engine: ${header.engineVersion} · Seed: ${header.seed}`}
      />
    </div>
  );
};
