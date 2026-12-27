import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { fetchAndBuildAlpacaDataset } from '../core/alpacaAutoPull';
import {
  BacktestConfig,
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar,
  DatasetManifest,
  Experiment,
  GoldenTestResult,
  Hypothesis,
  Instrument,
  NavScreen,
  PromotionStage,
  ResearchReport,
  Strategy,
  StrategyParamDef,
  WorkspaceMetadata,
  WorkspaceSettings,
} from '../types/quant';
import {
  computeDatasetFingerprint,
  DEFAULT_CONTRACTS,
  DEFAULT_INSTRUMENTS,
  generateSeedDatasets,
} from '../core/dataEngine';
import {
  AutoCollectorJob,
  CleaningOptions,
  CollectorRunLogEntry,
  createCollectorId,
  DEFAULT_CLEANING_OPTIONS,
  loadAutoCollectors,
  loadCollectorLog,
  mergeIncrementalBars,
  saveAutoCollectors,
  saveCollectorLog,
} from '../core/dataHygiene';
import { createSeedStrategies } from '../core/strategies';
import { STAGE2_PRESET_IDS } from '../core/strategyPresets';
import {
  buildSpecReadback,
  hashStrategySpec,
  type UnifiedStrategySpec,
} from '../core/strategySpec';
import { loadVerified5mFuturesSnapshot } from '../core/quantDiagnostics';
import { runBacktest, RunBacktestOutput } from '../core/backtestEngine';
import { getOrCreateHoldoutLock } from '../core/analytics/holdoutLock';
import { runAllGoldenTests } from '../core/goldenTests';
import { ENGINE_VERSION, fastHashHex, isRthEastern, makeId, roundToTick } from '../core/math';
import {
  clearAllRunArtifacts,
  clearAllStorage,
  createWorkspaceBackup,
  deleteDatasetBars,
  deleteDeskSnapshotRecord,
  deleteRunArtifacts,
  DeskSnapshot,
  DeskSnapshotSummary,
  listDeskSnapshotSummaries,
  loadDatasetBars,
  loadDeskSnapshotRecord,
  loadRunArtifacts,
  loadWorkspaceMeta,
  restoreWorkspaceBackup,
  saveDatasetBars,
  saveDeskSnapshotRecord,
  saveRunArtifacts,
  saveWorkspaceMeta,
  BackupBundle,
} from '../core/storage';

import { ALL_DESKS, DESK_LABEL, Desk, deskOf, deskOfCollector, inScope, mergeById, splitWorkspace } from '../core/deskScope';

const KEY_KILL_SWITCH = 'iridium663_kill_switch_v1';

// '1' is the value written by earlier versions, which halted every desk.
function loadHaltedDesks(): Desk[] {
  try {
    const raw = localStorage.getItem(KEY_KILL_SWITCH);
    if (!raw) return [];
    return raw === '1' ? ALL_DESKS : ALL_DESKS.filter((d) => raw.split(',').includes(d));
  } catch {
    return [];
  }
}

function storeHaltedDesks(desks: Desk[]) {
  try {
    if (desks.length) localStorage.setItem(KEY_KILL_SWITCH, desks.join(','));
    else localStorage.removeItem(KEY_KILL_SWITCH);
  } catch {
    // ignore
  }
}
const KEY_CLEAN_SLATE = 'iridium663_clean_slate_v1';

export interface ActiveJobState {
  id: string;
  label: string;
  kind: 'backtest' | 'optimization';
  processed: number;
  total: number;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

interface WorkspaceContextValue {
  ready: boolean;
  meta: WorkspaceMetadata;
  navScreen: NavScreen;
  setNavScreen: (screen: NavScreen) => void;
  activeInstrumentId: string;
  setActiveInstrumentId: (id: string) => void;
  activeDatasetId: string;
  setActiveDatasetId: (id: string) => void;
  selectedRunId: string;
  setSelectedRunId: (id: string) => void;
  goldenResults: GoldenTestResult[];
  runGoldenVerification: () => void;
  activeJob: ActiveJobState | null;
  cancelActiveJob: () => void;
  killSwitchActive: boolean;
  killSwitchSeq: number;
  haltedDesks: Desk[];
  setActiveDesk: (desk: Desk) => void;
  engageGlobalKillSwitch: (desks?: Desk[]) => void;
  releaseGlobalKillSwitch: () => void;
  deskSnapshots: DeskSnapshotSummary[];
  saveDeskSnapshot: (name?: string, desks?: Desk[]) => Promise<DeskSnapshotSummary>;
  restoreDeskSnapshot: (id: string) => Promise<boolean>;
  deleteDeskSnapshot: (id: string) => Promise<void>;
  clearWorkspaceForFreshStart: (opts?: {
    saveSnapshotFirst?: boolean;
    snapshotName?: string;
    removeAutoCollectors?: boolean; desks?: Desk[];
  }) => Promise<void>;
  toasts: ToastMessage[];
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;

  // Data helpers
  getBars: (datasetId: string) => Promise<Bar[]>;
  getArtifacts: (runId: string) => Promise<BacktestRunArtifacts | null>;
  addDataset: (manifest: DatasetManifest, bars: Bar[]) => Promise<void>;
  upsertDataset: (manifest: DatasetManifest, bars: Bar[], silent?: boolean) => Promise<void>;
  deleteDataset: (datasetId: string) => Promise<{ ok: boolean; reason?: string }>;
  updateInstrument: (instrument: Instrument) => void;

  // Auto-Collector & Hygiene Scheduler
  autoCollectors: AutoCollectorJob[];
  collectorLog: CollectorRunLogEntry[];
  collectorBusyId: string | null;
  addAutoCollector: (opts: {
    symbol: string;
    interval: '1m' | '5m' | '15m' | '1h' | '1d';
    range: '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y' | '2y';
    cadenceMin: number;
    cleaningOptions?: CleaningOptions;
    provider?: 'yahoo' | 'alpaca';
    alpacaFeed?: 'sip' | 'delayed_sip' | 'iex';
    alpacaAdjustment?: 'raw' | 'split' | 'dividend' | 'spin-off' | 'all';
    equitySession?: 'RTH' | 'ETH';
  }) => AutoCollectorJob;
  toggleAutoCollector: (id: string) => void;
  removeAutoCollector: (id: string) => void;
  clearCollectorLog: () => void;
  runCollectorNow: (id: string, silent?: boolean) => Promise<void>;

  // Strategy helpers
  savePythonStrategy: (name: string, code: string, m: Record<string, any>) => void;
  saveStrategyVersion: (
    strategyId: string,
    code: string,
    paramsSchema: StrategyParamDef[],
    warmupBars: number,
    changelog: string,
    assumptions?: string,
    builderBlueprint?: Record<string, any>
  ) => void;
  saveStrategySpecVersion: (
    strategyId: string,
    spec: UnifiedStrategySpec,
    meta?: { sourcePrompt?: string; changelog?: string; noStopConfirmed?: boolean }
  ) => void;
  restoreStrategyVersion: (strategyId: string, targetVersionId: string) => void;
  createStrategy: (
    name: string,
    description: string,
    category: Strategy['category'],
    options?: {
      code?: string;
      params?: StrategyParamDef[];
      warmupBars?: number;
      blank?: boolean;
      changelog?: string;
      builderBlueprint?: Record<string, any>;
    }
  ) => Strategy;
  deleteStrategy: (strategyId: string) => void;
  updatePromotionStage: (strategyId: string, stage: PromotionStage, gateId?: string, passed?: boolean) => void;

  // Backtest & optimization
  executeBacktest: (config: BacktestConfig, label?: string) => Promise<BacktestRunSummary | null>;
  saveExternalRun: (summary: BacktestRunSummary, artifacts: BacktestRunArtifacts) => Promise<void>;
  deleteRun: (runId: string) => Promise<void>;
  addExperiment: (exp: Experiment) => void;

  // Research & Reports
  addHypothesis: (h: Omit<Hypothesis, 'id' | 'createdAtUtc'>) => void;
  updateHypothesisStatus: (id: string, status: Hypothesis['status']) => void;
  addReport: (r: Omit<ResearchReport, 'id' | 'createdAtUtc'>) => ResearchReport;
  deleteReport: (id: string) => void;

  // Settings & backup
  updateSettings: (patch: Partial<WorkspaceSettings>) => void;
  exportBackup: (opts?: { includeBars?: boolean; includeArtifacts?: boolean }) => Promise<BackupBundle>;
  importBackup: (bundle: BackupBundle) => Promise<{ ok: boolean; error?: string }>;
  resetWorkspace: () => Promise<void>;
}

const DEFAULT_SETTINGS: WorkspaceSettings = {
  defaultInitialCapital: 50_000,
  defaultSlippageTicks: 1,
  defaultRiskFreeRatePct: 4.25,
  defaultExecutionTiming: 'next_bar_open',
  defaultAmbiguousRule: 'stop_first',
  displayTimezone: 'UTC',
  roundingPolicy: 'tick_exact_integer',
  engineVersion: ENGINE_VERSION,
  mt5ServerUtcOffsetHours: 0,
  mt5SymbolMapping: {},
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ready, setReady] = useState(false);
  const [meta, setMeta] = useState<WorkspaceMetadata>({
    schemaVersion: 1,
    instruments: DEFAULT_INSTRUMENTS,
    contracts: DEFAULT_CONTRACTS,
    datasets: [],
    strategies: [],
    runs: [],
    experiments: [],
    hypotheses: [],
    reports: [],
    settings: DEFAULT_SETTINGS,
    lastUpdatedUtc: new Date().toISOString(),
  });
  const [navScreen, setNavScreen] = useState<NavScreen>('overview');
  const [activeInstrumentId, setActiveInstrumentId] = useState<string>('inst-mes');
  const [activeDatasetId, setActiveDatasetId] = useState<string>('ds-mes-15m-v1');
  const [selectedRunId, setSelectedRunId] = useState<string>('');
  const [goldenResults, setGoldenResults] = useState<GoldenTestResult[]>([]);
  const [activeJob, setActiveJob] = useState<ActiveJobState | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const barsCacheRef = useRef<Map<string, Bar[]>>(new Map());
  const artifactsCacheRef = useRef<Map<string, BacktestRunArtifacts>>(new Map());
  const cancelFlagRef = useRef(false);
  const activeWorkerRef = useRef<Worker | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const metaRef = useRef<WorkspaceMetadata>(meta);
  metaRef.current = meta;

  const [autoCollectors, setAutoCollectors] = useState<AutoCollectorJob[]>(() => loadAutoCollectors());
  const [collectorLog, setCollectorLog] = useState<CollectorRunLogEntry[]>(() => loadCollectorLog());
  const [collectorBusyId, setCollectorBusyId] = useState<string | null>(null);
  const collectorsRef = useRef<AutoCollectorJob[]>(autoCollectors);
  collectorsRef.current = autoCollectors;
  const collectorInFlightRef = useRef<Set<string>>(new Set());

  const [haltedDesks, setHaltedDesks] = useState<Desk[]>(loadHaltedDesks);
  const [activeDesk, setActiveDesk] = useState<Desk>('futures');
  const [killSignal, setKillSwitchSeq] = useState(0);
  const haltedRef = useRef<Desk[]>(haltedDesks);
  haltedRef.current = haltedDesks;
  const activeJobDeskRef = useRef<Desk | null>(null);
  // Screens only see a halt that applies to the desk currently open.
  const killSwitchActive = haltedDesks.includes(activeDesk);
  const killSwitchSeq = killSwitchActive ? killSignal : 0;
  const isHalted = (desk: Desk | null) => (desk ? haltedRef.current.includes(desk) : false);
  const [deskSnapshots, setDeskSnapshots] = useState<DeskSnapshotSummary[]>([]);
  const selectedRunIdRef = useRef<string>(selectedRunId);
  selectedRunIdRef.current = selectedRunId;

  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = makeId('MSG');
    setToasts((prev) => [...prev.slice(-4), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const persistMeta = useCallback((next: WorkspaceMetadata) => {
    setMeta(next);
    try {
      saveWorkspaceMeta(next);
    } catch {
      // ignore quota warnings silently
    }
  }, []);

  const seedInitialWorkspace = useCallback(async () => {
    const instruments = DEFAULT_INSTRUMENTS;
    const contracts = DEFAULT_CONTRACTS;
    const { manifests, barsById } = await generateSeedDatasets(instruments);
    const strategies = createSeedStrategies();

    for (const ds of manifests) {
      const b = barsById[ds.id];
      if (b) {
        await saveDatasetBars(ds.id, b);
        barsCacheRef.current.set(ds.id, b);
      }
    }

    // Run 3 deterministic baseline backtests so Analytics, Compare & Portfolio start populated
    const mesDs = manifests.find((d) => d.id === 'ds-mes-15m-v1')!;
    const mnqDs = manifests.find((d) => d.id === 'ds-mnq-15m-v1')!;
    const esDs = manifests.find((d) => d.id === 'ds-es-1h-v1')!;
    const mesInst = instruments.find((i) => i.id === 'inst-mes')!;
    const mnqInst = instruments.find((i) => i.id === 'inst-mnq')!;
    const esInst = instruments.find((i) => i.id === 'inst-es')!;

    const orb = strategies.find((s) => s.id === 'strat-orb')!;
    const don = strategies.find((s) => s.id === 'strat-donchian')!;
    const ema = strategies.find((s) => s.id === 'strat-ema')!;

    const r1 = runBacktest({
      runId: 'RB-SEED-ORB',
      label: 'ORB Baseline · MES 15m',
      strategy: orb,
      version: orb.versions[0],
      dataset: mesDs,
      instrument: mesInst,
      bars: barsById[mesDs.id],
      holdoutLock: getOrCreateHoldoutLock(mesDs.id),
      config: {
        strategyId: orb.id,
        strategyVersionId: orb.versions[0].id,
        datasetId: mesDs.id,
        instrumentId: mesInst.id,
        startDateUtc: '',
        endDateUtc: '',
        params: { ...orb.versions[0].defaultParams },
        initialCapital: 50_000,
        positionSize: 2,
        executionTiming: 'next_bar_open',
        ambiguousBarRule: 'stop_first',
        commissionPerSide: mesInst.defaultCommissionPerSide,
        exchangeFeePerSide: mesInst.defaultExchangeFeePerSide,
        slippageTicks: 1,
        maxDailyLoss: 600,
        maxTradesPerDay: 2,
        sessionFilter: 'RTH',
        riskFreeRatePct: 4.25,
        randomSeed: 663,
      },
    });

    const r2 = runBacktest({
      runId: 'RB-SEED-DON',
      label: 'Donchian 20/10 · MNQ 15m',
      strategy: don,
      version: don.versions[0],
      dataset: mnqDs,
      instrument: mnqInst,
      bars: barsById[mnqDs.id],
      holdoutLock: getOrCreateHoldoutLock(mnqDs.id),
      config: {
        strategyId: don.id,
        strategyVersionId: don.versions[0].id,
        datasetId: mnqDs.id,
        instrumentId: mnqInst.id,
        startDateUtc: '',
        endDateUtc: '',
        params: { ...don.versions[0].defaultParams },
        initialCapital: 50_000,
        positionSize: 2,
        executionTiming: 'next_bar_open',
        ambiguousBarRule: 'stop_first',
        commissionPerSide: mnqInst.defaultCommissionPerSide,
        exchangeFeePerSide: mnqInst.defaultExchangeFeePerSide,
        slippageTicks: 1,
        maxDailyLoss: 800,
        maxTradesPerDay: 3,
        sessionFilter: 'ALL',
        riskFreeRatePct: 4.25,
        randomSeed: 664,
      },
    });

    const r3 = runBacktest({
      runId: 'RB-SEED-EMA',
      label: 'EMA 12/34 · ES 1h',
      strategy: ema,
      version: ema.versions[0],
      dataset: esDs,
      instrument: esInst,
      bars: barsById[esDs.id],
      holdoutLock: getOrCreateHoldoutLock(esDs.id),
      config: {
        strategyId: ema.id,
        strategyVersionId: ema.versions[0].id,
        datasetId: esDs.id,
        instrumentId: esInst.id,
        startDateUtc: '',
        endDateUtc: '',
        params: { ...ema.versions[0].defaultParams },
        initialCapital: 100_000,
        positionSize: 1,
        executionTiming: 'next_bar_open',
        ambiguousBarRule: 'stop_first',
        commissionPerSide: esInst.defaultCommissionPerSide,
        exchangeFeePerSide: esInst.defaultExchangeFeePerSide,
        slippageTicks: 1,
        maxDailyLoss: 1500,
        maxTradesPerDay: 2,
        sessionFilter: 'ALL',
        riskFreeRatePct: 4.25,
        randomSeed: 665,
      },
    });

    for (const r of [r1, r2, r3]) {
      await saveRunArtifacts(r.artifacts);
      artifactsCacheRef.current.set(r.summary.id, r.artifacts);
    }

    const seedHypotheses: Hypothesis[] = [
      {
        id: 'HYP-001',
        title: 'MES Opening Range Expansion Persistence',
        statement: 'Breakouts beyond the first 45 minutes of RTH (3× 15m bars) yield positive expectancy when protected by 1.5× ATR stops and flattened before 15:45 ET.',
        instrumentId: 'inst-mes',
        datasetId: 'ds-mes-15m-v1',
        status: 'open',
        evidenceSummary: 'Initial synthetic baseline executed; requires real CME tick/minute validation before promotion.',
        linkedRunIds: [r1.summary.id],
        createdAtUtc: '2026-12-20T15:00:00.000Z',
      },
      {
        id: 'HYP-002',
        title: 'Intraday U-Shaped Volatility Concentration',
        statement: 'Realised range and bar volume peak sharply in the first and final RTH hours on equity index futures, creating asymmetric breakout vs. midday chop regimes.',
        instrumentId: 'inst-mnq',
        datasetId: 'ds-mnq-15m-v1',
        status: 'supported',
        evidenceSummary: 'Confirmed across intraday seasonality table in Research Lab.',
        linkedRunIds: [r2.summary.id],
        createdAtUtc: '2026-12-20T15:00:00.000Z',
      },
    ];

    const seedReports: ResearchReport[] = [
      {
        id: 'RPT-SEED-001',
        title: 'Baseline Execution & Accounting Audit — MES ORB',
        runId: r1.summary.id,
        hypothesisText: seedHypotheses[0].statement,
        methodologyText: 'Event-driven bar-by-bar simulation evaluating strategy strictly on closed bar t with next-bar open market fills and conservative intrabar stop-first ordering.',
        assumptionsText: 'Commission $0.62/side, CME exchange fee $0.35/side, 1-tick adverse slippage ($1.25/contract/side), fixed 2 MES contracts.',
        limitationsText: 'Executed on deterministically seeded synthetic benchmark data (not live exchange data). Does not prove future live profitability.',
        conclusionText: 'Accounting ledger reconciled to $0.00 discrepancy. Platform ready for real CSV futures ingestion and out-of-sample confirmatory testing.',
        createdAtUtc: '2026-12-20T15:00:00.000Z',
        reproducibilityManifest: {
          engineVersion: ENGINE_VERSION,
          datasetFingerprint: mesDs.fingerprint,
          strategyCodeHash: orb.versions[0].codeHash,
          strategyVersion: orb.versions[0].version,
          randomSeed: 663,
          configSnapshot: r1.summary.config,
        },
      },
    ];

    const freshMeta: WorkspaceMetadata = {
      schemaVersion: 1,
      instruments,
      contracts,
      datasets: manifests,
      strategies,
      runs: [r1.summary, r2.summary, r3.summary],
      experiments: [],
      hypotheses: seedHypotheses,
      reports: seedReports,
      settings: DEFAULT_SETTINGS,
      lastUpdatedUtc: new Date().toISOString(),
    };
    persistMeta(freshMeta);
    setActiveDatasetId(mesDs.id);
    setSelectedRunId(r1.summary.id);
  }, [persistMeta]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const isCleanSlate = (() => {
        try {
          return localStorage.getItem(KEY_CLEAN_SLATE) === '1';
        } catch {
          return false;
        }
      })();
      let currentMeta = loadWorkspaceMeta();
      const appendMissingCfdTemplates = (metaIn: WorkspaceMetadata): WorkspaceMetadata => {
        const seedStrats = createSeedStrategies();
        const templateIds = ['strat-cfd-london-ny', 'strat-cfd-atr-trend', ...STAGE2_PRESET_IDS];
        const missing = seedStrats.filter(
          (s) => templateIds.includes(s.id) && !metaIn.strategies.some((cur) => cur.id === s.id)
        );
        if (missing.length === 0) return metaIn;
        const updated = { ...metaIn, strategies: [...metaIn.strategies, ...missing] };
        try {
          saveWorkspaceMeta(updated);
        } catch {
          // ignore
        }
        return updated;
      };

      if (currentMeta && isCleanSlate) {
        currentMeta = appendMissingCfdTemplates(currentMeta);
        if (mounted) {
          setMeta(currentMeta);
          setActiveDatasetId(currentMeta.datasets[0]?.id || '');
          setActiveInstrumentId(currentMeta.datasets[0]?.instrumentId || currentMeta.instruments[0]?.id || '');
          setSelectedRunId(currentMeta.runs[0]?.id || '');
        }
      } else if (currentMeta && currentMeta.datasets?.length > 0 && currentMeta.strategies?.length > 0) {
        // Non-destructively upgrade untouched built-in strat-orb from old bar-count to exact 15m Opening Range default
        const seedStrats = createSeedStrategies();
        const seedOrb = seedStrats.find((s) => s.id === 'strat-orb');
        let nextStrats = currentMeta.strategies;
        let stratsChanged = false;
        if (seedOrb) {
          const orbIdx = nextStrats.findIndex((s) => s.id === 'strat-orb');
          const curOrb = orbIdx >= 0 ? nextStrats[orbIdx] : null;
          const isUntouchedLegacyOrb =
            curOrb &&
            curOrb.versions.length === 1 &&
            !curOrb.versions[0].builderBlueprint &&
            curOrb.versions[0].parametersSchema.some((p) => p.key === 'orbBars');
          if (isUntouchedLegacyOrb) {
            nextStrats = [...nextStrats];
            nextStrats[orbIdx] = seedOrb;
            stratsChanged = true;
          }
        }
        const seedOrbB2 = seedStrats.find((s) => s.id === 'strat-orb-b2');
        if (seedOrbB2 && !nextStrats.some((s) => s.id === 'strat-orb-b2')) {
          nextStrats = [...nextStrats, seedOrbB2];
          stratsChanged = true;
        }
        if (stratsChanged) {
          currentMeta = { ...currentMeta, strategies: nextStrats };
          try {
            saveWorkspaceMeta(currentMeta);
          } catch {
            // ignore
          }
        }
        currentMeta = appendMissingCfdTemplates(currentMeta);
        if (mounted) {
          setMeta(currentMeta);
          setActiveDatasetId(currentMeta.datasets[0].id);
          setActiveInstrumentId(currentMeta.datasets[0].instrumentId);
          setSelectedRunId(currentMeta.runs[0]?.id || '');
        }
      } else {
        await seedInitialWorkspace();
        currentMeta = loadWorkspaceMeta();
      }

      // Ensure bundled verified 60-day 5m ES=F & MES=F datasets are present in the catalogue (skip on clean slate)
      if (currentMeta && !isCleanSlate) {
        const missingSyms: Array<'ES=F' | 'MES=F'> = [];
        if (!currentMeta.datasets.some((d) => d.id === 'ds-mes-5m-60d')) missingSyms.push('MES=F');
        if (!currentMeta.datasets.some((d) => d.id === 'ds-es-5m-60d')) missingSyms.push('ES=F');
        if (missingSyms.length > 0) {
          const addedManifests: DatasetManifest[] = [];
          for (const sym of missingSyms) {
            try {
              const { manifest, bars } = await loadVerified5mFuturesSnapshot(sym, currentMeta.instruments);
              await saveDatasetBars(manifest.id, bars);
              barsCacheRef.current.set(manifest.id, bars);
              addedManifests.push(manifest);
            } catch {
              // Keep app usable even if static snapshot fetch fails offline
            }
          }
          if (addedManifests.length > 0 && mounted) {
            const latest = metaRef.current.datasets.length > 0 ? metaRef.current : currentMeta;
            const existingIds = new Set(latest.datasets.map((d) => d.id));
            const uniqueNew = addedManifests.filter((m) => !existingIds.has(m.id));
            if (uniqueNew.length > 0) {
              const updatedMeta = { ...latest, datasets: [...uniqueNew, ...latest.datasets] };
              persistMeta(updatedMeta);
              setActiveDatasetId(uniqueNew[0].id);
              setActiveInstrumentId(uniqueNew[0].instrumentId);
            }
          }
        }
      }

      const savedSnaps = await listDeskSnapshotSummaries();
      if (mounted) {
        setDeskSnapshots(savedSnaps);
        setGoldenResults(runAllGoldenTests());
        setReady(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [seedInitialWorkspace, persistMeta]);

  // Keyboard shortcuts F1..F10 / Ctrl+1..0 style function jumps
  useEffect(() => {
    const map: Record<string, NavScreen> = {
      F1: 'overview',
      F2: 'data',
      F3: 'research',
      F4: 'strategies',
      F5: 'backtests',
      F6: 'analytics',
      F7: 'optimization',
      F8: 'portfolio',
      F9: 'reports',
      F10: 'settings',
      F11: 'paper',
    };
    const handler = (e: KeyboardEvent) => {
      const target = map[e.key];
      if (target) {
        e.preventDefault();
        setNavScreen(target);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const runGoldenVerification = useCallback(() => {
    const res = runAllGoldenTests();
    setGoldenResults(res);
    const passed = res.filter((r) => r.passed).length;
    pushToast(
      `Golden Test Suite: ${passed}/${res.length} scenarios reconciled.`,
      passed === res.length ? 'success' : 'error'
    );
  }, [pushToast]);

  const getBars = useCallback(async (datasetId: string): Promise<Bar[]> => {
    const cached = barsCacheRef.current.get(datasetId);
    if (cached) return cached;
    const loaded = await loadDatasetBars(datasetId);
    if (loaded) {
      barsCacheRef.current.set(datasetId, loaded);
      return loaded;
    }
    return [];
  }, []);

  const getArtifacts = useCallback(async (runId: string): Promise<BacktestRunArtifacts | null> => {
    const cached = artifactsCacheRef.current.get(runId);
    if (cached) return cached;
    const loaded = await loadRunArtifacts(runId);
    if (loaded) {
      artifactsCacheRef.current.set(runId, loaded);
      return loaded;
    }
    return null;
  }, []);

  const addDataset = useCallback(async (manifest: DatasetManifest, bars: Bar[]) => {
    await saveDatasetBars(manifest.id, bars);
    barsCacheRef.current.set(manifest.id, bars);
    const next: WorkspaceMetadata = {
      ...meta,
      datasets: [manifest, ...meta.datasets],
    };
    persistMeta(next);
    setActiveDatasetId(manifest.id);
    setActiveInstrumentId(manifest.instrumentId);
    pushToast(`Imported dataset "${manifest.name}" (${bars.length.toLocaleString()} bars).`, 'success');
  }, [meta, persistMeta, pushToast]);

  const upsertDataset = useCallback(async (manifest: DatasetManifest, bars: Bar[], silent = false) => {
    await saveDatasetBars(manifest.id, bars);
    barsCacheRef.current.set(manifest.id, bars);
    const current = metaRef.current;
    const exists = current.datasets.some((d) => d.id === manifest.id);
    const nextDatasets = exists
      ? current.datasets.map((d) => (d.id === manifest.id ? manifest : d))
      : [manifest, ...current.datasets];
    const next: WorkspaceMetadata = {
      ...current,
      datasets: nextDatasets,
      lastUpdatedUtc: new Date().toISOString(),
    };
    metaRef.current = next;
    persistMeta(next);
    if (!silent) {
      pushToast(`Updated dataset "${manifest.name}" (${bars.length.toLocaleString()} bars · Q${manifest.qualityReport.qualityScore}).`, 'success');
    }
  }, [persistMeta, pushToast]);

  const persistCollectors = useCallback((next: AutoCollectorJob[]) => {
    collectorsRef.current = next;
    setAutoCollectors(next);
    saveAutoCollectors(next);
  }, []);

  const appendCollectorLog = useCallback((entry: CollectorRunLogEntry) => {
    setCollectorLog((prev) => {
      const next = [entry, ...prev].slice(0, 80);
      saveCollectorLog(next);
      return next;
    });
  }, []);

  const addAutoCollector = useCallback(
    (opts: {
      symbol: string;
      interval: '1m' | '5m' | '15m' | '1h' | '1d';
      range: '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y' | '2y';
      cadenceMin: number;
      cleaningOptions?: CleaningOptions;
      provider?: 'yahoo' | 'alpaca';
      alpacaFeed?: 'sip' | 'delayed_sip' | 'iex';
      alpacaAdjustment?: 'raw' | 'split' | 'dividend' | 'spin-off' | 'all';
      equitySession?: 'RTH' | 'ETH';
    }): AutoCollectorJob => {
      const sym = opts.symbol.trim().toUpperCase();
      const provider = opts.provider ?? 'yahoo';
      const id =
        provider === 'alpaca'
          ? `col-eq-${sym.toLowerCase().replace(/[^a-z0-9]/g, '')}-${opts.interval}`
          : createCollectorId(sym, opts.interval);
      const datasetId =
        provider === 'alpaca'
          ? `ds-auto-eq-${sym.replace(/[^A-Z0-9]/gi, '').toLowerCase()}-${opts.interval}`
          : `ds-auto-${sym.replace(/[^A-Z0-9]/gi, '').toLowerCase()}-${opts.interval}`;
      const existing = collectorsRef.current.find(
        (c) => c.symbol === sym && c.interval === opts.interval && (c.provider ?? 'yahoo') === provider
      );
      if (existing) {
        const updated = collectorsRef.current.map((c) =>
          c.id === existing.id
            ? {
                ...c,
                enabled: true,
                range: opts.range,
                cadenceMin: opts.cadenceMin,
                cleaningOptions: opts.cleaningOptions || c.cleaningOptions,
                alpacaFeed: opts.alpacaFeed ?? c.alpacaFeed,
                alpacaAdjustment: opts.alpacaAdjustment ?? c.alpacaAdjustment,
                equitySession: opts.equitySession ?? c.equitySession,
              }
            : c
        );
        persistCollectors(updated);
        pushToast(`Updated auto-collector for ${sym} (${provider === 'alpaca' ? 'Alpaca ' : ''}${opts.interval}, every ${opts.cadenceMin}m).`, 'info');
        return updated.find((c) => c.id === existing.id)!;
      }
      const job: AutoCollectorJob = {
        id,
        symbol: sym,
        interval: opts.interval,
        range: opts.range,
        cadenceMin: opts.cadenceMin,
        enabled: true,
        datasetId,
        totalBars: 0,
        lastRunUtc: null,
        lastAddedBars: 0,
        lastQualityScore: 100,
        lastBeforeScore: 100,
        lastStatus: 'idle',
        lastError: null,
        runsCount: 0,
        cleaningOptions: opts.cleaningOptions || { ...DEFAULT_CLEANING_OPTIONS },
        provider,
        alpacaFeed: opts.alpacaFeed,
        alpacaAdjustment: opts.alpacaAdjustment,
        equitySession: opts.equitySession,
      };
      persistCollectors([job, ...collectorsRef.current]);
      pushToast(`Armed auto-collector for ${sym} (${provider === 'alpaca' ? 'Alpaca ' : ''}${opts.interval} every ${opts.cadenceMin}m).`, 'success');
      return job;
    },
    [persistCollectors, pushToast]
  );

  const toggleAutoCollector = useCallback(
    (id: string) => {
      const next = collectorsRef.current.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c));
      persistCollectors(next);
    },
    [persistCollectors]
  );

  const removeAutoCollector = useCallback(
    (id: string) => {
      const next = collectorsRef.current.filter((c) => c.id !== id);
      persistCollectors(next);
      pushToast('Removed auto-collector schedule (accumulated dataset kept in catalogue).', 'info');
    },
    [persistCollectors, pushToast]
  );

  const clearCollectorLog = useCallback(() => {
    setCollectorLog([]);
    saveCollectorLog([]);
  }, []);

  const runCollectorNow = useCallback(
    async (id: string, silent = false) => {
      const job = collectorsRef.current.find((c) => c.id === id);
      if (!job || collectorInFlightRef.current.has(id)) return;
      if (isHalted(deskOfCollector(job, metaRef.current))) {
        if (!silent) pushToast('Kill Switch is active for this desk — release it before running collectors.', 'warning');
        return;
      }
      collectorInFlightRef.current.add(id);
      setCollectorBusyId(id);

      const nowIso = new Date().toISOString();
      try {
        if (job.provider === 'alpaca') {
          const currentMeta = metaRef.current;
          const prevBars = currentMeta.datasets.some((d) => d.id === job.datasetId)
            ? await getBars(job.datasetId)
            : [];
          const tf = (['1m', '5m', '15m', '1h', '1d'].includes(job.interval) ? job.interval : '15m') as
            | '1m'
            | '5m'
            | '15m'
            | '1h'
            | '1d';
          const { instrument, manifest, bars } = await fetchAndBuildAlpacaDataset({
            symbol: job.symbol,
            timeframe: tf,
            range: job.range,
            feed: job.alpacaFeed ?? 'sip',
            adjustment: job.alpacaAdjustment ?? 'raw',
            session: job.equitySession ?? 'RTH',
            forceRefresh: true,
            existingInstruments: currentMeta.instruments,
            existingDatasets: currentMeta.datasets,
            forcedDatasetId: job.datasetId,
          });
          // Ensure equity instrument exists / flags refreshed
          const hasInst = currentMeta.instruments.some((i) => i.id === instrument.id);
          if (!hasInst) {
            persistMeta({ ...currentMeta, instruments: [...currentMeta.instruments, instrument] });
          }
          await upsertDataset(manifest, bars);
          const addedCount = Math.max(0, bars.length - prevBars.length);
          const nextJobs = collectorsRef.current.map((c) =>
            c.id === id
              ? {
                  ...c,
                  totalBars: bars.length,
                  lastRunUtc: nowIso,
                  lastAddedBars: addedCount,
                  lastQualityScore: manifest.qualityReport.qualityScore,
                  lastBeforeScore: manifest.qualityReport.qualityScore,
                  lastStatus: 'ok' as const,
                  lastError: null,
                  runsCount: c.runsCount + 1,
                }
              : c
          );
          persistCollectors(nextJobs);
          appendCollectorLog({
            id: `log-${Date.now()}`,
            symbol: job.symbol,
            interval: tf,
            timestampUtc: nowIso,
            addedBars: addedCount,
            totalBars: bars.length,
            duplicatesRemoved: 0,
            spikesRepaired: 0,
            beforeScore: manifest.qualityReport.qualityScore,
            afterScore: manifest.qualityReport.qualityScore,
            status: 'ok',
            message: `Alpaca ${(job.alpacaFeed ?? 'sip').toUpperCase()} (${job.equitySession ?? 'RTH'}): ${bars.length} bars synced (+${addedCount}).`,
          });
          if (!silent) {
            pushToast(`ALPACA AUTO-PULL OK: ${job.symbol} (${bars.length} ${tf} bars · +${addedCount} new)`, 'success');
          }
          return;
        }

        const resp = await fetch(
          `/api/market-data?symbol=${encodeURIComponent(job.symbol)}&interval=${encodeURIComponent(
            job.interval
          )}&range=${encodeURIComponent(job.range)}`
        );
        const payload = (await resp.json()) as {
          symbol?: string;
          exchangeName?: string;
          currency?: string;
          source?: string;
          bars?: Bar[];
          error?: string;
        };
        if (!resp.ok || payload.error || !Array.isArray(payload.bars) || payload.bars.length === 0) {
          throw new Error(payload.error || `Feed returned HTTP ${resp.status} with no bars.`);
        }

        const currentMeta = metaRef.current;
        const rootGuess = job.symbol.replace(/=F$/, '').replace(/=X$/, '');
        const matchedInst =
          currentMeta.instruments.find((i) => i.symbol.toUpperCase() === rootGuess) ||
          currentMeta.instruments.find((i) => i.symbol.toUpperCase() === 'ES' && job.symbol === 'ES=F') ||
          currentMeta.instruments.find((i) => i.symbol.toUpperCase() === 'NQ' && job.symbol === 'NQ=F') ||
          currentMeta.instruments[0];

        const isFutures = job.symbol.endsWith('=F') && matchedInst.tickSize > 0;
        const snapPx = (p: number) => (isFutures ? roundToTick(p, matchedInst.tickSize) : p);
        const incoming: Bar[] = payload.bars.map((b) => ({
          instrumentId: matchedInst.id,
          symbol: job.symbol,
          timestampUtc: b.timestampUtc,
          timeSec: b.timeSec,
          open: snapPx(b.open),
          high: Math.max(snapPx(b.high), snapPx(b.open), snapPx(b.close)),
          low: Math.min(snapPx(b.low), snapPx(b.open), snapPx(b.close)),
          close: snapPx(b.close),
          volume: b.volume,
          timeframe: job.interval,
          sessionId: isRthEastern(b.timestampUtc, matchedInst.rthStartEt, matchedInst.rthEndEt) ? 'RTH' : 'ETH',
        }));

        const existingBars = await getBars(job.datasetId);
        const merged = mergeIncrementalBars(
          existingBars,
          incoming,
          job.interval,
          job.cleaningOptions,
          Date.now()
        );
        if (merged.bars.length === 0) {
          throw new Error('All bars were filtered out by cleaning rules (check forming-bar or interval settings).');
        }

        const fingerprint = await computeDatasetFingerprint(
          merged.bars,
          `${job.datasetId}|${job.symbol}|${job.interval}|${merged.bars.length}`
        );
        const existingManifest = currentMeta.datasets.find((d) => d.id === job.datasetId);
        const manifest: DatasetManifest = {
          id: job.datasetId,
          name: `${job.symbol} Auto · ${job.interval}`,
          instrumentId: matchedInst.id,
          symbol: job.symbol,
          sourceType: 'imported',
          sourceLabel: `Auto-Collector · ${payload.source || 'Delayed Feed'} (${payload.exchangeName || 'EXCH'})`,
          timeframe: job.interval,
          timezone: 'UTC',
          dateStartUtc: merged.bars[0].timestampUtc,
          dateEndUtc: merged.bars[merged.bars.length - 1].timestampUtc,
          rowCount: merged.bars.length,
          version: (existingManifest?.version ?? 0) + 1,
          fingerprint,
          importedAtUtc: nowIso,
          isContinuous: job.symbol.endsWith('=F'),
          rollMethodology: `Auto-accumulated & cleaned (every ${job.cadenceMin}m · spike ${job.cleaningOptions.spikeMultiplier}× · ${job.cleaningOptions.dropFormingBar ? 'closed-only' : 'all-bars'})`,
          transformLog: [
            ...merged.transformLog,
            ...(existingManifest?.transformLog || []).slice(0, 6),
          ],
          qualityReport: merged.report,
          suspectSpikeCount: merged.stats.spikesFlagged,
          suspectSpikeTimestamps: merged.stats.suspectSpikeTimestamps,
          status: merged.report.qualityScore >= 85 ? 'validated' : 'flagged',
        };

        await upsertDataset(manifest, merged.bars, true);

        const nextJobs = collectorsRef.current.map((c) =>
          c.id === id
            ? {
                ...c,
                totalBars: merged.bars.length,
                lastRunUtc: nowIso,
                lastAddedBars: merged.addedNewBars,
                lastQualityScore: merged.report.qualityScore,
                lastBeforeScore: merged.stats.beforeScore,
                lastStatus: 'ok' as const,
                lastError: null,
                runsCount: c.runsCount + 1,
              }
            : c
        );
        persistCollectors(nextJobs);

        appendCollectorLog({
          id: makeId('CLOG'),
          timestampUtc: nowIso,
          symbol: job.symbol,
          interval: job.interval,
          addedBars: merged.addedNewBars,
          totalBars: merged.bars.length,
          duplicatesRemoved: merged.stats.duplicatesRemoved,
          spikesRepaired: merged.stats.spikesRepaired,
          beforeScore: merged.stats.beforeScore,
          afterScore: merged.stats.afterScore,
          status: 'ok',
          message: `Q${merged.stats.beforeScore}→${merged.stats.afterScore} · +${merged.addedNewBars} new closed bars (${merged.stats.duplicatesRemoved} dupes, ${merged.stats.spikesFlagged} flagged, ${merged.stats.spikesRepaired} repaired)`,
        });

        if (!silent) {
          pushToast(
            `${job.symbol} ${job.interval}: +${merged.addedNewBars} new bars (${merged.bars.length.toLocaleString()} total · Q${merged.stats.beforeScore}→${merged.stats.afterScore})`,
            'success'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const nextJobs = collectorsRef.current.map((c) =>
          c.id === id
            ? { ...c, lastRunUtc: nowIso, lastStatus: 'error' as const, lastError: msg }
            : c
        );
        persistCollectors(nextJobs);
        appendCollectorLog({
          id: makeId('CLOG'),
          timestampUtc: nowIso,
          symbol: job.symbol,
          interval: job.interval,
          addedBars: 0,
          totalBars: job.totalBars,
          duplicatesRemoved: 0,
          spikesRepaired: 0,
          beforeScore: job.lastBeforeScore,
          afterScore: job.lastQualityScore,
          status: 'error',
          message: msg,
        });
        if (!silent) pushToast(`Collector error (${job.symbol}): ${msg}`, 'error');
      } finally {
        collectorInFlightRef.current.delete(id);
        setCollectorBusyId((cur) => (cur === id ? null : cur));
      }
    },
    [appendCollectorLog, getBars, persistCollectors, pushToast, upsertDataset]
  );

  // Global background auto-collector scheduler (runs across all screens + catches up on reopen)
  useEffect(() => {
    if (!ready) return;
    const checkDue = () => {
      const now = Date.now();
      for (const job of collectorsRef.current) {
        if (!job.enabled || collectorInFlightRef.current.has(job.id)) continue;
        if (isHalted(deskOfCollector(job, metaRef.current))) continue;
        const lastMs = job.lastRunUtc ? Date.parse(job.lastRunUtc) : 0;
        const dueMs = lastMs + Math.max(1, job.cadenceMin) * 60_000;
        if (now >= dueMs) {
          void runCollectorNow(job.id, true);
          break; // serialize polls gently so we never hammer upstream proxy
        }
      }
    };
    const bootTimer = window.setTimeout(checkDue, 2500);
    const intervalId = window.setInterval(checkDue, 30_000);
    return () => {
      window.clearTimeout(bootTimer);
      window.clearInterval(intervalId);
    };
  }, [ready, runCollectorNow]);

  const deleteDataset = useCallback(async (datasetId: string) => {
    const referencedRuns = meta.runs.filter((r) => r.datasetId === datasetId);
    if (referencedRuns.length > 0) {
      return {
        ok: false,
        reason: `Referenced by ${referencedRuns.length} saved backtest run(s). Delete those runs first to preserve reproducibility (Blueprint §9.2).`,
      };
    }
    await deleteDatasetBars(datasetId);
    barsCacheRef.current.delete(datasetId);
    const remaining = meta.datasets.filter((d) => d.id !== datasetId);
    persistMeta({ ...meta, datasets: remaining });
    if (activeDatasetId === datasetId) setActiveDatasetId(remaining[0]?.id || '');
    pushToast('Dataset removed from local storage.', 'info');
    return { ok: true };
  }, [meta, persistMeta, activeDatasetId, pushToast]);

  const updateInstrument = useCallback((instrument: Instrument) => {
    const exists = meta.instruments.some((i) => i.id === instrument.id);
    const next = {
      ...meta,
      instruments: exists
        ? meta.instruments.map((i) => (i.id === instrument.id ? instrument : i))
        : [...meta.instruments, instrument],
    };
    persistMeta(next);
    pushToast(`${exists ? 'Updated' : 'Added'} contract specification for ${instrument.symbol}.`, 'success');
  }, [meta, persistMeta, pushToast]);

  const saveStrategyVersion = useCallback((
    strategyId: string,
    code: string,
    paramsSchema: StrategyParamDef[],
    warmupBars: number,
    changelog: string,
    assumptions?: string,
    builderBlueprint?: Record<string, any>
  ) => {
    const strat = meta.strategies.find((s) => s.id === strategyId);
    if (!strat) return;
    const verNum = `1.${strat.versions.length}.0`;
    const newVerId = `${strategyId}-v${strat.versions.length + 1}`;
    const defaults: Record<string, number | boolean | string> = {};
    for (const p of paramsSchema) defaults[p.key] = p.defaultValue;
    const newVer = {
      id: newVerId,
      strategyId,
      version: verNum,
      code,
      codeHash: fastHashHex(code),
      interfaceVersion: 'IRIDIUM-STRAT-API-1.1',
      parametersSchema: paramsSchema,
      defaultParams: defaults,
      warmupBars,
      assumptions: assumptions ?? strat.versions[0]?.assumptions ?? '',
      createdAtUtc: new Date().toISOString(),
      changelog: changelog || `Saved iteration ${verNum}`,
      builderBlueprint: builderBlueprint ?? strat.versions.find((v) => v.id === strat.activeVersionId)?.builderBlueprint,
    };
    const next = {
      ...meta,
      strategies: meta.strategies.map((s) =>
        s.id === strategyId
          ? {
              ...s,
              activeVersionId: newVerId,
              versions: [newVer, ...s.versions],
              updatedAtUtc: new Date().toISOString(),
            }
          : s
      ),
    };
    persistMeta(next);
    pushToast(`Saved immutable version ${strat.name} v${verNum} (${newVer.codeHash.slice(0, 8)}).`, 'success');
  }, [meta, persistMeta, pushToast]);

  const saveStrategySpecVersion = useCallback((
    strategyId: string,
    spec: UnifiedStrategySpec,
    specMeta?: { sourcePrompt?: string; changelog?: string; noStopConfirmed?: boolean }
  ) => {
    const strat = meta.strategies.find((s) => s.id === strategyId);
    if (!strat) return;
    const parentVer = strat.versions.find((v) => v.id === strat.activeVersionId) || strat.versions[0];
    const verNum = `1.${strat.versions.length}.0`;
    const specHash = hashStrategySpec(spec);
    const newVerId = `${strategyId}-v${strat.versions.length + 1}-${specHash.slice(0, 6)}`;
    const readback = buildSpecReadback(spec);
    const newVer = {
      id: newVerId,
      strategyId,
      version: verNum,
      code: `// Managed by Unified Strategy Spec (${spec.entry.trigger})\n// Deterministic compiler execution — no AI-generated code.\nreturn null;`,
      codeHash: specHash,
      interfaceVersion: '1.0',
      parametersSchema: [],
      defaultParams: { ...spec.entry.triggerParams },
      warmupBars: parentVer?.warmupBars ?? 20,
      assumptions: readback,
      createdAtUtc: new Date().toISOString(),
      changelog: specMeta?.changelog || `Saved unified spec v${verNum}`,
      spec,
      sourcePrompt: specMeta?.sourcePrompt,
      parentVersionId: parentVer?.id,
      noStopConfirmed: specMeta?.noStopConfirmed ?? spec.management.noStopConfirmed,
      readback,
    };
    const next = {
      ...meta,
      strategies: meta.strategies.map((s) =>
        s.id === strategyId
          ? {
              ...s,
              activeVersionId: newVerId,
              versions: [newVer, ...s.versions],
              updatedAtUtc: new Date().toISOString(),
            }
          : s
      ),
    };
    persistMeta(next);
    pushToast(`Saved immutable version ${strat.name} v${verNum} (${specHash.slice(0, 8)}).`, 'success');
  }, [meta, persistMeta, pushToast]);

  const restoreStrategyVersion = useCallback((strategyId: string, targetVersionId: string) => {
    const strat = meta.strategies.find((s) => s.id === strategyId);
    if (!strat) return;
    const target = strat.versions.find((v) => v.id === targetVersionId);
    if (!target) return;
    const next = {
      ...meta,
      strategies: meta.strategies.map((s) =>
        s.id === strategyId
          ? {
              ...s,
              activeVersionId: target.id,
              updatedAtUtc: new Date().toISOString(),
            }
          : s
      ),
    };
    persistMeta(next);
    pushToast(`Restored ${strat.name} to v${target.version} (full history preserved for DSR & audit).`, 'info');
  }, [meta, persistMeta, pushToast]);

  const createStrategyRef = useRef<any>(null);
  const savePythonStrategy = useCallback((name: string, code: string, m: Record<string, any>) => {
    const existing = metaRef.current.strategies.find((x: any) => x.name === name && x.versions[0]?.python);
    const base: any = existing ?? createStrategyRef.current(name, 'Python strategy', 'custom', { code, warmupBars: 20 });
    const n = existing ? base.versions.length + 1 : 1;
    const stamp = JSON.stringify([code, m]);
    const hash = Array.from(stamp).reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);
    const verId = `${base.id}-py${n}`;
    const version = { ...base.versions[0], id: verId, version: `${n}.0`, code, codeHash: `py-${(hash >>> 0).toString(16)}`,
      createdAtUtc: new Date().toISOString(), python: { code, m } };
    const updated = { ...base, activeVersionId: verId, versions: existing ? [version, ...base.versions] : [version] };
    persistMeta({ ...metaRef.current, strategies: [updated, ...metaRef.current.strategies.filter((x) => x.id !== base.id)] });
    try { localStorage.setItem('iridium663_bt_strategy', base.id); } catch { /* ignore */ }
    pushToast(`Saved "${name}" v${n}. Load it in the Backtest tab.`, 'info');
  }, [persistMeta, pushToast]);

  const createStrategy = useCallback((
    name: string,
    description: string,
    category: Strategy['category'],
    options?: {
      code?: string;
      params?: StrategyParamDef[];
      warmupBars?: number;
      blank?: boolean;
      changelog?: string;
      builderBlueprint?: Record<string, any>;
    }
  ) => {
    const id = makeId('STRAT');
    const blankSkeleton = `// Custom strategy — write your own entry, exit, and trade management rules.
// Evaluates strictly on closed bar ctx.bar with zero look-ahead bias.
//
// Return null to hold, or return an order intent:
//   { action: 'buy',  quantity: 1, stopLossPrice: ..., takeProfitPrice: ..., reason: '...' }
//   { action: 'sell', quantity: 1, stopLossPrice: ..., takeProfitPrice: ..., reason: '...' }
//   { action: 'flat', reason: '...' }
//   { action: 'partial_exit', quantity: 1, reason: '...' }
//
// Helpers: ctx.helpers.sma/ema/atr/rsi/bollinger/donchianMid/highestHigh/lowestLow/
//          vwapSession/prevDayHighLow/stdClose/pctChange/ker/htfBar/htfTrend/etHourMinute

const bar = ctx.bar;
const pos = ctx.positionQty;

if (pos === 0) {
  return null;
}

return null;`;
    const code = options?.code !== undefined ? options.code : blankSkeleton;
    const params: StrategyParamDef[] = options?.params !== undefined ? options.params : [];
    const defaultParams = params.reduce<Record<string, number | boolean | string>>((acc, p) => {
      if (p.key.trim()) acc[p.key.trim()] = p.defaultValue;
      return acc;
    }, {});
    const warmupBars = options?.warmupBars !== undefined ? options.warmupBars : 20;
    const verId = `${id}-v1`;
    const now = new Date().toISOString();
    const strat: Strategy = {
      id,
      name,
      category,
      description,
      author: 'Quant Researcher',
      instruments: ['MES', 'MNQ', 'ES', 'NQ'],
      supportedTimeframes: ['5m', '15m', '1h', '1d'],
      promotionStage: 'draft',
      gateChecklist: [
        { id: `${id}-g1`, gate: 'data', label: 'Validated dataset & documented roll policy', passed: false, note: '' },
        { id: `${id}-g2`, gate: 'implementation', label: 'Deterministic unit tests & zero look-ahead check', passed: false, note: '' },
        { id: `${id}-g3`, gate: 'simulation', label: 'Realistic commissions, fees, slippage & stop-first ambiguity', passed: false, note: '' },
        { id: `${id}-g4`, gate: 'statistical', label: 'Sufficient sample size (n >= 30) & expectancy review', passed: false, note: '' },
        { id: `${id}-g5`, gate: 'robustness', label: 'Walk-forward & Monte Carlo stability check', passed: false, note: '' },
        { id: `${id}-g6`, gate: 'approval', label: 'Independent human approval for paper-trading gate', passed: false, note: '' },
      ],
      activeVersionId: verId,
      versions: [
        {
          id: verId,
          strategyId: id,
          version: '1.0.0',
          code,
          codeHash: fastHashHex(code),
          interfaceVersion: 'IRIDIUM-STRAT-API-1.1',
          parametersSchema: params,
          defaultParams,
          warmupBars,
          assumptions: 'User-authored custom strategy.',
          createdAtUtc: now,
          changelog: options?.changelog || 'Created from scratch.',
          builderBlueprint: options?.builderBlueprint,
        },
      ],
      createdAtUtc: now,
      updatedAtUtc: now,
    };
    persistMeta({ ...meta, strategies: [strat, ...meta.strategies] });
    pushToast(`Created custom strategy "${name}".`, 'success');
    return strat;
  }, [meta, persistMeta, pushToast]);
  createStrategyRef.current = createStrategy;

  const deleteStrategy = useCallback((strategyId: string) => {
    if (meta.strategies.length <= 1) {
      pushToast('Cannot delete the last remaining strategy in the catalogue.', 'error');
      return;
    }
    const target = meta.strategies.find((s) => s.id === strategyId);
    persistMeta({
      ...meta,
      strategies: meta.strategies.filter((s) => s.id !== strategyId),
    });
    if (target) pushToast(`Deleted strategy "${target.name}".`, 'info');
  }, [meta, persistMeta, pushToast]);

  const updatePromotionStage = useCallback((
    strategyId: string,
    stage: PromotionStage,
    gateId?: string,
    passed?: boolean
  ) => {
    const next = {
      ...meta,
      strategies: meta.strategies.map((s) => {
        if (s.id !== strategyId) return s;
        const gateChecklist = gateId
          ? s.gateChecklist.map((g) => (g.id === gateId ? { ...g, passed: Boolean(passed) } : g))
          : s.gateChecklist;
        return { ...s, promotionStage: stage, gateChecklist, updatedAtUtc: new Date().toISOString() };
      }),
    };
    persistMeta(next);
  }, [meta, persistMeta]);

  const cancelActiveJob = useCallback(() => {
    cancelFlagRef.current = true;
    if (activeWorkerRef.current && activeJobIdRef.current) {
      activeWorkerRef.current.postMessage({ type: 'cancel', jobId: activeJobIdRef.current });
    }
    pushToast('Cancellation requested — preserving partial artifacts.', 'warning');
  }, [pushToast]);

  const engageGlobalKillSwitch = useCallback((desks: Desk[] = ALL_DESKS) => {
    if (desks.length === 0) return;
    const jobDesk = activeJobDeskRef.current;
    if (activeJobIdRef.current && inScope(jobDesk, desks)) {
      cancelFlagRef.current = true;
      try {
        activeWorkerRef.current?.terminate();
      } catch {
        // ignore
      }
      activeWorkerRef.current = null;
      activeJobIdRef.current = null;
      setActiveJob(null);
    }

    const paused = collectorsRef.current.map((c) =>
      c.enabled && inScope(deskOfCollector(c, metaRef.current), desks) ? { ...c, enabled: false } : c
    );
    if (paused.some((c, idx) => c !== collectorsRef.current[idx])) persistCollectors(paused);

    const halted = ALL_DESKS.filter((d) => desks.includes(d) || haltedRef.current.includes(d));
    haltedRef.current = halted;
    setHaltedDesks(halted);
    setKillSwitchSeq((n) => n + 1);
    storeHaltedDesks(halted);
    pushToast(`KILL SWITCH ENGAGED — ${desks.map((d) => DESK_LABEL[d]).join(', ')} halted.`, 'error');
  }, [persistCollectors, pushToast]);

  const releaseGlobalKillSwitch = useCallback(() => {
    const halted = haltedRef.current.filter((d) => d !== activeDesk);
    haltedRef.current = halted;
    setHaltedDesks(halted);
    storeHaltedDesks(halted);
    pushToast(`Kill Switch released for ${DESK_LABEL[activeDesk]}.`, 'info');
  }, [activeDesk, pushToast]);

  const saveDeskSnapshot = useCallback(
    async (rawName?: string, desks: Desk[] = ALL_DESKS): Promise<DeskSnapshotSummary> => {
      const currentMeta = metaRef.current;
      const scope = splitWorkspace(currentMeta, desks);
      const runs = scope.runs.picked;
      const experiments = scope.experiments.picked;
      const hypotheses = scope.hypotheses.picked;
      const reports = scope.reports.picked;
      const collectors = collectorsRef.current.filter((c) => inScope(deskOfCollector(c, currentMeta), desks));
      const runArtifacts: Record<string, BacktestRunArtifacts> = {};
      for (const r of runs) {
        const cached = artifactsCacheRef.current.get(r.id);
        const art = cached || (await loadRunArtifacts(r.id));
        if (art) runArtifacts[r.id] = art;
      }
      const now = new Date();
      const defaultName = `${desks.map((d) => DESK_LABEL[d]).join(' + ')} · ${now.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })}`;
      const name = rawName?.trim() || defaultName;
      const snapshot: DeskSnapshot = {
        id: makeId('SNAP'),
        name,
        createdAtUtc: now.toISOString(),
        selectedRunId: runs.some((r) => r.id === selectedRunIdRef.current) ? selectedRunIdRef.current : runs[0]?.id || '',
        desks,
        counts: {
          runs: runs.length,
          hypotheses: hypotheses.length,
          reports: reports.length,
          experiments: experiments.length,
          autoCollectors: collectors.length,
        },
        runs,
        runArtifacts,
        experiments,
        hypotheses,
        reports,
        autoCollectors: collectors,
        collectorLog: collectorLog.filter((l) => inScope(deskOfCollector(l, currentMeta), desks)),
      };
      await saveDeskSnapshotRecord(snapshot);
      const summary: DeskSnapshotSummary = {
        id: snapshot.id,
        name: snapshot.name,
        createdAtUtc: snapshot.createdAtUtc,
        selectedRunId: snapshot.selectedRunId,
        desks,
        counts: snapshot.counts,
      };
      setDeskSnapshots((prev) => [summary, ...prev]);
      pushToast(`Saved desk snapshot "${name}" (${snapshot.counts.runs} runs, ${snapshot.counts.hypotheses} hypotheses).`, 'success');
      return summary;
    },
    [collectorLog, pushToast]
  );

  const restoreDeskSnapshot = useCallback(
    async (id: string): Promise<boolean> => {
      const snap = await loadDeskSnapshotRecord(id);
      if (!snap) {
        pushToast('Saved snapshot could not be found in local storage.', 'error');
        return false;
      }

      const desks = snap.desks ?? ALL_DESKS;
      // Stop work on the desks being restored; other desks are left alone
      engageGlobalKillSwitch(desks);

      const currentMeta = metaRef.current;
      const scope = splitWorkspace(currentMeta, desks);

      // Replace run artifacts for these desks ONLY (market data & broker specs are NEVER touched)
      for (const r of scope.runs.picked) {
        await deleteRunArtifacts(r.id);
        artifactsCacheRef.current.delete(r.id);
      }
      for (const art of Object.values(snap.runArtifacts || {})) {
        if (art && art.runId) {
          await saveRunArtifacts(art);
          artifactsCacheRef.current.set(art.runId, art);
        }
      }

      // Restored auto-collector schedules come back paused
      const restored = Array.isArray(snap.autoCollectors)
        ? (snap.autoCollectors as AutoCollectorJob[]).map((c) => ({ ...c, enabled: false }))
        : [];
      const otherJobs = collectorsRef.current.filter((c) => !inScope(deskOfCollector(c, currentMeta), desks));
      persistCollectors(mergeById(restored, otherJobs));
      const restoredLog = Array.isArray(snap.collectorLog) ? (snap.collectorLog as CollectorRunLogEntry[]) : [];
      const nextLog = mergeById(
        restoredLog,
        collectorLog.filter((l) => !inScope(deskOfCollector(l, currentMeta), desks))
      ).sort((a, b) => b.timestampUtc.localeCompare(a.timestampUtc));
      setCollectorLog(nextLog);
      saveCollectorLog(nextLog);

      // Anything about to be replaced stays in the trial log
      const restoredMeta: WorkspaceMetadata = {
        ...currentMeta,
        runs: mergeById(snap.runs || [], scope.runs.kept),
        experiments: mergeById(snap.experiments || [], scope.experiments.kept),
        hypotheses: mergeById(snap.hypotheses || [], scope.hypotheses.kept),
        reports: mergeById(snap.reports || [], scope.reports.kept),
        retiredTrials: {
          runs: mergeById(scope.runs.picked, currentMeta.retiredTrials?.runs),
          experiments: mergeById(scope.experiments.picked, currentMeta.retiredTrials?.experiments),
        },
        lastUpdatedUtc: new Date().toISOString(),
      };
      // Keep clean-slate flag set so reloading the page does not overwrite with demo seeds
      try {
        localStorage.setItem(KEY_CLEAN_SLATE, '1');
      } catch {
        // ignore
      }
      persistMeta(restoredMeta);
      setSelectedRunId(snap.selectedRunId || restoredMeta.runs[0]?.id || '');
      pushToast(
        `Reloaded "${snap.name}" (${snap.counts.runs} runs restored, other desks and market data untouched). Release Kill Switch when ready.`,
        'success'
      );
      return true;
    },
    [collectorLog, engageGlobalKillSwitch, persistCollectors, persistMeta, pushToast]
  );

  const deleteDeskSnapshot = useCallback(
    async (id: string) => {
      await deleteDeskSnapshotRecord(id);
      setDeskSnapshots((prev) => prev.filter((s) => s.id !== id));
      pushToast('Deleted saved desk snapshot.', 'info');
    },
    [pushToast]
  );

  const clearWorkspaceForFreshStart = useCallback(
    async (opts?: { saveSnapshotFirst?: boolean; snapshotName?: string; removeAutoCollectors?: boolean; desks?: Desk[] }) => {
      const saveSnapshotFirst = opts?.saveSnapshotFirst !== false;
      const removeAutoCollectors = opts?.removeAutoCollectors !== false;

      const desks = opts?.desks ?? ALL_DESKS;
      if (desks.length === 0) return;

      // 1. Halt the selected desks
      engageGlobalKillSwitch(desks);

      // 2. Optionally snapshot the selected desks BEFORE clearing
      const currentMeta = metaRef.current;
      const scope = splitWorkspace(currentMeta, desks);
      const jobs = collectorsRef.current.filter((c) => inScope(deskOfCollector(c, currentMeta), desks));
      const hasContentToSave =
        jobs.length > 0 || Object.values(scope).some((part) => part.picked.length > 0);
      let savedSnapName = '';
      if (saveSnapshotFirst && hasContentToSave) {
        const snap = await saveDeskSnapshot(opts?.snapshotName, desks);
        savedSnapName = snap.name;
      }

      // 3. Delete run artifacts of the cleared runs only (NEVER market data)
      for (const r of scope.runs.picked) {
        await deleteRunArtifacts(r.id);
        artifactsCacheRef.current.delete(r.id);
      }

      // 4. Optionally clear these desks' collector schedules & logs
      if (removeAutoCollectors) {
        persistCollectors(collectorsRef.current.filter((c) => !inScope(deskOfCollector(c, currentMeta), desks)));
        const keptLog = collectorLog.filter((l) => !inScope(deskOfCollector(l, currentMeta), desks));
        setCollectorLog(keptLog);
        saveCollectorLog(keptLog);
      }

      // 5. Persist clean-slate flag so reloading NEVER re-seeds demo runs/hypotheses/reports
      try {
        localStorage.setItem(KEY_CLEAN_SLATE, '1');
      } catch {
        // ignore
      }

      const clearedMeta: WorkspaceMetadata = {
        ...currentMeta,
        runs: scope.runs.kept,
        experiments: scope.experiments.kept,
        hypotheses: scope.hypotheses.kept,
        reports: scope.reports.kept,
        retiredTrials: {
          runs: mergeById(scope.runs.picked, currentMeta.retiredTrials?.runs),
          experiments: mergeById(scope.experiments.picked, currentMeta.retiredTrials?.experiments),
        },
        lastUpdatedUtc: new Date().toISOString(),
      };
      persistMeta(clearedMeta);
      if (!clearedMeta.runs.some((r) => r.id === selectedRunIdRef.current)) {
        setSelectedRunId(clearedMeta.runs[0]?.id || '');
      }

      pushToast(
        `Cleared ${desks.map((d) => DESK_LABEL[d]).join(', ')} — market data untouched${
          savedSnapName ? ` · saved snapshot "${savedSnapName}"` : ''
        }. Release Kill Switch when ready to begin.`,
        'success'
      );
    },
    [collectorLog, engageGlobalKillSwitch, persistCollectors, persistMeta, pushToast, saveDeskSnapshot]
  );

  const executeBacktest = useCallback(async (config: BacktestConfig, label?: string): Promise<BacktestRunSummary | null> => {
    const strategy = meta.strategies.find((s) => s.id === config.strategyId);
    const version = strategy?.versions.find((v) => v.id === config.strategyVersionId) || strategy?.versions[0];
    const dataset = meta.datasets.find((d) => d.id === config.datasetId);
    const instrument = meta.instruments.find((i) => i.id === config.instrumentId);
    if (!strategy || !version || !dataset || !instrument) {
      pushToast('Invalid backtest configuration — missing strategy, dataset, or instrument.', 'error');
      return null;
    }

    const jobDesk = deskOf({ instrumentId: instrument.id, datasetId: dataset.id }, meta);
    if (isHalted(jobDesk)) {
      pushToast('Kill Switch is active for this desk — release it from the top bar first.', 'error');
      return null;
    }
    activeJobDeskRef.current = jobDesk;

    const bars = await getBars(dataset.id);
    if (bars.length === 0) {
      pushToast('Selected dataset has no readable OHLCV bars.', 'error');
      return null;
    }

    cancelFlagRef.current = false;
    const jobId = makeId('JOB');
    const jobLabel = label || `${strategy.name} · ${instrument.symbol}`;
    activeJobIdRef.current = jobId;
    setActiveJob({ id: jobId, label: jobLabel, kind: 'backtest', processed: 0, total: bars.length });

    const runPayload = {
      label: label || `${strategy.name} · ${instrument.symbol} (${dataset.timeframe})`,
      strategy,
      version,
      dataset,
      instrument,
      bars,
      config,
      holdoutLock: getOrCreateHoldoutLock(dataset.id),
    };

    const runInWorker = (): Promise<RunBacktestOutput> =>
      new Promise((resolve, reject) => {
        try {
          const worker = new Worker(new URL('../workers/quantWorker.ts', import.meta.url), {
            type: 'module',
          });
          activeWorkerRef.current = worker;
          worker.onmessage = (ev: MessageEvent) => {
            const msg = ev.data;
            if (!msg || msg.jobId !== jobId) return;
            if (msg.type === 'progress') {
              setActiveJob({
                id: jobId,
                label: jobLabel,
                kind: 'backtest',
                processed: msg.processed,
                total: msg.total,
              });
            } else if (msg.type === 'backtest_result') {
              worker.terminate();
              if (activeWorkerRef.current === worker) activeWorkerRef.current = null;
              resolve(msg.result);
            } else if (msg.type === 'error') {
              worker.terminate();
              if (activeWorkerRef.current === worker) activeWorkerRef.current = null;
              reject(new Error(msg.error));
            }
          };
          worker.onerror = (err) => {
            worker.terminate();
            if (activeWorkerRef.current === worker) activeWorkerRef.current = null;
            reject(err);
          };
          worker.postMessage({ type: 'run_backtest', jobId, options: runPayload });
        } catch (err) {
          reject(err);
        }
      });

    // Python strategies carry their own trade management and run in the Python worker.
    const py = (version as any).python as { code: string; m: Record<string, any> } | undefined;
    const runPython = (): Promise<RunBacktestOutput> =>
      new Promise((resolve, reject) => {
        const worker = new Worker(new URL('../python/py.worker.ts', import.meta.url), { type: 'module' });
        activeWorkerRef.current = worker;
        const finish = () => { worker.terminate(); if (activeWorkerRef.current === worker) activeWorkerRef.current = null; };
        worker.onerror = (e) => { finish(); reject(new Error(e.message)); };
        worker.onmessage = ({ data }) => {
          finish();
          if (data.logs?.length) console.log(data.logs.join('\n'));
          if (data.error) return reject(new Error(data.error));
          if (data.logs?.length) pushToast(String(data.logs[data.logs.length - 1]), 'info');
          resolve(data.res);
        };
        const m = py!.m;
        const cap = runPayload.config.initialCapital;
        worker.postMessage({ code: py!.code, m, opts: { ...runPayload, config: {
          ...runPayload.config,
          positionSize: m.qty,
          maxTradesPerDay: m.maxTrades,
          maxDailyLoss: m.dayLossUnit === 'pct' ? (cap * m.dayLoss) / 100 : m.dayLoss,
          sessionFilter: 'ALL',
        } } });
      });
    let result: RunBacktestOutput;
    try {
      result = await (py ? runPython() : runInWorker());
    } catch {
      if (py) {
        setActiveJob(null);
        activeJobIdRef.current = null;
        pushToast(`Python strategy failed: ${String((null as any)?.message ?? '')}`, 'error');
        return null;
      }
      if (isHalted(jobDesk) || cancelFlagRef.current) {
        activeJobIdRef.current = null;
        setActiveJob(null);
        return null;
      }
      // Graceful inline fallback if Web Worker is unavailable
      await new Promise((res) => setTimeout(res, 15));
      result = runBacktest({
        ...runPayload,
        shouldCancel: () => cancelFlagRef.current,
        onProgress: (processed, total) => {
          setActiveJob({ id: jobId, label: jobLabel, kind: 'backtest', processed, total });
        },
      });
    } finally {
      activeJobIdRef.current = null;
    }

    if (isHalted(jobDesk)) {
      setActiveJob(null);
      return null;
    }

    await saveRunArtifacts(result.artifacts);
    artifactsCacheRef.current.set(result.summary.id, result.artifacts);
    persistMeta({
      ...metaRef.current,
      runs: [result.summary, ...metaRef.current.runs],
    });
    setSelectedRunId(result.summary.id);
    setActiveJob(null);

    if (result.summary.status === 'failed') {
      pushToast(`Backtest failed: ${result.summary.errorMessage}`, 'error');
    } else if (result.summary.status === 'cancelled') {
      pushToast(`Backtest cancelled cleanly (${result.summary.barsProcessed} bars processed).`, 'warning');
    } else {
      pushToast(
        `Completed ${result.summary.id}: ${result.summary.metrics.tradeCount} trades, Net ${result.summary.metrics.netPnl >= 0 ? '+' : ''}$${result.summary.metrics.netPnl.toFixed(2)}.`,
        'success'
      );
    }
    return result.summary;
  }, [meta, getBars, persistMeta, pushToast]);

  const saveExternalRun = useCallback(
    async (summary: BacktestRunSummary, artifacts: BacktestRunArtifacts) => {
      await saveRunArtifacts(artifacts);
      artifactsCacheRef.current.set(summary.id, artifacts);
      const currentMeta = metaRef.current;
      persistMeta({
        ...currentMeta,
        runs: [summary, ...currentMeta.runs.filter((r) => r.id !== summary.id)],
      });
      setSelectedRunId(summary.id);
    },
    [persistMeta]
  );

  const deleteRun = useCallback(async (runId: string) => {
    await deleteRunArtifacts(runId);
    artifactsCacheRef.current.delete(runId);
    const remaining = meta.runs.filter((r) => r.id !== runId);
    persistMeta({ ...meta, runs: remaining });
    if (selectedRunId === runId) setSelectedRunId(remaining[0]?.id || '');
    pushToast(`Deleted run ${runId}.`, 'info');
  }, [meta, persistMeta, selectedRunId, pushToast]);

  const addExperiment = useCallback((exp: Experiment) => {
    persistMeta({ ...meta, experiments: [exp, ...meta.experiments] });
    pushToast(`Saved optimization experiment (${exp.totalVariantsAttempted} variants logged).`, 'success');
  }, [meta, persistMeta, pushToast]);

  const addHypothesis = useCallback((h: Omit<Hypothesis, 'id' | 'createdAtUtc'>) => {
    const newH: Hypothesis = {
      ...h,
      id: makeId('HYP'),
      createdAtUtc: new Date().toISOString(),
    };
    persistMeta({ ...meta, hypotheses: [newH, ...meta.hypotheses] });
    pushToast(`Logged hypothesis "${h.title}".`, 'success');
  }, [meta, persistMeta, pushToast]);

  const updateHypothesisStatus = useCallback((id: string, status: Hypothesis['status']) => {
    persistMeta({
      ...meta,
      hypotheses: meta.hypotheses.map((h) => (h.id === id ? { ...h, status } : h)),
    });
  }, [meta, persistMeta]);

  const addReport = useCallback((r: Omit<ResearchReport, 'id' | 'createdAtUtc'>): ResearchReport => {
    const full: ResearchReport = {
      ...r,
      id: makeId('RPT'),
      createdAtUtc: new Date().toISOString(),
    };
    persistMeta({ ...meta, reports: [full, ...meta.reports] });
    pushToast(`Saved research report "${r.title}".`, 'success');
    return full;
  }, [meta, persistMeta, pushToast]);

  const deleteReport = useCallback((id: string) => {
    persistMeta({ ...meta, reports: meta.reports.filter((r) => r.id !== id) });
    pushToast(`Deleted report ${id}.`, 'info');
  }, [meta, persistMeta, pushToast]);

  const updateSettings = useCallback((patch: Partial<WorkspaceSettings>) => {
    persistMeta({ ...meta, settings: { ...meta.settings, ...patch } });
    pushToast('Workspace settings saved.', 'success');
  }, [meta, persistMeta, pushToast]);

  const exportBackup = useCallback(async (opts?: { includeBars?: boolean; includeArtifacts?: boolean }) => {
    return createWorkspaceBackup(meta, opts);
  }, [meta]);

  const importBackup = useCallback(async (bundle: BackupBundle) => {
    const res = await restoreWorkspaceBackup(bundle);
    if (res.ok) {
      barsCacheRef.current.clear();
      artifactsCacheRef.current.clear();
      setMeta(bundle.metadata);
      setActiveDatasetId(bundle.metadata.datasets[0]?.id || '');
      setSelectedRunId(bundle.metadata.runs[0]?.id || '');
      setAutoCollectors(loadAutoCollectors());
      setCollectorLog(loadCollectorLog());
      pushToast(`Workspace backup v${bundle.version} restored (reload Trade Journal tab to reflect restored notes).`, 'success');
    } else {
      pushToast(res.error || 'Failed to restore backup.', 'error');
    }
    return res;
  }, [pushToast]);

  const resetWorkspace = useCallback(async () => {
    try {
      localStorage.removeItem(KEY_CLEAN_SLATE);
      localStorage.removeItem(KEY_KILL_SWITCH);
    } catch {
      // ignore
    }
    haltedRef.current = [];
    setHaltedDesks([]);
    await clearAllStorage();
    barsCacheRef.current.clear();
    artifactsCacheRef.current.clear();
    await seedInitialWorkspace();
    setGoldenResults(runAllGoldenTests());
    pushToast('Workspace reset to deterministic benchmark defaults.', 'info');
  }, [seedInitialWorkspace, pushToast]);

  return (
    <WorkspaceContext.Provider
      value={{
        ready,
        meta,
        navScreen,
        setNavScreen,
        activeInstrumentId,
        setActiveInstrumentId,
        activeDatasetId,
        setActiveDatasetId,
        selectedRunId,
        setSelectedRunId,
        goldenResults,
        runGoldenVerification,
        activeJob,
        cancelActiveJob,
        killSwitchActive,
        killSwitchSeq,
        haltedDesks,
        setActiveDesk,
        engageGlobalKillSwitch,
        releaseGlobalKillSwitch,
        deskSnapshots,
        saveDeskSnapshot,
        restoreDeskSnapshot,
        deleteDeskSnapshot,
        clearWorkspaceForFreshStart,
        toasts,
        pushToast,
        dismissToast,
        getBars,
        getArtifacts,
        addDataset,
        upsertDataset,
        deleteDataset,
        updateInstrument,
        autoCollectors,
        collectorLog,
        collectorBusyId,
        addAutoCollector,
        toggleAutoCollector,
        removeAutoCollector,
        clearCollectorLog,
        runCollectorNow,
        savePythonStrategy,
        saveStrategyVersion,
        saveStrategySpecVersion,
        restoreStrategyVersion,
        createStrategy,
        deleteStrategy,
        updatePromotionStage,
        executeBacktest,
        saveExternalRun,
        deleteRun,
        addExperiment,
        addHypothesis,
        updateHypothesisStatus,
        addReport,
        deleteReport,
        updateSettings,
        exportBackup,
        importBackup,
        resetWorkspace,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
};

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
