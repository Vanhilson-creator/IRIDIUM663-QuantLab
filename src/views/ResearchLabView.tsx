import React, { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { CandlestickChart } from '../components/CandlestickChart';
import { SmallSampleBanner } from '../components/terminal';
import {
  computeCrossCorrelationMatrix,
  computeResearchSummary,
} from '../core/researchEngine';
import { computePairsAnalysis } from '../core/pairsEngine';
import { annualisationBarsPerYear } from '../core/math';
import { Bar as OhlcBar, Hypothesis } from '../types/quant';
import { ResearchDistributionsTab } from './research/ResearchDistributionsTab';
import { ResearchEventsTab, ResearchSeasonalityTab } from './research/ResearchSeasonalityAndEvents';
import { ResearchCorrelationTab, ResearchHypothesesTab } from './research/ResearchCorrelationAndHyp';
import { ResearchPairsTab, ResearchQuadTab } from './research/ResearchPairsAndQuad';

type ResearchTab = 'distributions' | 'seasonality' | 'events' | 'correlation' | 'hypotheses' | 'quad' | 'pairs';

export interface ResearchLabViewProps {
  envMode?: 'futures' | 'cfd';
}

export const ResearchLabView: React.FC<ResearchLabViewProps> = ({ envMode = 'futures' }) => {
  const {
    meta,
    activeDatasetId,
    setActiveDatasetId,
    getBars,
    addHypothesis,
    updateHypothesisStatus,
  } = useWorkspace();

  const isCfdDataset = (ds: typeof meta.datasets[number]): boolean => {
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

  const visibleDatasets = useMemo(
    () => (envMode === 'cfd' ? meta.datasets.filter(isCfdDataset) : meta.datasets),
    [envMode, meta.datasets, meta.instruments]
  );

  const visibleHypotheses = useMemo(() => {
    if (envMode !== 'cfd') return meta.hypotheses;
    const cfdDsIds = new Set(visibleDatasets.map((d) => d.id));
    const cfdInstIds = new Set(meta.instruments.filter((i) => i.assetClass === 'cfd').map((i) => i.id));
    return meta.hypotheses.filter(
      (h) => cfdDsIds.has(h.datasetId) || cfdInstIds.has(h.instrumentId)
    );
  }, [envMode, meta.hypotheses, visibleDatasets, meta.instruments]);

  const [tab, setTab] = useState<ResearchTab>('distributions');
  const [bars, setBars] = useState<OhlcBar[]>([]);
  const [quadIds, setQuadIds] = useState<[string, string, string, string]>(() => [
    visibleDatasets[0]?.id || '',
    visibleDatasets[1]?.id || visibleDatasets[0]?.id || '',
    visibleDatasets[2]?.id || visibleDatasets[0]?.id || '',
    visibleDatasets[3]?.id || visibleDatasets[0]?.id || '',
  ]);
  const [quadBars, setQuadBars] = useState<Record<string, OhlcBar[]>>({});
  const [pairAId, setPairAId] = useState<string>(() => visibleDatasets[0]?.id || '');
  const [pairBId, setPairBId] = useState<string>(() => visibleDatasets[1]?.id || visibleDatasets[0]?.id || '');
  const [pairBarsA, setPairBarsA] = useState<OhlcBar[]>([]);
  const [pairBarsB, setPairBarsB] = useState<OhlcBar[]>([]);
  const [pairZWindow, setPairZWindow] = useState(40);
  const [pairEntryZ, setPairEntryZ] = useState(2.0);
  const [pairExitZ, setPairExitZ] = useState(0.25);
  const [pairStopZ, setPairStopZ] = useState(3.5);
  const [pairFee, setPairFee] = useState(envMode === 'cfd' ? 0 : 1.25);
  const [eventThreshBps, setEventThreshBps] = useState(25);
  const [eventHorizon, setEventHorizon] = useState(6);
  const [corrData, setCorrData] = useState<{
    labels: string[];
    matrix: Array<Array<number | null>>;
    overlapCounts: Array<Array<number>>;
  } | null>(null);

  const [hypTitle, setHypTitle] = useState('');
  const [hypStatement, setHypStatement] = useState('');

  const dataset = visibleDatasets.find((d) => d.id === activeDatasetId) || visibleDatasets[0];

  useEffect(() => {
    if (visibleDatasets.length === 0) return;
    if (!visibleDatasets.some((d) => d.id === pairAId)) setPairAId(visibleDatasets[0].id);
    if (!visibleDatasets.some((d) => d.id === pairBId)) setPairBId(visibleDatasets[1]?.id || visibleDatasets[0].id);
    setQuadIds((prev) => [
      visibleDatasets.some((d) => d.id === prev[0]) ? prev[0] : visibleDatasets[0].id,
      visibleDatasets.some((d) => d.id === prev[1]) ? prev[1] : visibleDatasets[1]?.id || visibleDatasets[0].id,
      visibleDatasets.some((d) => d.id === prev[2]) ? prev[2] : visibleDatasets[2]?.id || visibleDatasets[0].id,
      visibleDatasets.some((d) => d.id === prev[3]) ? prev[3] : visibleDatasets[3]?.id || visibleDatasets[0].id,
    ]);
  }, [visibleDatasets, pairAId, pairBId]);

  useEffect(() => {
    let mounted = true;
    if (!dataset) {
      setBars([]);
      return;
    }
    getBars(dataset.id).then((b) => {
      if (mounted) setBars(b);
    });
    return () => {
      mounted = false;
    };
  }, [dataset, getBars]);

  useEffect(() => {
    if (tab !== 'quad') return;
    let mounted = true;
    const uniqueIds = Array.from(new Set(quadIds.filter(Boolean)));
    Promise.all(uniqueIds.map(async (id) => [id, await getBars(id)] as const)).then((entries) => {
      if (!mounted) return;
      setQuadBars((prev) => {
        const next = { ...prev };
        for (const [id, loaded] of entries) next[id] = loaded;
        return next;
      });
    });
    return () => {
      mounted = false;
    };
  }, [tab, quadIds, getBars]);

  useEffect(() => {
    if (tab !== 'pairs') return;
    let mounted = true;
    Promise.all([
      pairAId ? getBars(pairAId) : Promise.resolve([]),
      pairBId ? getBars(pairBId) : Promise.resolve([]),
    ]).then(([a, b]) => {
      if (!mounted) return;
      setPairBarsA(a);
      setPairBarsB(b);
    });
    return () => {
      mounted = false;
    };
  }, [tab, pairAId, pairBId, getBars]);

  const pairsResult = useMemo(() => {
    if (tab !== 'pairs' || pairBarsA.length < 30 || pairBarsB.length < 30) return null;
    return computePairsAnalysis(pairBarsA, pairBarsB, {
      zWindow: pairZWindow,
      entryZ: pairEntryZ,
      exitZ: pairExitZ,
      stopZ: pairStopZ,
      feePerLeg: pairFee,
      notionalPerLeg: 25_000,
    });
  }, [tab, pairBarsA, pairBarsB, pairZWindow, pairEntryZ, pairExitZ, pairStopZ, pairFee]);

  useEffect(() => {
    if (tab !== 'correlation') return;
    let mounted = true;
    (async () => {
      const items: Array<{ label: string; bars: OhlcBar[] }> = [];
      const seen = new Map<string, number>();
      for (const ds of visibleDatasets.slice(0, 6)) {
        const b = await getBars(ds.id);
        if (b.length > 10) {
          const base = ds.status === 'flagged' ? `${ds.symbol} ${ds.timeframe} (QA)` : `${ds.symbol} ${ds.timeframe}`;
          const count = (seen.get(base) || 0) + 1;
          seen.set(base, count);
          items.push({ label: count > 1 ? `${base} v${ds.version}` : base, bars: b });
        }
      }
      if (mounted) setCorrData(items.length >= 2 ? computeCrossCorrelationMatrix(items) : null);
    })();
    return () => {
      mounted = false;
    };
  }, [tab, visibleDatasets, getBars]);

  const summary = useMemo(() => {
    if (!dataset || bars.length < 10) return null;
    const { factor } = annualisationBarsPerYear(dataset.timeframe);
    return computeResearchSummary(bars, factor, eventThreshBps, eventHorizon);
  }, [bars, dataset, eventThreshBps, eventHorizon]);

  const handleAddHyp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hypTitle.trim() || !hypStatement.trim() || !dataset) return;
    addHypothesis({
      title: hypTitle.trim(),
      statement: hypStatement.trim(),
      instrumentId: dataset.instrumentId,
      datasetId: dataset.id,
      status: 'open',
      evidenceSummary: 'Recorded prior to confirmatory backtesting (Blueprint §5.1).',
      linkedRunIds: [],
    });
    setHypTitle('');
    setHypStatement('');
  };

  const tabs: Array<[ResearchTab, string]> = [
    ['distributions', 'Distributions'],
    ['seasonality', 'Seasonality'],
    ['events', 'Event Study'],
    ['correlation', 'Correlation'],
    ['hypotheses', `Hypotheses (${visibleHypotheses.length})`],
    ['quad', '2×2 Quad'],
    ['pairs', 'Pairs / StatArb'],
  ];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--t-panel)] border border-[var(--t-border)] px-2.5 py-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-num text-[11px] font-bold text-[var(--t-accent)]">[RES]</span>
            <h1 className="text-[12.5px] font-bold uppercase tracking-[0.04em] text-[var(--t-text)]">
              {envMode === 'cfd' ? 'CFD Quantitative Research Lab' : 'Quantitative Research Lab'}
            </h1>
            {envMode === 'cfd' && (
              <span className="font-num text-[9.5px] font-bold px-1.5 py-0.5 border border-[var(--t-cyan)] text-[var(--t-cyan)]">
                CFD
              </span>
            )}
          </div>
          <p className="text-[10.5px] text-[var(--t-muted)]">
            Exploratory statistics, intraday seasonality, impulse event studies, cross-correlations, and pre-test hypotheses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTab((prev) => (prev === 'pairs' ? 'distributions' : 'pairs'))}
            className={tab === 'pairs' ? 'term-btn-primary' : 'term-btn-secondary'}
          >
            [PAIRS] {tab === 'pairs' ? 'ACTIVE' : 'STAT ARB'}
          </button>
          <button
            type="button"
            onClick={() => setTab((prev) => (prev === 'quad' ? 'distributions' : 'quad'))}
            className={tab === 'quad' ? 'term-btn-primary' : 'term-btn-secondary'}
          >
            [QUAD] {tab === 'quad' ? 'ACTIVE' : '2×2 DESK'}
          </button>
          <select
            value={dataset?.id || ''}
            onChange={(e) => setActiveDatasetId(e.target.value)}
            className="term-input"
          >
            {visibleDatasets.length === 0 ? (
              <option value="">{envMode === 'cfd' ? 'No CFD datasets loaded' : 'No datasets loaded'}</option>
            ) : (
              visibleDatasets.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))
            )}
          </select>
        </div>
      </div>

      {visibleDatasets.length === 0 && (
        <SmallSampleBanner
          count={0}
          insufficient
          reason={
            envMode === 'cfd'
              ? 'Pull Dukascopy, MT5, or CSV data in F2 DATA to run CFD research.'
              : 'No datasets loaded.'
          }
        />
      )}

      {tab !== 'quad' && tab !== 'pairs' && dataset && (
        <div className="bg-[var(--t-bg)] border border-[var(--t-border)]">
          <CandlestickChart
            bars={bars.slice(-360)}
            symbol={dataset.symbol}
            timeframe={dataset.timeframe}
            timezone={dataset.timezone}
            sourceLabel={
              dataset.provider === 'dukascopy-node'
                ? 'Dukascopy BID (last 360 bars)'
                : dataset.provider === 'mt5-bridge'
                ? 'MT5 Bridge (last 360 bars)'
                : dataset.sourceType === 'synthetic'
                ? 'Synthetic Benchmark (last 360 bars)'
                : 'Imported CSV (last 360 bars)'
            }
            height={320}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center border border-[var(--t-border)] bg-[var(--t-panel-alt)] w-fit">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-2.5 py-1 text-[10.5px] font-bold uppercase border-r border-[var(--t-rule)] last:border-r-0 cursor-pointer ${
              tab === id
                ? 'bg-[var(--t-accent)] text-[var(--t-accent-text)]'
                : 'text-[var(--t-muted)] hover:text-[var(--t-text)] hover:bg-[var(--t-row-hover)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'pairs' && (
        <ResearchPairsTab
          visibleDatasets={visibleDatasets}
          pairAId={pairAId}
          setPairAId={setPairAId}
          pairBId={pairBId}
          setPairBId={setPairBId}
          pairZWindow={pairZWindow}
          setPairZWindow={setPairZWindow}
          pairEntryZ={pairEntryZ}
          setPairEntryZ={setPairEntryZ}
          pairExitZ={pairExitZ}
          setPairExitZ={setPairExitZ}
          pairStopZ={pairStopZ}
          setPairStopZ={setPairStopZ}
          pairFee={pairFee}
          setPairFee={setPairFee}
          pairsResult={pairsResult}
        />
      )}

      {tab === 'quad' && (
        <ResearchQuadTab
          visibleDatasets={visibleDatasets}
          quadIds={quadIds}
          setQuadIds={setQuadIds}
          quadBars={quadBars}
        />
      )}

      {tab === 'distributions' && summary && (
        <ResearchDistributionsTab summary={summary} dataset={dataset} />
      )}

      {tab === 'seasonality' && summary && (
        <ResearchSeasonalityTab summary={summary} />
      )}

      {tab === 'events' && summary && (
        <ResearchEventsTab
          summary={summary}
          eventThreshBps={eventThreshBps}
          setEventThreshBps={setEventThreshBps}
          eventHorizon={eventHorizon}
          setEventHorizon={setEventHorizon}
        />
      )}

      {tab === 'correlation' && (
        <ResearchCorrelationTab corrData={corrData} datasetCount={visibleDatasets.length} />
      )}

      {tab === 'hypotheses' && (
        <ResearchHypothesesTab
          hypotheses={visibleHypotheses}
          hypTitle={hypTitle}
          setHypTitle={setHypTitle}
          hypStatement={hypStatement}
          setHypStatement={setHypStatement}
          onAddHyp={handleAddHyp}
          onUpdateStatus={(id, status: Hypothesis['status']) => updateHypothesisStatus(id, status)}
          envMode={envMode}
          hasDataset={!!dataset}
        />
      )}
    </div>
  );
};
