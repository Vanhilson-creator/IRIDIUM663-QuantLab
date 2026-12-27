import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ProvenanceFooter } from '../../components/terminal';
import {
  collectDistinctStrategyVariants,
  computeConcentrationTests,
  computeCostStressGrid,
  computeDailyReturnStats,
  computeDsr,
  computeFullRegimeBreakdown,
  computePsr,
  computeWalkForwardSummary,
  getHoldoutContaminationWarning,
  getOrCreateHoldoutLock,
  resolvePeriodsPerYear,
  type HoldoutLockState,
  type MonteCarloMode,
} from '../../core/analytics';
import type { BacktestRunArtifacts, BacktestRunSummary, Bar, Experiment } from '../../types/quant';
import { ConfidenceMcBootstrapPanel } from './ConfidenceMcBootstrapPanel';
import { ConfidencePsrDsrPanel } from './ConfidencePsrDsrPanel';
import { ConfidenceRegimeWfPanel } from './ConfidenceRegimeWfPanel';
import { ConfidenceRobustnessHoldoutPanel } from './ConfidenceRobustnessHoldoutPanel';
import { ConfidenceStressConcPanel } from './ConfidenceStressConcPanel';
import { useConfidenceWorker } from './useConfidenceWorker';

interface ConfidenceTabProps {
  run: BacktestRunSummary;
  artifacts: BacktestRunArtifacts | null;
  bars: Bar[];
  runs: BacktestRunSummary[];
  experiments: Experiment[];
  trialRuns?: BacktestRunSummary[];
  trialExperiments?: Experiment[];
  isCfd: boolean;
  tickValue: number;
  datasetRowCount: number;
}

export const ConfidenceTab: React.FC<ConfidenceTabProps> = ({
  run,
  artifacts,
  bars,
  runs,
  experiments,
  trialRuns,
  trialExperiments,
  isCfd,
  tickValue,
  datasetRowCount,
}) => {
  const [periodsInput, setPeriodsInput] = useState<string>(isCfd ? '' : '252');
  const [timezone, setTimezone] = useState<'UTC' | 'America/New_York'>('UTC');
  const [srStarAnn, setSrStarAnn] = useState<number>(0);
  const [seed, setSeed] = useState<number>(run.config.randomSeed || 663);
  const [bsIterations, setBsIterations] = useState<number>(10_000);
  const [mcIterations, setMcIterations] = useState<number>(5_000);
  const [mcMode, setMcMode] = useState<MonteCarloMode>('shuffle');
  const [ddLimitPct, setDdLimitPct] = useState<number>(15);
  const [lossLimitPct, setLossLimitPct] = useState<number>(20);
  const [holdoutLock, setHoldoutLock] = useState<HoldoutLockState>(() =>
    getOrCreateHoldoutLock(run.datasetId)
  );

  const worker = useConfidenceWorker(run.id);

  useEffect(() => {
    setPeriodsInput(isCfd ? '' : '252');
    setSeed(run.config.randomSeed || 663);
    setHoldoutLock(getOrCreateHoldoutLock(run.datasetId));
  }, [run.id, run.datasetId, isCfd]);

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
  const pnls = useMemo(() => trades.map((t) => t.netPnl), [trades]);
  const rMults = useMemo(() => trades.map((t) => t.rMultiple), [trades]);

  // Canonical single daily return series for PSR/DSR (CME trade date for futures, UTC for non-futures)
  const returnStats = useMemo(() => {
    const stored = run.metrics.dailyReturnStats;
    const useStored =
      stored &&
      (stored.periodsPerYear === periodsPerYear || periodsPerYear === null);
    if (useStored && stored) {
      return {
        t: stored.periodsT,
        sd: stored.returnStd,
        skew: stored.skewness,
        kurt: stored.kurtosis,
        srPer: stored.perPeriodSharpe,
        grouping: stored.grouping,
      };
    }
    const computed = computeDailyReturnStats(artifacts?.equityCurve ?? [], {
      assetClass: resolvedAssetClass,
      periodsPerYear,
    });
    return {
      t: computed.periodsT,
      sd: computed.returnStd,
      skew: computed.skewness,
      kurt: computed.kurtosis,
      srPer: computed.perPeriodSharpe,
      grouping: computed.grouping,
    };
  }, [run.metrics.dailyReturnStats, artifacts?.equityCurve, resolvedAssetClass, periodsPerYear]);

  const variantPool = useMemo(() => {
    if (periodsPerYear === null) {
      return { variants: [], excludedDateMismatchCount: 0, excludedSplitCount: 0, deduplicatedCount: 0 };
    }
    return collectDistinctStrategyVariants({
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
    });
  }, [run, runs, experiments, trialRuns, trialExperiments, periodsPerYear]);

  const psrResult = useMemo(
    () =>
      computePsr({
        sr: returnStats.srPer ?? NaN,
        srStar: periodsPerYear ? srStarAnn / Math.sqrt(periodsPerYear) : NaN,
        t: returnStats.t,
        skew: returnStats.skew ?? NaN,
        kurt: returnStats.kurt ?? NaN,
        returnStd: returnStats.sd ?? undefined,
      }),
    [returnStats, periodsPerYear, srStarAnn]
  );

  const dsrResult = useMemo(
    () =>
      computeDsr({
        sr: returnStats.srPer ?? NaN,
        t: returnStats.t,
        skew: returnStats.skew ?? NaN,
        kurt: returnStats.kurt ?? NaN,
        variantSharpes: variantPool.variants.map((v) => v.perPeriodSharpe),
        returnStd: returnStats.sd ?? undefined,
      }),
    [returnStats, variantPool.variants]
  );

  const costStress = useMemo(
    () =>
      computeCostStressGrid({
        trades,
        tickValue,
        isCfd,
        baseSpreadCostPerTrade: isCfd && trades.length > 0 ? Math.max(0, run.metrics.totalSlippage / trades.length) : 0,
      }),
    [trades, tickValue, isCfd, run.metrics.totalSlippage]
  );

  const concentration = useMemo(() => computeConcentrationTests(trades), [trades]);

  const regimes = useMemo(
    () => computeFullRegimeBreakdown({ trades, bars, timezone, volLookbackBars: 20 }),
    [trades, bars, timezone]
  );

  const strategyExperiments = useMemo(
    () => experiments.filter((e) => e.strategyId === run.strategyId),
    [experiments, run.strategyId]
  );
  const wfExperiment = useMemo(
    () => strategyExperiments.find((e) => e.walkForwardWindows && e.walkForwardWindows.length > 0) || null,
    [strategyExperiments]
  );
  const optExperiment = useMemo(
    () => strategyExperiments.find((e) => e.heatmapAxes && e.variants.length > 0) || null,
    [strategyExperiments]
  );
  const walkForward = useMemo(
    () => computeWalkForwardSummary(wfExperiment?.walkForwardWindows ?? []),
    [wfExperiment]
  );

  const holdoutWarning = getHoldoutContaminationWarning(holdoutLock);

  return (
    <div className="space-y-2.5">
      {holdoutWarning && (
        <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-2.5 py-1.5 text-[11px] font-num font-bold text-[var(--t-loss)] flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{holdoutWarning}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--t-panel)] border border-[var(--t-border)] px-2.5 py-1.5">
        <div className="flex flex-wrap items-center gap-3 font-num text-[10px] uppercase text-[var(--t-muted)]">
          <label className="flex items-center gap-1.5">
            Periods / Yr
            <input
              type="number"
              min={1}
              step={1}
              placeholder={isCfd ? 'Set CFD' : '252'}
              value={periodsInput}
              onChange={(e) => setPeriodsInput(e.target.value)}
              className="term-input w-20 text-right py-0.5"
            />
          </label>
          <label className="flex items-center gap-1.5">
            TZ
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value as 'UTC' | 'America/New_York')}
              className="term-input py-0.5"
            >
              <option value="UTC">UTC</option>
              <option value="America/New_York">America/New_York</option>
            </select>
          </label>
          <span className="text-[var(--t-text)]">
            SEED: <span className="text-[var(--t-accent)] font-bold">{seed}</span>
          </span>
          {worker.savedAtUtc && (
            <span className="text-[var(--t-gain)] inline-flex items-center gap-1.5">
              SAVED {worker.savedAtUtc.slice(11, 19)}Z
              <button
                type="button"
                onClick={() => worker.clearResults(true)}
                className="text-[var(--t-cyan)] underline"
              >
                CLEAR
              </button>
            </span>
          )}
        </div>
        <div className="text-[9.5px] font-num text-[var(--t-muted)]">
          STATISTICAL EVIDENCE LAYER — PASSING CHECKS IS EVIDENCE, NOT PROOF
        </div>
      </div>

      <ConfidencePsrDsrPanel
        periodsPerYear={periodsPerYear}
        srStarAnnualized={srStarAnn}
        onChangeSrStarAnnualized={setSrStarAnn}
        psrResult={psrResult}
        dsrResult={dsrResult}
        variants={variantPool.variants}
        excludedDateMismatchCount={variantPool.excludedDateMismatchCount}
        excludedSplitCount={variantPool.excludedSplitCount}
        deduplicatedCount={variantPool.deduplicatedCount}
        returnSkew={returnStats.skew}
        returnNonExcessKurt={returnStats.kurt}
        returnStd={returnStats.sd}
        periodsT={returnStats.t}
        grouping={returnStats.grouping}
      />

      <ConfidenceMcBootstrapPanel
        runId={run.id}
        tradeCount={trades.length}
        seed={seed}
        onChangeSeed={setSeed}
        bsIterations={bsIterations}
        onChangeBsIterations={setBsIterations}
        mcIterations={mcIterations}
        onChangeMcIterations={setMcIterations}
        mcMode={mcMode}
        onChangeMcMode={setMcMode}
        ddLimitPct={ddLimitPct}
        onChangeDdLimitPct={setDdLimitPct}
        lossLimitPct={lossLimitPct}
        onChangeLossLimitPct={setLossLimitPct}
        bsRunning={worker.bsRunning}
        bsProgress={worker.bsProgress}
        bsResult={worker.bsResult}
        bsError={worker.bsError}
        mcRunning={worker.mcRunning}
        mcProgress={worker.mcProgress}
        mcResult={worker.mcResult}
        mcError={worker.mcError}
        onRunBootstrap={() =>
          worker.runBootstrap({
            pnls,
            rMultiples: rMults,
            iterations: bsIterations,
            seed,
            periodsPerYear,
          })
        }
        onCancelBootstrap={worker.cancelBootstrap}
        onRunMonteCarlo={() =>
          worker.runMonteCarlo({
            pnls,
            initialCapital: Math.max(1, run.config.initialCapital),
            mode: mcMode,
            iterations: mcIterations,
            seed,
            drawdownLimitPct: ddLimitPct,
            accountLossLimitPct: lossLimitPct,
          })
        }
        onCancelMonteCarlo={worker.cancelMonteCarlo}
      />

      <ConfidenceStressConcPanel
        runId={run.id}
        costStress={costStress}
        concentration={concentration}
      />

      <ConfidenceRegimeWfPanel
        runId={run.id}
        regimes={regimes}
        walkForward={walkForward}
        walkForwardExperimentName={wfExperiment?.name}
      />

      <ConfidenceRobustnessHoldoutPanel
        datasetId={run.datasetId}
        datasetName={run.datasetName}
        datasetRowCount={datasetRowCount}
        strategyVersion={`${run.strategyVersion} (${run.strategyCodeHash.slice(0, 8)})`}
        params={run.config.params}
        experiment={optExperiment}
        holdoutLock={holdoutLock}
        onUpdateHoldoutLock={setHoldoutLock}
        run={run}
        bars={bars}
      />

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
