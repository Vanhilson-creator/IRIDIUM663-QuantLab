import React, { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { runBacktest } from '../core/backtestEngine';
import { getOrCreateHoldoutLock } from '../core/analytics/holdoutLock';
import {
  AmbiguousBarRule,
  BacktestConfig,
  Bar,
  ExecutionTiming,
  SessionFilter,
  SpreadSource,
} from '../types/quant';
import { formatCurrency } from '../core/math';
import { isCfdDataset, StressRow } from './cfd/cfdShared';
import { CfdDeskTab } from './cfd/CfdDeskTab';
import { CfdDataTab } from './cfd/CfdDataTab';
import { CfdSpecsTab } from './cfd/CfdSpecsTab';
import { CfdBtstTab } from './cfd/CfdBtstTab';
import { useCfdSpecEditor } from './cfd/useCfdSpecEditor';

export type CfdTab = 'desk' | 'data' | 'specs' | 'btst';

interface CfdWorkspaceViewProps {
  activeTab: CfdTab;
  onChangeTab: (tab: CfdTab) => void;
  onOpenAnalytics: (runId: string) => void;
  onOpenSummary?: (runId: string) => void;
}

export const CfdWorkspaceView: React.FC<CfdWorkspaceViewProps> = ({
  activeTab,
  onChangeTab,
  onOpenAnalytics,
  onOpenSummary,
}) => {
  const {
    meta,
    activeDatasetId,
    setActiveDatasetId,
    getBars,
    deleteDataset,
    updateInstrument,
    executeBacktest,
    deleteRun,
    activeJob,
    goldenResults,
    pushToast,
  } = useWorkspace();

  const cfdInstruments = useMemo(
    () => meta.instruments.filter((i) => i.assetClass === 'cfd'),
    [meta.instruments]
  );
  const cfdDatasets = useMemo(
    () => meta.datasets.filter((d) => isCfdDataset(d, meta.instruments)),
    [meta.datasets, meta.instruments]
  );
  const cfdRuns = useMemo(() => {
    const cfdInstIds = new Set(cfdInstruments.map((i) => i.id));
    const cfdDsIds = new Set(cfdDatasets.map((d) => d.id));
    return meta.runs.filter(
      (r) =>
        cfdInstIds.has(r.config.instrumentId) ||
        cfdDsIds.has(r.datasetId) ||
        r.spreadSource !== undefined
    );
  }, [meta.runs, cfdInstruments, cfdDatasets]);

  const cfdGolden = useMemo(
    () =>
      goldenResults.filter(
        (g) => g.id.startsWith('GT-CFD-') || g.id.startsWith('GT-DATA-') || g.id.startsWith('GT-DKS-')
      ),
    [goldenResults]
  );
  const cfdGoldenPassed = cfdGolden.filter((g) => g.passed).length;

  const [dataProvider, setDataProvider] = useState<'dukascopy' | 'mt5'>('dukascopy');
  const [inspectDsId, setInspectDsId] = useState<string>('');
  const [inspectBars, setInspectBars] = useState<Bar[]>([]);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectFlaggedOnly, setInspectFlaggedOnly] = useState(false);
  const [inspectPage, setInspectPage] = useState(0);

  const inspectedDataset =
    cfdDatasets.find((d) => d.id === inspectDsId) ||
    cfdDatasets.find((d) => d.id === activeDatasetId) ||
    cfdDatasets[0] ||
    null;

  useEffect(() => {
    if (activeTab !== 'data' || !inspectedDataset) return;
    let mounted = true;
    setInspectLoading(true);
    getBars(inspectedDataset.id).then((b) => {
      if (mounted) {
        setInspectBars(b);
        setInspectLoading(false);
        setInspectPage(0);
      }
    });
    return () => {
      mounted = false;
    };
  }, [activeTab, inspectedDataset?.id, getBars]);

  const specEditor = useCfdSpecEditor(updateInstrument, pushToast);

  const [strategyId, setStrategyId] = useState(
    () =>
      meta.strategies.find((s) => s.id !== 'strat-orb' && s.id !== 'strat-orb-b2')?.id ||
      meta.strategies[0]?.id ||
      ''
  );
  const [datasetId, setDatasetId] = useState(cfdDatasets[0]?.id || '');
  const [specId, setSpecId] = useState(cfdInstruments[0]?.id || '');
  const [lots, setLots] = useState<number>(0.1);
  const [initialCapital, setInitialCapital] = useState<number>(100_000);
  const [executionTiming, setExecutionTiming] = useState<ExecutionTiming>('next_bar_open');
  const [ambiguousBarRule, setAmbiguousBarRule] = useState<AmbiguousBarRule>('stop_first');
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>('ALL');
  const [spreadSource, setSpreadSource] = useState<SpreadSource>('bar');
  const [spreadFloor, setSpreadFloor] = useState<string>('');
  const [fixedSpread, setFixedSpread] = useState<string>('');
  const [spreadMultiplier, setSpreadMultiplier] = useState<number>(1.0);
  const [runLabel, setRunLabel] = useState('');
  const [paramValues, setParamValues] = useState<Record<string, number | boolean | string>>({});
  const [stressRows, setStressRows] = useState<StressRow[]>([]);
  const [stressBusy, setStressBusy] = useState(false);

  const selectedStrategy = meta.strategies.find((s) => s.id === strategyId) || meta.strategies[0];
  const selectedVersion =
    selectedStrategy?.versions.find((v) => v.id === selectedStrategy.activeVersionId) ||
    selectedStrategy?.versions[0];
  const selectedDataset = cfdDatasets.find((d) => d.id === datasetId) || cfdDatasets[0] || null;
  const selectedSpec = cfdInstruments.find((i) => i.id === specId) || cfdInstruments[0] || null;

  useEffect(() => {
    if (selectedVersion) setParamValues({ ...selectedVersion.defaultParams });
  }, [selectedVersion?.id]);

  useEffect(() => {
    if (!datasetId && cfdDatasets[0]) setDatasetId(cfdDatasets[0].id);
  }, [datasetId, cfdDatasets]);

  useEffect(() => {
    if (!specId && cfdInstruments[0]) setSpecId(cfdInstruments[0].id);
  }, [specId, cfdInstruments]);

  const missingDukascopyFloor =
    selectedDataset?.provider === 'dukascopy-node' &&
    spreadSource !== 'fixed' &&
    !(spreadSource === 'floor' && spreadFloor.trim() !== '');

  const buildCfg = (multOverride?: number): BacktestConfig | null => {
    if (!selectedStrategy || !selectedVersion || !selectedDataset || !selectedSpec) return null;
    return {
      strategyId: selectedStrategy.id,
      strategyVersionId: selectedVersion.id,
      datasetId: selectedDataset.id,
      instrumentId: selectedSpec.id,
      startDateUtc: '',
      endDateUtc: '',
      params: { ...paramValues },
      initialCapital,
      positionSize: lots,
      executionTiming,
      ambiguousBarRule,
      commissionPerSide: 0,
      exchangeFeePerSide: 0,
      slippageTicks: 0,
      maxDailyLoss: 0,
      maxTradesPerDay: 0,
      sessionFilter,
      riskFreeRatePct: 0,
      randomSeed: 663,
      spreadSource,
      spreadMultiplier: multOverride ?? spreadMultiplier,
      ...(spreadSource === 'floor' && spreadFloor.trim() !== ''
        ? { spreadFloor: Number(spreadFloor) }
        : {}),
      ...(spreadSource === 'fixed' && fixedSpread.trim() !== ''
        ? { fixedSpread: Number(fixedSpread) }
        : {}),
    };
  };

  const handleRunCfd = async () => {
    const cfg = buildCfg();
    if (!cfg || !selectedSpec || !selectedDataset) {
      pushToast('Pull a CFD dataset and create/select a CFD Broker Spec first.', 'warning');
      return;
    }
    const label =
      runLabel.trim() ||
      `CFD · ${selectedSpec.symbol} ${selectedDataset.timeframe} · ${selectedStrategy?.name}`;
    const res = await executeBacktest(cfg, label);
    if (res && res.status === 'completed') {
      pushToast(`CFD run ${res.id} completed: Net ${formatCurrency(res.metrics.netPnl, true)}`, 'success');
    } else if (res && res.status === 'failed') {
      pushToast(res.errorMessage || 'CFD backtest failed.', 'error');
    }
  };

  const handleQuickStressCompare = async () => {
    if (!selectedStrategy || !selectedVersion || !selectedDataset || !selectedSpec) {
      pushToast('Select a strategy, CFD dataset, and broker spec first.', 'warning');
      return;
    }
    setStressBusy(true);
    setStressRows([]);
    try {
      const bars = await getBars(selectedDataset.id);
      if (bars.length < 10) {
        pushToast('Selected dataset has too few bars.', 'error');
        return;
      }
      const mults = [1.0, 1.5, 2.0];
      const outRows: StressRow[] = [];
      for (const mult of mults) {
        const cfg = buildCfg(mult)!;
        const res = runBacktest({
          runId: `STRESS-${mult}`,
          label: `${selectedSpec.symbol} ${mult}x spread`,
          strategy: selectedStrategy,
          version: selectedVersion,
          dataset: selectedDataset,
          instrument: selectedSpec,
          bars,
          config: cfg,
          holdoutLock: getOrCreateHoldoutLock(selectedDataset.id),
        });
        const m = res.summary.metrics;
        outRows.push({
          multiplier: mult,
          status: res.summary.status,
          trades: m.tradeCount,
          netPnl: m.netPnl,
          profitFactor: m.profitFactorLabel,
          maxDrawdownPct: m.maxDrawdownPct,
          winRatePct: m.winRatePct,
          totalCommission: res.artifacts.trades.reduce((a, t) => a + t.commission, 0),
          totalSwap: res.artifacts.trades.reduce((a, t) => a + (t.swap ?? 0), 0),
          errorMessage: res.summary.errorMessage,
        });
      }
      setStressRows(outRows);
      pushToast(`Spread stress compare done (1.0× / 1.5× / 2.0×) on ${selectedSpec.symbol}.`, 'success');
    } catch (err) {
      pushToast(`Stress compare error: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setStressBusy(false);
    }
  };

  if (activeTab === 'desk') {
    return (
      <CfdDeskTab
        cfdDatasets={cfdDatasets}
        cfdInstruments={cfdInstruments}
        cfdRuns={cfdRuns}
        cfdGoldenPassed={cfdGoldenPassed}
        cfdGoldenTotal={cfdGolden.length}
        onChangeTab={onChangeTab}
        onInspectDataset={(id) => {
          setInspectDsId(id);
          setActiveDatasetId(id);
        }}
        onOpenAnalytics={onOpenAnalytics}
      />
    );
  }

  if (activeTab === 'data') {
    return (
      <CfdDataTab
        dataProvider={dataProvider}
        setDataProvider={setDataProvider}
        cfdDatasets={cfdDatasets}
        inspectedDataset={inspectedDataset}
        inspectBars={inspectBars}
        inspectLoading={inspectLoading}
        inspectFlaggedOnly={inspectFlaggedOnly}
        setInspectFlaggedOnly={setInspectFlaggedOnly}
        inspectPage={inspectPage}
        setInspectPage={setInspectPage}
        onSelectInspect={(id) => {
          setInspectDsId(id);
          setActiveDatasetId(id);
        }}
        onTestDataset={(id) => {
          setDatasetId(id);
          onChangeTab('btst');
        }}
        getBars={getBars}
        deleteDataset={deleteDataset}
        pushToast={pushToast}
      />
    );
  }

  if (activeTab === 'specs') {
    return (
      <CfdSpecsTab
        cfdInstruments={cfdInstruments}
        editingInst={specEditor.editingInst}
        setEditingInst={specEditor.setEditingInst}
        specNotice={specEditor.specNotice}
        setSpecNotice={specEditor.setSpecNotice}
        mt5Busy={specEditor.mt5Busy}
        onStartTemplate={specEditor.startTemplate}
        onStartCustom={specEditor.startCustomCfd}
        onFillMt5={() => void specEditor.handleFillMt5()}
        onSaveSpec={specEditor.handleSaveSpec}
      />
    );
  }

  return (
    <CfdBtstTab
      strategies={meta.strategies}
      strategyId={strategyId}
      setStrategyId={setStrategyId}
      selectedVersion={selectedVersion}
      cfdDatasets={cfdDatasets}
      selectedDataset={selectedDataset}
      setDatasetId={setDatasetId}
      cfdInstruments={cfdInstruments}
      selectedSpec={selectedSpec}
      setSpecId={setSpecId}
      lots={lots}
      setLots={setLots}
      initialCapital={initialCapital}
      setInitialCapital={setInitialCapital}
      executionTiming={executionTiming}
      setExecutionTiming={setExecutionTiming}
      sessionFilter={sessionFilter}
      setSessionFilter={setSessionFilter}
      ambiguousBarRule={ambiguousBarRule}
      setAmbiguousBarRule={setAmbiguousBarRule}
      runLabel={runLabel}
      setRunLabel={setRunLabel}
      spreadSource={spreadSource}
      setSpreadSource={setSpreadSource}
      spreadFloor={spreadFloor}
      setSpreadFloor={setSpreadFloor}
      fixedSpread={fixedSpread}
      setFixedSpread={setFixedSpread}
      spreadMultiplier={spreadMultiplier}
      setSpreadMultiplier={setSpreadMultiplier}
      missingDukascopyFloor={missingDukascopyFloor}
      paramValues={paramValues}
      setParamValues={setParamValues}
      activeJob={Boolean(activeJob)}
      stressBusy={stressBusy}
      stressRows={stressRows}
      cfdRuns={cfdRuns}
      onChangeTab={(t) => onChangeTab(t)}
      onRunCfd={() => void handleRunCfd()}
      onQuickStress={() => void handleQuickStressCompare()}
      onOpenAnalytics={onOpenAnalytics}
      onOpenSummary={onOpenSummary}
      onDeleteRun={deleteRun}
    />
  );
};
