import React, { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { Panel } from './terminal';
import {
  DEFAULT_EQUITY_EXECUTION_CONFIG,
  runEquityBacktest,
  type EquityBacktestResult,
  type EquityExecutionConfig,
  type EquityOrbDirection,
  type EquityOrbEntryMode,
  type EquityOrbStopMode,
  type EquityStrategyId,
} from '../core/equityBacktestEngine';
import { equityResultToStandardRun } from '../core/equityRunAdapter';
import {
  getHoldoutContaminationWarning,
  getOrCreateHoldoutLock,
} from '../core/analytics/holdoutLock';
import { formatCurrency } from '../core/math';
import type { DatasetManifest, Instrument, Strategy } from '../types/quant';

interface EquityBacktestPanelProps {
  equityDatasets: DatasetManifest[];
  equityInstruments: Instrument[];
  onOpenDataTab: () => void;
  onResult?: (res: EquityBacktestResult) => void;
  onOpenSummary?: (runId: string) => void;
  onOpenAnalytics?: (runId: string) => void;
  onOpenReports?: (runId: string) => void;
}

export const EquityBacktestPanel: React.FC<EquityBacktestPanelProps> = ({
  equityDatasets,
  equityInstruments,
  onOpenDataTab,
  onResult,
  onOpenSummary,
  onOpenAnalytics,
  onOpenReports,
}) => {
  const { meta, activeDatasetId, setActiveDatasetId, getBars, saveExternalRun, pushToast } = useWorkspace();

  const selectedDataset = useMemo(() => {
    const found = equityDatasets.find((d) => d.id === activeDatasetId);
    return found ?? equityDatasets[0] ?? null;
  }, [equityDatasets, activeDatasetId]);

  const holdoutLock = useMemo(
    () => (selectedDataset ? getOrCreateHoldoutLock(selectedDataset.id) : null),
    [selectedDataset]
  );
  const holdoutContamWarning = getHoldoutContaminationWarning(holdoutLock);

  // Strategy selection: either built-in id or `strat:<strategyId>` for Rule Builder / Custom Code
  const [selectedStrategyKey, setSelectedStrategyKey] = useState<string>('sma_cross');
  const [customParams, setCustomParams] = useState<Record<string, number | boolean | string>>({});

  // Built-in params
  const [fastPeriod, setFastPeriod] = useState(10);
  const [slowPeriod, setSlowPeriod] = useState(30);
  const [rsiPeriod, setRsiPeriod] = useState(14);

  // Adjustable ORB params
  const [orbMinutes, setOrbMinutes] = useState(30);
  const [orbDirection, setOrbDirection] = useState<EquityOrbDirection>('both');
  const [orbOffsetBps, setOrbOffsetBps] = useState(0);
  const [orbOffsetDollars, setOrbOffsetDollars] = useState(0);
  const [orbEntryMode, setOrbEntryMode] = useState<EquityOrbEntryMode>('close_beyond');
  const [orbMaxTradesPerDay, setOrbMaxTradesPerDay] = useState(1);
  const [orbEntryCutoffMin, setOrbEntryCutoffMin] = useState(0);
  const [orbStopMode, setOrbStopMode] = useState<EquityOrbStopMode>('pct');
  const [orbStopValue, setOrbStopValue] = useState(1.0);
  const [orbTargetR, setOrbTargetR] = useState(0);
  const [orbFlattenAtClose, setOrbFlattenAtClose] = useState(true);

  const [cfg, setCfg] = useState<EquityExecutionConfig>(DEFAULT_EQUITY_EXECUTION_CONFIG);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<EquityBacktestResult | null>(null);
  const [savedRunId, setSavedRunId] = useState<string | null>(null);
  const [ledgerTab, setLedgerTab] = useState<'trades' | 'fills' | 'actions' | 'limits'>('trades');

  const selectedCustomStrategy: Strategy | null = useMemo(() => {
    if (!selectedStrategyKey.startsWith('strat:')) return null;
    const id = selectedStrategyKey.slice(6);
    return meta.strategies.find((s) => s.id === id) ?? null;
  }, [selectedStrategyKey, meta.strategies]);

  const selectedCustomVersion = useMemo(() => {
    if (!selectedCustomStrategy) return null;
    return (
      selectedCustomStrategy.versions.find((v) => v.id === selectedCustomStrategy.activeVersionId) ??
      selectedCustomStrategy.versions[0] ??
      null
    );
  }, [selectedCustomStrategy]);

  useEffect(() => {
    if (selectedCustomVersion) {
      setCustomParams({ ...selectedCustomVersion.defaultParams });
    }
  }, [selectedCustomVersion?.id]);

  const updateCfg = <K extends keyof EquityExecutionConfig>(
    key: K,
    val: EquityExecutionConfig[K]
  ) => {
    setCfg((prev) => ({ ...prev, [key]: val }));
  };

  const handleRun = async () => {
    if (!selectedDataset) return;
    setRunning(true);
    try {
      const bars = await getBars(selectedDataset.id);
      if (bars.length === 0) {
        pushToast(`Dataset ${selectedDataset.symbol} has 0 bars in local storage.`, 'error');
        return;
      }
      const inst: Instrument = equityInstruments.find((i) => i.id === selectedDataset.instrumentId) ?? {
        id: selectedDataset.instrumentId,
        symbol: selectedDataset.symbol,
        root: selectedDataset.symbol,
        name: selectedDataset.symbol,
        exchange: 'US',
        assetClass: 'equity',
        currency: 'USD',
        multiplier: 1,
        tickSize: 0.01,
        tickValue: 0.01,
        defaultCommissionPerSide: 0,
        defaultExchangeFeePerSide: 0,
        rthStartEt: '09:30',
        rthEndEt: '16:00',
        rollPolicy: 'None',
        timezone: 'America/New_York',
      };

      const liveLock = getOrCreateHoldoutLock(selectedDataset.id);
      const isCustom = Boolean(selectedCustomStrategy && selectedCustomVersion);
      const stratId: EquityStrategyId | 'custom_code' = isCustom
        ? 'custom_code'
        : (selectedStrategyKey as EquityStrategyId);

      const strategyParams = {
        fastPeriod,
        slowPeriod,
        rsiPeriod,
        orbMinutes,
        orbDirection,
        orbBreakoutOffsetBps: orbOffsetBps,
        orbBreakoutOffsetDollars: orbOffsetDollars,
        orbEntryMode,
        orbMaxTradesPerDay,
        orbEntryCutoffMinutesBeforeClose: orbEntryCutoffMin,
        orbStopMode,
        orbStopValue,
        orbTargetRMultiple: orbTargetR,
        orbFlattenAtClose,
      };

      const res = runEquityBacktest({
        symbol: selectedDataset.symbol,
        timeframe: selectedDataset.timeframe,
        bars,
        corporateActions: selectedDataset.corporateActions ?? [],
        assetFlags: selectedDataset.equityAssetFlags ?? null,
        instrument: inst,
        strategyId: stratId,
        strategyParams,
        strategyCode: isCustom ? selectedCustomVersion!.code : undefined,
        customStrategyParams: isCustom ? customParams : undefined,
        holdoutLock: liveLock,
        config: {
          ...cfg,
          session: selectedDataset.equitySession ?? cfg.session,
        },
      });

      const builtInNames: Record<string, string> = {
        sma_cross: `SMA Crossover (${fastPeriod}/${slowPeriod})`,
        rsi_mean_rev: `RSI Mean Reversion (${rsiPeriod})`,
        orb_breakout: `ORB (${orbMinutes}m · ${orbDirection})`,
        buy_and_hold: 'Buy & Hold',
      };

      const canonical = equityResultToStandardRun({
        result: res,
        dataset: selectedDataset,
        instrument: inst,
        strategyId: isCustom ? selectedCustomStrategy!.id : `eq-${stratId}`,
        strategyName: isCustom ? selectedCustomStrategy!.name : builtInNames[stratId] ?? stratId,
        strategyVersionId: isCustom ? selectedCustomVersion!.id : `eq-${stratId}-v1`,
        strategyVersion: isCustom ? selectedCustomVersion!.version : '1.0.0',
        strategyCodeHash: isCustom ? selectedCustomVersion!.codeHash : `eq-${stratId}`,
        strategyParams: isCustom ? customParams : strategyParams,
      });

      await saveExternalRun(canonical.summary, canonical.artifacts);
      setSavedRunId(canonical.summary.id);
      setResult(res);
      onResult?.(res);

      if (res.status === 'failed') {
        pushToast(`EQUITY RUN BLOCKED/FAILED: ${res.errorMessage ?? 'unknown error'}`, 'error');
      } else {
        pushToast(
          `SAVED ${canonical.summary.id}: ${selectedDataset.symbol} · ${res.trades.length} trade(s) · NET ${formatCurrency(res.netPnl, true)}${res.holdoutEnforced ? ` · HOLDOUT EXCL ${res.holdoutExcludedCount} bars` : ''}`,
          res.reconciliation.reconciled ? 'success' : 'warning'
        );
      }
    } catch (err) {
      pushToast(`Equity backtest failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setRunning(false);
    }
  };

  const equityCurveSvg = useMemo(() => {
    if (!result || result.equityCurve.length < 2) return null;
    const pts = result.equityCurve;
    const w = 640;
    const h = 150;
    const pad = 12;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.equity < minY) minY = p.equity;
      if (p.equity > maxY) maxY = p.equity;
    }
    if (maxY - minY < 1e-6) {
      minY -= 100;
      maxY += 100;
    }
    const stepX = (w - pad * 2) / Math.max(1, pts.length - 1);
    const toY = (v: number) => h - pad - ((v - minY) / (maxY - minY)) * (h - pad * 2);
    const d = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${(pad + i * stepX).toFixed(1)},${toY(p.equity).toFixed(1)}`)
      .join(' ');
    const baseY = toY(result.startingCapital);
    const stroke = result.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)';
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[150px] block bg-[var(--t-bg)] border border-[var(--t-rule)]">
        <line x1={pad} x2={w - pad} y1={baseY} y2={baseY} stroke="var(--t-dim)" strokeDasharray="3 3" strokeWidth="1" />
        <path d={d} fill="none" stroke={stroke} strokeWidth="1.75" />
      </svg>
    );
  }, [result]);

  if (equityDatasets.length === 0) {
    return (
      <Panel code="EQ-BTST" title="US Equities & ETFs Backtest Engine">
        <div className="p-6 text-center space-y-2 font-num text-[11px] text-[var(--t-muted)]">
          <div className="font-bold text-[#818CF8] uppercase">No Equity / ETF Dataset Loaded</div>
          <div>
            Download a US equity or ETF dataset from Alpaca first to run dual-basis corporate-action backtests with Rule 4210 intraday margin.
          </div>
          <button type="button" onClick={onOpenDataTab} className="term-btn-primary mt-1">
            Open Alpaca Data
          </button>
        </div>
      </Panel>
    );
  }

  return (
    <div className="space-y-3">
      {/* Holdout Status Strip */}
      {holdoutLock && (
        <div
          className={`border px-3 py-1.5 text-[10.5px] font-num flex flex-wrap items-center justify-between gap-2 ${
            holdoutLock.sealed
              ? 'border-[#818CF8]/60 bg-[var(--t-panel-alt)] text-[#818CF8]'
              : 'border-[var(--t-warn)]/70 bg-[var(--t-panel-alt)] text-[var(--t-warn)]'
          }`}
        >
          <span>
            {holdoutLock.sealed
              ? `HOLDOUT SEALED (${holdoutLock.holdoutPct}% reserved tail excluded automatically · run tagged IS)`
              : holdoutContamWarning ?? `Holdout unsealed (${holdoutLock.holdoutPct}% window visible)`}
          </span>
          <span className="text-[9.5px] text-[var(--t-dim)]">
            Manage lock in Analytics → CONFIDENCE · Runs auto-save to shared terminal history
          </span>
        </div>
      )}

      {/* Configuration Panel */}
      <Panel
        code="EQ-CFG"
        title="US Equity Execution & FINRA Rule 4210 Intraday Margin Engine"
        headerRight={
          <span className="text-[9.5px] font-num font-bold text-[#818CF8] uppercase">
            NO $25K PDT RULE · DUAL PRICE BASIS · SAVED RUNS
          </span>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2.5 text-[10.5px] font-num">
          <label className="flex flex-col gap-1 col-span-2">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Equity Dataset</span>
            <select
              value={selectedDataset?.id ?? ''}
              onChange={(e) => setActiveDatasetId(e.target.value)}
              className="term-input"
            >
              {equityDatasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.symbol} · {d.timeframe} · {(d.alpacaFeed || 'sip').toUpperCase()} · {d.alpacaAdjustment || 'raw'} · {d.equitySession || 'RTH'} ({d.rowCount.toLocaleString()} bars)
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 col-span-2 xl:col-span-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Strategy</span>
            <select
              value={selectedStrategyKey}
              onChange={(e) => setSelectedStrategyKey(e.target.value)}
              className="term-input"
            >
              <optgroup label="Built-In Equity">
                <option value="sma_cross">SMA Crossover</option>
                <option value="rsi_mean_rev">RSI Mean Reversion</option>
                <option value="orb_breakout">Opening Range Breakout (ORB)</option>
                <option value="buy_and_hold">Buy &amp; Hold</option>
              </optgroup>
              {meta.strategies.length > 0 && (
                <optgroup label="Rule Builder &amp; Custom">
                  {meta.strategies.map((s) => {
                    const v = s.versions.find((x) => x.id === s.activeVersionId) ?? s.versions[0];
                    const isRule = Boolean(v?.builderBlueprint);
                    return (
                      <option key={s.id} value={`strat:${s.id}`}>
                        {isRule ? '[RULE] ' : '[CUSTOM] '}
                        {s.name}
                      </option>
                    );
                  })}
                </optgroup>
              )}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Starting Capital ($)</span>
            <input
              type="number"
              min="100"
              step="1000"
              value={cfg.startingCapital}
              onChange={(e) => updateCfg('startingCapital', Math.max(100, Number(e.target.value) || 0))}
              className="term-input text-right tabular-nums"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Account Mode</span>
            <select
              value={cfg.accountMode}
              onChange={(e) => updateCfg('accountMode', e.target.value as 'cash' | 'margin_4210')}
              className="term-input"
            >
              <option value="margin_4210">Rule 4210 Margin (4x ID / 2x ON)</option>
              <option value="cash">Cash Account (1x, No Short)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Share Mode</span>
            <select
              value={cfg.allowFractionalShares ? 'frac' : 'whole'}
              onChange={(e) => updateCfg('allowFractionalShares', e.target.value === 'frac')}
              className="term-input"
            >
              <option value="whole">Whole Shares</option>
              <option value="frac">Fractional (4 dec)</option>
            </select>
          </label>

          {selectedStrategyKey === 'sma_cross' && (
            <label className="flex flex-col gap-1">
              <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Fast / Slow SMA</span>
              <div className="flex gap-1">
                <input type="number" min="2" value={fastPeriod} onChange={(e) => setFastPeriod(Number(e.target.value) || 5)} className="term-input w-full text-right" />
                <input type="number" min="5" value={slowPeriod} onChange={(e) => setSlowPeriod(Number(e.target.value) || 20)} className="term-input w-full text-right" />
              </div>
            </label>
          )}

          {selectedStrategyKey === 'rsi_mean_rev' && (
            <label className="flex flex-col gap-1">
              <span className="text-[9.5px] uppercase text-[var(--t-muted)]">RSI Period</span>
              <input type="number" min="2" value={rsiPeriod} onChange={(e) => setRsiPeriod(Number(e.target.value) || 14)} className="term-input text-right" />
            </label>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Min Raw Price ($)</span>
            <input type="number" min="0" step="0.5" value={cfg.minSharePrice} onChange={(e) => updateCfg('minSharePrice', Math.max(0, Number(e.target.value) || 0))} className="term-input text-right" />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Spread / Slip (bps)</span>
            <div className="flex gap-1">
              <input type="number" min="0" step="0.5" value={cfg.spreadBps} onChange={(e) => updateCfg('spreadBps', Math.max(0, Number(e.target.value) || 0))} className="term-input w-full text-right" title="Full bid-ask spread proxy bps" />
              <input type="number" min="0" step="0.5" value={cfg.slippageBps} onChange={(e) => updateCfg('slippageBps', Math.max(0, Number(e.target.value) || 0))} className="term-input w-full text-right" title="Extra slippage bps" />
            </div>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Max Bar Vol %</span>
            <input type="number" min="0" max="100" step="1" value={cfg.maxParticipationPct} onChange={(e) => updateCfg('maxParticipationPct', Math.max(0, Number(e.target.value) || 0))} className="term-input text-right" />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Short Borrow %/yr</span>
            <input type="number" min="0" step="0.5" value={cfg.borrowRateAnnualPct} onChange={(e) => updateCfg('borrowRateAnnualPct', Math.max(0, Number(e.target.value) || 0))} className="term-input text-right" title="ETB default 0%; enter annual % for HTB stress test" />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">SEC $/1M · Comm $/sh</span>
            <div className="flex gap-1">
              <input type="number" min="0" step="0.1" value={cfg.secFeePerMillion} onChange={(e) => updateCfg('secFeePerMillion', Math.max(0, Number(e.target.value) || 0))} className="term-input w-full text-right" />
              <input type="number" min="0" step="0.001" value={cfg.commissionPerShare} onChange={(e) => updateCfg('commissionPerShare', Math.max(0, Number(e.target.value) || 0))} className="term-input w-full text-right" />
            </div>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Stop % / Target %</span>
            <div className="flex gap-1">
              <input type="number" min="0" step="0.5" value={cfg.stopLossPct} onChange={(e) => updateCfg('stopLossPct', Math.max(0, Number(e.target.value) || 0))} className="term-input w-full text-right" />
              <input type="number" min="0" step="0.5" value={cfg.takeProfitPct} onChange={(e) => updateCfg('takeProfitPct', Math.max(0, Number(e.target.value) || 0))} className="term-input w-full text-right" />
            </div>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">EOD Flatten (min)</span>
            <input type="number" min="0" max="120" step="5" value={cfg.flattenBeforeCloseMinutes} onChange={(e) => updateCfg('flattenBeforeCloseMinutes', Math.max(0, Number(e.target.value) || 0))} className="term-input text-right" />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Intraday Lev / Maint %</span>
            <div className="flex gap-1">
              <input type="number" min="1" max="4" step="0.5" value={cfg.intradayLeverage} onChange={(e) => updateCfg('intradayLeverage', Math.max(1, Number(e.target.value) || 4))} className="term-input w-full text-right" />
              <input type="number" min="10" max="100" step="5" value={cfg.maintenanceMarginPct} onChange={(e) => updateCfg('maintenanceMarginPct', Math.max(10, Number(e.target.value) || 25))} className="term-input w-full text-right" />
            </div>
          </label>

          <div className="flex items-end col-span-2 md:col-span-2 xl:col-span-2 gap-2">
            <label className="flex items-center gap-1.5 text-[10px] text-[var(--t-text)] cursor-pointer whitespace-nowrap">
              <input type="checkbox" checked={cfg.allowShort} onChange={(e) => updateCfg('allowShort', e.target.checked)} className="accent-[#818CF8]" />
              Allow Short
            </label>
            <button
              type="button"
              disabled={running || !selectedDataset}
              onClick={handleRun}
              className="term-btn-primary ml-auto px-4 py-1.5 font-bold"
            >
              {running ? 'RUNNING...' : 'RUN & SAVE EQUITY BACKTEST'}
            </button>
          </div>
        </div>

        {/* Adjustable ORB Parameters */}
        {selectedStrategyKey === 'orb_breakout' && (
          <div className="mt-3 pt-2.5 border-t border-[var(--t-rule)]">
            <div className="text-[9.5px] font-num font-bold uppercase text-[#818CF8] mb-2">
              Opening Range Breakout (ORB) Parameters
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2 text-[10px] font-num">
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] uppercase text-[var(--t-muted)]">Range (min)</span>
                <input type="number" min="1" max="180" value={orbMinutes} onChange={(e) => setOrbMinutes(Math.max(1, Number(e.target.value) || 30))} className="term-input text-right" />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] uppercase text-[var(--t-muted)]">Direction</span>
                <select value={orbDirection} onChange={(e) => setOrbDirection(e.target.value as EquityOrbDirection)} className="term-input">
                  <option value="both">Both (L + S)</option>
                  <option value="long_only">Long Only</option>
                  <option value="short_only">Short Only</option>
                </select>
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] uppercase text-[var(--t-muted)]">Entry Mode</span>
                <select value={orbEntryMode} onChange={(e) => setOrbEntryMode(e.target.value as EquityOrbEntryMode)} className="term-input">
                  <option value="close_beyond">Close Beyond Range</option>
                  <option value="touch_stop">Stop Order Touch</option>
                </select>
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] uppercase text-[var(--t-muted)]">Buffer (bps / $)</span>
                <div className="flex gap-1">
                  <input type="number" min="0" step="1" value={orbOffsetBps} onChange={(e) => setOrbOffsetBps(Math.max(0, Number(e.target.value) || 0))} className="term-input w-full text-right" title="Buffer bps" />
                  <input type="number" min="0" step="0.05" value={orbOffsetDollars} onChange={(e) => setOrbOffsetDollars(Math.max(0, Number(e.target.value) || 0))} className="term-input w-full text-right" title="Buffer $" />
                </div>
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] uppercase text-[var(--t-muted)]">Max Trades / Day</span>
                <input type="number" min="1" max="20" value={orbMaxTradesPerDay} onChange={(e) => setOrbMaxTradesPerDay(Math.max(1, Number(e.target.value) || 1))} className="term-input text-right" />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] uppercase text-[var(--t-muted)]">Entry Cutoff (min)</span>
                <input type="number" min="0" max="240" value={orbEntryCutoffMin} onChange={(e) => setOrbEntryCutoffMin(Math.max(0, Number(e.target.value) || 0))} className="term-input text-right" title="Minutes before close (respects 13:00 ET early closes)" />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] uppercase text-[var(--t-muted)]">Stop Mode</span>
                <select value={orbStopMode} onChange={(e) => setOrbStopMode(e.target.value as EquityOrbStopMode)} className="term-input">
                  <option value="pct">Percent Stop</option>
                  <option value="range_mult">Range Multiple</option>
                  <option value="opposite_range">Opposite Side of ORB</option>
                </select>
              </label>
              {orbStopMode === 'range_mult' && (
                <label className="flex flex-col gap-0.5">
                  <span className="text-[9px] uppercase text-[var(--t-muted)]">Range Mult (×)</span>
                  <input type="number" min="0.1" step="0.1" value={orbStopValue} onChange={(e) => setOrbStopValue(Math.max(0.1, Number(e.target.value) || 1))} className="term-input text-right" />
                </label>
              )}
              <label className="flex flex-col gap-0.5">
                <span className="text-[9px] uppercase text-[var(--t-muted)]">Target R-Mult</span>
                <input type="number" min="0" step="0.5" value={orbTargetR} onChange={(e) => setOrbTargetR(Math.max(0, Number(e.target.value) || 0))} className="term-input text-right" title="0 = off" />
              </label>
              <label className="flex items-center gap-1.5 text-[10px] text-[var(--t-text)] cursor-pointer col-span-2 pt-3">
                <input type="checkbox" checked={orbFlattenAtClose} onChange={(e) => setOrbFlattenAtClose(e.target.checked)} className="accent-[#818CF8]" />
                Flatten Before Close (13:00 ET Early-Close Aware)
              </label>
            </div>
          </div>
        )}

        {/* Rule Builder / Custom Strategy Schema Parameters */}
        {selectedCustomVersion && selectedCustomVersion.parametersSchema.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-[var(--t-rule)]">
            <div className="text-[9.5px] font-num font-bold uppercase text-[#818CF8] mb-2">
              {selectedCustomVersion.builderBlueprint ? 'Rule Builder Parameters' : 'Custom Strategy Parameters'} — {selectedCustomStrategy?.name} v{selectedCustomVersion.version}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2 text-[10px] font-num">
              {selectedCustomVersion.parametersSchema.map((p) => {
                const val = customParams[p.key] ?? p.defaultValue;
                return (
                  <label key={p.key} className="flex flex-col gap-0.5">
                    <span className="text-[9px] uppercase text-[var(--t-muted)]">{p.label}</span>
                    {p.type === 'boolean' ? (
                      <input
                        type="checkbox"
                        checked={Boolean(val)}
                        onChange={(e) => setCustomParams((prev) => ({ ...prev, [p.key]: e.target.checked }))}
                        className="accent-[#818CF8] mt-1"
                      />
                    ) : p.type === 'select' && p.options ? (
                      <select
                        value={String(val)}
                        onChange={(e) => setCustomParams((prev) => ({ ...prev, [p.key]: e.target.value }))}
                        className="term-input"
                      >
                        {p.options.map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="number"
                        step={p.step ?? 'any'}
                        value={Number(val)}
                        onChange={(e) => setCustomParams((prev) => ({ ...prev, [p.key]: Number(e.target.value) }))}
                        className="term-input text-right"
                      />
                    )}
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </Panel>

      {result && result.status === 'failed' && (
        <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-3 py-2 text-[11px] font-num text-[var(--t-loss)]">
          RUN FAILED / BLOCKED: {result.errorMessage}
        </div>
      )}

      {result && result.status === 'completed' && (
        <div className="space-y-3">
          {/* Quick Navigation to Shared Terminal Views */}
          {savedRunId && (
            <div className="border border-[#818CF8]/40 bg-[var(--t-panel)] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 font-num text-[10px]">
              <span className="text-[#818CF8] font-bold">
                SAVED RUN {savedRunId} ({result.splitTag}{result.holdoutEnforced ? ` · ${result.holdoutExcludedCount} holdout bars excluded` : ''})
              </span>
              <div className="flex flex-wrap gap-1.5">
                {onOpenSummary && (
                  <button type="button" onClick={() => onOpenSummary(savedRunId)} className="term-btn-secondary py-0.5 px-2 text-[9.5px]">
                    OPEN SUMMARY / DASHBOARD
                  </button>
                )}
                {onOpenAnalytics && (
                  <button type="button" onClick={() => onOpenAnalytics(savedRunId)} className="term-btn-secondary py-0.5 px-2 text-[9.5px]">
                    PSR/DSR · HOLDOUT · PITCH DECK
                  </button>
                )}
                {onOpenReports && (
                  <button type="button" onClick={() => onOpenReports(savedRunId)} className="term-btn-secondary py-0.5 px-2 text-[9.5px]">
                    REPORTS / EXPORT
                  </button>
                )}
              </div>
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2 font-num">
            <div className="term-card p-2">
              <div className="text-[9px] uppercase text-[var(--t-muted)]">Net P&amp;L</div>
              <div
                className="text-[15px] font-bold tabular-nums mt-0.5"
                style={{ color: result.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}
              >
                {result.netPnl >= 0 ? '▲ ' : '▼ '}
                {formatCurrency(result.netPnl, true)}
              </div>
              <div className="text-[9.5px] text-[var(--t-dim)] tabular-nums">
                {result.netReturnPct >= 0 ? '+' : ''}
                {result.netReturnPct.toFixed(2)}%
              </div>
            </div>

            <div className="term-card p-2">
              <div className="text-[9px] uppercase text-[var(--t-muted)]">Final Equity</div>
              <div className="text-[15px] font-bold tabular-nums text-[var(--t-text)] mt-0.5">
                {formatCurrency(result.finalEquity)}
              </div>
              <div className="text-[9.5px] text-[var(--t-dim)] tabular-nums">
                DD {result.maxDrawdownPct.toFixed(2)}%
              </div>
            </div>

            <div className="term-card p-2">
              <div className="text-[9px] uppercase text-[var(--t-muted)]">Fees + Reg + Borrow</div>
              <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)] mt-0.5">
                {formatCurrency(result.totalCommissions + result.totalRegFees + result.totalBorrowCost)}
              </div>
              <div className="text-[9.5px] text-[var(--t-dim)] tabular-nums">
                SEC {formatCurrency(result.totalSecFees)} · Div {formatCurrency(result.totalDividendsNet, true)}
              </div>
            </div>

            <div className="term-card p-2">
              <div className="text-[9px] uppercase text-[var(--t-muted)]">Execution Events</div>
              <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)] mt-0.5">
                {result.trades.length} TR · {result.fills.length} FL
              </div>
              <div className="text-[9.5px] text-[var(--t-dim)] tabular-nums">
                {result.partialFillCount} partial · {result.noFillCount} halt/0
              </div>
            </div>

            <div className="term-card p-2">
              <div className="text-[9px] uppercase text-[#818CF8]">Rule 4210 Margin</div>
              <div className="text-[13px] font-bold tabular-nums text-[var(--t-text)] mt-0.5">
                Peak {result.peakMarginUtilizationPct.toFixed(1)}%
              </div>
              <div className="text-[9.5px] text-[var(--t-dim)] tabular-nums">
                {result.intradayRoundTrips} ID RT · PDT: OFF
              </div>
            </div>

            <div className="term-card p-2">
              <div className="text-[9px] uppercase text-[var(--t-muted)]">Reconciliation</div>
              <div
                className="text-[13px] font-bold tabular-nums mt-0.5"
                style={{ color: result.reconciliation.reconciled ? 'var(--t-gain)' : 'var(--t-loss)' }}
              >
                {result.reconciliation.reconciled ? 'PASSED' : 'DIFF'}
              </div>
              <div className="text-[9.5px] text-[var(--t-dim)] tabular-nums">
                Δ {formatCurrency(result.reconciliation.diffDollars, true)}
              </div>
            </div>
          </div>

          {/* Equity Curve */}
          <Panel
            code="EQ-CRV"
            title={`${result.symbol} ${result.timeframe} Equity Curve (Starting ${formatCurrency(result.startingCapital)})`}
            headerRight={
              <span className="text-[9.5px] font-num text-[var(--t-dim)]">
                {result.sessionBarsEvaluated} bars · {result.earlyCloseDaysSeen} early-close day(s) · {result.corporateActionLogs.length} CA applied
              </span>
            }
          >
            {equityCurveSvg}
          </Panel>

          {/* Ledgers & Limitations */}
          <Panel
            code="EQ-LOG"
            title="Equity Run Audit Ledgers"
            bodyClassName="p-0"
            headerRight={
              <div className="flex gap-1 text-[9.5px] font-num">
                {([
                  ['trades', `TRADES (${result.trades.length})`],
                  ['fills', `FILLS (${result.fills.length})`],
                  ['actions', `CORP ACTIONS (${result.corporateActionLogs.length})`],
                  ['limits', 'MODEL LIMITS'],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setLedgerTab(id)}
                    className={`px-2 py-0.5 font-bold cursor-pointer ${
                      ledgerTab === id ? 'bg-[#818CF8] text-[#000000]' : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            }
          >
            {ledgerTab === 'trades' && (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="term-table tabular-nums">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Dir</th>
                      <th>Entry UTC</th>
                      <th>Exit UTC</th>
                      <th className="text-right">Qty</th>
                      <th className="text-right">Entry</th>
                      <th className="text-right">Exit</th>
                      <th className="text-right">Fees/Borrow</th>
                      <th className="text-right">Net P&amp;L</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.trades.length === 0 ? (
                      <tr><td colSpan={10} className="text-center text-[var(--t-dim)] py-4">No closed round-trip trades.</td></tr>
                    ) : result.trades.map((t) => (
                      <tr key={t.id}>
                        <td>{t.id}</td>
                        <td className="uppercase">{t.direction}</td>
                        <td>{t.entryTimeUtc.slice(0, 16).replace('T', ' ')}</td>
                        <td>{t.exitTimeUtc.slice(0, 16).replace('T', ' ')}</td>
                        <td className="text-right">{t.qty}</td>
                        <td className="text-right">${t.entryPrice.toFixed(2)}</td>
                        <td className="text-right">${t.exitPrice.toFixed(2)}</td>
                        <td className="text-right">${(t.commissions + t.regFees + t.borrowCost).toFixed(2)}</td>
                        <td
                          className="text-right font-bold"
                          style={{ color: t.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}
                        >
                          {formatCurrency(t.netPnl, true)}
                        </td>
                        <td className="text-[var(--t-dim)]">{t.exitReason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {ledgerTab === 'fills' && (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="term-table tabular-nums">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Time UTC</th>
                      <th>Side</th>
                      <th>Status</th>
                      <th className="text-right">Req</th>
                      <th className="text-right">Filled</th>
                      <th className="text-right">Raw Ref</th>
                      <th className="text-right">Fill Px</th>
                      <th className="text-right">Reg Fees</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.fills.map((f) => (
                      <tr key={f.id}>
                        <td>{f.id}</td>
                        <td>{f.timestampUtc.slice(0, 16).replace('T', ' ')}</td>
                        <td className="uppercase">{f.side}</td>
                        <td className="uppercase" style={{ color: f.status === 'filled' ? 'var(--t-gain)' : f.status === 'partial_fill' ? 'var(--t-warn)' : 'var(--t-loss)' }}>
                          {f.status}
                        </td>
                        <td className="text-right">{f.requestedQty}</td>
                        <td className="text-right">{f.filledQty}</td>
                        <td className="text-right">${f.rawRefPrice.toFixed(2)}</td>
                        <td className="text-right">{f.fillPrice > 0 ? `$${f.fillPrice.toFixed(4)}` : '—'}</td>
                        <td className="text-right">${f.totalRegFees.toFixed(4)}</td>
                        <td className="text-[var(--t-dim)]">{f.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {ledgerTab === 'actions' && (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="term-table tabular-nums">
                  <thead>
                    <tr>
                      <th>Ex-Date</th>
                      <th>Type</th>
                      <th className="text-right">Shares Before → After</th>
                      <th className="text-right">Avg Px Before → After</th>
                      <th className="text-right">Cash Flow</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.corporateActionLogs.length === 0 ? (
                      <tr><td colSpan={6} className="text-center text-[var(--t-dim)] py-4">No corporate actions affected an open position during this run.</td></tr>
                    ) : result.corporateActionLogs.map((a, idx) => (
                      <tr key={`${a.exDate}-${idx}`}>
                        <td>{a.exDate}</td>
                        <td className="uppercase text-[#818CF8]">{a.type}</td>
                        <td className="text-right">{a.sharesBefore} → {a.sharesAfter}</td>
                        <td className="text-right">${a.avgPriceBefore.toFixed(2)} → ${a.avgPriceAfter.toFixed(2)}</td>
                        <td className="text-right">{formatCurrency(a.cashFlow, true)}</td>
                        <td className="text-[var(--t-dim)]">{a.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {ledgerTab === 'limits' && (
              <div className="p-3 space-y-1.5 text-[10.5px] font-num text-[var(--t-muted)]">
                <div className="font-bold text-[var(--t-warn)] uppercase">
                  What Historical Bar Data Cannot Model
                </div>
                <ul className="list-disc pl-4 space-y-1">
                  {result.modelingLimitations.map((lim, i) => (
                    <li key={i}>{lim}</li>
                  ))}
                </ul>
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
};
