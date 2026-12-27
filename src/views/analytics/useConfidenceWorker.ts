import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BootstrapInput,
  BootstrapResult,
  MonteCarloInput,
  MonteCarloSimulationResult,
} from '../../core/analytics/resampling';

import {
  clearSavedConfidence,
  loadSavedConfidence,
  saveConfidenceRecord,
} from '../../core/analytics/confidenceStore';

export interface ConfidenceWorkerState {
  bsRunning: boolean;
  bsProgress: number;
  bsResult: BootstrapResult | null;
  bsError: string | null;
  mcRunning: boolean;
  mcProgress: number;
  mcResult: MonteCarloSimulationResult | null;
  mcError: string | null;
  savedAtUtc: string | null;
  runBootstrap: (opts: BootstrapInput) => void;
  cancelBootstrap: () => void;
  runMonteCarlo: (opts: MonteCarloInput) => void;
  cancelMonteCarlo: () => void;
  clearResults: (alsoClearSaved?: boolean) => void;
}

/**
 * Manages a dedicated Web Worker instance for Bootstrap CIs and Monte Carlo simulation,
 * supporting progress reporting (0..100), immediate cancellation, and optional localStorage persistence per run.
 */
export function useConfidenceWorker(persistRunId?: string): ConfidenceWorkerState {
  const bsWorkerRef = useRef<Worker | null>(null);
  const mcWorkerRef = useRef<Worker | null>(null);
  const bsJobRef = useRef<string | null>(null);
  const mcJobRef = useRef<string | null>(null);

  const [bsRunning, setBsRunning] = useState(false);
  const [bsProgress, setBsProgress] = useState(0);
  const [bsResult, setBsResult] = useState<BootstrapResult | null>(null);
  const [bsError, setBsError] = useState<string | null>(null);

  const [mcRunning, setMcRunning] = useState(false);
  const [mcProgress, setMcProgress] = useState(0);
  const [mcResult, setMcResult] = useState<MonteCarloSimulationResult | null>(null);
  const [mcError, setMcError] = useState<string | null>(null);
  const [savedAtUtc, setSavedAtUtc] = useState<string | null>(null);

  const bsResultRef = useRef<BootstrapResult | null>(null);
  const mcResultRef = useRef<MonteCarloSimulationResult | null>(null);
  bsResultRef.current = bsResult;
  mcResultRef.current = mcResult;

  useEffect(() => {
    if (!persistRunId) return;
    const saved = loadSavedConfidence(persistRunId);
    if (saved) {
      setBsResult(saved.bsResult);
      setMcResult(saved.mcResult);
      setSavedAtUtc(saved.savedAtUtc);
    } else {
      setBsResult(null);
      setMcResult(null);
      setSavedAtUtc(null);
    }
    setBsError(null);
    setMcError(null);
    setBsProgress(0);
    setMcProgress(0);
  }, [persistRunId]);

  const terminateWorker = (ref: React.MutableRefObject<Worker | null>) => {
    if (ref.current) {
      ref.current.terminate();
      ref.current = null;
    }
  };

  useEffect(() => {
    return () => {
      terminateWorker(bsWorkerRef);
      terminateWorker(mcWorkerRef);
    };
  }, []);

  const cancelBootstrap = useCallback(() => {
    if (bsWorkerRef.current && bsJobRef.current) {
      bsWorkerRef.current.postMessage({ type: 'cancel', jobId: bsJobRef.current });
      // Hard-terminate so UI unlocks immediately even during tight numeric loops
      terminateWorker(bsWorkerRef);
    }
    bsJobRef.current = null;
    setBsRunning(false);
    setBsProgress(0);
  }, []);

  const cancelMonteCarlo = useCallback(() => {
    if (mcWorkerRef.current && mcJobRef.current) {
      mcWorkerRef.current.postMessage({ type: 'cancel', jobId: mcJobRef.current });
      terminateWorker(mcWorkerRef);
    }
    mcJobRef.current = null;
    setMcRunning(false);
    setMcProgress(0);
  }, []);

  const runBootstrap = useCallback((options: BootstrapInput) => {
    terminateWorker(bsWorkerRef);
    const jobId = `bs-${Date.now()}`;
    bsJobRef.current = jobId;
    setBsRunning(true);
    setBsProgress(0);
    setBsError(null);

    const worker = new Worker(new URL('../../workers/quantWorker.ts', import.meta.url), {
      type: 'module',
    });
    bsWorkerRef.current = worker;

    worker.onmessage = (ev: MessageEvent<any>) => {
      const msg = ev.data;
      if (!msg || msg.jobId !== jobId) return;
      if (msg.type === 'progress') {
        const pct = msg.total > 0 ? Math.min(100, Math.round((msg.processed / msg.total) * 100)) : 0;
        setBsProgress(pct);
      } else if (msg.type === 'bootstrap_result') {
        const res = msg.result as BootstrapResult;
        setBsResult(res);
        setBsProgress(100);
        setBsRunning(false);
        if (persistRunId && !res.cancelled) {
          const ts = new Date().toISOString();
          const prev = loadSavedConfidence(persistRunId);
          saveConfidenceRecord({
            runId: persistRunId,
            savedAtUtc: ts,
            seed: options.seed,
            bsIterations: options.iterations ?? 10_000,
            mcIterations: prev?.mcIterations ?? 5_000,
            mcMode: prev?.mcMode ?? 'shuffle',
            ddLimitPct: prev?.ddLimitPct ?? 15,
            lossLimitPct: prev?.lossLimitPct ?? 20,
            bsResult: res,
            mcResult: mcResultRef.current ?? prev?.mcResult ?? null,
          });
          setSavedAtUtc(ts);
        }
        terminateWorker(bsWorkerRef);
      } else if (msg.type === 'error') {
        setBsError(msg.error || 'Bootstrap worker failed.');
        setBsRunning(false);
        terminateWorker(bsWorkerRef);
      }
    };
    worker.onerror = (err) => {
      setBsError(err.message || 'Bootstrap worker crashed.');
      setBsRunning(false);
      terminateWorker(bsWorkerRef);
    };

    worker.postMessage({ type: 'run_bootstrap', jobId, options });
  }, [persistRunId]);

  const runMonteCarlo = useCallback((options: MonteCarloInput) => {
    terminateWorker(mcWorkerRef);
    const jobId = `mc-${Date.now()}`;
    mcJobRef.current = jobId;
    setMcRunning(true);
    setMcProgress(0);
    setMcError(null);

    const worker = new Worker(new URL('../../workers/quantWorker.ts', import.meta.url), {
      type: 'module',
    });
    mcWorkerRef.current = worker;

    worker.onmessage = (ev: MessageEvent<any>) => {
      const msg = ev.data;
      if (!msg || msg.jobId !== jobId) return;
      if (msg.type === 'progress') {
        const pct = msg.total > 0 ? Math.min(100, Math.round((msg.processed / msg.total) * 100)) : 0;
        setMcProgress(pct);
      } else if (msg.type === 'monte_carlo_result') {
        const res = msg.result as MonteCarloSimulationResult;
        setMcResult(res);
        setMcProgress(100);
        setMcRunning(false);
        if (persistRunId && !res.cancelled) {
          const ts = new Date().toISOString();
          const prev = loadSavedConfidence(persistRunId);
          saveConfidenceRecord({
            runId: persistRunId,
            savedAtUtc: ts,
            seed: options.seed,
            bsIterations: prev?.bsIterations ?? 10_000,
            mcIterations: options.iterations ?? 5_000,
            mcMode: options.mode,
            ddLimitPct: options.drawdownLimitPct,
            lossLimitPct: options.accountLossLimitPct,
            bsResult: bsResultRef.current ?? prev?.bsResult ?? null,
            mcResult: res,
          });
          setSavedAtUtc(ts);
        }
        terminateWorker(mcWorkerRef);
      } else if (msg.type === 'error') {
        setMcError(msg.error || 'Monte Carlo worker failed.');
        setMcRunning(false);
        terminateWorker(mcWorkerRef);
      }
    };
    worker.onerror = (err) => {
      setMcError(err.message || 'Monte Carlo worker crashed.');
      setMcRunning(false);
      terminateWorker(mcWorkerRef);
    };

    worker.postMessage({ type: 'run_monte_carlo', jobId, options });
  }, [persistRunId]);

  const clearResults = useCallback((alsoClearSaved = false) => {
    cancelBootstrap();
    cancelMonteCarlo();
    if (alsoClearSaved && persistRunId) {
      clearSavedConfidence(persistRunId);
      setSavedAtUtc(null);
    }
    setBsResult(null);
    setMcResult(null);
    setBsError(null);
    setMcError(null);
  }, [cancelBootstrap, cancelMonteCarlo, persistRunId]);

  return {
    bsRunning,
    bsProgress,
    bsResult,
    bsError,
    mcRunning,
    mcProgress,
    mcResult,
    mcError,
    savedAtUtc,
    runBootstrap,
    cancelBootstrap,
    runMonteCarlo,
    cancelMonteCarlo,
    clearResults,
  };
}
