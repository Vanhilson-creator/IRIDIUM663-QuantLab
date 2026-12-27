/**
 * Persistence helpers for per-run Bootstrap / Monte Carlo results and Paper Desk session summaries.
 * Uses localStorage with safe fallbacks so pure Node tests work seamlessly without DOM storage.
 */
import type { BootstrapResult, MonteCarloMode, MonteCarloSimulationResult } from './resampling';

export const CONFIDENCE_RESULTS_KEY = 'iridium663_confidence_results_v1';
export const PAPER_SESSIONS_KEY = 'iridium663_paper_sessions_v1';

export interface SavedConfidenceRecord {
  runId: string;
  savedAtUtc: string;
  seed: number;
  bsIterations: number;
  mcIterations: number;
  mcMode: MonteCarloMode;
  ddLimitPct: number;
  lossLimitPct: number;
  bsResult: BootstrapResult | null;
  mcResult: MonteCarloSimulationResult | null;
}

export function loadSavedConfidence(runId: string): SavedConfidenceRecord | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(CONFIDENCE_RESULTS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, SavedConfidenceRecord>;
    return map[runId] ?? null;
  } catch {
    return null;
  }
}

export function saveConfidenceRecord(record: SavedConfidenceRecord): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(CONFIDENCE_RESULTS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, SavedConfidenceRecord>) : {};
    map[record.runId] = record;
    window.localStorage.setItem(CONFIDENCE_RESULTS_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export function clearSavedConfidence(runId: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(CONFIDENCE_RESULTS_KEY);
    if (!raw) return;
    const map = JSON.parse(raw) as Record<string, SavedConfidenceRecord>;
    delete map[runId];
    window.localStorage.setItem(CONFIDENCE_RESULTS_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export interface PaperDeskSessionLog {
  id: string;
  strategyId: string;
  loggedAtUtc: string;
  source: 'replay' | 'shadow';
  tradesClosed: number;
  netPnl: number;
  note?: string;
}

export function loadPaperDeskSessions(strategyId?: string): PaperDeskSessionLog[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(PAPER_SESSIONS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as PaperDeskSessionLog[];
    if (!Array.isArray(list)) return [];
    return strategyId ? list.filter((s) => s.strategyId === strategyId) : list;
  } catch {
    return [];
  }
}

export function appendPaperDeskSession(entry: Omit<PaperDeskSessionLog, 'id' | 'loggedAtUtc'>): PaperDeskSessionLog {
  const full: PaperDeskSessionLog = {
    ...entry,
    id: `PS-${Date.now()}`,
    loggedAtUtc: new Date().toISOString(),
  };
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const existing = loadPaperDeskSessions();
      const next = [full, ...existing].slice(0, 200);
      window.localStorage.setItem(PAPER_SESSIONS_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  return full;
}

export function summarizePaperDeskSessions(sessions: PaperDeskSessionLog[]): {
  sessionCount: number;
  distinctWeeks: number;
  totalTrades: number;
  totalNetPnl: number;
} {
  if (sessions.length === 0) {
    return { sessionCount: 0, distinctWeeks: 0, totalTrades: 0, totalNetPnl: 0 };
  }
  const weeks = new Set<string>();
  let totalTrades = 0;
  let totalNetPnl = 0;
  for (const s of sessions) {
    const d = new Date(s.loggedAtUtc);
    const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const wk = Math.ceil(((d.getTime() - jan1.getTime()) / 86400000 + jan1.getUTCDay() + 1) / 7);
    weeks.add(`${d.getUTCFullYear()}-W${wk}`);
    totalTrades += s.tradesClosed;
    totalNetPnl += s.netPnl;
  }
  return {
    sessionCount: sessions.length,
    distinctWeeks: weeks.size,
    totalTrades,
    totalNetPnl,
  };
}
