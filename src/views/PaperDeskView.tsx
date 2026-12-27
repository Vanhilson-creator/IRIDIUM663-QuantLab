import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertOctagon, Lock, Radar, Radio } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { RiskGatewayLimits } from '../types/quant';
import { DEFAULT_LIMITS, isCfdStrat } from './paper/paperShared';
import { PaperMacroGuardPanel } from './paper/PaperMacroGuardPanel';
import { PaperLiveFeedMode } from './paper/PaperLiveFeedMode';
import { PaperScanMode } from './paper/PaperScanMode';
import { PaperShadowMode } from './paper/PaperShadowMode';
import { PaperReplayMode } from './paper/PaperReplayMode';
import { usePaperReplayEngine } from './paper/usePaperReplayEngine';
import { usePaperShadowFeed } from './paper/usePaperShadowFeed';
import { usePaperScanner } from './paper/usePaperScanner';
import { useMacroRules } from './paper/useMacroRules';

export interface PaperDeskViewProps {
  envMode?: 'futures' | 'cfd';
}

export const PaperDeskView: React.FC<PaperDeskViewProps> = ({ envMode = 'futures' }) => {
  const { meta, getBars, pushToast, killSwitchSeq } = useWorkspace();

  const visibleInstruments = useMemo(
    () => (envMode === 'cfd' ? meta.instruments.filter((i) => i.assetClass === 'cfd') : meta.instruments),
    [envMode, meta.instruments]
  );

  const visibleDatasets = useMemo(() => {
    if (envMode !== 'cfd') return meta.datasets;
    return meta.datasets.filter((ds) => {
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
    });
  }, [envMode, meta.datasets, meta.instruments]);

  const visibleStrategies = useMemo(() => {
    if (envMode !== 'cfd') return meta.strategies;
    const cfdOnly = meta.strategies.filter(isCfdStrat);
    return cfdOnly.length > 0 ? cfdOnly : meta.strategies;
  }, [envMode, meta.strategies]);

  const [strategyId, setStrategyId] = useState(visibleStrategies[0]?.id || '');
  const [datasetId, setDatasetId] = useState(visibleDatasets[0]?.id || '');
  const [instrumentId, setInstrumentId] = useState<string>(visibleInstruments[0]?.id || '');
  const [orderQty, setOrderQty] = useState(envMode === 'cfd' ? 0.1 : 1);
  const [initialCapital, setInitialCapital] = useState(
    envMode === 'cfd' ? meta.settings.cfdDefaultInitialCapital ?? 10_000 : 50_000
  );
  const [limits, setLimits] = useState<RiskGatewayLimits>(() =>
    envMode === 'cfd'
      ? {
          ...DEFAULT_LIMITS,
          maxOrderQty: 2,
          maxPositionQty: 5,
          allowedSymbols:
            visibleInstruments.length > 0
              ? Array.from(new Set(visibleInstruments.map((i) => i.symbol)))
              : ['XAUUSD', 'EURUSD'],
        }
      : DEFAULT_LIMITS
  );

  const [deskMode, setDeskMode] = useState<'replay' | 'shadow' | 'scan' | 'live'>('replay');
  const [staleFeedInjected, setStaleFeedInjected] = useState(false);
  const [heartbeatUtc, setHeartbeatUtc] = useState<string>('—');
  const [baselineRunId, setBaselineRunId] = useState(meta.runs[0]?.id || '');
  const macro = useMacroRules(pushToast);

  const selectedStrategy = visibleStrategies.find((s) => s.id === strategyId) || visibleStrategies[0];
  const selectedVersion =
    selectedStrategy?.versions.find((v) => v.id === selectedStrategy.activeVersionId) ||
    selectedStrategy?.versions[0];
  const selectedDataset = visibleDatasets.find((d) => d.id === datasetId) || visibleDatasets[0];
  const selectedInstrument =
    visibleInstruments.find((i) => i.id === instrumentId) ||
    visibleInstruments.find((i) => i.id === selectedDataset?.instrumentId) ||
    visibleInstruments[0];
  const isCfd = envMode === 'cfd' || selectedInstrument?.assetClass === 'cfd';

  useEffect(() => {
    if (visibleStrategies.length > 0 && !visibleStrategies.some((s) => s.id === strategyId)) {
      setStrategyId(visibleStrategies[0].id);
    }
  }, [visibleStrategies, strategyId]);

  useEffect(() => {
    if (visibleDatasets.length > 0 && !visibleDatasets.some((d) => d.id === datasetId)) {
      setDatasetId(visibleDatasets[0].id);
    }
  }, [visibleDatasets, datasetId]);

  useEffect(() => {
    if (selectedDataset?.instrumentId) {
      if (visibleInstruments.some((i) => i.id === selectedDataset.instrumentId)) {
        setInstrumentId(selectedDataset.instrumentId);
      }
    } else if (visibleInstruments.length > 0 && !visibleInstruments.some((i) => i.id === instrumentId)) {
      setInstrumentId(visibleInstruments[0].id);
    }
  }, [selectedDataset?.id, selectedDataset?.instrumentId, visibleInstruments, instrumentId]);

  const autoStoppersRef = useRef<{
    setShadowAutoPoll: React.Dispatch<React.SetStateAction<boolean>>;
    setScanAuto: React.Dispatch<React.SetStateAction<boolean>>;
  }>({
    setShadowAutoPoll: () => undefined,
    setScanAuto: () => undefined,
  });

  const replay = usePaperReplayEngine({
    selectedStrategy,
    selectedVersion,
    selectedDataset,
    selectedInstrument,
    isCfd,
    orderQty,
    initialCapital,
    limits,
    macroRules: macro.macroRules,
    staleFeedInjected,
    setStaleFeedInjected,
    killSwitchSeq,
    getBars,
    pushToast,
    setShadowAutoPoll: (v) => autoStoppersRef.current.setShadowAutoPoll(v),
    setScanAuto: (v) => autoStoppersRef.current.setScanAuto(v),
    setHeartbeatUtc,
  });

  const shadow = usePaperShadowFeed({
    deskMode,
    selectedStrategy,
    selectedVersion,
    initialCapital,
    orderQty,
    limits,
    killSwitchActive: replay.killSwitchActive,
    staleFeedInjected,
    macroRules: macro.macroRules,
    setHeartbeatUtc,
    pushToast,
  });

  const scanner = usePaperScanner({
    deskMode,
    strategies: meta.strategies,
    initialCapital,
    orderQty,
    limits,
    killSwitchActive: replay.killSwitchActive,
    staleFeedInjected,
    macroRules: macro.macroRules,
  });

  autoStoppersRef.current.setShadowAutoPoll = shadow.setShadowAutoPoll;
  autoStoppersRef.current.setScanAuto = scanner.setScanAuto;

  const baselineRun = useMemo(
    () =>
      meta.runs.find((r) => r.id === baselineRunId) ||
      meta.runs.find((r) => r.strategyId === strategyId) ||
      meta.runs[0] ||
      null,
    [baselineRunId, meta.runs, strategyId]
  );

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-[var(--t-border)]">
        <div>
          <h1 className="text-[14px] font-bold uppercase tracking-[0.04em] text-[var(--t-accent)]">
            Paper-Trading Desk &amp; Pre-Trade Risk Gateway (§19)
          </h1>
          <p className="text-[11px] text-[var(--t-muted)]">
            Stage A–D replay harness &amp; automated delayed live-data shadow runner with fail-closed risk gateway. Real capital execution remains locked.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex border border-[var(--t-border)] bg-[var(--t-bg)]">
            <button
              type="button"
              onClick={() => setDeskMode('replay')}
              className={`px-3 py-1.5 text-[10.5px] font-num font-bold cursor-pointer ${
                deskMode === 'replay'
                  ? 'bg-[var(--t-accent)] text-[#000000]'
                  : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
              }`}
            >
              [REPLAY] BAR SIM
            </button>
            <button
              type="button"
              onClick={() => setDeskMode('shadow')}
              className={`px-3 py-1.5 text-[10.5px] font-num font-bold flex items-center gap-1.5 cursor-pointer border-l border-[var(--t-border)] ${
                deskMode === 'shadow'
                  ? 'bg-[var(--t-accent)] text-[#000000]'
                  : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
              }`}
            >
              <Radio className="w-3 h-3" /> [SHADOW] LIVE RUNNER
            </button>
            <button
              type="button"
              onClick={() => setDeskMode('scan')}
              className={`px-3 py-1.5 text-[10.5px] font-num font-bold flex items-center gap-1.5 cursor-pointer border-l border-[var(--t-border)] ${
                deskMode === 'scan'
                  ? 'bg-[var(--t-accent)] text-[#000000]'
                  : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
              }`}
            >
              <Radar className="w-3 h-3" /> [SCAN] WATCHLIST
            </button>
            <button
              type="button"
              onClick={() => setDeskMode('live')}
              className={`px-3 py-1.5 text-[10.5px] font-num font-bold flex items-center gap-1.5 cursor-pointer border-l border-[var(--t-border)] ${
                deskMode === 'live'
                  ? 'bg-[var(--t-accent)] text-[#000000]'
                  : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
              }`}
            >
              <Radio className="w-3 h-3" /> [LIVE] FEED
            </button>
          </div>

          {replay.killSwitchActive ? (
            <button
              type="button"
              onClick={replay.handleResetKillSwitch}
              className="term-btn-secondary flex items-center gap-1.5 border-[var(--t-warn)] text-[var(--t-warn)]"
            >
              <Lock className="w-3.5 h-3.5" /> Reset Kill Switch
            </button>
          ) : (
            <button
              type="button"
              disabled={!replay.pkg}
              onClick={replay.handleKillSwitch}
              className="term-btn-danger flex items-center gap-1.5 px-3 py-1.5 font-num font-bold text-[11px] disabled:opacity-40"
            >
              <AlertOctagon className="w-3.5 h-3.5" /> KILL SWITCH
            </button>
          )}
        </div>
      </div>

      <PaperMacroGuardPanel
        macroRules={macro.macroRules}
        customMacroLabel={macro.customMacroLabel}
        customMacroStart={macro.customMacroStart}
        customMacroEnd={macro.customMacroEnd}
        customMacroAction={macro.customMacroAction}
        onToggleRule={macro.toggleMacroRule}
        onRemoveRule={macro.removeMacroRule}
        onLabelChange={macro.setCustomMacroLabel}
        onStartChange={macro.setCustomMacroStart}
        onEndChange={macro.setCustomMacroEnd}
        onActionChange={macro.setCustomMacroAction}
        onAddRule={macro.addCustomMacroRule}
      />

      {deskMode === 'live' && (
        <PaperLiveFeedMode
          strategies={visibleStrategies}
          strategyId={strategyId}
          onStrategyChange={setStrategyId}
          selectedStrategy={selectedStrategy}
          selectedVersion={selectedVersion}
          initialCapital={initialCapital}
          killSwitchActive={replay.killSwitchActive}
          macroRules={macro.macroRules}
          onHeartbeatUtc={setHeartbeatUtc}
          pushToast={pushToast}
        />
      )}

      {deskMode === 'scan' && (
        <PaperScanMode
          strategyCount={meta.strategies.length}
          scanInterval={scanner.scanInterval}
          scanRunning={scanner.scanRunning}
          scanAuto={scanner.scanAuto}
          scanRows={scanner.scanRows}
          scanUpdatedUtc={scanner.scanUpdatedUtc}
          scanError={scanner.scanError}
          onIntervalChange={scanner.setScanInterval}
          onRunScan={scanner.runLiveScanner}
          onToggleAuto={() => scanner.setScanAuto((v) => !v)}
          onSelectShadow={(row) => {
            setStrategyId(row.strategyId);
            shadow.setShadowSymbol(row.symbol);
            shadow.setShadowInterval(row.interval as '5m' | '15m' | '1h');
            setDeskMode('shadow');
          }}
        />
      )}

      {deskMode === 'shadow' && (
        <PaperShadowMode
          strategies={meta.strategies}
          runs={meta.runs}
          strategyId={strategyId}
          shadowSymbol={shadow.shadowSymbol}
          shadowInterval={shadow.shadowInterval}
          baselineRun={baselineRun}
          orderQty={orderQty}
          limits={limits}
          shadowPolling={shadow.shadowPolling}
          shadowAutoPoll={shadow.shadowAutoPoll}
          shadowError={shadow.shadowError}
          shadowStats={shadow.shadowStats}
          shadowLog={shadow.shadowLog}
          staleFeedInjected={staleFeedInjected}
          onStrategyChange={setStrategyId}
          onSymbolChange={shadow.setShadowSymbol}
          onIntervalChange={shadow.setShadowInterval}
          onBaselineChange={setBaselineRunId}
          onOrderQtyChange={setOrderQty}
          onMaxOrderQtyChange={(qty) => setLimits((prev) => ({ ...prev, maxOrderQty: qty }))}
          onPoll={shadow.pollShadowLiveFeed}
          onToggleAutoPoll={() => shadow.setShadowAutoPoll((v) => !v)}
          onToggleStaleFault={() => setStaleFeedInjected((v) => !v)}
        />
      )}

      {deskMode === 'replay' && (
        <PaperReplayMode
          envMode={envMode}
          isCfd={isCfd}
          visibleStrategies={visibleStrategies}
          visibleDatasets={visibleDatasets}
          visibleInstruments={visibleInstruments}
          strategyId={strategyId}
          datasetId={datasetId}
          selectedInstrument={selectedInstrument}
          orderQty={orderQty}
          initialCapital={initialCapital}
          limits={limits}
          pkg={replay.pkg}
          bars={replay.bars}
          cursorIdx={replay.cursorIdx}
          playing={replay.playing}
          speed={replay.speed}
          staleFeedInjected={staleFeedInjected}
          killSwitchActive={replay.killSwitchActive}
          equityPoints={replay.equityPoints}
          riskEvents={replay.riskEvents}
          auditEvents={replay.auditEvents}
          posState={replay.posState}
          liveEquity={replay.liveEquity}
          realisedPnl={replay.realisedPnl}
          unrealisedPnl={replay.unrealisedPnl}
          sessionOrders={replay.sessionOrders}
          allowedCount={replay.allowedCount}
          blockedCount={replay.blockedCount}
          tradesClosed={replay.tradesClosed}
          heartbeatUtc={heartbeatUtc}
          onStrategyChange={setStrategyId}
          onDatasetChange={setDatasetId}
          onInstrumentChange={setInstrumentId}
          onOrderQtyChange={setOrderQty}
          onInitialCapitalChange={setInitialCapital}
          onLimitsChange={setLimits}
          onSealPackage={replay.handleSealPackage}
          onTogglePlay={() => {
            if (!replay.pkg) return;
            const next = !replay.playing;
            replay.setPlaying(next);
            replay.appendAudit(
              replay.pkg.packageId,
              next ? 'REPLAY_STARTED' : 'REPLAY_PAUSED',
              `${next ? 'Resumed' : 'Paused'} replay at bar ${replay.cursorIdx}.`
            );
          }}
          onStep={replay.stepOneBar}
          onReset={() => replay.pkg && replay.resetReplayEngine(replay.pkg, replay.bars)}
          onSpeedChange={replay.setSpeed}
          onToggleStaleFault={() => {
            const next = !staleFeedInjected;
            setStaleFeedInjected(next);
            if (next && replay.pkg) {
              replay.appendAudit(
                replay.pkg.packageId,
                'STALE_FEED_TRIGGERED',
                'Simulated stale market data feed fault injected (>30s).'
              );
            }
          }}
        />
      )}
    </div>
  );
};
