import React, { useEffect, useState, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { SmallSampleBanner } from '../components/terminal';
import { runOptimizationExperiment } from '../core/optimizationEngine';
import {
  filterBarsExcludingHoldout,
  getHoldoutContaminationWarning,
  getOrCreateHoldoutLock,
} from '../core/analytics/holdoutLock';
import { Experiment, SpreadSource } from '../types/quant';
import { OptimizationConfigPanel } from './optimization/OptimizationConfigPanel';
import {
  OptimizationHeatmapAndVariants,
  OptimizationSummaryPanel,
} from './optimization/OptimizationHeatmapAndVariants';
import { OptimizationWalkForwardAndMc } from './optimization/OptimizationWalkForwardAndMc';

export interface OptimizationViewProps {
  envMode?: 'futures' | 'cfd';
}

const STOPPED = 'Study stopped by Kill Switch';

export const OptimizationView: React.FC<OptimizationViewProps> = ({ envMode = 'futures' }) => {
  const { meta, getBars, addExperiment, pushToast, killSwitchActive } = useWorkspace();
  const stopStudyRef = useRef<(() => void) | null>(null);

  const isCfdDataset = (ds: typeof meta.datasets[number]) => {
    if (
      ds.provider === 'dukascopy-node' ||
      ds.provider === 'mt5-bridge' ||
      ds.provider === 'csv-mt5' ||
      ds.priceBasis === 'bid'
    ) {
      return true;
    }
    const inst = meta.instruments.find((i) => i.id === ds.instrumentId);
    if (inst?.assetClass === 'cfd') return true;
    const sym = ds.symbol.toUpperCase();
    return /^(XAU|XAG|EUR|GBP|USD|JPY|AUD|NZD|CAD|CHF)/.test(sym) && !sym.includes('=F');
  };

  const availableDatasets = envMode === 'cfd' ? meta.datasets.filter(isCfdDataset) : meta.datasets;
  const availableInstruments =
    envMode === 'cfd' ? meta.instruments.filter((i) => i.assetClass === 'cfd') : meta.instruments;
  const orderedStrategies =
    envMode === 'cfd'
      ? [...meta.strategies].sort((a, b) => {
          const ac = a.id.startsWith('strat-cfd-') ? 0 : 1;
          const bc = b.id.startsWith('strat-cfd-') ? 0 : 1;
          return ac - bc;
        })
      : meta.strategies;

  const [strategyId, setStrategyId] = useState(orderedStrategies[0]?.id || '');
  const [datasetId, setDatasetId] = useState(availableDatasets[0]?.id || '');
  const [instrumentId, setInstrumentId] = useState<string>(availableInstruments[0]?.id || '');
  const [positionSize, setPositionSize] = useState<number>(envMode === 'cfd' ? 0.1 : 2);
  const [spreadSource, setSpreadSource] = useState<SpreadSource>('bar');
  const [spreadFloor, setSpreadFloor] = useState<string>('');
  const [fixedSpread, setFixedSpread] = useState<string>('');
  const [spreadMultiplier, setSpreadMultiplier] = useState<number>(1.0);
  const [mode, setMode] = useState<'grid' | 'random' | 'walk_forward'>('grid');
  const [objective, setObjective] = useState<'composite' | 'sharpe' | 'net_pnl' | 'calmar'>('composite');
  const [trainPct, setTrainPct] = useState(60);
  const [valPct, setValPct] = useState(20);
  const [seed, setSeed] = useState(663);
  const [running, setRunning] = useState(false);

  const visibleExperiments =
    envMode === 'cfd'
      ? meta.experiments.filter((e) => {
          if (availableDatasets.some((d) => d.id === e.datasetId)) return true;
          const ds = meta.datasets.find((d) => d.id === e.datasetId);
          if (ds && isCfdDataset(ds)) return true;
          return /XAU|XAG|EURUSD|GBPUSD|USDJPY/i.test(e.name || '');
        })
      : meta.experiments;
  const [selectedExpId, setSelectedExpId] = useState(visibleExperiments[0]?.id || '');

  const [param1Key, setParam1Key] = useState('');
  const [p1Min, setP1Min] = useState(2);
  const [p1Max, setP1Max] = useState(5);
  const [p1Step, setP1Step] = useState(1);

  const [param2Key, setParam2Key] = useState('');
  const [p2Min, setP2Min] = useState(1.0);
  const [p2Max, setP2Max] = useState(2.5);
  const [p2Step, setP2Step] = useState(0.5);

  const strategy = orderedStrategies.find((s) => s.id === strategyId) || orderedStrategies[0];
  const version = strategy?.versions.find((v) => v.id === strategy.activeVersionId) || strategy?.versions[0];
  const dataset = availableDatasets.find((d) => d.id === datasetId) || availableDatasets[0];
  const instrument =
    availableInstruments.find((i) => i.id === instrumentId) ||
    availableInstruments.find((i) => i.id === dataset?.instrumentId) ||
    availableInstruments.find((i) => dataset && i.symbol.toUpperCase() === dataset.symbol.toUpperCase()) ||
    availableInstruments[0];
  const isCfd = instrument?.assetClass === 'cfd';
  const missingDukascopyFloor =
    isCfd &&
    dataset?.provider === 'dukascopy-node' &&
    spreadSource !== 'fixed' &&
    !(spreadSource === 'floor' && spreadFloor.trim() !== '');

  useEffect(() => {
    if (!dataset) return;
    const match =
      availableInstruments.find((i) => i.symbol.toUpperCase() === dataset.symbol.toUpperCase()) ||
      availableInstruments.find((i) => i.id === dataset.instrumentId);
    if (match) setInstrumentId(match.id);
  }, [dataset?.id]);

  useEffect(() => {
    if (!instrument) return;
    if (instrument.assetClass === 'cfd') {
      const minLot = instrument.volumeMin && instrument.volumeMin > 0 ? instrument.volumeMin : 0.01;
      setPositionSize((cur) => (cur >= minLot && cur <= (instrument.volumeMax ?? 100) ? cur : minLot));
    } else if (positionSize < 1) {
      setPositionSize(2);
    }
  }, [instrument?.id]);

  useEffect(() => {
    if (!version) return;
    const numeric = version.parametersSchema.filter((p) => p.type === 'integer' || p.type === 'number');
    if (numeric[0]) {
      setParam1Key(numeric[0].key);
      setP1Min(numeric[0].min ?? Number(numeric[0].defaultValue));
      setP1Max(Math.min(numeric[0].max ?? 10, (numeric[0].min ?? 1) + (numeric[0].step ?? 1) * 3));
      setP1Step(numeric[0].step ?? 1);
    }
    if (numeric[1]) {
      setParam2Key(numeric[1].key);
      setP2Min(numeric[1].min ?? Number(numeric[1].defaultValue));
      setP2Max(Math.min(numeric[1].max ?? 10, (numeric[1].min ?? 1) + (numeric[1].step ?? 1) * 3));
      setP2Step(numeric[1].step ?? 1);
    }
  }, [version?.id]);

  const activeExp: Experiment | undefined =
    visibleExperiments.find((e) => e.id === selectedExpId) || visibleExperiments[0];

  useEffect(() => {
    if (killSwitchActive) stopStudyRef.current?.();
  }, [killSwitchActive]);

  const handleRun = async () => {
    if (killSwitchActive) {
      pushToast('Kill Switch is active — release it before running an optimization study.', 'error');
      return;
    }
    if (!strategy || !version || !dataset || !instrument) {
      pushToast(
        envMode === 'cfd'
          ? 'Pull a CFD dataset and create a CFD Broker Spec first.'
          : 'Select a valid strategy, dataset, and instrument.',
        'error'
      );
      return;
    }
    setRunning(true);
    try {
      const rawBars = await getBars(dataset.id);
      const holdoutLock = getOrCreateHoldoutLock(dataset.id);
      const unsealedViewBars = filterBarsExcludingHoldout(rawBars, holdoutLock);
      if (holdoutLock.sealed && rawBars.length > unsealedViewBars.length) {
        pushToast(
          `Holdout Lock active: excluded final ${holdoutLock.holdoutPct}% (${rawBars.length - unsealedViewBars.length} bars) from optimization.`,
          'info'
        );
      }
      const ranges = [];
      if (param1Key) ranges.push({ key: param1Key, min: p1Min, max: p1Max, step: p1Step });
      if (param2Key && param2Key !== param1Key) ranges.push({ key: param2Key, min: p2Min, max: p2Max, step: p2Step });
      const optPayload = {
        name: `${strategy.name} · ${instrument.symbol} (${mode.toUpperCase()})`,
        hypothesis: `Parameter sensitivity across ${ranges.map((r) => r.key).join(' × ')} with strict chronological ${trainPct}/${valPct}/${100 - trainPct - valPct} split.`,
        strategy,
        version,
        dataset,
        instrument,
        bars: rawBars,
        holdoutLock,
        baseConfig: {
          strategyId: strategy.id,
          strategyVersionId: version.id,
          datasetId: dataset.id,
          instrumentId: instrument.id,
          startDateUtc: '',
          endDateUtc: '',
          params: { ...version.defaultParams },
          initialCapital: meta.settings.defaultInitialCapital,
          positionSize,
          executionTiming: meta.settings.defaultExecutionTiming,
          ambiguousBarRule: meta.settings.defaultAmbiguousRule,
          commissionPerSide: isCfd ? 0 : instrument.defaultCommissionPerSide,
          exchangeFeePerSide: isCfd ? 0 : instrument.defaultExchangeFeePerSide,
          slippageTicks: isCfd ? 0 : meta.settings.defaultSlippageTicks,
          maxDailyLoss: 0,
          maxTradesPerDay: 0,
          sessionFilter: 'ALL' as const,
          riskFreeRatePct: meta.settings.defaultRiskFreeRatePct,
          randomSeed: seed,
          ...(isCfd
            ? {
                spreadSource,
                spreadMultiplier,
                ...(spreadSource === 'floor' && spreadFloor.trim() !== '' ? { spreadFloor: Number(spreadFloor) } : {}),
                ...(spreadSource === 'fixed' && fixedSpread.trim() !== '' ? { fixedSpread: Number(fixedSpread) } : {}),
              }
            : {}),
        },
        mode,
        objective,
        trainPct,
        valPct,
        paramRanges: ranges,
        wfWindows: 3,
        seed,
      };

      let exp: Experiment;
      try {
        exp = await new Promise<Experiment>((resolve, reject) => {
          const jobId = `OPT-${Date.now()}`;
          const worker = new Worker(new URL('../workers/quantWorker.ts', import.meta.url), {
            type: 'module',
          });
          stopStudyRef.current = () => {
            worker.terminate();
            reject(new Error(STOPPED));
          };
          worker.onmessage = (ev: MessageEvent) => {
            const msg = ev.data;
            if (!msg || msg.jobId !== jobId) return;
            if (msg.type === 'optimization_result') {
              worker.terminate();
              resolve(msg.experiment);
            } else if (msg.type === 'error') {
              worker.terminate();
              reject(new Error(msg.error));
            }
          };
          worker.onerror = (err) => {
            worker.terminate();
            reject(err);
          };
          worker.postMessage({ type: 'run_optimization', jobId, options: optPayload });
        });
      } catch (e) {
        if (e instanceof Error && e.message === STOPPED) return;
        await new Promise((res) => setTimeout(res, 15));
        exp = runOptimizationExperiment(optPayload);
      }

      addExperiment(exp);
      setSelectedExpId(exp.id);
    } catch (err) {
      pushToast(`Optimization failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setRunning(false);
    }
  };

  const testPct = Math.max(0, 100 - trainPct - valPct);
  const numericParams = version?.parametersSchema.filter((p) => p.type === 'integer' || p.type === 'number') || [];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--t-panel)] border border-[var(--t-border)] px-2.5 py-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-num text-[11px] font-bold text-[var(--t-accent)]">[OPT]</span>
            <h1 className="text-[12.5px] font-bold uppercase tracking-[0.04em] text-[var(--t-text)]">
              {envMode === 'cfd'
                ? 'CFD Optimization, Walk-Forward & Monte Carlo'
                : 'Optimization, Walk-Forward & Monte Carlo'}
            </h1>
          </div>
          <p className="text-[10.5px] text-[var(--t-muted)]">
            {envMode === 'cfd'
              ? 'Spread-aware chronological IS/VAL/OOS sweeps, rolling walk-forward folds, and seeded bootstrap resampling.'
              : 'Chronological Train/Val/OOS splits (no random shuffling), 2D stability heatmaps, rolling walk-forward, and seeded bootstrap resampling.'}
          </p>
        </div>
        {visibleExperiments.length > 0 && (
          <select
            value={activeExp?.id || ''}
            onChange={(e) => setSelectedExpId(e.target.value)}
            className="term-input max-w-[300px]"
          >
            {visibleExperiments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.id} — {e.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {dataset && (() => {
        const lock = getOrCreateHoldoutLock(dataset.id);
        const warn = getHoldoutContaminationWarning(lock);
        if (warn) {
          return (
            <div className="bg-[var(--t-panel-alt)] border border-[var(--t-loss)] px-2.5 py-1.5 text-[10.5px] font-num text-[var(--t-loss)] flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{warn}</span>
            </div>
          );
        }
        if (lock.sealed) {
          return (
            <div className="bg-[var(--t-panel-alt)] border border-[var(--t-accent)] px-2.5 py-1.5 text-[10.5px] font-num text-[var(--t-accent)]">
              [HOLDOUT SEALED] Final {lock.holdoutPct}% of {dataset.name} is hidden from optimization. Manage or unseal in Analytics → CONFIDENCE.
            </div>
          );
        }
        return null;
      })()}

      <OptimizationConfigPanel
        envMode={envMode}
        orderedStrategies={orderedStrategies}
        strategyId={strategyId}
        setStrategyId={setStrategyId}
        availableDatasets={availableDatasets}
        dataset={dataset}
        setDatasetId={setDatasetId}
        availableInstruments={availableInstruments}
        instrument={instrument}
        setInstrumentId={setInstrumentId}
        isCfd={isCfd}
        positionSize={positionSize}
        setPositionSize={setPositionSize}
        mode={mode}
        setMode={setMode}
        objective={objective}
        setObjective={setObjective}
        trainPct={trainPct}
        setTrainPct={setTrainPct}
        valPct={valPct}
        setValPct={setValPct}
        testPct={testPct}
        seed={seed}
        setSeed={setSeed}
        spreadSource={spreadSource}
        setSpreadSource={setSpreadSource}
        spreadFloor={spreadFloor}
        setSpreadFloor={setSpreadFloor}
        fixedSpread={fixedSpread}
        setFixedSpread={setFixedSpread}
        spreadMultiplier={spreadMultiplier}
        setSpreadMultiplier={setSpreadMultiplier}
        missingDukascopyFloor={missingDukascopyFloor}
        numericParams={numericParams}
        param1Key={param1Key}
        setParam1Key={setParam1Key}
        p1Min={p1Min}
        setP1Min={setP1Min}
        p1Max={p1Max}
        setP1Max={setP1Max}
        p1Step={p1Step}
        setP1Step={setP1Step}
        param2Key={param2Key}
        setParam2Key={setParam2Key}
        p2Min={p2Min}
        setP2Min={setP2Min}
        p2Max={p2Max}
        setP2Max={setP2Max}
        p2Step={p2Step}
        setP2Step={setP2Step}
        running={running}
        onRun={() => void handleRun()}
      />

      {!activeExp ? (
        <SmallSampleBanner
          count={0}
          insufficient
          reason="No optimization experiments recorded yet. Configure parameter ranges above and click Run Study."
        />
      ) : (
        <div className="space-y-2">
          <div className="px-2.5 py-2 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] flex items-center gap-2 text-[10.5px] text-[var(--t-text)]">
            <AlertTriangle className="w-3.5 h-3.5 text-[var(--t-warn)] shrink-0" />
            <span>
              <strong className="text-[var(--t-warn)]">Multiple-Testing Notice (Blueprint §4.6):</strong> All{' '}
              <span className="font-num font-bold text-[var(--t-accent)]">{activeExp.totalVariantsAttempted}</span>{' '}
              attempted variants are preserved below. Judge evidence by neighbouring-parameter stability and OOS generalization rather than peak IS profit.
            </span>
          </div>

          <OptimizationSummaryPanel exp={activeExp} />

          <OptimizationHeatmapAndVariants exp={activeExp} />
          <OptimizationWalkForwardAndMc exp={activeExp} />
        </div>
      )}
    </div>
  );
};
