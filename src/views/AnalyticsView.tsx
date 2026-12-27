import React, { useEffect, useMemo, useState } from 'react';
import { mergeById } from '../core/deskScope';
import { useWorkspace } from '../context/WorkspaceContext';
import { DataRunHealthPanel, Panel } from '../components/terminal';
import { buildTearSheetHtml } from '../core/stressEngine';
import { PropDrawdownMode } from '../core/propSimEngine';
import { downloadTextFile, tradesToCsv } from '../core/reportExporter';
import {
  loadTradeJournal,
  saveTradeJournal,
  tradeJournalKey,
  TradeJournalMap,
} from '../core/pnlCalendar';
import { BacktestRunArtifacts, Bar as OhlcBar, Trade } from '../types/quant';
import { AnalyticsTab, LedgerSub } from './analytics/analyticsShared';
import { useAnalyticsDerived } from './analytics/useAnalyticsDerived';
import { AnalyticsHeader } from './analytics/AnalyticsHeader';
import { AnalyticsPerformanceTab } from './analytics/AnalyticsPerformanceTab';
import { AnalyticsEdgePanels } from './analytics/AnalyticsEdgePanels';
import { AnalyticsBreakdownsTab } from './analytics/AnalyticsBreakdownsTab';
import { AnalyticsCalendarTab, AnalyticsChartMapTab } from './analytics/AnalyticsCalendarAndMap';
import {
  AnalyticsPropTab,
  AnalyticsSizingTab,
  AnalyticsStressTab,
} from './analytics/AnalyticsSizingStressProp';
import { AnalyticsCompareTab, AnalyticsLedgerTab } from './analytics/AnalyticsLedgerAndCompare';
import { InstitutionalDashboardTab } from './analytics/InstitutionalDashboardTab';
import { AnalyticsGlossaryTab } from './analytics/AnalyticsGlossaryTab';
import { ConfidenceTab } from './analytics/ConfidenceTab';
import { EvidenceScorecardTab } from './analytics/EvidenceScorecardTab';
import { PitchDeckTab } from './analytics/pitch/PitchDeckTab';

export interface AnalyticsViewProps {
  envMode?: 'futures' | 'cfd' | 'equity';
  onOpenReports?: () => void;
  onOpenBacktests?: () => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  envMode = 'futures',
  onOpenReports,
  onOpenBacktests,
}) => {
  const { meta, selectedRunId, setSelectedRunId, getArtifacts, getBars, setNavScreen } = useWorkspace();
  const [tab, setTab] = useState<AnalyticsTab>('institutional');
  const [ledgerSub, setLedgerSub] = useState<LedgerSub>('trades');
  const [artifacts, setArtifacts] = useState<BacktestRunArtifacts | null>(null);
  const [datasetBars, setDatasetBars] = useState<OhlcBar[]>([]);
  const [replayTrade, setReplayTrade] = useState<Trade | null>(null);
  const [compareRunId, setCompareRunId] = useState<string>('');
  const [compareArtifacts, setCompareArtifacts] = useState<BacktestRunArtifacts | null>(null);
  const [showBenchmark, setShowBenchmark] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [tradePage, setTradePage] = useState(0);
  const [targetRiskPct, setTargetRiskPct] = useState(1.0);
  const [stopRiskDollars, setStopRiskDollars] = useState(250);
  const [propAccount, setPropAccount] = useState(50_000);
  const [propTarget, setPropTarget] = useState(3_000);
  const [propMaxDd, setPropMaxDd] = useState(2_000);
  const [propDailyLoss, setPropDailyLoss] = useState(1_000);
  const [propDdMode, setPropDdMode] = useState<PropDrawdownMode>('trailing_eod');
  const [propMaxDays, setPropMaxDays] = useState(40);
  const [propPaths, setPropPaths] = useState(800);
  const [journal, setJournal] = useState<TradeJournalMap>(() => loadTradeJournal());
  const [tagFilter, setTagFilter] = useState<string>('ALL');
  const [journalTradeId, setJournalTradeId] = useState<string | null>(null);
  const [sizingMaxDdPct, setSizingMaxDdPct] = useState<number>(6.0);
  const [mapOrbMin, setMapOrbMin] = useState<number>(15);
  const [mapWindowBars, setMapWindowBars] = useState<number>(280);

  const isCfdRecord = (r: (typeof meta.runs)[number]): boolean => {
    if (r.spreadSource !== undefined) return true;
    const instMatch = meta.instruments.find((i) => i.id === r.instrumentId);
    return instMatch?.assetClass === 'cfd';
  };
  const isEquityRecord = (r: (typeof meta.runs)[number]): boolean => {
    if (r.assetClass === 'equity' || r.assetClass === 'etf' || r.alpacaFeed !== undefined || r.equityExecutionSummary !== undefined) return true;
    const instMatch = meta.instruments.find((i) => i.id === r.instrumentId);
    return instMatch?.assetClass === 'equity' || instMatch?.assetClass === 'etf';
  };

  const visibleRuns = useMemo(() => {
    if (envMode === 'cfd') return meta.runs.filter(isCfdRecord);
    if (envMode === 'equity') return meta.runs.filter(isEquityRecord);
    return meta.runs.filter((r) => !isCfdRecord(r) && !isEquityRecord(r));
  }, [envMode, meta.runs, meta.instruments]);

  const run = visibleRuns.find((r) => r.id === selectedRunId) || visibleRuns[0];
  const compareRun = visibleRuns.find((r) => r.id === compareRunId);
  const runInst = useMemo(
    () => (run ? meta.instruments.find((i) => i.id === run.instrumentId) || meta.instruments[0] : undefined),
    [run, meta.instruments]
  );
  const isCfd = Boolean(envMode === 'cfd' || run?.spreadSource !== undefined || runInst?.assetClass === 'cfd');
  const isEquity = Boolean(!isCfd && (envMode === 'equity' || (run ? isEquityRecord(run) : false)));
  const unitPointValue = useMemo(() => {
    if (run && (run.spreadSource !== undefined || runInst?.assetClass === 'cfd')) {
      const pt = runInst?.pointSize ?? runInst?.tickSize ?? 0.0001;
      const cs = runInst?.contractSize ?? 1;
      return pt * cs > 0 ? pt * cs : runInst?.tickValue || 1;
    }
    if (isEquity) {
      return runInst?.tickSize || 0.01;
    }
    return runInst?.tickValue || 1.25;
  }, [run, runInst, isEquity]);

  const trialRuns = mergeById(meta.runs, meta.retiredTrials?.runs);
  const trialExperiments = mergeById(meta.experiments, meta.retiredTrials?.experiments);
  const experimentTrialsCount =
    trialRuns.length + trialExperiments.reduce((acc, e) => acc + e.variants.length, 0);

  useEffect(() => {
    if (!compareRunId && visibleRuns.length >= 2) {
      const other = visibleRuns.find((r) => r.id !== run?.id);
      if (other) setCompareRunId(other.id);
    }
  }, [visibleRuns, run?.id, compareRunId]);

  useEffect(() => {
    let mounted = true;
    if (!run) {
      setArtifacts(null);
      setDatasetBars([]);
      setReplayTrade(null);
      return;
    }
    getArtifacts(run.id).then((a) => {
      if (mounted) {
        setArtifacts(a);
        setTradePage(0);
        setReplayTrade(null);
      }
    });
    getBars(run.datasetId).then((b) => {
      if (mounted) setDatasetBars(b);
    });
    return () => {
      mounted = false;
    };
  }, [run, getArtifacts, getBars]);

  useEffect(() => {
    if (tab !== 'compare' || !compareRun) return;
    let mounted = true;
    getArtifacts(compareRun.id).then((a) => {
      if (mounted) setCompareArtifacts(a);
    });
    return () => {
      mounted = false;
    };
  }, [tab, compareRun, getArtifacts]);

  const derived = useAnalyticsDerived({
    run,
    compareRun,
    runInst,
    artifacts,
    compareArtifacts,
    datasetBars,
    replayTrade,
    isCfd,
    unitPointValue,
    targetRiskPct,
    stopRiskDollars,
    sizingMaxDdPct,
    mapWindowBars,
    journal,
    propAccount,
    propTarget,
    propMaxDd,
    propDailyLoss,
    propDdMode,
    propMaxDays,
    propPaths,
    experimentTrialsCount,
  });

  const toggleTradeTag = (runId: string, tradeId: string, tag: string) => {
    setJournal((prev) => {
      const k = tradeJournalKey(runId, tradeId);
      const cur = prev[k] || { tags: [], note: '', updatedUtc: '' };
      const nextTags = cur.tags.includes(tag) ? cur.tags.filter((t) => t !== tag) : [...cur.tags, tag];
      const next: TradeJournalMap = { ...prev, [k]: { ...cur, tags: nextTags, updatedUtc: new Date().toISOString() } };
      saveTradeJournal(next);
      return next;
    });
  };

  const updateTradeNote = (runId: string, tradeId: string, note: string) => {
    setJournal((prev) => {
      const k = tradeJournalKey(runId, tradeId);
      const cur = prev[k] || { tags: [], note: '', updatedUtc: '' };
      const next: TradeJournalMap = { ...prev, [k]: { ...cur, note, updatedUtc: new Date().toISOString() } };
      saveTradeJournal(next);
      return next;
    });
  };

  if (!run) {
    return (
      <Panel
        code="ANL"
        title={
          envMode === 'cfd'
            ? 'No CFD Backtest Runs Available'
            : envMode === 'equity'
            ? 'No Equity Backtest Runs Available'
            : 'No Backtest Runs Available'
        }
        collapsible={false}
        maximizable={false}
      >
        <div className="py-10 text-center space-y-3">
          <div className="text-[12px] text-[var(--t-muted)]">
            {envMode === 'cfd'
              ? 'Run a CFD backtest in F4 BTST first to inspect bid/ask performance, spread drag, and swap ledgers.'
              : envMode === 'equity'
              ? 'Run a single-symbol or portfolio equity backtest first to inspect PSR/DSR, holdout status, Pitch Deck, and trade ledgers.'
              : 'Execute a backtest first to inspect performance analytics and trade ledgers.'}
          </div>
          <button
            type="button"
            onClick={() => (onOpenBacktests ? onOpenBacktests() : setNavScreen('backtests'))}
            className="term-btn-primary"
          >
            {envMode === 'cfd' ? 'Open CFD Backtest (F4)' : envMode === 'equity' ? 'Open Equity Backtest' : 'Open Backtests (F5)'}
          </button>
        </div>
      </Panel>
    );
  }

  const m = run.metrics;
  const exportTearSheet = () => {
    const html = buildTearSheetHtml(
      run,
      derived.institutionalDiag?.overfit || null,
      derived.institutionalDiag?.regimes || null,
      derived.stressRows
    );
    downloadTextFile(`${run.id}_IC_TearSheet.html`, html, 'text/html');
  };

  const filteredTrades = (artifacts?.trades || []).filter((t) => {
    const q = searchTerm.toLowerCase();
    const matchesSearch =
      !q || t.id.toLowerCase().includes(q) || t.exitReason.toLowerCase().includes(q) || t.side.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (tagFilter === 'ALL') return true;
    const entry = journal[tradeJournalKey(run.id, t.id)];
    if (tagFilter === '__TAGGED__') return Boolean(entry && (entry.tags.length > 0 || entry.note.trim()));
    return Boolean(entry && entry.tags.includes(tagFilter));
  });
  const pageSize = 25;
  const pagedTrades = filteredTrades.slice(tradePage * pageSize, (tradePage + 1) * pageSize);

  return (
    <div className="space-y-3">
      <AnalyticsHeader
        run={run}
        visibleRuns={visibleRuns}
        tradeCount={artifacts?.trades.length || 0}
        isCfd={isCfd}
        totalSwap={derived.totalSwap}
        tab={tab}
        onSelectRun={setSelectedRunId}
        onSelectTab={setTab}
        onDownloadCsv={() => artifacts && downloadTextFile(`${run.id}_trades.csv`, tradesToCsv(artifacts.trades), 'text/csv')}
        onDownloadTearSheet={exportTearSheet}
        onOpenReports={() => (onOpenReports ? onOpenReports() : setNavScreen('reports'))}
      />

      <DataRunHealthPanel
        key={`analytics-health-${run.id}`}
        healthReport={run.metrics.healthReport}
        reconciliation={run.metrics.reconciliation}
        legacyReconciled={run.metrics.reconciled}
        legacyDiffCents={run.metrics.reconciliationDiffCents}
        compact
      />

      {tab === 'institutional' && (
        <InstitutionalDashboardTab
          run={run}
          artifacts={artifacts}
          isCfd={isCfd}
          showBenchmark={showBenchmark}
          onToggleBenchmark={setShowBenchmark}
        />
      )}

      {tab === 'confidence' && (
        <ConfidenceTab
          run={run}
          artifacts={artifacts}
          bars={datasetBars}
          runs={meta.runs}
          experiments={meta.experiments}
          trialRuns={trialRuns}
          trialExperiments={trialExperiments}
          isCfd={isCfd}
          tickValue={unitPointValue}
          datasetRowCount={
            meta.datasets.find((d) => d.id === run.datasetId)?.rowCount || datasetBars.length
          }
        />
      )}

      {tab === 'scorecard' && (
        <EvidenceScorecardTab
          run={run}
          artifacts={artifacts}
          bars={datasetBars}
          runs={meta.runs}
          experiments={meta.experiments}
          trialRuns={trialRuns}
          trialExperiments={trialExperiments}
          isCfd={isCfd}
          tickValue={unitPointValue}
        />
      )}

      {tab === 'pitch' && (
        <PitchDeckTab
          run={run}
          strategy={meta.strategies.find((s) => s.id === run.strategyId)}
          dataset={meta.datasets.find((d) => d.id === run.datasetId)}
          artifacts={artifacts}
          bars={datasetBars}
          runs={meta.runs}
          experiments={meta.experiments}
          trialRuns={trialRuns}
          trialExperiments={trialExperiments}
          isCfd={isCfd}
          tickValue={unitPointValue}
        />
      )}

      {tab === 'glossary' && <AnalyticsGlossaryTab />}

      {tab === 'chartmap' && (
        <AnalyticsChartMapTab
          runId={run.id}
          symbol={run.symbol}
          timeframe={run.timeframe}
          mapOrbMin={mapOrbMin}
          mapWindowBars={mapWindowBars}
          fullChartOverlay={derived.fullChartOverlay}
          onChangeOrbMin={setMapOrbMin}
          onChangeWindowBars={setMapWindowBars}
        />
      )}

      {tab === 'sizing' && derived.sizingSweep && (
        <AnalyticsSizingTab
          initialCapital={run.config.initialCapital}
          sizingMaxDdPct={sizingMaxDdPct}
          onChangeSizingMaxDdPct={setSizingMaxDdPct}
          sizingSweep={derived.sizingSweep}
        />
      )}

      {tab === 'calendar' && <AnalyticsCalendarTab pnlCalendar={derived.pnlCalendar} />}

      {tab === 'prop' && (
        <AnalyticsPropTab
          propAccount={propAccount}
          propTarget={propTarget}
          propMaxDd={propMaxDd}
          propDailyLoss={propDailyLoss}
          propDdMode={propDdMode}
          propMaxDays={propMaxDays}
          propPaths={propPaths}
          onSetAccount={setPropAccount}
          onSetTarget={setPropTarget}
          onSetMaxDd={setPropMaxDd}
          onSetDailyLoss={setPropDailyLoss}
          onSetDdMode={setPropDdMode}
          onSetMaxDays={setPropMaxDays}
          onSetPaths={setPropPaths}
          propResult={derived.propResult}
        />
      )}

      {tab === 'stress' && <AnalyticsStressTab stressRows={derived.stressRows} onExportTearSheet={exportTearSheet} />}

      {tab === 'performance' && (
        <AnalyticsPerformanceTab
          run={run}
          artifacts={artifacts}
          eqChartData={derived.eqChartData}
          pnlHistogram={derived.pnlHistogram}
          monthlyBreakdown={derived.breakdowns?.byMonth || []}
          institutionalDiag={derived.institutionalDiag}
          showBenchmark={showBenchmark}
          onToggleBenchmark={setShowBenchmark}
        >
          <AnalyticsEdgePanels
            isCfd={isCfd}
            unitPointValue={unitPointValue}
            winRatePct={m.winRatePct}
            payoffRatio={m.payoffRatio}
            targetRiskPct={targetRiskPct}
            stopRiskDollars={stopRiskDollars}
            onChangeTargetRiskPct={setTargetRiskPct}
            onChangeStopRiskDollars={setStopRiskDollars}
            sizingStats={derived.sizingStats}
            slippageSweep={derived.slippageSweep}
            rollingEdge={derived.rollingEdge}
          />
        </AnalyticsPerformanceTab>
      )}

      {tab === 'breakdowns' && derived.breakdowns && (
        <AnalyticsBreakdownsTab
          breakdowns={derived.breakdowns}
          regimes={derived.institutionalDiag?.regimes || null}
          sessionHeatmap={derived.sessionHeatmap}
          tradeAttribution={derived.tradeAttribution}
        />
      )}

      {tab === 'ledger' && artifacts && (
        <AnalyticsLedgerTab
          run={run}
          artifacts={artifacts}
          isCfd={isCfd}
          totalSwap={derived.totalSwap}
          ledgerSub={ledgerSub}
          onSelectLedgerSub={setLedgerSub}
          searchTerm={searchTerm}
          onChangeSearch={setSearchTerm}
          tagFilter={tagFilter}
          onChangeTagFilter={setTagFilter}
          journal={journal}
          journalTradeId={journalTradeId}
          onSetJournalTradeId={setJournalTradeId}
          onToggleTradeTag={toggleTradeTag}
          onUpdateTradeNote={updateTradeNote}
          tagExpectancy={derived.tagExpectancy}
          replayTrade={replayTrade}
          replayWindow={derived.replayWindow}
          onSetReplayTrade={setReplayTrade}
          mapOrbMin={mapOrbMin}
          filteredTrades={filteredTrades}
          pagedTrades={pagedTrades}
          tradePage={tradePage}
          pageSize={pageSize}
          onChangeTradePage={setTradePage}
        />
      )}

      {tab === 'compare' && (
        <AnalyticsCompareTab
          run={run}
          compareRun={compareRun}
          allRuns={meta.runs}
          compareRunId={compareRunId}
          onSelectCompareRun={setCompareRunId}
          compareSeries={derived.compareSeries}
        />
      )}
    </div>
  );
};
