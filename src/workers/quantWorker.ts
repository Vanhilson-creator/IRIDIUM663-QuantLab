import { runBacktest, RunBacktestOptions } from '../core/backtestEngine';
import { runOptimizationExperiment } from '../core/optimizationEngine';
import {
  BootstrapInput,
  computeBootstrapCIs,
  computeMonteCarloSimulation,
  MonteCarloInput,
} from '../core/analytics/resampling';

type WorkerRequest =
  | {
      type: 'run_backtest';
      jobId: string;
      options: Omit<RunBacktestOptions, 'compiledFnOverride' | 'shouldCancel' | 'onProgress'>;
    }
  | {
      type: 'run_optimization';
      jobId: string;
      options: Parameters<typeof runOptimizationExperiment>[0];
    }
  | {
      type: 'run_bootstrap';
      jobId: string;
      options: BootstrapInput;
    }
  | {
      type: 'run_monte_carlo';
      jobId: string;
      options: MonteCarloInput;
    }
  | {
      type: 'cancel';
      jobId: string;
    };

const cancelledJobs = new Set<string>();

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'cancel') {
    cancelledJobs.add(msg.jobId);
    return;
  }

  if (msg.type === 'run_backtest') {
    cancelledJobs.delete(msg.jobId);
    try {
      const result = runBacktest({
        ...msg.options,
        shouldCancel: () => cancelledJobs.has(msg.jobId),
        onProgress: (processed, total) => {
          self.postMessage({ type: 'progress', jobId: msg.jobId, processed, total });
        },
      });
      cancelledJobs.delete(msg.jobId);
      self.postMessage({ type: 'backtest_result', jobId: msg.jobId, result });
    } catch (err) {
      cancelledJobs.delete(msg.jobId);
      self.postMessage({
        type: 'error',
        jobId: msg.jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === 'run_optimization') {
    cancelledJobs.delete(msg.jobId);
    try {
      self.postMessage({ type: 'progress', jobId: msg.jobId, processed: 1, total: 10 });
      const experiment = runOptimizationExperiment(msg.options);
      cancelledJobs.delete(msg.jobId);
      self.postMessage({ type: 'optimization_result', jobId: msg.jobId, experiment });
    } catch (err) {
      cancelledJobs.delete(msg.jobId);
      self.postMessage({
        type: 'error',
        jobId: msg.jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === 'run_bootstrap') {
    cancelledJobs.delete(msg.jobId);
    try {
      const result = computeBootstrapCIs(
        msg.options,
        (processed, total) => {
          self.postMessage({ type: 'progress', jobId: msg.jobId, processed, total });
        },
        () => cancelledJobs.has(msg.jobId)
      );
      cancelledJobs.delete(msg.jobId);
      self.postMessage({ type: 'bootstrap_result', jobId: msg.jobId, result });
    } catch (err) {
      cancelledJobs.delete(msg.jobId);
      self.postMessage({
        type: 'error',
        jobId: msg.jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === 'run_monte_carlo') {
    cancelledJobs.delete(msg.jobId);
    try {
      const result = computeMonteCarloSimulation(
        msg.options,
        (processed, total) => {
          self.postMessage({ type: 'progress', jobId: msg.jobId, processed, total });
        },
        () => cancelledJobs.has(msg.jobId)
      );
      cancelledJobs.delete(msg.jobId);
      self.postMessage({ type: 'monte_carlo_result', jobId: msg.jobId, result });
    } catch (err) {
      cancelledJobs.delete(msg.jobId);
      self.postMessage({
        type: 'error',
        jobId: msg.jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
