import React, { useEffect, useState } from 'react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { ChartSignalMarker } from '../../components/CandlestickChart';
import { exportStrategyToPythonSpec, validateStrategyOnSample } from '../../core/strategies';
import { runBacktest } from '../../core/backtestEngine';
import { filterBarsExcludingHoldout, getOrCreateHoldoutLock } from '../../core/analytics/holdoutLock';
import { evaluateStrategyGates } from '../../core/propSimEngine';
import { Bar, Strategy, StrategyParamDef } from '../../types/quant';
import { formatCurrency } from '../../core/math';
import { QuickBacktestResult } from './StrategyEditorTab';

export type StratTab = 'spec' | 'editor' | 'composer' | 'signals' | 'diff' | 'python' | 'gates';

export const isCfdStrategy = (s: Strategy): boolean =>
  s.id.startsWith('strat-cfd-') ||
  /\bCFD\b/i.test(s.name) ||
  /\b(XAUUSD|EURUSD|GBPUSD|USDJPY|US30|NAS100)\b/i.test(`${s.name} ${s.description}`);

export function useStrategyActions(envMode: 'futures' | 'cfd') {
  const ws = useWorkspace();
  const { meta, activeDatasetId, getBars, saveStrategyVersion, createStrategy, pushToast } = ws;

  const [stratFilter, setStratFilter] = useState<'ALL' | 'CFD' | 'FUT'>(envMode === 'cfd' ? 'CFD' : 'ALL');
  const [selectedStratId, setSelectedStratId] = useState(() =>
    envMode === 'cfd'
      ? meta.strategies.find(isCfdStrategy)?.id || meta.strategies[0]?.id || ''
      : meta.strategies[0]?.id || ''
  );
  const [tab, setTab] = useState<StratTab>('editor');
  const [codeDraft, setCodeDraft] = useState('');
  const [warmupDraft, setWarmupDraft] = useState(20);
  const [paramsDraft, setParamsDraft] = useState<StrategyParamDef[]>([]);
  const [changelog, setChangelog] = useState('');
  const [validationResult, setValidationResult] = useState<ReturnType<typeof validateStrategyOnSample> | null>(null);
  const [previewBars, setPreviewBars] = useState<Bar[]>([]);
  const [previewSignals, setPreviewSignals] = useState<ChartSignalMarker[]>([]);
  const [previewDecisions, setPreviewDecisions] = useState<Array<{ timestampUtc: string; action: string; reason: string }>>([]);
  const [quickResult, setQuickResult] = useState<QuickBacktestResult | null>(null);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCat, setNewCat] = useState<Strategy['category']>('breakout');
  const [diffBaseIdx, setDiffBaseIdx] = useState(1);
  const [diffHeadIdx, setDiffHeadIdx] = useState(0);
  const [orbLoadKey, setOrbLoadKey] = useState(0);
  const [bpLoadKey, setBpLoadKey] = useState(0);
  const [bpToLoad, setBpToLoad] = useState<Record<string, any> | null>(null);
  const [pendingBlueprint, setPendingBlueprint] = useState<Record<string, any> | undefined>(undefined);

  const filteredStrategies = meta.strategies.filter((s) =>
    stratFilter === 'CFD' ? isCfdStrategy(s) : stratFilter === 'FUT' ? !isCfdStrategy(s) : true
  );
  const strategy =
    meta.strategies.find((s) => s.id === selectedStratId) || filteredStrategies[0] || meta.strategies[0];
  const activeVersion =
    strategy?.versions.find((v) => v.id === strategy.activeVersionId) || strategy?.versions[0];
  const previewDataset = meta.datasets.find((d) => d.id === activeDatasetId) || meta.datasets[0];

  const cfdGuardrailWarnings: string[] = [];
  if (strategy && (isCfdStrategy(strategy) || envMode === 'cfd')) {
    if (/\bquantity\s*:\s*\d+(?!\.\d)/.test(codeDraft)) {
      cfdGuardrailWarnings.push(
        'Hardcoded integer `quantity` detected: omit `quantity` so the CFD Backtest/Optimization lot size controls fractional sizing.'
      );
    }
    if (/\betHourMinute\b/.test(codeDraft)) {
      cfdGuardrailWarnings.push(
        '`etHourMinute` (US Eastern Time) detected: FX/Gold CFD feeds use UTC timestamps; verify your session windows are intended in UTC.'
      );
    }
  }

  useEffect(() => {
    if (activeVersion) {
      setCodeDraft(activeVersion.code);
      setWarmupDraft(activeVersion.warmupBars);
      setParamsDraft(activeVersion.parametersSchema.map((p) => ({ ...p })));
      setValidationResult(null);
    }
  }, [activeVersion?.id]);

  const draftDefaultParams = paramsDraft.reduce<Record<string, number | boolean | string>>((acc, p) => {
    if (p.key.trim()) acc[p.key.trim()] = p.defaultValue;
    return acc;
  }, {});

  useEffect(() => {
    if (tab !== 'signals' || !strategy || !activeVersion || !previewDataset) return;
    let mounted = true;
    getBars(previewDataset.id).then((bars) => {
      if (!mounted || bars.length === 0) return;
      const inst = meta.instruments.find((i) => i.id === previewDataset.instrumentId) || meta.instruments[0];
      const lock = getOrCreateHoldoutLock(previewDataset.id);
      const visibleBars = filterBarsExcludingHoldout(bars, lock);
      const slice = visibleBars.slice(-300);
      const res = runBacktest({
        strategy,
        version: { ...activeVersion, code: codeDraft, warmupBars: warmupDraft, parametersSchema: paramsDraft, defaultParams: draftDefaultParams },
        dataset: previewDataset,
        instrument: inst,
        bars: visibleBars,
        holdoutLock: { ...lock, sealed: false },
        config: {
          strategyId: strategy.id, strategyVersionId: activeVersion.id, datasetId: previewDataset.id, instrumentId: inst.id,
          startDateUtc: slice[0]?.timestampUtc ?? '', endDateUtc: slice[slice.length - 1]?.timestampUtc ?? '',
          params: { ...draftDefaultParams }, initialCapital: 50_000, positionSize: 1,
          executionTiming: 'next_bar_open', ambiguousBarRule: 'stop_first',
          commissionPerSide: inst.defaultCommissionPerSide, exchangeFeePerSide: inst.defaultExchangeFeePerSide,
          slippageTicks: 1, maxDailyLoss: 0, maxTradesPerDay: 0, sessionFilter: 'ALL', riskFreeRatePct: 4.25, randomSeed: 663,
        },
      });
      setPreviewBars(slice);
      setPreviewSignals(res.artifacts.signals.map((s) => ({ timeSec: s.timeSec, type: s.type, price: s.price, label: s.label })));
      setPreviewDecisions(res.artifacts.decisionLog.slice(0, 40));
    });
    return () => {
      mounted = false;
    };
  }, [tab, strategy, activeVersion, previewDataset, codeDraft, warmupDraft, getBars, meta.instruments]);

  const handleValidate = async () => {
    if (!activeVersion || !previewDataset) return;
    const bars = await getBars(previewDataset.id);
    const res = validateStrategyOnSample(codeDraft, draftDefaultParams, bars, warmupDraft);
    setValidationResult(res);
    pushToast(
      res.ok ? `Validation passed (${res.signalCount} signals, deterministic & zero look-ahead).` : `Validation failed: ${res.errors[0]}`,
      res.ok ? 'success' : 'error'
    );
  };

  const handleQuickBacktest = async () => {
    if (!strategy || !activeVersion || !previewDataset) return;
    const bars = await getBars(previewDataset.id);
    if (bars.length === 0) return;
    const inst = meta.instruments.find((i) => i.id === previewDataset.instrumentId) || meta.instruments[0];
    try {
      const lock = getOrCreateHoldoutLock(previewDataset.id);
      const res = runBacktest({
        strategy,
        version: { ...activeVersion, code: codeDraft, warmupBars: warmupDraft, parametersSchema: paramsDraft, defaultParams: draftDefaultParams },
        dataset: previewDataset,
        instrument: inst,
        bars,
        holdoutLock: lock,
        config: {
          strategyId: strategy.id, strategyVersionId: activeVersion.id, datasetId: previewDataset.id, instrumentId: inst.id,
          startDateUtc: '', endDateUtc: '', params: { ...draftDefaultParams }, initialCapital: 50_000, positionSize: 1,
          executionTiming: 'next_bar_open', ambiguousBarRule: 'stop_first',
          commissionPerSide: inst.defaultCommissionPerSide, exchangeFeePerSide: inst.defaultExchangeFeePerSide,
          slippageTicks: 1, maxDailyLoss: 0, maxTradesPerDay: 0, sessionFilter: 'RTH', riskFreeRatePct: 4.25, randomSeed: 663,
        },
      });
      const ec = res.artifacts.equityCurve;
      const stride = Math.max(1, Math.floor(ec.length / 48));
      setQuickResult({
        symbol: previewDataset.symbol,
        timeframe: previewDataset.timeframe,
        barsUsed: bars.length,
        netPnl: res.summary.metrics.netPnl,
        returnPct: res.summary.metrics.returnPct,
        sharpe: res.summary.metrics.sharpeRatio,
        maxDdPct: res.summary.metrics.maxDrawdownPct,
        winRatePct: res.summary.metrics.winRatePct,
        pfLabel: res.summary.metrics.profitFactorLabel,
        trades: res.summary.metrics.tradeCount,
        reconciled: res.summary.metrics.reconciled,
        equitySpark: ec.filter((_, idx) => idx % stride === 0 || idx === ec.length - 1).map((p) => p.equity),
      });
      pushToast(`Quick backtest on ${previewDataset.symbol}: ${formatCurrency(res.summary.metrics.netPnl, true)} (${res.summary.metrics.tradeCount} trades).`, 'success');
    } catch (err) {
      pushToast(`Quick backtest failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  };

  const handleSaveVersion = () => {
    if (!strategy || !activeVersion) return;
    const cleanSchema = paramsDraft
      .filter((p) => p.key.trim().length > 0)
      .map((p) => ({
        ...p,
        key: p.key.trim(),
        defaultValue: p.type === 'boolean' ? Boolean(p.defaultValue) : p.type === 'select' ? String(p.defaultValue) : Number(p.defaultValue),
      }));
    saveStrategyVersion(strategy.id, codeDraft, cleanSchema, warmupDraft, changelog.trim() || 'Updated strategy logic', undefined, pendingBlueprint);
    setPendingBlueprint(undefined);
    setChangelog('');
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = createStrategy(newName.trim(), newDesc.trim() || 'User-authored custom strategy created from scratch.', newCat, {
      blank: true,
      changelog: 'Blank from-scratch strategy draft.',
    });
    setSelectedStratId(created.id);
    setCreating(false);
    setNewName('');
    setNewDesc('');
    setTab('editor');
  };

  const handleTestDraft = async (code: string, params: StrategyParamDef[], warmup: number) => {
    if (!strategy || !previewDataset || !activeVersion) return null;
    const bars = await getBars(previewDataset.id);
    if (bars.length === 0) return null;
    const inst = meta.instruments.find((i) => i.id === previewDataset.instrumentId) || meta.instruments[0];
    const dp = params.reduce<Record<string, number | boolean | string>>((acc, p) => {
      if (p.key.trim()) acc[p.key.trim()] = p.defaultValue;
      return acc;
    }, {});
    try {
      const lock = getOrCreateHoldoutLock(previewDataset.id);
      const res = runBacktest({
        strategy,
        version: { ...activeVersion, code, warmupBars: warmup, parametersSchema: params, defaultParams: dp },
        dataset: previewDataset,
        instrument: inst,
        bars,
        holdoutLock: lock,
        config: {
          strategyId: strategy.id, strategyVersionId: activeVersion.id, datasetId: previewDataset.id, instrumentId: inst.id,
          startDateUtc: '', endDateUtc: '', params: dp, initialCapital: 50_000, positionSize: Number(dp.qty ?? 1),
          executionTiming: 'next_bar_open', ambiguousBarRule: 'stop_first',
          commissionPerSide: inst.defaultCommissionPerSide, exchangeFeePerSide: inst.defaultExchangeFeePerSide,
          slippageTicks: 1, maxDailyLoss: 0, maxTradesPerDay: 0, sessionFilter: 'ALL', riskFreeRatePct: 4.25, randomSeed: 663,
        },
      });
      return { symbol: `${previewDataset.symbol} ${previewDataset.timeframe}`, netPnl: res.summary.metrics.netPnl, returnPct: res.summary.metrics.returnPct, winRatePct: res.summary.metrics.winRatePct, trades: res.summary.metrics.tradeCount, maxDdPct: res.summary.metrics.maxDrawdownPct };
    } catch (err) {
      pushToast(`Test failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      return null;
    }
  };

  const pySpec = strategy && activeVersion
    ? exportStrategyToPythonSpec(strategy, { ...activeVersion, code: codeDraft, warmupBars: warmupDraft, parametersSchema: paramsDraft, defaultParams: draftDefaultParams })
    : '';
  const gateAudit = strategy
    ? evaluateStrategyGates(strategy, meta.datasets, meta.runs, meta.experiments)
    : null;

  return {
    ws, stratFilter, setStratFilter, selectedStratId, setSelectedStratId, tab, setTab,
    codeDraft, setCodeDraft, warmupDraft, setWarmupDraft, paramsDraft, setParamsDraft, changelog, setChangelog,
    validationResult, setValidationResult, previewBars, previewSignals, previewDecisions, quickResult,
    creating, setCreating, newName, setNewName, newDesc, setNewDesc, newCat, setNewCat,
    diffBaseIdx, setDiffBaseIdx, diffHeadIdx, setDiffHeadIdx, orbLoadKey, setOrbLoadKey,
    bpLoadKey, setBpLoadKey, bpToLoad, setBpToLoad, setPendingBlueprint,
    filteredStrategies, strategy, activeVersion, previewDataset, cfdGuardrailWarnings, pySpec, gateAudit,
    handleValidate, handleQuickBacktest, handleSaveVersion, handleCreate, handleTestDraft,
  };
}
