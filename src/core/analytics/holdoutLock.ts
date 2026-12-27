/**
 * Pure Holdout Lock logic and localStorage persistence.
 *
 * Seals the final X% (default 20%, editable) of a dataset so optimization and strategy
 * screens cannot see it. Unsealing requires explicit confirmation and logs timestamp,
 * strategy version, and parameters.
 */

export interface HoldoutUnsealEntry {
  unsealedAtUtc: string;
  strategyVersion: string;
  paramsSummary: string;
  note?: string;
}

export interface HoldoutEvalSnapshot {
  evaluatedAtUtc: string;
  strategyId: string;
  strategyVersion: string;
  holdoutBars: number;
  holdoutTradeCount: number;
  holdoutNetPnl: number;
  holdoutExpectancyUsd: number;
  isNetPnl: number;
  holdoutToIsRatio: number | null;
}

export interface HoldoutLockState {
  datasetId: string;
  holdoutPct: number; // default 20, editable 5..50
  sealed: boolean;
  sealedAtUtc: string;
  firstViewedAtUtc: string | null;
  unsealLog: HoldoutUnsealEntry[];
  lastHoldoutEval?: HoldoutEvalSnapshot | null;
}

export const HOLDOUT_STORAGE_KEY = 'iridium663_holdout_locks_v1';

export function createDefaultHoldoutLock(datasetId: string, holdoutPct = 20, nowIso = new Date().toISOString()): HoldoutLockState {
  const clampedPct = Math.max(5, Math.min(50, Math.round(holdoutPct)));
  return {
    datasetId,
    holdoutPct: clampedPct,
    sealed: true,
    sealedAtUtc: nowIso,
    firstViewedAtUtc: null,
    unsealLog: [],
  };
}

export function computeHoldoutSplit(totalBars: number, holdoutPct: number): {
  isBarCount: number;
  holdoutBarCount: number;
  holdoutStartIndex: number;
} {
  if (totalBars <= 0) {
    return { isBarCount: 0, holdoutBarCount: 0, holdoutStartIndex: 0 };
  }
  const pct = Math.max(5, Math.min(50, holdoutPct));
  const holdoutBarCount = Math.max(1, Math.floor((totalBars * pct) / 100));
  const isBarCount = Math.max(0, totalBars - holdoutBarCount);
  return { isBarCount, holdoutBarCount, holdoutStartIndex: isBarCount };
}

/**
 * Removes sealed holdout bars from the tail of a series so optimization/tuning cannot see them.
 */
export function filterBarsExcludingHoldout<T>(bars: T[], lock: HoldoutLockState | null | undefined): T[] {
  if (!lock || !lock.sealed || bars.length === 0) return bars;
  const split = computeHoldoutSplit(bars.length, lock.holdoutPct);
  return bars.slice(0, split.holdoutStartIndex);
}

/**
 * Unseals a holdout lock and records timestamp, strategy version, and parameters.
 * Once viewed, `firstViewedAtUtc` remains permanently stamped even if re-sealed.
 */
export function unsealHoldoutLock(
  lock: HoldoutLockState,
  audit: { strategyVersion: string; params: Record<string, number | boolean | string>; note?: string; nowIso?: string }
): HoldoutLockState {
  const ts = audit.nowIso ?? new Date().toISOString();
  const paramsSummary = Object.keys(audit.params)
    .sort()
    .map((k) => `${k}=${String(audit.params[k])}`)
    .join(', ');
  return {
    ...lock,
    sealed: false,
    firstViewedAtUtc: lock.firstViewedAtUtc ?? ts,
    unsealLog: [
      {
        unsealedAtUtc: ts,
        strategyVersion: audit.strategyVersion || 'unknown',
        paramsSummary: paramsSummary || '(none)',
        note: audit.note,
      },
      ...lock.unsealLog,
    ],
  };
}

export function recordHoldoutEvaluation(
  lock: HoldoutLockState,
  snapshot: Omit<HoldoutEvalSnapshot, 'evaluatedAtUtc' | 'holdoutToIsRatio'> & { nowIso?: string }
): HoldoutLockState {
  const ts = snapshot.nowIso ?? new Date().toISOString();
  const ratio = snapshot.isNetPnl > 0 ? snapshot.holdoutNetPnl / snapshot.isNetPnl : null;
  return {
    ...lock,
    lastHoldoutEval: {
      evaluatedAtUtc: ts,
      strategyId: snapshot.strategyId,
      strategyVersion: snapshot.strategyVersion,
      holdoutBars: snapshot.holdoutBars,
      holdoutTradeCount: snapshot.holdoutTradeCount,
      holdoutNetPnl: snapshot.holdoutNetPnl,
      holdoutExpectancyUsd: snapshot.holdoutExpectancyUsd,
      isNetPnl: snapshot.isNetPnl,
      holdoutToIsRatio: ratio,
    },
  };
}

/**
 * Exact contamination notice required after a holdout has been viewed.
 */
export function getHoldoutContaminationWarning(lock: HoldoutLockState | null | undefined): string | null {
  if (!lock || !lock.firstViewedAtUtc) return null;
  const dateStr = lock.firstViewedAtUtc.slice(0, 10);
  return `Holdout was viewed on ${dateStr}; further tuning contaminates it.`;
}

export function loadAllHoldoutLocks(): Record<string, HoldoutLockState> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(HOLDOUT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, HoldoutLockState>) : {};
  } catch {
    return {};
  }
}

export function saveHoldoutLock(lock: HoldoutLockState): Record<string, HoldoutLockState> {
  const all = loadAllHoldoutLocks();
  const next = { ...all, [lock.datasetId]: lock };
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(HOLDOUT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  return next;
}

export function getOrCreateHoldoutLock(datasetId: string): HoldoutLockState {
  const all = loadAllHoldoutLocks();
  if (all[datasetId]) return all[datasetId];
  return createDefaultHoldoutLock(datasetId, 20);
}
