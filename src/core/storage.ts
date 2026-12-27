import {
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar,
  Experiment,
  Hypothesis,
  ResearchReport,
  WorkspaceMetadata,
} from '../types/quant';
import { fastHashHex } from './math';

const DB_NAME = 'iridium663_quant_lab_db';
const DB_VERSION = 2;
const STORE_BARS = 'dataset_bars';
const STORE_ARTIFACTS = 'run_artifacts';
const STORE_SNAPSHOTS = 'desk_snapshots';
const META_KEY = 'iridium663_workspace_meta_v1';

export interface DeskSnapshotSummary {
  /** Desks captured. Missing on older snapshots, which hold all desks. */
  desks?: ('futures' | 'cfd' | 'equity')[];
  id: string;
  name: string;
  createdAtUtc: string;
  selectedRunId: string;
  counts: {
    runs: number;
    hypotheses: number;
    reports: number;
    experiments: number;
    autoCollectors: number;
  };
}

export interface DeskSnapshot extends DeskSnapshotSummary {
  runs: BacktestRunSummary[];
  runArtifacts: Record<string, BacktestRunArtifacts>;
  experiments: Experiment[];
  hypotheses: Hypothesis[];
  reports: ResearchReport[];
  autoCollectors: unknown[];
  collectorLog: unknown[];
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BARS)) {
        db.createObjectStore(STORE_BARS, { keyPath: 'datasetId' });
      }
      if (!db.objectStoreNames.contains(STORE_ARTIFACTS)) {
        db.createObjectStore(STORE_ARTIFACTS, { keyPath: 'runId' });
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
  });
  return dbPromise;
}

export async function saveDatasetBars(datasetId: string, bars: Bar[]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BARS, 'readwrite');
    tx.objectStore(STORE_BARS).put({ datasetId, bars });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to persist dataset bars.'));
  });
}

export async function loadDatasetBars(datasetId: string): Promise<Bar[] | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BARS, 'readonly');
    const req = tx.objectStore(STORE_BARS).get(datasetId);
    req.onsuccess = () => resolve(req.result ? (req.result.bars as Bar[]) : null);
    req.onerror = () => reject(req.error || new Error('Failed to read dataset bars.'));
  });
}

export async function deleteDatasetBars(datasetId: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BARS, 'readwrite');
    tx.objectStore(STORE_BARS).delete(datasetId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete dataset bars.'));
  });
}

export async function saveRunArtifacts(artifacts: BacktestRunArtifacts): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ARTIFACTS, 'readwrite');
    tx.objectStore(STORE_ARTIFACTS).put(artifacts);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to persist run artifacts.'));
  });
}

export async function loadRunArtifacts(runId: string): Promise<BacktestRunArtifacts | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ARTIFACTS, 'readonly');
    const req = tx.objectStore(STORE_ARTIFACTS).get(runId);
    req.onsuccess = () => resolve(req.result ? (req.result as BacktestRunArtifacts) : null);
    req.onerror = () => reject(req.error || new Error('Failed to read run artifacts.'));
  });
}

export async function deleteRunArtifacts(runId: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ARTIFACTS, 'readwrite');
    tx.objectStore(STORE_ARTIFACTS).delete(runId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete run artifacts.'));
  });
}

export async function clearAllRunArtifacts(): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ARTIFACTS, 'readwrite');
    tx.objectStore(STORE_ARTIFACTS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to clear run artifacts.'));
  });
}

export async function saveDeskSnapshotRecord(snapshot: DeskSnapshot): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).put(snapshot);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save desk snapshot.'));
  });
}

export async function loadDeskSnapshotRecord(id: string): Promise<DeskSnapshot | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
    const req = tx.objectStore(STORE_SNAPSHOTS).get(id);
    req.onsuccess = () => resolve(req.result ? (req.result as DeskSnapshot) : null);
    req.onerror = () => reject(req.error || new Error('Failed to load desk snapshot.'));
  });
}

export async function listDeskSnapshotSummaries(): Promise<DeskSnapshotSummary[]> {
  try {
    const db = await openDb();
    const all = await new Promise<DeskSnapshot[]>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const req = tx.objectStore(STORE_SNAPSHOTS).getAll();
      req.onsuccess = () => resolve((req.result || []) as DeskSnapshot[]);
      req.onerror = () => reject(req.error || new Error('Failed to list desk snapshots.'));
    });
    return all
      .map(({ id, name, createdAtUtc, selectedRunId, counts }) => ({
        id,
        name,
        createdAtUtc,
        selectedRunId,
        counts,
      }))
      .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc));
  } catch {
    return [];
  }
}

export async function deleteDeskSnapshotRecord(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_SNAPSHOTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete desk snapshot.'));
  });
}

export function loadWorkspaceMeta(): WorkspaceMetadata | null {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as WorkspaceMetadata;
  } catch {
    return null;
  }
}

export function saveWorkspaceMeta(meta: WorkspaceMetadata): void {
  const updated = { ...meta, lastUpdatedUtc: new Date().toISOString() };
  localStorage.setItem(META_KEY, JSON.stringify(updated));
}

export async function clearAllStorage(): Promise<void> {
  localStorage.removeItem(META_KEY);
  const db = await openDb();
  await Promise.all([
    new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BARS, 'readwrite');
      tx.objectStore(STORE_BARS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }),
    new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ARTIFACTS, 'readwrite');
      tx.objectStore(STORE_ARTIFACTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }),
  ]);
}

export async function estimateStorageUsage(): Promise<{
  metadataBytes: number;
  indexedDbDatasetCount: number;
  indexedDbRunCount: number;
  browserUsageBytes: number | null;
  browserQuotaBytes: number | null;
}> {
  const metaRaw = localStorage.getItem(META_KEY) || '';
  const metadataBytes = new Blob([metaRaw]).size;
  let indexedDbDatasetCount = 0;
  let indexedDbRunCount = 0;
  try {
    const db = await openDb();
    indexedDbDatasetCount = await new Promise<number>((res) => {
      const req = db.transaction(STORE_BARS, 'readonly').objectStore(STORE_BARS).count();
      req.onsuccess = () => res(req.result || 0);
      req.onerror = () => res(0);
    });
    indexedDbRunCount = await new Promise<number>((res) => {
      const req = db.transaction(STORE_ARTIFACTS, 'readonly').objectStore(STORE_ARTIFACTS).count();
      req.onsuccess = () => res(req.result || 0);
      req.onerror = () => res(0);
    });
  } catch {
    // ignore
  }

  let browserUsageBytes: number | null = null;
  let browserQuotaBytes: number | null = null;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      browserUsageBytes = est.usage ?? null;
      browserQuotaBytes = est.quota ?? null;
    } catch {
      // ignore
    }
  }
  return {
    metadataBytes,
    indexedDbDatasetCount,
    indexedDbRunCount,
    browserUsageBytes,
    browserQuotaBytes,
  };
}

export interface BackupBundle {
  format: 'IRIDIUM663_WORKSPACE_BACKUP';
  version: 1 | 2 | 3;
  exportedAtUtc: string;
  checksum: string;
  metadata: WorkspaceMetadata;
  datasetsBars: Record<string, Bar[]>;
  runArtifacts?: Record<string, BacktestRunArtifacts>;
  tradeJournal?: Record<string, unknown>;
  autoCollectors?: unknown[];
  collectorLog?: unknown[];
  holdoutLocks?: Record<string, unknown>;
  confidenceResults?: Record<string, unknown>;
  paperSessions?: Record<string, unknown>;
  evidenceThresholds?: unknown;
  paperChecklists?: Record<string, unknown>;
  pitchMeta?: Record<string, unknown>;
  chartSettings?: unknown;
  chartDrawings?: Record<string, unknown>;
}

const KEY_JOURNAL = 'iridium663_trade_journal_v1';
const KEY_COLLECTORS = 'iridium663_auto_collectors_v1';
const KEY_COLLECTOR_LOG = 'iridium663_collector_log_v1';
const KEY_HOLDOUT_LOCKS = 'iridium663_holdout_locks_v1';
const KEY_CONFIDENCE_RESULTS = 'iridium663_confidence_results_v1';
const KEY_PAPER_SESSIONS = 'iridium663_paper_sessions_v1';
const KEY_EVIDENCE_THRESHOLDS = 'iridium663_evidence_thresholds_v1';
const KEY_PAPER_CHECKLIST = 'iridium663_paper_checklist_v1';
const KEY_PITCH_META = 'iridium663_pitch_meta_v2';
const KEY_CHART_SETTINGS = 'iridium663_chart_settings_v1';
const CHART_DRAWINGS_PREFIX = 'iridium663_chart_drawings_';

function readJsonStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function createWorkspaceBackup(
  meta: WorkspaceMetadata,
  opts?: { includeBars?: boolean; includeArtifacts?: boolean }
): Promise<BackupBundle> {
  const includeBars = opts?.includeBars !== false;
  const includeArtifacts = opts?.includeArtifacts !== false;
  const datasetsBars: Record<string, Bar[]> = {};
  if (includeBars) {
    for (const ds of meta.datasets) {
      const bars = await loadDatasetBars(ds.id);
      if (bars) datasetsBars[ds.id] = bars;
    }
  }
  const runArtifacts: Record<string, BacktestRunArtifacts> = {};
  if (includeArtifacts) {
    for (const r of meta.runs) {
      const art = await loadRunArtifacts(r.id);
      if (art) runArtifacts[r.id] = art;
    }
  }

  const tradeJournal = readJsonStore<Record<string, unknown>>(KEY_JOURNAL, {});
  const autoCollectors = readJsonStore<unknown[]>(KEY_COLLECTORS, []);
  const collectorLog = readJsonStore<unknown[]>(KEY_COLLECTOR_LOG, []);
  const holdoutLocks = readJsonStore<Record<string, unknown>>(KEY_HOLDOUT_LOCKS, {});
  const confidenceResults = readJsonStore<Record<string, unknown>>(KEY_CONFIDENCE_RESULTS, {});
  const paperSessions = readJsonStore<Record<string, unknown>>(KEY_PAPER_SESSIONS, {});
  const evidenceThresholds = readJsonStore<unknown>(KEY_EVIDENCE_THRESHOLDS, null);
  const paperChecklists = readJsonStore<Record<string, unknown>>(KEY_PAPER_CHECKLIST, {});
  const pitchMeta = readJsonStore<Record<string, unknown>>(KEY_PITCH_META, {});
  const chartSettings = readJsonStore<unknown>(KEY_CHART_SETTINGS, null);

  const chartDrawings: Record<string, unknown> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CHART_DRAWINGS_PREFIX)) {
        const parsed = readJsonStore<unknown>(k, null);
        if (parsed !== null) chartDrawings[k] = parsed;
      }
    }
  } catch {
    // ignore storage enumeration errors
  }

  const checksumPayload = JSON.stringify({
    metadata: meta,
    datasetsBars,
    runArtifacts,
    tradeJournal,
    autoCollectors,
    holdoutLocks,
    confidenceResults,
    paperSessions,
    evidenceThresholds,
    paperChecklists,
    pitchMeta,
    chartSettings,
    chartDrawings,
  });

  return {
    format: 'IRIDIUM663_WORKSPACE_BACKUP',
    version: 3,
    exportedAtUtc: new Date().toISOString(),
    checksum: fastHashHex(checksumPayload),
    metadata: meta,
    datasetsBars,
    runArtifacts,
    tradeJournal,
    autoCollectors,
    collectorLog,
    holdoutLocks,
    confidenceResults,
    paperSessions,
    evidenceThresholds,
    paperChecklists,
    pitchMeta,
    chartSettings,
    chartDrawings,
  };
}

export async function restoreWorkspaceBackup(bundle: BackupBundle): Promise<{ ok: boolean; error?: string }> {
  if (!bundle || bundle.format !== 'IRIDIUM663_WORKSPACE_BACKUP' || !bundle.metadata) {
    return { ok: false, error: 'Invalid backup format header.' };
  }
  if (bundle.checksum) {
    let expected: string;
    if (bundle.version === 3) {
      expected = fastHashHex(
        JSON.stringify({
          metadata: bundle.metadata,
          datasetsBars: bundle.datasetsBars || {},
          runArtifacts: bundle.runArtifacts || {},
          tradeJournal: bundle.tradeJournal || {},
          autoCollectors: bundle.autoCollectors || [],
          holdoutLocks: bundle.holdoutLocks || {},
          confidenceResults: bundle.confidenceResults || {},
          paperSessions: bundle.paperSessions || {},
          evidenceThresholds: bundle.evidenceThresholds ?? null,
          paperChecklists: bundle.paperChecklists || {},
          pitchMeta: bundle.pitchMeta || {},
          chartSettings: bundle.chartSettings ?? null,
          chartDrawings: bundle.chartDrawings || {},
        })
      );
    } else if (bundle.version === 2) {
      expected = fastHashHex(
        JSON.stringify({
          metadata: bundle.metadata,
          datasetsBars: bundle.datasetsBars || {},
          runArtifacts: bundle.runArtifacts || {},
          tradeJournal: bundle.tradeJournal || {},
          autoCollectors: bundle.autoCollectors || [],
        })
      );
    } else {
      expected = fastHashHex(
        JSON.stringify({ metadata: bundle.metadata, datasetsBars: bundle.datasetsBars || {} })
      );
    }
    if (bundle.checksum !== expected) {
      return { ok: false, error: 'Backup checksum mismatch — file may be corrupted or modified.' };
    }
  }
  await clearAllStorage();
  saveWorkspaceMeta(bundle.metadata);
  for (const [id, bars] of Object.entries(bundle.datasetsBars || {})) {
    await saveDatasetBars(id, bars);
  }
  for (const art of Object.values(bundle.runArtifacts || {})) {
    if (art && art.runId) {
      await saveRunArtifacts(art);
    }
  }
  try {
    if (bundle.tradeJournal) localStorage.setItem(KEY_JOURNAL, JSON.stringify(bundle.tradeJournal));
    if (bundle.autoCollectors) localStorage.setItem(KEY_COLLECTORS, JSON.stringify(bundle.autoCollectors));
    if (bundle.collectorLog) localStorage.setItem(KEY_COLLECTOR_LOG, JSON.stringify(bundle.collectorLog));
    if (bundle.holdoutLocks) localStorage.setItem(KEY_HOLDOUT_LOCKS, JSON.stringify(bundle.holdoutLocks));
    if (bundle.confidenceResults) localStorage.setItem(KEY_CONFIDENCE_RESULTS, JSON.stringify(bundle.confidenceResults));
    if (bundle.paperSessions) localStorage.setItem(KEY_PAPER_SESSIONS, JSON.stringify(bundle.paperSessions));
    if (bundle.evidenceThresholds !== undefined && bundle.evidenceThresholds !== null) {
      localStorage.setItem(KEY_EVIDENCE_THRESHOLDS, JSON.stringify(bundle.evidenceThresholds));
    }
    if (bundle.paperChecklists) localStorage.setItem(KEY_PAPER_CHECKLIST, JSON.stringify(bundle.paperChecklists));
    if (bundle.pitchMeta) localStorage.setItem(KEY_PITCH_META, JSON.stringify(bundle.pitchMeta));
    if (bundle.chartSettings !== undefined && bundle.chartSettings !== null) {
      localStorage.setItem(KEY_CHART_SETTINGS, JSON.stringify(bundle.chartSettings));
    }
    if (bundle.chartDrawings) {
      for (const [k, v] of Object.entries(bundle.chartDrawings)) {
        if (k.startsWith(CHART_DRAWINGS_PREFIX)) {
          localStorage.setItem(k, JSON.stringify(v));
        }
      }
    }
  } catch {
    // ignore quota warnings
  }
  return { ok: true };
}
