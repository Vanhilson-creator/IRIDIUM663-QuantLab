import React, { useEffect, useState } from 'react';
import { Grid3X3, Square } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  AmbiguousBarRule,
  BacktestConfig,
  ExecutionTiming,
  SessionFilter,
  SpreadSource,
} from '../types/quant';
import { getDefaultMacroRules, MacroBlackoutRule } from '../core/macroCalendar';
import { runBacktest } from '../core/backtestEngine';
import { getOrCreateHoldoutLock } from '../core/analytics/holdoutLock';
import { BacktestConfigPanel } from './backtests/BacktestConfigPanel';
import { BacktestRunsTable } from './backtests/BacktestRunsTable';
import { BacktestMatrixPanel, MatrixRow } from './backtests/BacktestMatrixPanel';
import { BacktestGoldenPanel } from './backtests/BacktestGoldenPanel';

type BtTab = 'runner' | 'matrix' | 'golden';

export const BacktestsView: React.FC = () => {
  const {
    meta,
    activeJob,
    cancelActiveJob,
    executeBacktest,
    deleteRun,
    setSelectedRunId,
    setNavScreen,
    goldenResults,
    runGoldenVerification,
    getBars,
    pushToast,
  } = useWorkspace();

  const [tab, setTab] = useState<BtTab>('runner');
  const [strategyId, setStrategyId] = useState(() => {
    const last = localStorage.getItem('iridium663_bt_strategy');
    return meta.strategies.find((s) => s.id === last)?.id || meta.strategies[0]?.id || '';
  });
  const [datasetId, setDatasetId] = useState(meta.datasets[0]?.id || '');
  const [label, setLabel] = useState('');
  const [initialCapital, setInitialCapital] = useState(meta.settings.defaultInitialCapital);
  const [positionSize, setPositionSize] = useState(2);
  const [executionTiming, setExecutionTiming] = useState<ExecutionTiming>(meta.settings.defaultExecutionTiming);
  const [ambiguousBarRule, setAmbiguousBarRule] = useState<AmbiguousBarRule>(meta.settings.defaultAmbiguousRule);
  const [commissionPerSide, setCommissionPerSide] = useState(0.62);
  const [exchangeFeePerSide, setExchangeFeePerSide] = useState(0.35);
  const [slippageTicks, setSlippageTicks] = useState(meta.settings.defaultSlippageTicks);
  const [maxDailyLoss, setMaxDailyLoss] = useState(800);
  const [maxTradesPerDay, setMaxTradesPerDay] = useState(3);
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>('RTH');
  const [riskFreeRatePct, setRiskFreeRatePct] = useState(meta.settings.defaultRiskFreeRatePct);
  const [randomSeed, setRandomSeed] = useState(663);
  const [startDateUtc, setStartDateUtc] = useState('');
  const [endDateUtc, setEndDateUtc] = useState('');
  const [paramValues, setParamValues] = useState<Record<string, number | boolean | string>>({});
  const [macroRules, setMacroRules] = useState<MacroBlackoutRule[]>(() => getDefaultMacroRules());
  const [matrixRunning, setMatrixRunning] = useState(false);
  const [matrixRows, setMatrixRows] = useState<MatrixRow[]>([]);
  const [matrixDatasetIds, setMatrixDatasetIds] = useState<string[]>(() => meta.datasets.map((d) => d.id));

  const [spreadSource, setSpreadSource] = useState<SpreadSource>('bar');
  const [spreadFloor, setSpreadFloor] = useState<string>('');
  const [fixedSpread, setFixedSpread] = useState<string>('');
  const [spreadMultiplier, setSpreadMultiplier] = useState<number>(1.0);
  const [instrumentId, setInstrumentId] = useState<string>('');
  const [matrixInstrumentOverride, setMatrixInstrumentOverride] = useState<string>('linked');

  const strategy = meta.strategies.find((s) => s.id === strategyId) || meta.strategies[0];
  const version = strategy?.versions.find((v) => v.id === strategy.activeVersionId) || strategy?.versions[0];
  const dataset = meta.datasets.find((d) => d.id === datasetId) || meta.datasets[0];
  const instrument =
    meta.instruments.find((i) => i.id === instrumentId) ||
    meta.instruments.find((i) => i.id === dataset?.instrumentId) ||
    meta.instruments[0];

  useEffect(() => {
    if (dataset?.instrumentId) setInstrumentId(dataset.instrumentId);
  }, [dataset?.id]);

  useEffect(() => {
    if (version) setParamValues({ ...version.defaultParams });
  }, [version?.id]);

  useEffect(() => {
    if (instrument) {
      setCommissionPerSide(instrument.defaultCommissionPerSide);
      setExchangeFeePerSide(instrument.defaultExchangeFeePerSide);
    }
  }, [instrument?.id]);

  const handleLaunch = async () => {
    if (!strategy || !version || !dataset || !instrument) return;
    const cfg: BacktestConfig = {
      strategyId: strategy.id,
      strategyVersionId: version.id,
      datasetId: dataset.id,
      instrumentId: instrument.id,
      startDateUtc: startDateUtc ? `${startDateUtc}T00:00:00.000Z` : '',
      endDateUtc: endDateUtc ? `${endDateUtc}T23:59:59.999Z` : '',
      params: { ...paramValues },
      initialCapital,
      positionSize,
      executionTiming,
      ambiguousBarRule,
      commissionPerSide,
      exchangeFeePerSide,
      slippageTicks,
      maxDailyLoss,
      maxTradesPerDay,
      sessionFilter,
      riskFreeRatePct,
      randomSeed,
      ...(macroRules.some((r) => r.enabled) ? { macroBlackoutRules: macroRules } : {}),
      ...(instrument.assetClass === 'cfd'
        ? {
            spreadSource,
            spreadMultiplier,
            ...(spreadSource === 'floor' && spreadFloor.trim() !== '' ? { spreadFloor: Number(spreadFloor) } : {}),
            ...(spreadSource === 'fixed' && fixedSpread.trim() !== '' ? { fixedSpread: Number(fixedSpread) } : {}),
          }
        : {}),
    };
    const res = await executeBacktest(cfg, label.trim() || undefined);
    if (res && res.status === 'completed') {
      setSelectedRunId(res.id);
    } else if (res && res.status === 'failed' && res.errorMessage) {
      pushToast(res.errorMessage, 'error');
    }
  };

  const handleRunMatrix = async () => {
    if (!strategy || !version) return;
    const targets = meta.datasets.filter((d) => matrixDatasetIds.includes(d.id));
    if (targets.length === 0) {
      pushToast('Select at least one dataset for the batch matrix.', 'error');
      return;
    }
    setMatrixRunning(true);
    try {
      const results: MatrixRow[] = [];
      for (const ds of targets) {
        const dsBars = await getBars(ds.id);
        if (dsBars.length < 30) continue;
        const dsInst =
          matrixInstrumentOverride !== 'linked'
            ? meta.instruments.find((i) => i.id === matrixInstrumentOverride) ||
              meta.instruments.find((i) => i.id === ds.instrumentId) ||
              meta.instruments[0]
            : meta.instruments.find((i) => i.id === ds.instrumentId) || meta.instruments[0];
        const isCfd = dsInst.assetClass === 'cfd';
        const cfg: BacktestConfig = {
          strategyId: strategy.id,
          strategyVersionId: version.id,
          datasetId: ds.id,
          instrumentId: dsInst.id,
          startDateUtc: '',
          endDateUtc: '',
          params: { ...paramValues },
          initialCapital,
          positionSize,
          executionTiming,
          ambiguousBarRule,
          commissionPerSide: isCfd ? 0 : dsInst.defaultCommissionPerSide,
          exchangeFeePerSide: isCfd ? 0 : dsInst.defaultExchangeFeePerSide,
          slippageTicks,
          maxDailyLoss,
          maxTradesPerDay,
          sessionFilter,
          riskFreeRatePct,
          randomSeed,
          ...(macroRules.some((r) => r.enabled) ? { macroBlackoutRules: macroRules } : {}),
          ...(isCfd
            ? {
                spreadSource,
                spreadMultiplier,
                ...(spreadSource === 'floor' && spreadFloor.trim() !== '' ? { spreadFloor: Number(spreadFloor) } : {}),
                ...(spreadSource === 'fixed' && fixedSpread.trim() !== '' ? { fixedSpread: Number(fixedSpread) } : {}),
              }
            : {}),
        };
        const out = runBacktest({
          runId: `MX-${ds.id}`,
          label: `Matrix ${ds.symbol}`,
          strategy,
          version,
          dataset: ds,
          instrument: dsInst,
          bars: dsBars,
          config: cfg,
          holdoutLock: getOrCreateHoldoutLock(ds.id),
        });
        const m = out.summary.metrics;
        const roundSides = out.artifacts.trades.reduce((a, t) => a + t.quantity * 2, 0);
        const beTicks =
          !isCfd && roundSides > 0 && m.netPnl > 0 && dsInst.tickValue > 0
            ? m.netPnl / (roundSides * dsInst.tickValue)
            : 0;
        results.push({
          datasetId: ds.id,
          datasetName: ds.name,
          symbol: ds.symbol,
          timeframe: ds.timeframe,
          qualityScore: ds.qualityReport.qualityScore,
          barsUsed: dsBars.length,
          netPnl: m.netPnl,
          returnPct: m.returnPct,
          sharpeRatio: m.sharpeRatio,
          profitFactorLabel: m.profitFactorLabel,
          maxDrawdownPct: m.maxDrawdownPct,
          winRatePct: m.winRatePct,
          tradeCount: m.tradeCount,
          slippageBeTicks: beTicks,
          reconciled: m.reconciled,
        });
      }
      results.sort((a, b) => (b.sharpeRatio ?? -99) - (a.sharpeRatio ?? -99) || b.netPnl - a.netPnl);
      setMatrixRows(results);
      pushToast(`Batch Matrix complete: ${strategy.name} tested across ${results.length} datasets.`, 'success');
    } catch (err) {
      pushToast(`Matrix failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setMatrixRunning(false);
    }
  };

  const goldenPassed = goldenResults.filter((g) => g.passed).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--t-border)] pb-2">
        <div>
          <h1 className="text-[14px] font-bold uppercase tracking-wider text-[var(--t-accent)]">
            Backtesting &amp; Execution Simulator
          </h1>
          <p className="text-[11px] text-[var(--t-muted)]">
            Deterministic event-driven engine with scaled-integer tick math and explicit costs.
          </p>
        </div>
        <div className="flex items-center border border-[var(--t-border)] bg-[var(--t-panel-alt)]">
          <button
            type="button"
            onClick={() => setTab('runner')}
            className={`px-3 py-1 text-[10.5px] font-bold uppercase cursor-pointer ${
              tab === 'runner' ? 'bg-[var(--t-accent)] text-[var(--t-accent-text)]' : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
            }`}
          >
            Simulation Console
          </button>
          <button
            type="button"
            onClick={() => {
              setMatrixDatasetIds((prev) => (prev.length === 0 ? meta.datasets.map((d) => d.id) : prev));
              setTab('matrix');
            }}
            className={`px-3 py-1 text-[10.5px] font-bold uppercase inline-flex items-center gap-1 border-l border-[var(--t-border)] cursor-pointer ${
              tab === 'matrix' ? 'bg-[var(--t-accent)] text-[var(--t-accent-text)]' : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
            }`}
          >
            <Grid3X3 className="w-3 h-3" /> Batch Matrix
          </button>
          <button
            type="button"
            onClick={() => setTab('golden')}
            className={`px-3 py-1 text-[10.5px] font-bold uppercase border-l border-[var(--t-border)] cursor-pointer ${
              tab === 'golden' ? 'bg-[var(--t-accent)] text-[var(--t-accent-text)]' : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
            }`}
          >
            Golden Tests ({goldenPassed}/{goldenResults.length})
          </button>
        </div>
      </div>

      {activeJob && (
        <div className="term-card px-3 py-2 border-[var(--t-accent)] flex items-center justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="text-[11px] font-num font-bold text-[var(--t-accent)]">
              RUNNING · {activeJob.label} ({activeJob.processed.toLocaleString()} / {activeJob.total.toLocaleString()} bars)
            </div>
            <div className="w-full h-1.5 bg-[var(--t-bg)] border border-[var(--t-rule)] mt-1">
              <div
                className="h-full bg-[var(--t-accent)]"
                style={{ width: `${activeJob.total ? Math.min(100, (activeJob.processed / activeJob.total) * 100) : 0}%` }}
              />
            </div>
          </div>
          <button type="button" onClick={cancelActiveJob} className="term-btn-danger flex items-center gap-1">
            <Square className="w-3 h-3" /> Cancel
          </button>
        </div>
      )}

      {tab === 'runner' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          <BacktestConfigPanel
            strategies={meta.strategies}
            datasets={meta.datasets}
            instruments={meta.instruments}
            strategy={strategy}
            version={version}
            dataset={dataset}
            instrument={instrument}
            strategyId={strategyId}
            datasetId={datasetId}
            label={label}
            initialCapital={initialCapital}
            positionSize={positionSize}
            executionTiming={executionTiming}
            ambiguousBarRule={ambiguousBarRule}
            commissionPerSide={commissionPerSide}
            exchangeFeePerSide={exchangeFeePerSide}
            slippageTicks={slippageTicks}
            maxDailyLoss={maxDailyLoss}
            maxTradesPerDay={maxTradesPerDay}
            sessionFilter={sessionFilter}
            riskFreeRatePct={riskFreeRatePct}
            randomSeed={randomSeed}
            startDateUtc={startDateUtc}
            endDateUtc={endDateUtc}
            paramValues={paramValues}
            macroRules={macroRules}
            spreadSource={spreadSource}
            spreadFloor={spreadFloor}
            fixedSpread={fixedSpread}
            spreadMultiplier={spreadMultiplier}
            running={Boolean(activeJob)}
            setStrategyId={setStrategyId}
            setDatasetId={setDatasetId}
            setInstrumentId={setInstrumentId}
            setLabel={setLabel}
            setInitialCapital={setInitialCapital}
            setPositionSize={setPositionSize}
            setExecutionTiming={setExecutionTiming}
            setAmbiguousBarRule={setAmbiguousBarRule}
            setCommissionPerSide={setCommissionPerSide}
            setExchangeFeePerSide={setExchangeFeePerSide}
            setSlippageTicks={setSlippageTicks}
            setMaxDailyLoss={setMaxDailyLoss}
            setMaxTradesPerDay={setMaxTradesPerDay}
            setSessionFilter={setSessionFilter}
            setRiskFreeRatePct={setRiskFreeRatePct}
            setRandomSeed={setRandomSeed}
            setStartDateUtc={setStartDateUtc}
            setEndDateUtc={setEndDateUtc}
            setParamValues={setParamValues}
            setMacroRules={setMacroRules}
            setSpreadSource={setSpreadSource}
            setSpreadFloor={setSpreadFloor}
            setFixedSpread={setFixedSpread}
            setSpreadMultiplier={setSpreadMultiplier}
            onLaunch={handleLaunch}
          />
          <BacktestRunsTable
            runs={meta.runs}
            onOpenRun={(id) => {
              setSelectedRunId(id);
              setNavScreen('analytics');
            }}
            onOpenSummary={(id) => {
              setSelectedRunId(id);
              setNavScreen('summary');
            }}
            onDeleteRun={deleteRun}
          />
        </div>
      )}

      {tab === 'golden' && (
        <BacktestGoldenPanel goldenResults={goldenResults} onRerun={runGoldenVerification} />
      )}

      {tab === 'matrix' && (
        <BacktestMatrixPanel
          strategies={meta.strategies}
          datasets={meta.datasets}
          instruments={meta.instruments}
          strategy={strategy}
          strategyId={strategyId}
          setStrategyId={setStrategyId}
          matrixInstrumentOverride={matrixInstrumentOverride}
          setMatrixInstrumentOverride={setMatrixInstrumentOverride}
          matrixDatasetIds={matrixDatasetIds}
          setMatrixDatasetIds={setMatrixDatasetIds}
          matrixRunning={matrixRunning}
          matrixRows={matrixRows}
          positionSize={positionSize}
          isCfd={instrument?.assetClass === 'cfd'}
          spreadSource={spreadSource}
          spreadMultiplier={spreadMultiplier}
          slippageTicks={slippageTicks}
          sessionFilter={sessionFilter}
          onRunMatrix={handleRunMatrix}
        />
      )}
    </div>
  );
};
