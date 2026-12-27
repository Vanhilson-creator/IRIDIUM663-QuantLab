import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PyBacktestView } from './python/PyBacktestView';
import { Menu, OctagonX, X } from 'lucide-react';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext';
import { NavScreen, Timeframe } from './types/quant';
import { fetchRealMarketDataset } from './core/quantDiagnostics';
import { fetchAndBuildAlpacaDataset } from './core/alpacaAutoPull';
import { formatCurrency } from './core/math';
import { OverviewView } from './views/OverviewView';
import { MarketDataView } from './views/MarketDataView';
import { ResearchLabView } from './views/ResearchLabView';
import { StrategiesView } from './views/StrategiesView';
import { PythonStrategyView } from "./python/PythonStrategyView";
import { StrategySummaryView } from './views/StrategySummaryView';
import { AnalyticsView } from './views/AnalyticsView';
import { OptimizationView } from './views/OptimizationView';
import { PortfolioView } from './views/PortfolioView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { PaperDeskView } from './views/PaperDeskView';
import { CfdTab, CfdWorkspaceView } from './views/CfdWorkspaceView';
import { EquityDeskView, EquityTab, isEquityDataset } from './views/EquityDeskView';
import { ThemeProvider, useTheme } from './theme/ThemeContext';
import { THEME_ORDER, ThemeId } from './theme/designTokens';
import { ShortcutsOverlay, StatusBar } from './components/terminal';
import {
  loadCommandHistory,
  parseTerminalCommand,
  pushCommandHistory,
} from './core/commandParser';
import { loadAllHoldoutLocks } from './core/analytics/holdoutLock';
import type { DataSourceMode, HoldoutStatusLabel } from './components/terminal/StatusBar';

type WorkflowGroup = 'Desk' | 'Data' | 'Strategy' | 'Backtest' | 'Validate' | 'Report' | 'Paper' | 'Sys';

const WORKFLOW_GROUP_ORDER: WorkflowGroup[] = [
  'Desk',
  'Data',
  'Strategy',
  'Backtest',
  'Validate',
  'Report',
  'Paper',
  'Sys',
];

import { ALL_DESKS, DESK_LABEL, Desk, deskOf, deskOfCollector, deskOfReport, deskOfRun, inScope, splitWorkspace } from './core/deskScope';

type EnvMode = 'futures' | 'cfd' | 'equity';
type CfdScreen =
  | CfdTab
  | 'summary'
  | 'optimization'
  | 'portfolio'
  | 'strategies'
  | 'analytics'
  | 'research'
  | 'reports'
  | 'paper'
  | 'settings';

type EquityScreen =
  | EquityTab
  | 'summary'
  | 'optimization'
  | 'portfolio'
  | 'strategies'
  | 'analytics'
  | 'research'
  | 'reports'
  | 'paper'
  | 'settings';

const CFD_NAV_ITEMS: Array<{
  id: CfdScreen;
  fkey: string;
  code: string;
  label: string;
  group: WorkflowGroup;
}> = [
  { id: 'desk', fkey: 'F1', code: 'DESK', label: 'CFD DESK', group: 'Desk' },
  { id: 'data', fkey: 'F2', code: 'DATA', label: 'CFD DATA', group: 'Data' },
  { id: 'specs', fkey: 'F3', code: 'SPECS', label: 'BROKER SPECS', group: 'Data' },
  { id: 'research', fkey: 'F9', code: 'RES', label: 'RESEARCH', group: 'Strategy' },
  { id: 'strategies', fkey: 'F7', code: 'STRAT', label: 'STRATEGIES', group: 'Strategy' },
  { id: 'btst', fkey: 'F4', code: 'BTST', label: 'CFD BACKTEST', group: 'Backtest' },
  { id: 'analytics', fkey: 'F8', code: 'ANL', label: 'ANALYTICS', group: 'Validate' },
  { id: 'optimization', fkey: 'F5', code: 'OPT', label: 'CFD OPT / WF', group: 'Validate' },
  { id: 'portfolio', fkey: 'F6', code: 'PORT', label: 'CFD PORTFOLIO', group: 'Validate' },
  { id: 'summary', fkey: 'SUM', code: 'SUM', label: 'SUMMARY', group: 'Report' },
  { id: 'reports', fkey: 'F10', code: 'RPT', label: 'REPORTS', group: 'Report' },
  { id: 'paper', fkey: 'F11', code: 'PPR', label: 'CFD PAPER', group: 'Paper' },
  { id: 'settings', fkey: 'F12', code: 'SET', label: 'SETTINGS', group: 'Sys' },
];

const EQUITY_NAV_ITEMS: Array<{
  id: EquityScreen;
  fkey: string;
  code: string;
  label: string;
  group: WorkflowGroup;
}> = [
  { id: 'desk', fkey: 'F1', code: 'DESK', label: 'EQUITIES DESK', group: 'Desk' },
  { id: 'data', fkey: 'F2', code: 'DATA', label: 'ALPACA DATA', group: 'Data' },
  { id: 'specs', fkey: 'F3', code: 'SPECS', label: 'SPECS & BORROW', group: 'Data' },
  { id: 'universe', fkey: 'UNI', code: 'UNI', label: 'WATCHLISTS & RISK', group: 'Data' },
  { id: 'research', fkey: 'F9', code: 'RES', label: 'RESEARCH', group: 'Strategy' },
  { id: 'strategies', fkey: 'F7', code: 'STRAT', label: 'STRATEGIES', group: 'Strategy' },
  { id: 'btst', fkey: 'F4', code: 'BTST', label: 'EQ BACKTEST', group: 'Backtest' },
  { id: 'analytics', fkey: 'F8', code: 'ANL', label: 'ANALYTICS', group: 'Validate' },
  { id: 'optimization', fkey: 'F5', code: 'OPT', label: 'OPT / WF', group: 'Validate' },
  { id: 'portfolio', fkey: 'F6', code: 'PORT', label: 'PORTFOLIO', group: 'Validate' },
  { id: 'summary', fkey: 'SUM', code: 'SUM', label: 'SUMMARY', group: 'Report' },
  { id: 'reports', fkey: 'F10', code: 'RPT', label: 'REPORTS', group: 'Report' },
  { id: 'journal', fkey: 'JRN', code: 'JRN', label: 'FILL JOURNAL', group: 'Paper' },
  { id: 'live', fkey: 'F11', code: 'LIVE', label: 'LIVE FEED', group: 'Paper' },
  { id: 'settings', fkey: 'F12', code: 'SET', label: 'SETTINGS', group: 'Sys' },
];

const NAV_ITEMS: Array<{
  id: NavScreen;
  fkey: string;
  code: string;
  label: string;
  group: WorkflowGroup;
}> = [
  { id: 'overview', fkey: 'F1', code: 'LPAD', label: 'LAUNCHPAD', group: 'Desk' },
  { id: 'data', fkey: 'F2', code: 'DATA', label: 'MARKET DATA', group: 'Data' },
  { id: 'research', fkey: 'F3', code: 'RES', label: 'RESEARCH', group: 'Strategy' },
  { id: 'strategies', fkey: 'F4', code: 'STRAT', label: 'STRATEGY IDE', group: 'Strategy' },
  { id: 'backtests', fkey: 'F5', code: 'BTST', label: 'BACKTEST', group: 'Backtest' },
  { id: 'analytics', fkey: 'F6', code: 'ANL', label: 'ANALYTICS', group: 'Validate' },
  { id: 'optimization', fkey: 'F7', code: 'OPT', label: 'OPTIMIZE', group: 'Validate' },
  { id: 'portfolio', fkey: 'F8', code: 'PORT', label: 'PORTFOLIO', group: 'Validate' },
  { id: 'summary', fkey: 'SUM', code: 'SUM', label: 'SUMMARY', group: 'Report' },
  { id: 'reports', fkey: 'RPT', code: 'RPT', label: 'REPORTS', group: 'Report' },
  { id: 'paper', fkey: 'PPR', code: 'PPR', label: 'PAPER DESK', group: 'Paper' },
  { id: 'settings', fkey: 'SET', code: 'SET', label: 'SETTINGS', group: 'Sys' },
];

const COMMAND_ALIAS: Record<string, NavScreen> = {
  OVR: 'overview',
  LPAD: 'overview',
  GP: 'overview',
  HOME: 'overview',
  OVERVIEW: 'overview',
  DATA: 'data',
  MKT: 'data',
  CSV: 'data',
  RES: 'research',
  LAB: 'research',
  RESEARCH: 'research',
  STRAT: 'strategies',
  CODE: 'strategies',
  PY: 'strategies',
  BT: 'backtests',
  BTST: 'backtests',
  SIM: 'backtests',
  RUN: 'backtests',
  GOLD: 'backtests',
  SUM: 'summary',
  SUMMARY: 'summary',
  BRIEF: 'summary',
  DIGEST: 'summary',
  ANL: 'analytics',
  PERF: 'analytics',
  TRADES: 'analytics',
  OPT: 'optimization',
  WF: 'optimization',
  MC: 'optimization',
  PORT: 'portfolio',
  RISK: 'portfolio',
  RPT: 'reports',
  REP: 'reports',
  SET: 'settings',
  CFG: 'settings',
  PAPER: 'paper',
  PPR: 'paper',
  DESK: 'paper',
  REPLAY: 'paper',
  RISK_GATE: 'paper',
  MATRIX: 'backtests',
  BATCH: 'backtests',
  PROP: 'analytics',
  CAL: 'analytics',
  CALENDAR: 'analytics',
  STRESS: 'analytics',
  JOURNAL: 'analytics',
  AUTO: 'data',
  COLLECTOR: 'data',
  HYGIENE: 'data',
  PAIRS: 'research',
  QUAD: 'overview',
};

const QUICK_FETCH_TICKERS = ['ES=F', 'NQ=F', 'SPY', 'QQQ', 'GC=F', 'BTC-USD'];

interface StripQuote {
  datasetId: string;
  symbol: string;
  timeframe: string;
  lastClose: number;
  changePct: number;
  barCount: number;
  sourceType: 'synthetic' | 'imported';
}

interface PaletteItem {
  id: string;
  kind: 'FN' | 'DATA' | 'HIST' | 'STRAT' | 'RUN';
  title: string;
  subtitle: string;
  action: () => void;
}

const TerminalShell: React.FC = () => {
  const {
    ready,
    meta,
    navScreen,
    setNavScreen,
    setActiveDatasetId,
    activeDatasetId,
    setSelectedRunId,
    getBars,
    addDataset,
    updateInstrument,
    goldenResults,
    activeJob,
    autoCollectors,
    killSwitchActive,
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
    dismissToast,
    pushToast,
  } = useWorkspace();

  const { theme, setTheme, density, toggleDensity, fontMode, toggleFontMode } = useTheme();
  const [cmdInput, setCmdInput] = useState('');
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdHistory, setCmdHistory] = useState<string[]>(() => loadCommandHistory());
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [fetchingSym, setFetchingSym] = useState<string | null>(null);
  const [stripQuotes, setStripQuotes] = useState<StripQuote[]>([]);
  const [killModalOpen, setKillModalOpen] = useState(false);
  const [wipeCollectors, setWipeCollectors] = useState(true);
  const [saveBeforeClear, setSaveBeforeClear] = useState(true);
  const [snapshotName, setSnapshotName] = useState('');
  const [clearingFresh, setClearingFresh] = useState(false);
  const [snapBusyId, setSnapBusyId] = useState<string | null>(null);
  const [envMode, setEnvMode] = useState<EnvMode>(() => {
    try {
      const saved = localStorage.getItem('iridium663_env_mode');
      if (saved === 'cfd') return 'cfd';
      if (saved === 'equity') return 'equity';
      return 'futures';
    } catch {
      return 'futures';
    }
  });
  const [killDesks, setKillDesks] = useState<Desk[]>([]);
  useEffect(() => setActiveDesk(envMode), [envMode, setActiveDesk]);
  // Every time the modal opens, only the desk you are on is selected.
  useEffect(() => {
    if (killModalOpen) setKillDesks([envMode]);
  }, [killModalOpen]);
  const [cfdScreen, setCfdScreen] = useState<CfdScreen>('desk');
  const [equityScreen, setEquityScreen] = useState<EquityScreen>('desk');
  const [liveFeedState, setLiveFeedState] = useState<{
    status: string;
    isStale: boolean;
    provider?: string;
    symbol?: string;
    lastUpdateUtc?: string | null;
  } | null>(null);
  const cmdRef = useRef<HTMLInputElement | null>(null);
  const cmdWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onLiveStatus = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail && typeof detail.status === 'string') {
        setLiveFeedState(detail);
      }
    };
    window.addEventListener('iridium663_live_feed_status', onLiveStatus);
    return () => window.removeEventListener('iridium663_live_feed_status', onLiveStatus);
  }, []);

  const switchEnv = (mode: EnvMode) => {
    setEnvMode(mode);
    setMobileMenu(false);
    try {
      localStorage.setItem('iridium663_env_mode', mode);
    } catch {
      // ignore storage errors
    }
    pushToast(
      mode === 'cfd'
        ? 'Switched to CFD DESK environment (Dukascopy, MT5, broker specs, bid/ask & spread stress).'
        : mode === 'equity'
        ? 'Switched to US EQUITIES & ETFs DESK (Alpaca SIP/IEX, corporate actions, Rule 4210 margin).'
        : 'Switched to FUTURES TERMINAL environment.',
      'info'
    );
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === navScreen) || NAV_ITEMS[0];
  const activeCfdNav = CFD_NAV_ITEMS.find((n) => n.id === cfdScreen) || CFD_NAV_ITEMS[0];
  const activeEquityNav = EQUITY_NAV_ITEMS.find((n) => n.id === equityScreen) || EQUITY_NAV_ITEMS[0];
  const activeDs = meta.datasets.find((d) => d.id === activeDatasetId) || meta.datasets[0];
  const goldenPassed = goldenResults.filter((g) => g.passed).length;

  const isCfdDatasetByMeta = (ds: typeof meta.datasets[number]) => {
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

  // Real futures/live strip computed strictly from IndexedDB dataset bars
  useEffect(() => {
    if (!ready) return;
    let mounted = true;
    const seen = new Set<string>();
    const uniqueDatasets = meta.datasets.filter((d) => {
      if (seen.has(d.symbol)) return false;
      seen.add(d.symbol);
      return true;
    });
    Promise.all(
      uniqueDatasets.map(async (ds) => {
        const bars = await getBars(ds.id);
        if (bars.length === 0) {
          return {
            datasetId: ds.id,
            symbol: ds.symbol,
            timeframe: ds.timeframe,
            lastClose: 0,
            changePct: 0,
            barCount: 0,
            sourceType: ds.sourceType,
          };
        }
        const last = bars[bars.length - 1];
        const refIdx = Math.max(0, bars.length - Math.min(bars.length, ds.timeframe === '1d' ? 2 : 26));
        const ref = bars[refIdx];
        const changePct = ref.close > 0 ? ((last.close - ref.close) / ref.close) * 100 : 0;
        return {
          datasetId: ds.id,
          symbol: ds.symbol,
          timeframe: ds.timeframe,
          lastClose: last.close,
          changePct,
          barCount: bars.length,
          sourceType: ds.sourceType,
        };
      })
    ).then((rows) => {
      if (mounted) setStripQuotes(rows);
    });
    return () => {
      mounted = false;
    };
  }, [ready, meta.datasets, getBars]);

  // Global shortcuts: Ctrl+K / '/' command bar, '?' shortcuts overlay, F1-F8 nav, Escape close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        cmdRef.current?.focus();
        setCmdOpen(true);
        setHistoryIdx(-1);
      } else if (e.key === '/' && !isEditing) {
        e.preventDefault();
        cmdRef.current?.focus();
        setCmdOpen(true);
        setHistoryIdx(-1);
      } else if (e.key === '?' && !isEditing) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (/^F[1-8]$/.test(e.key)) {
        e.preventDefault();
        if (envMode === 'cfd') {
          const item = CFD_NAV_ITEMS.find((n) => n.fkey === e.key);
          if (item) setCfdScreen(item.id);
        } else if (envMode === 'equity') {
          const item = EQUITY_NAV_ITEMS.find((n) => n.fkey === e.key);
          if (item) setEquityScreen(item.id);
        } else {
          const item = NAV_ITEMS.find((n) => n.fkey === e.key);
          if (item) setNavScreen(item.id);
        }
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
        setKillModalOpen(false);
        setShortcutsOpen(false);
        cmdRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [envMode, setNavScreen]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (cmdWrapRef.current && !cmdWrapRef.current.contains(e.target as Node)) {
        setCmdOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const handleLiveFetch = async (symbol: string, interval: Timeframe = '15m', range: '1mo' | '6mo' | '1y' = '1mo') => {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return;
    setFetchingSym(sym);
    try {
      const { manifest, bars, exchangeName } = await fetchRealMarketDataset({
        symbol: sym,
        interval,
        range,
        instruments: meta.instruments,
        existingDatasets: meta.datasets,
      });
      await addDataset(manifest, bars);
      setActiveDatasetId(manifest.id);
      pushToast(`HISTORICAL DATA IMPORTED: ${sym} (${bars.length} ${interval} bars · ${exchangeName})`, 'success');
    } catch (err) {
      pushToast(`FETCH FAILED (${sym}): ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setFetchingSym(null);
    }
  };

  const handleAlpacaAutoFetch = async (
    symbol: string,
    interval: '1m' | '5m' | '15m' | '1h' | '1d' = '15m',
    range: '1mo' | '6mo' | '1y' = '1mo'
  ) => {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return;
    setFetchingSym(sym);
    try {
      const { payload, instrument, manifest, bars } = await fetchAndBuildAlpacaDataset({
        symbol: sym,
        timeframe: interval,
        range,
        feed: 'sip',
        adjustment: 'raw',
        session: 'RTH',
        existingInstruments: meta.instruments,
        existingDatasets: meta.datasets,
      });
      updateInstrument(instrument);
      await addDataset(manifest, bars);
      setActiveDatasetId(manifest.id);
      pushToast(
        `ALPACA SIP IMPORTED: ${sym} (${bars.length} ${interval} bars · ${payload.corporateActions.length} CA · ${payload.fromCache ? 'cache' : 'live'})`,
        'success'
      );
    } catch (err) {
      pushToast(`ALPACA FETCH FAILED (${sym}): ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setFetchingSym(null);
    }
  };

  const paletteItems: PaletteItem[] = useMemo(() => {
    const raw = cmdInput.trim();
    const q = raw.toLowerCase();
    const up = raw.toUpperCase();
    const list: PaletteItem[] = [];

    // Offer instant pull matching the active desk: Alpaca SIP in EQUITIES, Yahoo Finance delayed in FUTURES
    if (/^[A-Z0-9=.\-^]{1,12}$/.test(up) && !COMMAND_ALIAS[up]) {
      if (envMode === 'equity') {
        list.push({
          id: `eq-15m-${up}`,
          kind: 'HIST',
          title: `ALPACA ${up} [15m · 1mo · SIP] <GO>`,
          subtitle: 'Auto-pull US Equity/ETF historical bars + corporate actions from Alpaca',
          action: () => void handleAlpacaAutoFetch(up, '15m', '1mo'),
        });
        list.push({
          id: `eq-1d-${up}`,
          kind: 'HIST',
          title: `ALPACA ${up} [1d · 1y · SIP] <GO>`,
          subtitle: 'Auto-pull daily US Equity/ETF bars + corporate actions from Alpaca',
          action: () => void handleAlpacaAutoFetch(up, '1d', '1y'),
        });
      } else {
        list.push({
          id: `hist-15m-${up}`,
          kind: 'HIST',
          title: `FETCH ${up} [15m · 1mo] <GO>`,
          subtitle: 'Historical OHLCV via server proxy (Yahoo Finance delayed)',
          action: () => void handleLiveFetch(up, '15m', '1mo'),
        });
        list.push({
          id: `hist-1d-${up}`,
          kind: 'HIST',
          title: `FETCH ${up} [1d · 1y] <GO>`,
          subtitle: 'Historical daily OHLCV via server proxy (Yahoo Finance delayed)',
          action: () => void handleLiveFetch(up, '1d', '1y'),
        });
      }
    }

    for (const item of NAV_ITEMS) {
      list.push({
        id: `nav-${item.id}`,
        kind: 'FN',
        title: `${item.code} — ${item.label}`,
        subtitle: `Function key ${item.fkey}`,
        action: () => setNavScreen(item.id),
      });
    }
    const subTools: Array<{ code: string; screen: NavScreen; desc: string }> = [
      { code: 'AUTO', screen: 'data', desc: 'Scheduled Auto-Collector & Data Hygiene Pipeline (F2 DATA)' },
      { code: 'MATRIX', screen: 'backtests', desc: 'Cross-Market Batch Backtest Matrix (F5 BACK)' },
      { code: 'PROP', screen: 'analytics', desc: 'Prop-Firm & Funded-Account Drawdown Simulator (F6 ANLT)' },
      { code: 'CAL', screen: 'analytics', desc: 'Daily P&L Calendar & Monthly Returns Table (F6 ANLT)' },
      { code: 'STRESS', screen: 'analytics', desc: '7-Scenario Execution Stress Matrix & IC Sheet (F6 ANLT)' },
      { code: 'JOURNAL', screen: 'analytics', desc: 'Trade Journal Tags & Post-Mortem Notes (F6 ANLT → Ledgers)' },
      { code: 'PAIRS', screen: 'research', desc: 'StatArb Cointegration & Pairs Lab (F3 RES)' },
      { code: 'QUAD', screen: 'overview', desc: '2×2 Multi-Chart Terminal Desk (F1 OVW)' },
    ];
    for (const st of subTools) {
      list.push({
        id: `sub-${st.code}`,
        kind: 'FN',
        title: `[${st.code}] — Sub-Tool`,
        subtitle: st.desc,
        action: () => {
          setNavScreen(st.screen);
          pushToast(`Opened ${st.screen.toUpperCase()} — select [${st.code}] tab.`, 'info');
        },
      });
    }
    for (const ds of meta.datasets) {
      list.push({
        id: `ds-${ds.id}`,
        kind: 'DATA',
        title: `${ds.symbol} · ${ds.name}`,
        subtitle: `${ds.timeframe} · ${ds.rowCount.toLocaleString()} bars · QA ${ds.qualityReport.qualityScore}`,
        action: () => {
          setActiveDatasetId(ds.id);
          pushToast(`ACTIVE SECURITY: ${ds.symbol} (${ds.timeframe})`, 'info');
        },
      });
    }
    for (const s of meta.strategies) {
      list.push({
        id: `strat-${s.id}`,
        kind: 'STRAT',
        title: s.name,
        subtitle: `${s.category.toUpperCase()} · ${s.promotionStage.replace(/_/g, ' ').toUpperCase()}`,
        action: () => setNavScreen('strategies'),
      });
    }
    for (const r of meta.runs.slice(0, 8)) {
      list.push({
        id: `run-${r.id}`,
        kind: 'RUN',
        title: `${r.id} · ${r.label}`,
        subtitle: `${r.symbol} ${r.timeframe} · NET ${formatCurrency(r.metrics.netPnl, true)}`,
        action: () => {
          setSelectedRunId(r.id);
          setNavScreen('analytics');
        },
      });
    }

    if (!q) {
      return [
        ...QUICK_FETCH_TICKERS.slice(0, 3).map((t) => ({
          id: `qf-${t}`,
          kind: 'HIST' as const,
          title: `FETCH ${t} [15m · 1mo]`,
          subtitle: 'Historical OHLCV via server proxy (Yahoo Finance delayed)',
          action: () => void handleLiveFetch(t, '15m', '1mo'),
        })),
        ...list.slice(0, 8),
      ];
    }
    return list
      .filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.subtitle.toLowerCase().includes(q) ||
          i.kind.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [cmdInput, meta.datasets, meta.strategies, meta.runs, setNavScreen, setActiveDatasetId, setSelectedRunId, pushToast]);

  const handleCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cmdInput.trim();
    const raw = trimmed.toUpperCase();
    if (!raw) return;
    setCmdHistory((prev) => pushCommandHistory(prev, trimmed));
    setHistoryIdx(-1);
    setCmdInput('');
    setCmdOpen(false);

    const parsed = parseTerminalCommand(trimmed);
    const verb = parsed.verb;

    if (verb === 'HELP' || verb === '?') {
      setShortcutsOpen(true);
      return;
    }

    if (verb === 'THEME' && parsed.args[0]) {
      const next = parsed.args[0].toLowerCase() as ThemeId;
      if (THEME_ORDER.includes(next)) {
        setTheme(next);
        pushToast(`THEME: ${next.toUpperCase()}`, 'info');
        return;
      }
    }

    if (verb === 'DENSITY') {
      if (parsed.args[0] === 'COMPACT' || parsed.args[0] === 'COMFORTABLE') {
        if ((parsed.args[0] === 'COMPACT' && density !== 'compact') || (parsed.args[0] === 'COMFORTABLE' && density !== 'comfortable')) {
          toggleDensity();
        }
      } else {
        toggleDensity();
      }
      return;
    }

    if (verb === 'PRINT') {
      window.print();
      return;
    }

    if (verb === 'KILL' || verb === 'STOP' || verb === 'FRESH' || verb === 'RESET') {
      setKillModalOpen(true);
      return;
    }

    if (verb === 'CFD') {
      switchEnv('cfd');
      setCfdScreen('desk');
      return;
    }
    if (verb === 'EQ' || verb === 'EQUITY' || verb === 'EQUITIES' || verb === 'STOCKS') {
      switchEnv('equity');
      setEquityScreen('desk');
      return;
    }
    if (verb === 'FUT' || verb === 'FUTURES') {
      switchEnv('futures');
      return;
    }

    // Apply symbol/timeframe hint if present (e.g. "BT ORB MES 5M")
    if (parsed.symbolHint) {
      const dsMatchHint = meta.datasets.find((d) => {
        const symUp = d.symbol.toUpperCase();
        const symOk = symUp === parsed.symbolHint || symUp.startsWith(parsed.symbolHint!);
        const tfOk = !parsed.timeframeHint || d.timeframe.toLowerCase() === parsed.timeframeHint;
        return symOk && tfOk;
      }) || meta.datasets.find((d) => d.symbol.toUpperCase().startsWith(parsed.symbolHint!));
      if (dsMatchHint) {
        setActiveDatasetId(dsMatchHint.id);
      }
    }

    if (envMode === 'cfd') {
      const cfdMap: Record<string, CfdScreen> = {
        DESK: 'desk',
        HOME: 'desk',
        DATA: 'data',
        DKS: 'data',
        MT5: 'data',
        SPEC: 'specs',
        SPECS: 'specs',
        BT: 'btst',
        BTST: 'btst',
        SIM: 'btst',
        SUM: 'summary',
        SUMMARY: 'summary',
        BRIEF: 'summary',
        DIGEST: 'summary',
        OPT: 'optimization',
        WF: 'optimization',
        MC: 'optimization',
        PORT: 'portfolio',
        RISK: 'portfolio',
        STRAT: 'strategies',
        ANL: 'analytics',
        RES: 'research',
        LAB: 'research',
        RPT: 'reports',
        REP: 'reports',
        PPR: 'paper',
        PAPER: 'paper',
        SET: 'settings',
      };
      if (cfdMap[verb]) {
        setCfdScreen(cfdMap[verb]);
        if (parsed.args.length > 0) {
          pushToast(`CMD: ${raw} → ${cfdMap[verb].toUpperCase()}`, 'info');
        }
        return;
      }
    }

    if (envMode === 'equity') {
      const eqMap: Record<string, EquityScreen> = {
        DESK: 'desk',
        HOME: 'desk',
        DATA: 'data',
        ALPACA: 'data',
        SPEC: 'specs',
        SPECS: 'specs',
        BORROW: 'specs',
        UNI: 'universe',
        UNIVERSE: 'universe',
        WATCHLIST: 'universe',
        BT: 'btst',
        BTST: 'btst',
        SIM: 'btst',
        SUM: 'summary',
        SUMMARY: 'summary',
        BRIEF: 'summary',
        DIGEST: 'summary',
        OPT: 'optimization',
        WF: 'optimization',
        MC: 'optimization',
        PORT: 'portfolio',
        RISK: 'portfolio',
        STRAT: 'strategies',
        ANL: 'analytics',
        RES: 'research',
        LAB: 'research',
        RPT: 'reports',
        REP: 'reports',
        JRN: 'journal',
        JOURNAL: 'journal',
        FILLS: 'journal',
        LIVE: 'live',
        PPR: 'paper',
        PAPER: 'paper',
        SET: 'settings',
      };
      if (eqMap[verb]) {
        setEquityScreen(eqMap[verb]);
        if (parsed.args.length > 0) {
          pushToast(`CMD: ${raw} → ${eqMap[verb].toUpperCase()}`, 'info');
        }
        return;
      }
    }

    if (COMMAND_ALIAS[verb]) {
      setNavScreen(COMMAND_ALIAS[verb]);
      if (parsed.args.length > 0) {
        pushToast(`CMD: ${raw} → ${COMMAND_ALIAS[verb].toUpperCase()}`, 'info');
      }
      return;
    }

    const dsMatch = meta.datasets.find((d) => d.symbol.toUpperCase() === raw);
    if (dsMatch) {
      setActiveDatasetId(dsMatch.id);
      pushToast(`ACTIVE SECURITY: ${dsMatch.symbol} (${dsMatch.timeframe})`, 'info');
      return;
    }

    // If user entered a ticker like SPY, AAPL, ES=F, BTC-USD, auto-pull directly on <GO>
    if (/^[A-Z0-9=.\-^]{1,12}$/.test(raw) && (raw.includes('=') || raw.includes('-') || raw.length >= 2)) {
      if (envMode === 'equity') {
        void handleAlpacaAutoFetch(raw, '15m', '1mo');
      } else {
        void handleLiveFetch(raw, '15m', '1mo');
      }
      return;
    }

    pushToast(`UNKNOWN COMMAND "${raw}". TRY: BT ORB MES 5M, DATA, RES, STRAT, ANL, OPT, PORT, THEME PAPER, ?`, 'warning');
  };

  if (!ready) {
    return (
      <div className="min-h-screen bg-[#000000] flex flex-col items-center justify-center gap-2 font-mono">
        <div className="bg-[#FF9900] text-[#000000] font-bold px-3 py-1 text-[13px] tracking-widest">
          IRIDIUM663 TERMINAL
        </div>
        <div className="text-[11px] text-[#98A4B5]">
          INITIALIZING LOCAL INDEXEDDB · FUTURES SPECS · GOLDEN VERIFICATION SUITE...
        </div>
      </div>
    );
  }

  const activeQuote = stripQuotes.find((q) => q.symbol === activeDs?.symbol);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#000000] text-[#F0F3F7]">
      {/* BAR 1: IRIDIUM663 Command Bar + GO */}
      <header className="no-print h-[34px] shrink-0 bg-[#0A0E14] border-b border-[#252D39] flex items-stretch">
        {/* Solid Brand Block */}
        <button
          type="button"
          onClick={() =>
            envMode === 'cfd'
              ? setCfdScreen('desk')
              : envMode === 'equity'
              ? setEquityScreen('desk')
              : setNavScreen('overview')
          }
          className={`px-3 text-[#000000] font-bold text-[11.5px] tracking-wider flex items-center gap-1.5 shrink-0 cursor-pointer ${
            envMode === 'cfd'
              ? 'bg-[#38BDF8] hover:bg-[#5CCBFF]'
              : envMode === 'equity'
              ? 'bg-[#818CF8] hover:bg-[#9BA4FA]'
              : 'bg-[#FF9900] hover:bg-[#FFAA26]'
          }`}
        >
          <span>IRIDIUM663</span>
          <span className="text-[9px] font-bold opacity-80 hidden sm:inline">
            {envMode === 'cfd' ? 'CFD' : envMode === 'equity' ? 'EQ' : 'QLAB'}
          </span>
        </button>

        {/* Dedicated Environment Switcher: FUTURES vs CFD vs EQUITIES */}
        <div className="flex items-stretch border-r border-[#252D39] bg-[#06090D] shrink-0">
          <button
            type="button"
            onClick={() => switchEnv('futures')}
            className={`px-2.5 text-[10px] font-bold tracking-wider transition-colors cursor-pointer ${
              envMode === 'futures'
                ? 'bg-[#1F1606] text-[#FF9900] border-b-2 border-[#FF9900]'
                : 'text-[#6E7A8D] hover:text-[#F0F3F7]'
            }`}
            title="Switch to Futures Terminal (MES, ES, NQ, Yahoo)"
          >
            FUTURES
          </button>
          <button
            type="button"
            onClick={() => switchEnv('cfd')}
            className={`px-2.5 text-[10px] font-bold tracking-wider transition-colors cursor-pointer ${
              envMode === 'cfd'
                ? 'bg-[#081F2D] text-[#38BDF8] border-b-2 border-[#38BDF8]'
                : 'text-[#6E7A8D] hover:text-[#F0F3F7]'
            }`}
            title="Switch to CFD Desk (Dukascopy, MT5, broker specs, spreads & swaps)"
          >
            CFD
          </button>
          <button
            type="button"
            onClick={() => switchEnv('equity')}
            className={`px-2.5 text-[10px] font-bold tracking-wider transition-colors cursor-pointer ${
              envMode === 'equity'
                ? 'bg-[#161936] text-[#818CF8] border-b-2 border-[#818CF8]'
                : 'text-[#6E7A8D] hover:text-[#F0F3F7]'
            }`}
            title="Switch to US Equities & ETFs Desk (Alpaca SIP/IEX, corporate actions, Rule 4210 margin)"
          >
            EQUITIES
          </button>
        </div>

        {/* Mobile menu button */}
        <button
          type="button"
          onClick={() => setMobileMenu((v) => !v)}
          className={`lg:hidden px-2.5 border-r border-[#252D39] bg-[#0B0F15] flex items-center ${
            envMode === 'cfd' ? 'text-[#38BDF8]' : envMode === 'equity' ? 'text-[#818CF8]' : 'text-[#FF9900]'
          }`}
          aria-label="Toggle function keys"
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Interactive <GO> Command Bar */}
        <div ref={cmdWrapRef} className="relative flex-1 min-w-0 flex items-stretch bg-[#000000] border-r border-[#252D39]">
          <form onSubmit={handleCommand} className="flex-1 flex items-stretch min-w-0">
            <span
              className={`hidden sm:flex items-center px-2 text-[10px] font-bold bg-[#0A0E14] border-r border-[#1F2733] whitespace-nowrap ${
                envMode === 'cfd' ? 'text-[#38BDF8]' : envMode === 'equity' ? 'text-[#818CF8]' : 'text-[#6EA8FE]'
              }`}
            >
              {activeDs?.symbol || (envMode === 'cfd' ? 'XAUUSD' : envMode === 'equity' ? 'SPY' : 'MES')}{' '}
              {envMode === 'cfd' ? '<CFD>' : envMode === 'equity' ? '<EQ>' : '<FUT>'}
            </span>
            <input
              ref={cmdRef}
              value={cmdInput}
              onFocus={() => setCmdOpen(true)}
              onChange={(e) => {
                setCmdInput(e.target.value);
                setHistoryIdx(-1);
                setCmdOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                  e.preventDefault();
                  const nextIdx = Math.min(cmdHistory.length - 1, historyIdx + 1);
                  setHistoryIdx(nextIdx);
                  setCmdInput(cmdHistory[nextIdx]);
                  setCmdOpen(false);
                } else if (e.key === 'ArrowDown' && historyIdx >= 0) {
                  e.preventDefault();
                  const nextIdx = historyIdx - 1;
                  setHistoryIdx(nextIdx);
                  setCmdInput(nextIdx >= 0 ? cmdHistory[nextIdx] : '');
                }
              }}
              placeholder={
                fetchingSym
                  ? `FETCHING ${fetchingSym} FROM MARKET FEED...`
                  : 'CMD: BT ORB MES 5M | ANL | DATA XAUUSD 15M | THEME PAPER...'
              }
              className="flex-1 min-w-0 bg-[#000000] text-[#FFD23F] placeholder:text-[#556173] px-2.5 text-[11.5px] font-semibold uppercase tracking-wide outline-none"
            />
            <span className="hidden md:flex items-center px-2 text-[9px] text-[#5F6C7E] whitespace-nowrap">
              [/] OR CTRL+K
            </span>
            <button type="submit" disabled={Boolean(fetchingSym)} className="ir-go">
              {fetchingSym ? '...' : 'GO'}
            </button>
          </form>

          {/* Live Autocomplete Menu */}
          {cmdOpen && paletteItems.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-50 bg-[var(--t-panel)] border border-[var(--t-accent)] max-h-80 overflow-y-auto">
              {paletteItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    item.action();
                    setCmdInput('');
                    setCmdOpen(false);
                  }}
                  className="w-full flex items-center justify-between gap-3 px-2.5 py-1.5 text-left hover:bg-[var(--t-row-hover)] border-b border-[var(--t-rule)] last:border-b-0"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-[var(--t-text)] truncate">{item.title}</div>
                    <div className="text-[9.5px] text-[var(--t-muted)] truncate">{item.subtitle}</div>
                  </div>
                  <span
                    className={`text-[9.5px] font-bold px-1.5 py-0.5 shrink-0 ${
                      item.kind === 'HIST'
                        ? 'bg-[var(--t-titlebar)] text-[var(--t-cyan)] border border-[var(--t-cyan)]/40'
                        : item.kind === 'FN'
                        ? 'bg-[var(--t-accent)] text-[var(--t-accent-text)]'
                        : 'bg-[var(--t-titlebar)] text-[var(--t-cyan)]'
                    }`}
                  >
                    {item.kind}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right Quick Action Strip */}
        <div className="flex items-stretch shrink-0">
          {/* Theme selector: Terminal / Slate / Paper */}
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value as ThemeId)}
            aria-label="Select theme"
            className="hidden xl:block bg-[var(--t-panel-alt)] text-[var(--t-accent)] border-r border-[var(--t-border)] px-2 text-[10px] font-bold uppercase outline-none cursor-pointer"
          >
            {THEME_ORDER.map((tId) => (
              <option key={tId} value={tId}>
                {tId.toUpperCase()}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={toggleDensity}
            title="Toggle compact / comfortable density"
            className="hidden xl:flex items-center px-2 text-[9.5px] font-bold border-r border-[var(--t-border)] bg-[var(--t-panel-alt)] text-[var(--t-text)] hover:text-[var(--t-accent)] cursor-pointer whitespace-nowrap"
          >
            {density === 'compact' ? 'CMP' : 'CMF'}
          </button>
          <button
            type="button"
            onClick={toggleFontMode}
            title="Toggle IBM Plex Mono / Sans font"
            className="hidden xl:flex items-center px-2 text-[9.5px] font-bold border-r border-[var(--t-border)] bg-[var(--t-panel-alt)] text-[var(--t-cyan)] hover:text-[var(--t-accent)] cursor-pointer whitespace-nowrap"
          >
            {fontMode.toUpperCase()}
          </button>
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
            className="hidden sm:flex items-center px-2 text-[10px] font-bold border-r border-[var(--t-border)] bg-[var(--t-panel-alt)] text-[var(--t-accent)] hover:bg-[var(--t-row-hover)] cursor-pointer"
          >
            ?
          </button>
          <div className="hidden md:flex px-2.5 items-center gap-1.5 text-[10px] border-r border-[#252D39] bg-[#0B0F15] whitespace-nowrap">
            <span className="text-[#8E99A8]">GOLDEN</span>
            <span className={goldenPassed === goldenResults.length ? 'text-[#00D66C] font-bold' : 'text-[#FF9900] font-bold'}>
              {goldenPassed}/{goldenResults.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setKillModalOpen(true)}
            className={`px-2.5 flex items-center gap-1 text-[10px] font-bold tracking-wider border-r border-[#252D39] whitespace-nowrap cursor-pointer ${
              killSwitchActive
                ? 'bg-[#FF3B5C] text-[#000000] hover:bg-[#FF5B77]'
                : 'bg-[#210A0F] text-[#FF3B5C] hover:bg-[#FF3B5C] hover:text-[#000000]'
            }`}
            title="Stop all running strategies/collectors or clear pre-loaded demo runs across all desks"
          >
            <OctagonX className="w-3.5 h-3.5 shrink-0" />
            <span>{killSwitchActive ? 'HALTED · RESET' : 'KILL SWITCH'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              envMode === 'cfd'
                ? setCfdScreen('btst')
                : envMode === 'equity'
                ? setEquityScreen('btst')
                : setNavScreen('backtests')
            }
            className={`hidden md:flex items-center px-3 font-bold text-[10.5px] tracking-wider whitespace-nowrap cursor-pointer ${
              envMode === 'cfd'
                ? 'bg-[#0C2536] hover:bg-[#38BDF8] hover:text-[#000000] text-[#38BDF8]'
                : envMode === 'equity'
                ? 'bg-[#1D2047] hover:bg-[#818CF8] hover:text-[#000000] text-[#818CF8]'
                : 'bg-[#152030] hover:bg-[#FF9900] hover:text-[#000000] text-[#FFD23F]'
            }`}
          >
            {envMode === 'cfd' ? '+ CFD BTST' : envMode === 'equity' ? '+ EQ BTST' : '+ RUN BTST'}
          </button>
        </div>
      </header>

      {/* BAR 2: Workflow-Grouped Navigation Bar */}
      <nav
        aria-label="Workspace workflow navigation"
        className={`no-print hidden lg:flex h-[28px] shrink-0 bg-[#080B10] border-b items-stretch overflow-x-auto ${
          envMode === 'cfd'
            ? 'border-[#38BDF8]/60'
            : envMode === 'equity'
            ? 'border-[#818CF8]/60'
            : 'border-[#252D39]'
        }`}
      >
        {envMode === 'cfd' ? (
          <>
            {WORKFLOW_GROUP_ORDER.map((group) => {
              const items = CFD_NAV_ITEMS.filter((i) => i.group === group);
              if (items.length === 0) return null;
              return (
                <div key={group} className="flex items-stretch border-r border-[#252D39] flex-auto shrink-0">
                  {group !== 'Desk' && group !== 'Sys' && (
                    <span className="hidden 2xl:flex items-center px-1.5 text-[8.5px] font-bold uppercase tracking-wider text-[#6E7A8D] bg-[#06090D] border-r border-[#1C2229] select-none">
                      {group}
                    </span>
                  )}
                  {items.map((item) => {
                    const active = cfdScreen === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={`${group}: ${item.label}`}
                        onClick={() => setCfdScreen(item.id)}
                        className={`ir-fkey flex-1 justify-center ${
                          active ? '!bg-[#38BDF8] !text-[#000000] font-bold' : ''
                        }`}
                      >
                        <span className={active ? 'text-[#000000]' : 'text-[#38BDF8]'}>{item.fkey}</span>
                        <span>{item.code}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
            <div className="shrink-0 bg-[#080B10] flex items-center justify-end px-2.5 gap-3 text-[9.5px] text-[#8C98A8] whitespace-nowrap">
              <span>DESK: <strong className="text-[#38BDF8]">{activeCfdNav.label}</strong></span>
              <span>|</span>
              <span>{meta.datasets.filter(isCfdDatasetByMeta).length} CFD DATA</span>
              <span>|</span>
              <span>{meta.instruments.filter((i) => i.assetClass === 'cfd').length} SPECS</span>
            </div>
          </>
        ) : envMode === 'equity' ? (
          <>
            {WORKFLOW_GROUP_ORDER.map((group) => {
              const items = EQUITY_NAV_ITEMS.filter((i) => i.group === group);
              if (items.length === 0) return null;
              return (
                <div key={group} className="flex items-stretch border-r border-[#252D39] flex-auto shrink-0">
                  {group !== 'Desk' && group !== 'Sys' && (
                    <span className="hidden 2xl:flex items-center px-1.5 text-[8.5px] font-bold uppercase tracking-wider text-[#6E7A8D] bg-[#06090D] border-r border-[#1C2229] select-none">
                      {group}
                    </span>
                  )}
                  {items.map((item) => {
                    const active = equityScreen === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={`${group}: ${item.label}`}
                        onClick={() => setEquityScreen(item.id)}
                        className={`ir-fkey flex-1 justify-center ${
                          active ? '!bg-[#818CF8] !text-[#000000] font-bold' : ''
                        }`}
                      >
                        <span className={active ? 'text-[#000000]' : 'text-[#818CF8]'}>{item.fkey}</span>
                        <span>{item.code}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
            <div className="shrink-0 bg-[#080B10] flex items-center justify-end px-2.5 gap-3 text-[9.5px] text-[#8C98A8] whitespace-nowrap">
              <span>DESK: <strong className="text-[#818CF8]">{activeEquityNav.label}</strong></span>
              <span>|</span>
              <span>{meta.datasets.filter((d) => isEquityDataset(d, meta.instruments)).length} EQ DATA</span>
              <span>|</span>
              <span>{meta.instruments.filter((i) => i.assetClass === 'equity' || i.assetClass === 'etf').length} SPECS</span>
            </div>
          </>
        ) : (
          <>
            {WORKFLOW_GROUP_ORDER.map((group) => {
              const items = NAV_ITEMS.filter((i) => i.group === group);
              if (items.length === 0) return null;
              return (
                <div key={group} className="flex items-stretch border-r border-[#252D39] flex-auto shrink-0">
                  {group !== 'Desk' && group !== 'Sys' && (
                    <span className="hidden 2xl:flex items-center px-1.5 text-[8.5px] font-bold uppercase tracking-wider text-[#6E7A8D] bg-[#06090D] border-r border-[#1C2229] select-none">
                      {group}
                    </span>
                  )}
                  {items.map((item) => {
                    const active = navScreen === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        title={`${group}: ${item.label}`}
                        onClick={() => setNavScreen(item.id)}
                        className={`ir-fkey flex-1 justify-center ${active ? 'ir-fkey-active' : ''}`}
                      >
                        <span className={active ? 'text-[#000000]' : 'text-[#FFA028]'}>{item.fkey}</span>
                        <span>{item.code}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
            <div className="shrink-0 bg-[#080B10] flex items-center justify-end px-2.5 gap-3 text-[9.5px] text-[#8C98A8] whitespace-nowrap">
              <span>{activeNav.group.toUpperCase()}: <strong className="text-[#FFA028]">{activeNav.label}</strong></span>
              <span>|</span>
              <span>{meta.datasets.length} DS</span>
              <span>|</span>
              <span>{meta.strategies.length} STRAT</span>
              <span>|</span>
              <span>{meta.runs.length} RUN</span>
            </div>
          </>
        )}
      </nav>

      {/* Mobile Function Drawer */}
      {mobileMenu && (
        <div
          className={`no-print lg:hidden bg-[#080B10] border-b p-1.5 space-y-1.5 ${
            envMode === 'cfd'
              ? 'border-[#38BDF8]'
              : envMode === 'equity'
              ? 'border-[#818CF8]'
              : 'border-[#FFA028]'
          }`}
        >
          {WORKFLOW_GROUP_ORDER.map((group) => {
            const list =
              envMode === 'cfd'
                ? CFD_NAV_ITEMS.filter((i) => i.group === group)
                : envMode === 'equity'
                ? EQUITY_NAV_ITEMS.filter((i) => i.group === group)
                : NAV_ITEMS.filter((i) => i.group === group);
            if (list.length === 0) return null;
            return (
              <div key={group}>
                <div className="text-[9px] font-bold uppercase tracking-wider text-[#8C98A8] px-1 mb-0.5">
                  {group}
                </div>
                <div className="grid grid-cols-3 gap-px">
                  {list.map((item) => {
                    const active =
                      envMode === 'cfd'
                        ? cfdScreen === item.id
                        : envMode === 'equity'
                        ? equityScreen === item.id
                        : navScreen === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          if (envMode === 'cfd') setCfdScreen(item.id as CfdScreen);
                          else if (envMode === 'equity') setEquityScreen(item.id as EquityScreen);
                          else setNavScreen(item.id as NavScreen);
                          setMobileMenu(false);
                        }}
                        className={`px-2 py-2 text-[10px] font-bold text-left ${
                          active
                            ? envMode === 'cfd'
                              ? 'bg-[#38BDF8] text-[#000000]'
                              : envMode === 'equity'
                              ? 'bg-[#818CF8] text-[#000000]'
                              : 'bg-[#FFA028] text-[#000000]'
                            : 'bg-[#0B0F15] text-[#F2F2F2]'
                        }`}
                      >
                        <span
                          className={
                            active
                              ? 'text-[#000000]'
                              : envMode === 'cfd'
                              ? 'text-[#38BDF8]'
                              : envMode === 'equity'
                              ? 'text-[#818CF8]'
                              : 'text-[#FFA028]'
                          }
                        >
                          {item.fkey}
                        </span>{' '}
                        {item.code}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* BAR 3: Market Tape Strip (Filtered to CFD datasets in CFD mode, Equities in EQUITIES mode) */}
      <div className="no-print h-[24px] shrink-0 bg-[#0D131C] border-b border-[#252D39] px-2 flex items-center justify-between gap-2 overflow-x-auto text-[10.5px] tabular-nums">
        <div className="flex items-center gap-0">
          {(() => {
            const visibleQuotes =
              envMode === 'cfd'
                ? stripQuotes.filter((q) => {
                    const ds = meta.datasets.find((d) => d.id === q.datasetId);
                    return ds ? isCfdDatasetByMeta(ds) : false;
                  })
                : envMode === 'equity'
                ? stripQuotes.filter((q) => {
                    const ds = meta.datasets.find((d) => d.id === q.datasetId);
                    return ds ? isEquityDataset(ds, meta.instruments) : false;
                  })
                : stripQuotes;
            const fmtPx = (v: number) => (v > 0 ? (v < 10 ? v.toFixed(5) : v.toFixed(2)) : '—');
            return (
              <>
                {activeQuote && (envMode === 'futures' || visibleQuotes.some((v) => v.datasetId === activeQuote.datasetId)) && (
                  <div className="flex items-center gap-2 pr-3 mr-2 border-r border-[#252D39] whitespace-nowrap">
                    <span
                      className={
                        envMode === 'cfd'
                          ? 'text-[#38BDF8] font-bold'
                          : envMode === 'equity'
                          ? 'text-[#818CF8] font-bold'
                          : 'text-[#FFD23F] font-bold'
                      }
                    >
                      {activeQuote.symbol} {activeQuote.timeframe}
                    </span>
                    <span className="text-[#FFFFFF] font-bold">{fmtPx(activeQuote.lastClose)}</span>
                    <span className={activeQuote.changePct >= 0 ? 'text-[#00D66C] font-bold' : 'text-[#FF3B5C] font-bold'}>
                      {activeQuote.changePct >= 0 ? '▲' : '▼'} {Math.abs(activeQuote.changePct).toFixed(2)}%
                    </span>
                  </div>
                )}
                {visibleQuotes.map((q) => {
                  const sel = activeDs?.symbol === q.symbol;
                  return (
                    <button
                      key={q.datasetId}
                      type="button"
                      onClick={() => setActiveDatasetId(q.datasetId)}
                      className={`flex items-center gap-1.5 px-2 h-[22px] border-r border-[#1D2531] whitespace-nowrap cursor-pointer ${
                        sel ? 'bg-[#1B2638] text-[#FFFFFF]' : 'hover:bg-[#141D2B] text-[#A9B4C4]'
                      }`}
                    >
                      <span
                        className={
                          sel
                            ? envMode === 'cfd'
                              ? 'text-[#38BDF8] font-bold'
                              : envMode === 'equity'
                              ? 'text-[#818CF8] font-bold'
                              : 'text-[#FF9900] font-bold'
                            : envMode === 'equity'
                            ? 'text-[#818CF8] font-semibold'
                            : q.sourceType === 'imported'
                            ? 'text-[#38BDF8] font-bold'
                            : envMode === 'cfd'
                            ? 'text-[#38BDF8] font-semibold'
                            : 'text-[#FFD23F] font-semibold'
                        }
                      >
                        {q.symbol}
                      </span>
                      <span>{fmtPx(q.lastClose)}</span>
                      <span className={q.changePct >= 0 ? 'text-[#00D66C]' : 'text-[#FF3B5C]'}>
                        {q.changePct >= 0 ? '+' : ''}
                        {q.changePct.toFixed(2)}%
                      </span>
                    </button>
                  );
                })}
                {envMode === 'cfd' && visibleQuotes.length === 0 && (
                  <span className="text-[#6E7A8D] text-[10px]">
                    NO CFD DATASETS LOADED — OPEN F2 DATA TO PULL DUKASCOPY OR MT5 BARS
                  </span>
                )}
                {envMode === 'equity' && visibleQuotes.length === 0 && (
                  <span className="text-[#6E7A8D] text-[10px]">
                    NO EQUITY / ETF DATASETS LOADED — OPEN F2 DATA TO DOWNLOAD ALPACA SIP / IEX BARS
                  </span>
                )}
              </>
            );
          })()}
        </div>
        <div className="hidden xl:flex items-center gap-2 text-[9.5px] text-[#8C98A8] whitespace-nowrap">
          <span>
            {envMode === 'cfd'
              ? 'BID/ASK CFD ENGINE'
              : envMode === 'equity'
              ? 'EQUITY / ETF · RULE 4210'
              : 'DETERMINISTIC ENGINE'}
          </span>
          <span>|</span>
          <span>{envMode === 'equity' ? 'ET (NYSE)' : 'UTC / ET'}</span>
        </div>
      </div>

      {/* Active Global Kill Switch Status Banner */}
      {killSwitchActive && (
        <div className="no-print shrink-0 bg-[#24070D] border-b border-[#FF3B5C] px-3 py-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
          <div className="flex items-center gap-2 text-[#FF6B85] font-bold tracking-wide">
            <OctagonX className="w-3.5 h-3.5 shrink-0 text-[#FF3B5C]" />
            <span>
              KILL SWITCH ENGAGED — {DESK_LABEL[envMode]} DESK: BACKTESTS, AUTO-COLLECTORS &amp; PAPER LOOPS ARE HALTED.
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setKillModalOpen(true)}
              className="px-2 py-0.5 border border-[#FF3B5C] text-[#FF6B85] hover:bg-[#FF3B5C] hover:text-[#000000] font-bold text-[10px] cursor-pointer"
            >
              FRESH START / CLEAR
            </button>
            <button
              type="button"
              onClick={releaseGlobalKillSwitch}
              className="px-2 py-0.5 bg-[#00D66C] text-[#000000] hover:bg-[#22F28A] font-bold text-[10px] cursor-pointer"
            >
              RELEASE &amp; RESUME
            </button>
          </div>
        </div>
      )}

      {/* FULL-BLEED WORKSTATION VIEWPORT */}
      <main
        className={`flex-1 overflow-y-auto term-canvas-bg ${
          envMode === 'futures' && navScreen === 'overview' ? 'p-0' : 'p-2'
        }`}
      >
        <div className={envMode === 'futures' && navScreen === 'overview' ? 'w-full min-h-full' : 'w-full pb-4'}>
          {envMode === 'cfd' ? (
            <>
              {cfdScreen === 'btst' && <PyBacktestView desk="cfd" />}
              {(cfdScreen === 'desk' || cfdScreen === 'data' || cfdScreen === 'specs') && (
                <CfdWorkspaceView
                  activeTab={cfdScreen}
                  onChangeTab={(t) => setCfdScreen(t)}
                  onOpenAnalytics={(runId) => {
                    setSelectedRunId(runId);
                    setCfdScreen('analytics');
                  }}
                  onOpenSummary={(runId) => {
                    setSelectedRunId(runId);
                    setCfdScreen('summary');
                  }}
                />
              )}
              {cfdScreen === 'summary' && (
                <StrategySummaryView
                  envMode="cfd"
                  onOpenBacktests={() => setCfdScreen('btst')}
                  onOpenAnalytics={(runId) => {
                    setSelectedRunId(runId);
                    setCfdScreen('analytics');
                  }}
                />
              )}
              {cfdScreen === 'optimization' && <OptimizationView envMode="cfd" />}
              {cfdScreen === 'portfolio' && <PortfolioView envMode="cfd" />}
              {cfdScreen === 'strategies' && <PythonStrategyView />}
              {cfdScreen === 'analytics' && (
                <AnalyticsView
                  envMode="cfd"
                  onOpenReports={() => setCfdScreen('reports')}
                  onOpenBacktests={() => setCfdScreen('btst')}
                />
              )}
              {cfdScreen === 'research' && <ResearchLabView envMode="cfd" />}
              {cfdScreen === 'reports' && <ReportsView envMode="cfd" />}
              {cfdScreen === 'paper' && <PaperDeskView key="cfd" envMode="cfd" />}
              {cfdScreen === 'settings' && <SettingsView envMode="cfd" />}
            </>
          ) : envMode === 'equity' ? (
            <>
              {(equityScreen === 'desk' ||
                equityScreen === 'data' ||
                equityScreen === 'specs' ||
                equityScreen === 'universe' ||
                equityScreen === 'btst' ||
                equityScreen === 'live' ||
                equityScreen === 'journal') && (
                <EquityDeskView
                  activeTab={equityScreen}
                  onChangeTab={(t) => setEquityScreen(t)}
                  onOpenAnalytics={(runId) => {
                    setSelectedRunId(runId);
                    setEquityScreen('analytics');
                  }}
                  onOpenSummary={(runId) => {
                    setSelectedRunId(runId);
                    setEquityScreen('summary');
                  }}
                  onOpenReports={(runId) => {
                    if (runId) setSelectedRunId(runId);
                    setEquityScreen('reports');
                  }}
                />
              )}
              {equityScreen === 'summary' && (
                <StrategySummaryView
                  envMode="equity"
                  onOpenBacktests={() => setEquityScreen('btst')}
                  onOpenAnalytics={(runId) => {
                    setSelectedRunId(runId);
                    setEquityScreen('analytics');
                  }}
                />
              )}
              {equityScreen === 'optimization' && <OptimizationView />}
              {equityScreen === 'portfolio' && <PortfolioView />}
              {equityScreen === 'strategies' && <PythonStrategyView />}
              {equityScreen === 'analytics' && (
                <AnalyticsView
                  envMode="equity"
                  onOpenReports={() => setEquityScreen('reports')}
                  onOpenBacktests={() => setEquityScreen('btst')}
                />
              )}
              {equityScreen === 'research' && <ResearchLabView />}
              {equityScreen === 'reports' && <ReportsView envMode="equity" />}
              {equityScreen === 'paper' && <PaperDeskView key="equity" />}
              {equityScreen === 'settings' && <SettingsView />}
            </>
          ) : (
            <>
              {navScreen === 'overview' && <OverviewView />}
              {navScreen === 'data' && <MarketDataView />}
              {navScreen === 'research' && <ResearchLabView />}
              {navScreen === 'strategies' && <PythonStrategyView />}
              {navScreen === 'backtests' && <PyBacktestView desk="futures" />}
              {navScreen === 'summary' && (
                <StrategySummaryView
                  onOpenBacktests={() => setNavScreen('backtests')}
                  onOpenAnalytics={(runId) => {
                    setSelectedRunId(runId);
                    setNavScreen('analytics');
                  }}
                />
              )}
              {navScreen === 'analytics' && <AnalyticsView />}
              {navScreen === 'optimization' && <OptimizationView />}
              {navScreen === 'portfolio' && <PortfolioView />}
              {navScreen === 'reports' && <ReportsView />}
              {navScreen === 'paper' && <PaperDeskView key="futures" />}
              {navScreen === 'settings' && <SettingsView />}
            </>
          )}
        </div>
      </main>

      {/* Sharp Terminal Status / Toast Bar */}
      {toasts.length > 0 && (
        <div className="no-print fixed bottom-7 right-3 z-50 flex flex-col gap-1 max-w-md">
          {toasts.map((t) => {
            const border =
              t.tone === 'success'
                ? 'border-[#00D66C]'
                : t.tone === 'warning'
                ? 'border-[#FFD23F]'
                : t.tone === 'error'
                ? 'border-[#FF3B5C]'
                : 'border-[#FF9900]';
            return (
              <div
                key={t.id}
                className={`bg-[#000000] border ${border} px-2.5 py-1.5 flex items-start justify-between gap-2 text-[10.5px] font-semibold text-[#F0F3F7]`}
              >
                <span>{t.text}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  className="text-[#8E99A8] hover:text-[#FF9900] shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {/* Global Kill Switch & Fresh Start Modal */}
      {killModalOpen && (() => {
        const scope = splitWorkspace(meta, killDesks);
        const deskJobs = autoCollectors.filter((c) => inScope(deskOfCollector(c, meta), killDesks));
        const armedCollectors = deskJobs.filter((c) => c.enabled).length;
        const noDesk = killDesks.length === 0;
        const deskNames = killDesks.length === ALL_DESKS.length ? 'ALL DESKS' : killDesks.map((d) => DESK_LABEL[d]).join(' + ');
        const unassigned = [
              ...meta.runs.map((r) => deskOfRun(r, meta)),
              ...meta.experiments.map((e) => deskOf(e, meta)),
              ...meta.hypotheses.map((h) => deskOf(h, meta)),
              ...meta.reports.map((r) => deskOfReport(r, meta)),
            ].filter((d) => d === null).length;
        const cfdSpecsCount = meta.instruments.filter((i) => i.assetClass === 'cfd').length;
        const hasDeskContent =
          deskJobs.length > 0 || Object.values(scope).some((part) => part.picked.length > 0);
        const isBusy = clearingFresh || snapBusyId !== null;
        return (
          <div
            className="fixed inset-0 z-50 bg-[#000000]/80 flex items-center justify-center p-4"
            onClick={() => !isBusy && setKillModalOpen(false)}
          >
            <div
              className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#05070A] border border-[#FF3B5C] text-[#F0F3F7] font-mono"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sticky top-0 z-10 flex items-center justify-between px-3 py-2 bg-[#1F080D] border-b border-[#FF3B5C]">
                <div className="flex items-center gap-2 text-[#FF3B5C] font-bold text-[12px] tracking-wider">
                  <OctagonX className="w-4 h-4" />
                  <span>KILL SWITCH &amp; DESK SNAPSHOTS ({deskNames || 'NO DESK SELECTED'})</span>
                </div>
                <button
                  type="button"
                  onClick={() => setKillModalOpen(false)}
                  disabled={isBusy}
                  className="text-[#A9B4C4] hover:text-[#FFFFFF] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-4 text-[11px]">
                {/* Explicit Market Data Protection Notice */}
                <div className="border border-[#00D66C]/60 bg-[#071A11] px-3 py-2 text-[10.5px] text-[#9BF5C4]">
                  <strong>MARKET DATA PROTECTED:</strong> Your <strong>{meta.datasets.length}</strong> dataset(s) and{' '}
                  <strong>{cfdSpecsCount}</strong> CFD broker spec(s) are <strong>never</strong> touched or deleted by
                  the Kill Switch, Fresh Start, or snapshot reloads. Deleting market data is always your own decision in
                  the Data catalogue.
                </div>

                {/* Desk selection */}
                <div className="flex flex-wrap items-center gap-2 border border-[#252D39] bg-[#0B0F15] p-2">
                  <span className="text-[9px] text-[#7D8A9C] tracking-wider">APPLY TO</span>
                  {ALL_DESKS.map((d) => (
                    <label key={d} className="flex-1 flex items-center justify-center gap-1.5 border border-[#252D39] px-2 py-1 font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={isBusy}
                        checked={killDesks.includes(d)}
                        onChange={(e) =>
                          setKillDesks(ALL_DESKS.filter((x) => (x === d ? e.target.checked : killDesks.includes(x))))
                        }
                        className="accent-[#FF3B5C]"
                      />
                      {DESK_LABEL[d]}
                      {haltedDesks.includes(d) && <span className="text-[#FF3B5C]">· HALTED</span>}
                    </label>
                  ))}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setKillDesks(ALL_DESKS)}
                    className="px-2 py-1 border border-[#252D39] text-[#A9B4C4] hover:text-[#FFFFFF] font-bold text-[10px] cursor-pointer"
                  >
                    SELECT ALL
                  </button>
                  {unassigned > 0 && (
                    <div className="w-full text-[10px] text-[#FFD23F]">
                      {unassigned} item(s) have no identifiable desk. They are cleared only when all desks are selected.
                    </div>
                  )}
                </div>

                {/* Live snapshot of affected items */}
                <div className="grid grid-cols-3 gap-px bg-[#252D39] border border-[#252D39]">
                  {[
                    { k: 'ACTIVE JOB', v: activeJob ? 'RUNNING' : 'IDLE', c: activeJob ? 'text-[#FF3B5C]' : 'text-[#00D66C]' },
                    { k: 'ARMED COLLECTORS', v: String(armedCollectors), c: armedCollectors > 0 ? 'text-[#FFD23F]' : 'text-[#A9B4C4]' },
                    { k: 'SAVED RUNS', v: String(scope.runs.picked.length), c: scope.runs.picked.length > 0 ? 'text-[#FFFFFF]' : 'text-[#6E7A8D]' },
                    { k: 'HYPOTHESES', v: String(scope.hypotheses.picked.length), c: scope.hypotheses.picked.length > 0 ? 'text-[#FFFFFF]' : 'text-[#6E7A8D]' },
                    { k: 'REPORTS / EXPS', v: `${scope.reports.picked.length} / ${scope.experiments.picked.length}`, c: 'text-[#FFFFFF]' },
                    { k: 'SAVED SNAPSHOTS', v: String(deskSnapshots.length), c: deskSnapshots.length > 0 ? 'text-[#38BDF8]' : 'text-[#6E7A8D]' },
                  ].map((item) => (
                    <div key={item.k} className="bg-[#0B0F15] p-2">
                      <div className="text-[9px] text-[#7D8A9C] tracking-wider">{item.k}</div>
                      <div className={`text-[13px] font-bold mt-0.5 tabular-nums ${item.c}`}>{item.v}</div>
                    </div>
                  ))}
                </div>

                {/* Option 1: Halt Only */}
                <div className="border border-[#252D39] bg-[#0B0F15] p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-[#F0F3F7]">1. Stop Running Activity Only</div>
                    <div className="text-[10px] text-[#8E99A8] mt-0.5">
                      Terminates active backtest workers, pauses auto-collectors, and halts Paper Desk replay,
                      shadow polling, and live scanning. Keeps every run and dataset untouched.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy || noDesk}
                    onClick={() => {
                      engageGlobalKillSwitch(killDesks);
                      setKillModalOpen(false);
                    }}
                    className="px-3 py-1.5 bg-[#FF3B5C] hover:bg-[#FF5B77] text-[#000000] font-bold text-[10.5px] tracking-wider shrink-0 cursor-pointer"
                  >
                    STOP {deskNames}
                  </button>
                </div>

                {/* Option 2: Save Snapshot & Refresh Desks */}
                <div className="border border-[#FF3B5C]/70 bg-[#14070B] p-3 space-y-2.5">
                  <div>
                    <div className="font-bold text-[#FF6B85]">2. Refresh Selected Desks (Save &amp; Clear Runs)</div>
                    <div className="text-[10px] text-[#A9B4C4] mt-0.5">
                      Stops activity and clears runs, run artifacts, hypotheses, reports, and experiments on{' '}
                      <strong className="text-[#FFFFFF]">{deskNames || 'no desk'}</strong> only. Other desks and the
                      Deflated Sharpe trial count are kept.
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-[10.5px] text-[#D7DEE8] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveBeforeClear}
                      onChange={(e) => setSaveBeforeClear(e.target.checked)}
                      className="accent-[#38BDF8]"
                    />
                    <span>Save a snapshot of the selected desks first so I can reload it anytime</span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={snapshotName}
                      onChange={(e) => setSnapshotName(e.target.value)}
                      placeholder="Snapshot label (optional, e.g. XAUUSD baseline runs)"
                      className="flex-1 min-w-[200px] bg-[#05070A] border border-[#252D39] focus:border-[#38BDF8] px-2 py-1 text-[10.5px] text-[#F0F3F7] placeholder:text-[#5F6C7E] outline-none"
                    />
                    <button
                      type="button"
                      disabled={isBusy || !hasDeskContent}
                      onClick={async () => {
                        setClearingFresh(true);
                        try {
                          await saveDeskSnapshot(snapshotName, killDesks);
                          setSnapshotName('');
                        } finally {
                          setClearingFresh(false);
                        }
                      }}
                      className="px-2.5 py-1 border border-[#38BDF8] bg-[#081F2D] hover:bg-[#38BDF8] text-[#38BDF8] hover:text-[#000000] font-bold text-[10px] tracking-wider cursor-pointer disabled:opacity-40"
                    >
                      SAVE SNAPSHOT ONLY
                    </button>
                  </div>

                  <label className="flex items-center gap-2 text-[10.5px] text-[#D7DEE8] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={wipeCollectors}
                      onChange={(e) => setWipeCollectors(e.target.checked)}
                      className="accent-[#FF3B5C]"
                    />
                    <span>
                      Clear auto-collector schedules &amp; logs ({deskJobs.length} scheduled — collected bars stay
                      saved)
                    </span>
                  </label>

                  <div className="flex items-center justify-end pt-1">
                    <button
                      type="button"
                      disabled={isBusy || noDesk}
                      onClick={async () => {
                        setClearingFresh(true);
                        try {
                          await clearWorkspaceForFreshStart({
                            saveSnapshotFirst: saveBeforeClear,
                            snapshotName,
                            removeAutoCollectors: wipeCollectors,
                            desks: killDesks,
                          });
                          setSnapshotName('');
                          setKillModalOpen(false);
                        } finally {
                          setClearingFresh(false);
                        }
                      }}
                      className="px-3 py-1.5 border border-[#FF3B5C] bg-[#3A0C15] hover:bg-[#FF3B5C] text-[#FF8599] hover:text-[#000000] font-bold text-[10.5px] tracking-wider cursor-pointer disabled:opacity-50"
                    >
                      {clearingFresh
                        ? 'WORKING...'
                        : saveBeforeClear && hasDeskContent
                        ? `SAVE, STOP & CLEAR ${deskNames}`
                        : `STOP & CLEAR ${deskNames}`}
                    </button>
                  </div>
                </div>

                {/* Option 3: Saved Desk Snapshots */}
                <div className="border border-[#252D39] bg-[#0B0F15] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-[#38BDF8]">
                      3. Saved Desk Snapshots ({deskSnapshots.length})
                    </div>
                    <span className="text-[9.5px] text-[#7D8A9C]">
                      Reload restores runs, reports &amp; collectors (paused) — market data untouched
                    </span>
                  </div>
                  {deskSnapshots.length === 0 ? (
                    <div className="text-[10px] text-[#6E7A8D] py-2">
                      No saved desk snapshots yet. Save one above before refreshing so you can return to it anytime.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#1D2531] border border-[#1D2531] max-h-48 overflow-y-auto">
                      {deskSnapshots.map((snap) => (
                        <div
                          key={snap.id}
                          className="p-2 flex flex-wrap items-center justify-between gap-2 bg-[#06090D]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-[#F0F3F7] truncate">{snap.name}</div>
                            <div className="text-[9.5px] text-[#38BDF8]">
                              {(snap.desks ?? ALL_DESKS).map((d) => DESK_LABEL[d]).join(' + ')}
                            </div>
                            <div className="text-[9.5px] text-[#7D8A9C] tabular-nums">
                              {new Date(snap.createdAtUtc).toLocaleString()} · {snap.counts.runs} runs ·{' '}
                              {snap.counts.hypotheses} hyp · {snap.counts.reports} rpt · {snap.counts.experiments} exp ·{' '}
                              {snap.counts.autoCollectors} coll
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setSnapBusyId(snap.id);
                                try {
                                  const ok = await restoreDeskSnapshot(snap.id);
                                  if (ok) setKillModalOpen(false);
                                } finally {
                                  setSnapBusyId(null);
                                }
                              }}
                              className="px-2.5 py-1 bg-[#38BDF8] hover:bg-[#5CCBFF] text-[#000000] font-bold text-[10px] cursor-pointer disabled:opacity-50"
                            >
                              {snapBusyId === snap.id ? 'LOADING...' : 'RELOAD'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setSnapBusyId(snap.id);
                                try {
                                  await deleteDeskSnapshot(snap.id);
                                } finally {
                                  setSnapBusyId(null);
                                }
                              }}
                              className="px-2 py-1 border border-[#252D39] text-[#A9B4C4] hover:border-[#FF3B5C] hover:text-[#FF6B85] font-bold text-[10px] cursor-pointer disabled:opacity-50"
                            >
                              DEL
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Footer: Release / Cancel */}
                <div className="flex items-center justify-between pt-2 border-t border-[#252D39]">
                  {killSwitchActive ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        releaseGlobalKillSwitch();
                        setKillModalOpen(false);
                      }}
                      className="px-3 py-1.5 bg-[#00D66C] hover:bg-[#22F28A] text-[#000000] font-bold text-[10.5px] tracking-wider cursor-pointer"
                    >
                      RELEASE {DESK_LABEL[envMode]} (RESUME)
                    </button>
                  ) : (
                    <span className="text-[10px] text-[#6E7A8D]">
                      Tip: type <strong className="text-[#FFD23F]">KILL</strong> in the command bar anytime.
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setKillModalOpen(false)}
                    className="px-3 py-1.5 border border-[#252D39] text-[#A9B4C4] hover:text-[#FFFFFF] font-bold text-[10.5px] cursor-pointer"
                  >
                    CLOSE
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      {/* Persistent Bottom Status Bar */}
      {(() => {
        const isLiveConnected = liveFeedState?.status === 'connected' && !liveFeedState.isStale;
        const isLiveStale =
          liveFeedState?.status === 'stale' ||
          (liveFeedState?.status === 'connected' && Boolean(liveFeedState.isStale));
        const sourceMode: DataSourceMode = isLiveStale
          ? 'STALE'
          : isLiveConnected
          ? 'LIVE'
          : activeDs
          ? activeDs.sourceType === 'imported'
            ? 'HISTORICAL'
            : 'SYNTHETIC'
          : 'NONE';
        const providerLabel =
          isLiveConnected || isLiveStale
            ? liveFeedState?.provider || 'live-feed'
            : activeDs?.provider === 'alpaca'
            ? `Alpaca ${(activeDs.alpacaFeed || 'sip').toUpperCase()}`
            : activeDs?.provider === 'databento'
            ? 'Databento'
            : activeDs?.provider === 'dukascopy-node'
            ? 'Dukascopy'
            : activeDs?.provider === 'mt5-bridge'
            ? 'MT5 Bridge'
            : activeDs?.provider === 'csv-mt5'
            ? 'MT5 CSV'
            : activeDs?.provider === 'yahoo'
            ? 'Yahoo Delayed'
            : activeDs?.sourceType === 'synthetic'
            ? 'Local Synthetic'
            : activeDs?.sourceLabel || '';
        const rawTs =
          isLiveConnected || isLiveStale
            ? liveFeedState?.lastUpdateUtc
            : activeDs?.dateEndUtc || activeDs?.importedAtUtc;
        const lastUpdateUtc = rawTs
          ? `${rawTs.slice(0, 10)} ${rawTs.slice(11, 16)}Z`
          : '—';
        const locks = activeDs ? loadAllHoldoutLocks() : {};
        const lock = activeDs ? locks[activeDs.id] : undefined;
        const holdoutStatus: HoldoutStatusLabel = !lock
          ? 'NONE'
          : lock.sealed
          ? 'SEALED'
          : 'VIEWED';
        const holdoutDetail = lock ? `${lock.holdoutPct}%` : undefined;
        return (
          <StatusBar
            datasetLabel={activeDs ? `${activeDs.symbol} ${activeDs.timeframe}` : 'NONE'}
            dataSource={providerLabel}
            sourceMode={sourceMode}
            lastUpdateUtc={lastUpdateUtc}
            strategyLabel={meta.runs[0]?.strategyName || meta.strategies[0]?.name || 'NONE'}
            holdoutStatus={holdoutStatus}
            holdoutDetail={holdoutDetail}
            runId={meta.runs[0]?.id || 'NONE'}
            timezone={meta.settings.displayTimezone || 'UTC'}
            engineMode={envMode === 'cfd' ? 'CFD BID/ASK' : envMode === 'equity' ? 'EQUITY / ETF' : 'FUTURES DET'}
            themeLabel={theme}
            densityLabel={density}
          />
        );
      })()}

      <ShortcutsOverlay open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <WorkspaceProvider>
        <TerminalShell />
      </WorkspaceProvider>
    </ThemeProvider>
  );
}
