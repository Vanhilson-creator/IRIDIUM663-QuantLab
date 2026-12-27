import React, { useEffect, useMemo, useState } from 'react';
import { Download, Play, SlidersHorizontal, Square } from 'lucide-react';
import {
  DataTable,
  Panel,
  ProvenanceFooter,
  type DataTableColumn,
} from '../../components/terminal';
import {
  buildOnePageTearSheetHtml,
  collectDistinctStrategyVariants,
  computeConcentrationTests,
  computeCostStressGrid,
  computeDailyReturnStats,
  computeDsr,
  computeFullRegimeBreakdown,
  computeParameterRobustness,
  computePsr,
  computeTimeBreakdowns,
  computeWalkForwardSummary,
  evaluateEvidenceScorecard,
  getOrCreateHoldoutLock,
  loadEvidenceThresholds,
  loadPaperChecklist,
  loadPaperDeskSessions,
  resolvePeriodsPerYear,
  savePaperChecklist,
  summarizePaperDeskSessions,
  SCORECARD_CRITERIA_LABEL,
  SCORECARD_DISCLAIMER,
  type CheckStatus,
  type EvidenceThresholds,
  type PaperTradingChecklist,
  type ScorecardCheckItem,
} from '../../core/analytics';
import { downloadTextFile } from '../../core/reportExporter';
import type { BacktestRunArtifacts, BacktestRunSummary, Bar, Experiment } from '../../types/quant';
import { EvidenceThresholdsEditor } from './EvidenceThresholdsEditor';
import { useConfidenceWorker } from './useConfidenceWorker';

interface EvidenceScorecardTabProps {
  run: BacktestRunSummary;
  artifacts: BacktestRunArtifacts | null;
  bars: Bar[];
  runs: BacktestRunSummary[];
  experiments: Experiment[];
  trialRuns?: BacktestRunSummary[];
  trialExperiments?: Experiment[];
  isCfd: boolean;
  tickValue: number;
}

const STATUS_STYLE: Record<CheckStatus, { color: string; border: string }> = {
  PASS: { color: 'var(--t-gain)', border: 'var(--t-gain)' },
  WARNING: { color: 'var(--t-accent)', border: 'var(--t-accent)' },
  FAIL: { color: 'var(--t-loss)', border: 'var(--t-loss)' },
  MISSING: { color: 'var(--t-muted)', border: 'var(--t-border)' },
};

export const EvidenceScorecardTab: React.FC<EvidenceScorecardTabProps> = ({
  run,
  artifacts,
  bars,
  runs,
  experiments,
  trialRuns,
  trialExperiments,
  isCfd,
  tickValue,
}) => {
  const [thresholds, setThresholds] = useState<EvidenceThresholds>(() => loadEvidenceThresholds());
  const [showEditor, setShowEditor] = useState(false);
  const [periodsInput, setPeriodsInput] = useState<string>(isCfd ? '' : '252');
  const [paper, setPaper] = useState<PaperTradingChecklist>(() => loadPaperChecklist(run.strategyId));
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const worker = useConfidenceWorker(run.id);
  const seed = run.config.randomSeed || 663;

  useEffect(() => {
    setPeriodsInput(isCfd ? '' : '252');
    setPaper(loadPaperChecklist(run.strategyId));
    setSyncMsg(null);
  }, [run.id, run.strategyId, isCfd]);

  const isEquity = Boolean(
    !isCfd &&
      (run.assetClass === 'equity' ||
        run.assetClass === 'etf' ||
        run.alpacaFeed !== undefined ||
        run.equityExecutionSummary !== undefined)
  );
  const resolvedAssetClass = isCfd ? 'cfd' : isEquity ? 'equity' : 'futures';
  const parsedPeriods = periodsInput.trim() === '' ? null : Number(periodsInput);
  const periodsPerYear = resolvePeriodsPerYear(resolvedAssetClass, parsedPeriods);

  const trades = artifacts?.trades ?? [];
  const curve = artifacts?.equityCurve ?? [];
  const pnls = useMemo(() => trades.map((t) => t.netPnl), [trades]);
  const rMults = useMemo(() => trades.map((t) => t.rMultiple), [trades]);

  const updatePaper = (patch: Partial<PaperTradingChecklist>) => {
    const next = { ...paper, ...patch, updatedAtUtc: new Date().toISOString() };
    setPaper(next);
    savePaperChecklist(run.strategyId, next);
  };

  const handleSyncPaperDesk = () => {
    const sessions = loadPaperDeskSessions(run.strategyId);
    if (sessions.length === 0) {
      setSyncMsg('No logged Paper Desk sessions for this strategy.');
      return;
    }
    const summary = summarizePaperDeskSessions(sessions);
    updatePaper({
      liveTradeCount: summary.totalTrades,
      liveNetPnl: Number(summary.totalNetPnl.toFixed(2)),
      weeksCompleted: Math.max(paper.weeksCompleted, summary.distinctWeeks),
      notes: paper.notes
        ? `${paper.notes} | Synced ${summary.sessionCount} Paper Desk session(s)`
        : `Synced ${summary.sessionCount} Paper Desk session(s) (${summary.totalTrades} trades)`,
    });
    setSyncMsg(
      `Synced ${summary.sessionCount} session(s) · ${summary.totalTrades} trades · ${summary.distinctWeeks} wk`
    );
  };

  const runWorkerChecks = () => {
    if (trades.length < 2) return;
    worker.runBootstrap({
      pnls,
      rMultiples: rMults,
      iterations: 10_000,
      seed,
      periodsPerYear,
    });
    worker.runMonteCarlo({
      pnls,
      initialCapital: Math.max(1, run.config.initialCapital),
      mode: 'bootstrap',
      iterations: 5_000,
      seed,
      drawdownLimitPct: thresholds.maxMcP95DrawdownPct,
      accountLossLimitPct: Math.min(90, thresholds.maxMcP95DrawdownPct + 5),
    });
  };

  // Compute all inputs purely from real artifacts & Phase 5 engines
  const derived = useMemo(() => {
    const holdoutLock = getOrCreateHoldoutLock(run.datasetId);
    const storedDaily = run.metrics.dailyReturnStats;
    const dailyStats =
      storedDaily && (storedDaily.periodsPerYear === periodsPerYear || periodsPerYear === null)
        ? storedDaily
        : computeDailyReturnStats(curve, {
            assetClass: resolvedAssetClass,
            periodsPerYear,
          });
    const t = dailyStats.periodsT;
    const sd = dailyStats.returnStd;
    const skew = dailyStats.skewness;
    const kurt = dailyStats.kurtosis;
    const srPer = dailyStats.perPeriodSharpe;

    const psrRes = computePsr({
      sr: srPer ?? NaN,
      srStar: 0,
      t,
      skew: skew ?? NaN,
      kurt: kurt ?? NaN,
      returnStd: sd ?? undefined,
    });

    const variantPool =
      periodsPerYear !== null
        ? collectDistinctStrategyVariants({
            strategyId: run.strategyId,
            runs: trialRuns ?? runs,
            experiments: trialExperiments ?? experiments,
            periodsPerYear,
            matchDatasetId: run.datasetId,
            matchDateRange: {
              startUtc: run.config.startDateUtc,
              endUtc: run.config.endDateUtc,
              timeframe: run.timeframe,
              symbol: run.symbol,
            },
          })
        : { variants: [] };

    const dsrRes = computeDsr({
      sr: srPer ?? NaN,
      t,
      skew: skew ?? NaN,
      kurt: kurt ?? NaN,
      variantSharpes: variantPool.variants.map((v) => v.perPeriodSharpe),
      returnStd: sd ?? undefined,
    });

    const costStress = computeCostStressGrid({ trades, tickValue, isCfd });
    const cell2x = costStress.cells.find(
      (c) => c.feeMultiplier === 2 && c.extraSlippageTicks === 1 && c.spreadMultiplier === 1
    );

    const conc = computeConcentrationTests(trades);
    const exclTop3 = conc.find((c) => c.label === 'Excl. Best 3 Trades');

    const regimes = computeFullRegimeBreakdown({ trades, bars, timezone: 'UTC' });
    const stratExps = experiments.filter((e) => e.strategyId === run.strategyId);
    const wfExp = stratExps.find((e) => e.walkForwardWindows && e.walkForwardWindows.length > 0);
    const wf = computeWalkForwardSummary(wfExp?.walkForwardWindows ?? []);

    // Prefer frozen holdout tail evaluation recorded on HoldoutLockState; fallback to experiment OOS ratio
    let holdoutToIsRatio: number | null = holdoutLock.lastHoldoutEval?.holdoutToIsRatio ?? null;
    if (holdoutToIsRatio === null) {
      const oosExp = stratExps.find(
        (e) => e.variants.some((v) => v.splitLabel === 'OOS') && e.variants.some((v) => v.splitLabel === 'IS')
      );
      if (oosExp && !holdoutLock.sealed) {
        const bestIs = [...oosExp.variants]
          .filter((v) => v.splitLabel === 'IS')
          .sort((a, b) => b.netPnl - a.netPnl)[0];
        const oos = oosExp.variants.find((v) => v.splitLabel === 'OOS');
        if (bestIs && oos && bestIs.netPnl > 0) {
          holdoutToIsRatio = oos.netPnl / bestIs.netPnl;
        }
      }
    }

    // Parameter robustness
    const optExp = stratExps.find((e) => e.heatmapAxes && e.variants.length > 0);
    let paramStabilityScore: number | null = null;
    let paramClassification: 'PLATEAU' | 'MIXED' | 'SPIKE' | 'INSUFFICIENT' = 'INSUFFICIENT';
    if (optExp?.heatmapAxes) {
      const { xParam, yParam, xValues, yValues } = optExp.heatmapAxes;
      const cellMap = new Map<string, { sum: number; count: number }>();
      for (const v of optExp.variants) {
        if (v.splitLabel !== 'IS') continue;
        const k = `${Number(v.params[xParam])}|${Number(v.params[yParam])}`;
        const cur = cellMap.get(k) || { sum: 0, count: 0 };
        cur.sum += v.tradeCount > 0 ? v.netPnl / v.tradeCount : 0;
        cur.count += 1;
        cellMap.set(k, cur);
      }
      const gridCells = xValues.flatMap((x) =>
        yValues.map((y) => {
          const agg = cellMap.get(`${x}|${y}`);
          return { x, y, value: agg ? agg.sum / agg.count : null, tradeCount: agg?.count ?? 0 };
        })
      );
      const best = [...gridCells]
        .filter((c) => c.value !== null)
        .sort((a, b) => (b.value ?? -1e9) - (a.value ?? -1e9))[0];
      if (best) {
        const rob = computeParameterRobustness({
          xValues,
          yValues,
          cells: gridCells,
          chosenX: best.x,
          chosenY: best.y,
        });
        paramStabilityScore = rob.stabilityScore;
        paramClassification = rob.classification;
      }
    }

    const monthly = computeTimeBreakdowns(trades, 'UTC').monthlyReturns.map((m) => ({
      label: `${m.year}-${String(m.month).padStart(2, '0')}`,
      netPnl: m.netPnl,
    }));

    return {
      holdoutLock,
      holdoutToIsRatio,
      psrPct: psrRes.status === 'ok' ? psrRes.psr * 100 : null,
      dsrPct: dsrRes.status === 'ok' ? dsrRes.dsr * 100 : null,
      dsrTrialsN: dsrRes.trialsN,
      dsrNaReason: dsrRes.status === 'not_applicable' ? dsrRes.reason : null,
      expectancyAt2xCostsUsd: cell2x ? cell2x.expectancyUsd : null,
      expectancyExclTop3Usd: exclTop3?.expectancyUsd ?? null,
      profitableYearsPct: regimes.byYear.pctProfitable,
      yearCount: regimes.byYear.buckets.length,
      walkForwardEfficiency: wf.walkForwardEfficiency,
      oosProfitablePct: wf.pctOosProfitable,
      paramStabilityScore,
      paramClassification,
      monthly,
    };
  }, [run, curve, trades, bars, runs, experiments, periodsPerYear, tickValue, isCfd]);

  const scorecard = useMemo(
    () =>
      evaluateEvidenceScorecard(
        {
          tradeCount: trades.length,
          expectancyUsd: run.metrics.expectancy,
          bootstrapExpLower95Usd: worker.bsResult?.expectancyUsd.low95 ?? null,
          profitFactor: run.metrics.profitFactor,
          mcP95DrawdownPct: worker.mcResult?.maxDdPctP95 ?? null,
          holdoutLock: derived.holdoutLock,
          holdoutToIsRatio: derived.holdoutToIsRatio,
          walkForwardEfficiency: derived.walkForwardEfficiency,
          oosProfitablePct: derived.oosProfitablePct,
          expectancyAt2xCostsUsd: derived.expectancyAt2xCostsUsd,
          expectancyExclTop3Usd: derived.expectancyExclTop3Usd,
          psrPct: derived.psrPct,
          dsrPct: derived.dsrPct,
          dsrTrialsN: derived.dsrTrialsN,
          dsrNaReason: derived.dsrNaReason,
          profitableYearsPct: derived.profitableYearsPct,
          yearCount: derived.yearCount,
          paramStabilityScore: derived.paramStabilityScore,
          paramClassification: derived.paramClassification,
          paperChecklist: paper,
        },
        thresholds
      ),
    [trades.length, run.metrics, worker.bsResult, worker.mcResult, derived, paper, thresholds]
  );

  const exportTearSheet = () => {
    const html = buildOnePageTearSheetHtml({
      runId: run.id,
      strategyName: run.strategyName,
      strategyVersion: run.strategyVersion,
      symbol: run.symbol,
      timeframe: run.timeframe,
      datasetName: run.datasetName,
      datasetFingerprint: run.datasetFingerprint,
      codeHash: run.strategyCodeHash,
      parameters: JSON.stringify(run.config.params),
      feesSummary: `comm=$${run.config.commissionPerSide}/side · exch=$${run.config.exchangeFeePerSide}/side · slip=${run.config.slippageTicks}t`,
      seed,
      engineVersion: run.engineVersion,
      netPnl: run.metrics.netPnl,
      returnPct: run.metrics.returnPct,
      sharpeRatio: run.metrics.sharpeRatio,
      maxDrawdownPct: run.metrics.maxDrawdownPct,
      profitFactor: run.metrics.profitFactor,
      winRatePct: run.metrics.winRatePct,
      tradeCount: run.metrics.tradeCount,
      expectancyUsd: run.metrics.expectancy,
      equityPoints: curve.map((pt) => ({ equity: pt.equity, drawdownPct: pt.drawdownPct })),
      monthlyBars: derived.monthly,
      scorecard,
    });
    downloadTextFile(`${run.id}_strategy_tear_sheet.html`, html, 'text/html');
  };

  const levelColor =
    scorecard.level === 'Strong'
      ? 'var(--t-gain)'
      : scorecard.level === 'Preliminary'
      ? 'var(--t-accent)'
      : 'var(--t-loss)';

  const columns: DataTableColumn<ScorecardCheckItem>[] = [
    {
      key: 'status',
      label: 'Status',
      align: 'center',
      sortValue: (r) => r.status,
      render: (r) => (
        <span
          className="font-num text-[9.5px] font-bold px-1.5 py-0.5 border inline-block min-w-[66px] text-center"
          style={{ color: STATUS_STYLE[r.status].color, borderColor: STATUS_STYLE[r.status].border }}
        >
          {r.status}
        </span>
      ),
    },
    { key: 'category', label: 'Group', align: 'left', sortValue: (r) => r.category, render: (r) => r.category },
    { key: 'label', label: 'Check', align: 'left', sortValue: (r) => r.label, render: (r) => r.label },
    { key: 'measured', label: 'Measured', align: 'right', sortValue: (r) => r.measured, render: (r) => <span className="font-bold">{r.measured}</span> },
    { key: 'threshold', label: 'Threshold', align: 'right', sortValue: (r) => r.threshold, render: (r) => <span className="text-[var(--t-muted)]">{r.threshold}</span> },
    { key: 'detail', label: 'Notes', align: 'left', render: (r) => <span className="text-[var(--t-muted)]">{r.detail}</span> },
  ];

  const isRunning = worker.bsRunning || worker.mcRunning;
  const liveExp = paper.liveTradeCount > 0 ? paper.liveNetPnl / paper.liveTradeCount : null;

  return (
    <div className="space-y-2.5">
      <div
        className="border-2 bg-[var(--t-panel)] px-3 py-2.5 flex flex-wrap items-center justify-between gap-3"
        style={{ borderColor: levelColor }}
      >
        <div>
          <div className="text-[10px] font-num uppercase text-[var(--t-muted)]">
            Evidence Level Summary · {SCORECARD_CRITERIA_LABEL}
          </div>
          <div className="text-[20px] font-num font-bold uppercase tracking-[0.04em]" style={{ color: levelColor }}>
            {scorecard.level} Evidence
          </div>
          <div className="text-[10px] font-num text-[var(--t-text)] mt-0.5">
            PASS: <strong style={{ color: 'var(--t-gain)' }}>{scorecard.counts.pass}</strong> · WARN:{' '}
            <strong style={{ color: 'var(--t-accent)' }}>{scorecard.counts.warning}</strong> · FAIL:{' '}
            <strong style={{ color: 'var(--t-loss)' }}>{scorecard.counts.fail}</strong> · MISSING:{' '}
            <strong>{scorecard.counts.missing}</strong> (of {scorecard.counts.total})
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[9.5px] font-num uppercase text-[var(--t-muted)] flex items-center gap-1">
            Periods/Yr
            <input
              type="number"
              min={1}
              placeholder={isCfd ? 'Set CFD' : '252'}
              value={periodsInput}
              onChange={(e) => setPeriodsInput(e.target.value)}
              className="term-input w-16 py-0.5 text-right"
            />
          </label>
          {isRunning ? (
            <button
              type="button"
              onClick={() => {
                worker.cancelBootstrap();
                worker.cancelMonteCarlo();
              }}
              className="term-btn-danger py-1 px-2 text-[10px] inline-flex items-center gap-1"
            >
              <Square className="w-3 h-3" /> CANCEL ({Math.min(worker.bsProgress, worker.mcProgress)}%)
            </button>
          ) : (
            <button
              type="button"
              onClick={runWorkerChecks}
              className="term-btn-secondary py-1 px-2 text-[10px] inline-flex items-center gap-1"
            >
              <Play className="w-3 h-3" /> Run Bootstrap + MC
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowEditor((v) => !v)}
            className="term-btn-secondary py-1 px-2 text-[10px] inline-flex items-center gap-1"
          >
            <SlidersHorizontal className="w-3 h-3" /> Edit Criteria
          </button>
          <button
            type="button"
            onClick={exportTearSheet}
            className="term-btn-primary py-1 px-2.5 text-[10px] inline-flex items-center gap-1"
          >
            <Download className="w-3 h-3" /> Export Tear Sheet (HTML→PDF)
          </button>
        </div>
      </div>

      <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] px-2.5 py-1.5 text-[10.5px] font-num font-bold text-[var(--t-text)]">
        {SCORECARD_DISCLAIMER}
      </div>

      {showEditor && (
        <EvidenceThresholdsEditor thresholds={thresholds} onChange={setThresholds} compact />
      )}

      <Panel
        code="SCR"
        title="Evidence Scorecard Checks"
        subtitle={SCORECARD_CRITERIA_LABEL}
        caption="All thresholds are editable personal criteria. Missing checks are never treated as passing."
      >
        <DataTable rows={scorecard.checks} columns={columns} rowKey={(r) => r.id} />
      </Panel>

      <Panel
        code="PPR"
        title={`Manual Paper-Trading Checklist — ${run.strategyName}`}
        caption="Compare live/paper expectancy directly against the backtest expectancy before scaling capital."
        headerRight={
          <div className="flex items-center gap-2">
            {syncMsg && <span className="text-[9.5px] font-num text-[var(--t-accent)]">{syncMsg}</span>}
            <button
              type="button"
              onClick={handleSyncPaperDesk}
              className="term-btn-secondary py-0.5 px-2 text-[9.5px]"
            >
              Sync from Paper Desk
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 font-num text-[10px]">
          <label className="text-[var(--t-muted)] uppercase">
            Weeks Completed
            <input
              type="number"
              min={0}
              step={1}
              value={paper.weeksCompleted}
              onChange={(e) => updatePaper({ weeksCompleted: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
              className="term-input w-full mt-0.5 text-right"
            />
          </label>
          <label className="text-[var(--t-muted)] uppercase">
            Live/Paper Trades
            <input
              type="number"
              min={0}
              step={1}
              value={paper.liveTradeCount}
              onChange={(e) => updatePaper({ liveTradeCount: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
              className="term-input w-full mt-0.5 text-right"
            />
          </label>
          <label className="text-[var(--t-muted)] uppercase">
            Live/Paper Net P&amp;L ($)
            <input
              type="number"
              step={10}
              value={paper.liveNetPnl}
              onChange={(e) => updatePaper({ liveNetPnl: Number(e.target.value) || 0 })}
              className="term-input w-full mt-0.5 text-right"
            />
          </label>
          <div className="border border-[var(--t-rule)] p-1.5 flex flex-col justify-center">
            <div className="text-[9px] text-[var(--t-muted)] uppercase">Live vs Backtest Expectancy</div>
            <div className="text-[11px] font-bold text-[var(--t-text)] tabular-nums">
              {liveExp !== null ? `${liveExp >= 0 ? '+' : '−'}$${Math.abs(liveExp).toFixed(2)}` : '—'} vs{' '}
              {`${run.metrics.expectancy >= 0 ? '+' : '−'}$${Math.abs(run.metrics.expectancy).toFixed(2)}`}
            </div>
          </div>
          <label className="md:col-span-4 text-[var(--t-muted)] uppercase">
            Execution &amp; Drift Notes
            <input
              type="text"
              placeholder="e.g. Slippage vs simulated, missed fills, rule deviations..."
              value={paper.notes}
              onChange={(e) => updatePaper({ notes: e.target.value })}
              className="term-input w-full mt-0.5 normal-case"
            />
          </label>
        </div>
      </Panel>

      <ProvenanceFooter
        datasetHash={run.datasetFingerprint}
        codeRevision={run.strategyCodeHash}
        parameters={JSON.stringify(run.config.params)}
        fees={`comm=$${run.config.commissionPerSide}/side · exch=$${run.config.exchangeFeePerSide}/side · slip=${run.config.slippageTicks}t`}
        seed={seed}
        extra={run.engineVersion}
      />
    </div>
  );
};
