import React from 'react';
import { Pause, Play, RefreshCw, Trash2 } from 'lucide-react';
import { Panel } from '../../components/terminal';
import { AutoCollectorJob, CleaningOptions, CollectorRunLogEntry } from '../../core/dataHygiene';
import { formatUtcShort } from '../../core/math';
import { DatasetManifest } from '../../types/quant';
import { LiveRange } from './DataSourcePullBar';

export interface DataCollectorTabProps {
  colSymbol: string;
  colTf: '5m' | '15m' | '1h' | '1d';
  colRange: LiveRange;
  colCadenceMin: number;
  colOpts: CleaningOptions;
  autoCollectors: AutoCollectorJob[];
  collectorLog: CollectorRunLogEntry[];
  collectorBusyId: string | null;
  datasets: DatasetManifest[];
  onSetColSymbol: (v: string) => void;
  onSetColTf: (v: '5m' | '15m' | '1h' | '1d') => void;
  onSetColRange: (v: LiveRange) => void;
  onSetColCadenceMin: (v: number) => void;
  onUpdateColOpts: (patch: Partial<CleaningOptions>) => void;
  onArmCollector: (e: React.FormEvent) => void;
  onRunCollectorNow: (id: string) => void;
  onToggleCollector: (id: string) => void;
  onRemoveCollector: (id: string) => void;
  onInspectDataset: (datasetId: string) => void;
  onClearLog: () => void;
}

export const DataCollectorTab: React.FC<DataCollectorTabProps> = ({
  colSymbol,
  colTf,
  colRange,
  colCadenceMin,
  colOpts,
  autoCollectors,
  collectorLog,
  collectorBusyId,
  datasets,
  onSetColSymbol,
  onSetColTf,
  onSetColRange,
  onSetColCadenceMin,
  onUpdateColOpts,
  onArmCollector,
  onRunCollectorNow,
  onToggleCollector,
  onRemoveCollector,
  onInspectDataset,
  onClearLog,
}) => (
  <div className="space-y-3">
    <form onSubmit={onArmCollector}>
      <Panel
        code="AUTO"
        title="Scheduled Data Accumulator & Hygiene Pipeline"
        subtitle="Incremental append · dedupe · closed-bar guard"
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-[10.5px] font-num">
            <div>
              <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">SYMBOL</label>
              <input
                value={colSymbol}
                onChange={(e) => onSetColSymbol(e.target.value.toUpperCase())}
                placeholder="ES=F"
                className="term-input w-full uppercase"
              />
            </div>
            <div>
              <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">BAR INTERVAL</label>
              <select
                value={colTf}
                onChange={(e) => onSetColTf(e.target.value as '5m' | '15m' | '1h' | '1d')}
                className="term-input w-full"
              >
                <option value="5m">5m</option>
                <option value="15m">15m</option>
                <option value="1h">1h</option>
                <option value="1d">1d</option>
              </select>
            </div>
            <div>
              <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">PULL WINDOW</label>
              <select
                value={colRange}
                onChange={(e) => onSetColRange(e.target.value as LiveRange)}
                className="term-input w-full"
              >
                <option value="5d">5D</option>
                <option value="1mo">1M</option>
                <option value="60d">60D (MAX 5m/15m)</option>
                <option value="3mo">3M</option>
                <option value="6mo">6M</option>
                <option value="1y">1Y</option>
                <option value="2y">2Y</option>
              </select>
            </div>
            <div>
              <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">AUTO-FETCH EVERY</label>
              <select
                value={colCadenceMin}
                onChange={(e) => onSetColCadenceMin(Number(e.target.value))}
                className="term-input w-full"
              >
                <option value={5}>5 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={60}>1 hour</option>
                <option value={360}>6 hours</option>
                <option value={1440}>24 hours</option>
              </select>
            </div>
            <div>
              <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">SPIKE THRESH</label>
              <select
                value={colOpts.spikeMultiplier}
                onChange={(e) => onUpdateColOpts({ spikeMultiplier: Number(e.target.value) })}
                className="term-input w-full"
              >
                <option value={4}>4× median rng</option>
                <option value={6}>6× median rng</option>
                <option value={8}>8× median rng</option>
                <option value={10}>10× median rng</option>
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={collectorBusyId !== null}
                className="term-btn-primary w-full py-1.5 text-[10.5px] font-bold"
              >
                {collectorBusyId ? 'PULLING...' : '+ ARM & PULL NOW'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-[var(--t-rule)] text-[10.5px] font-num text-[var(--t-muted)]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={colOpts.dropFormingBar}
                onChange={(e) => onUpdateColOpts({ dropFormingBar: e.target.checked })}
                className="accent-[var(--t-accent)]"
              />
              Drop unclosed forming bar
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={colOpts.repairSpikes}
                onChange={(e) => onUpdateColOpts({ repairSpikes: e.target.checked })}
                className="accent-[var(--t-accent)]"
              />
              Repair isolated wick spikes (opt-in; off = flag only)
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={colOpts.clampOhlc}
                onChange={(e) => onUpdateColOpts({ clampOhlc: e.target.checked })}
                className="accent-[var(--t-accent)]"
              />
              Clamp inverted OHLC
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={colOpts.dropZeroVolFlat}
                onChange={(e) => onUpdateColOpts({ dropZeroVolFlat: e.target.checked })}
                className="accent-[var(--t-accent)]"
              />
              Drop zero-vol flat ticks
            </label>
          </div>
          <div className="text-[10.5px] text-[var(--t-muted)]">
            Runs automatically in the background across all screens while this app is open, catching up overdue pulls on reopen.
          </div>
        </div>
      </Panel>
    </form>

    <Panel
      code="SCHED"
      title={`Active Collector Schedules (${autoCollectors.length})`}
      headerRight={
        <span className="text-[10px] font-num font-bold text-[var(--t-gain)]">
          {autoCollectors.filter((c) => c.enabled).length} ARMED
        </span>
      }
      bodyClassName="p-0"
    >
      <div className="overflow-x-auto">
        <table className="term-table font-num">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>TF</th>
              <th>Every</th>
              <th className="text-right">Total Bars</th>
              <th className="text-right">Last +New</th>
              <th className="text-right">Quality</th>
              <th>Last Pull (UTC)</th>
              <th>Status</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {autoCollectors.map((c) => {
              const busy = collectorBusyId === c.id;
              return (
                <tr key={c.id}>
                  <td className="text-[var(--t-accent)] font-bold">{c.symbol}</td>
                  <td>{c.interval}</td>
                  <td className="text-[var(--t-muted)]">{c.cadenceMin >= 60 ? `${c.cadenceMin / 60}h` : `${c.cadenceMin}m`}</td>
                  <td className="text-right font-bold">{c.totalBars.toLocaleString()}</td>
                  <td className="text-right text-[var(--t-gain)]">+{c.lastAddedBars}</td>
                  <td
                    className="text-right font-bold"
                    style={{
                      color:
                        c.lastQualityScore >= 90 ? 'var(--t-gain)' : c.lastQualityScore >= 75 ? 'var(--t-warn)' : 'var(--t-loss)',
                    }}
                  >
                    {c.runsCount > 0 ? `${c.lastBeforeScore}→${c.lastQualityScore}` : '—'}
                  </td>
                  <td className="text-[var(--t-muted)]">{c.lastRunUtc ? formatUtcShort(c.lastRunUtc) : 'pending'}</td>
                  <td>
                    {busy ? (
                      <span className="text-[var(--t-accent)] font-bold">PULLING</span>
                    ) : c.lastStatus === 'error' ? (
                      <span className="text-[var(--t-loss)] font-bold" title={c.lastError || ''}>ERROR</span>
                    ) : c.enabled ? (
                      <span className="text-[var(--t-gain)] font-bold">ARMED</span>
                    ) : (
                      <span className="text-[var(--t-dim)]">PAUSED</span>
                    )}
                  </td>
                  <td className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onRunCollectorNow(c.id)}
                        className="term-btn-secondary py-0.5 px-2 text-[10px] inline-flex items-center gap-1 text-[var(--t-accent)]"
                        title="Pull, clean & merge now"
                      >
                        <RefreshCw className="w-3 h-3" /> Pull
                      </button>
                      <button
                        type="button"
                        onClick={() => datasets.some((d) => d.id === c.datasetId) && onInspectDataset(c.datasetId)}
                        disabled={!datasets.some((d) => d.id === c.datasetId)}
                        className="term-btn-secondary py-0.5 px-2 text-[10px] disabled:opacity-40"
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleCollector(c.id)}
                        className="p-1 border border-[var(--t-border)] text-[var(--t-muted)] hover:text-[var(--t-text)] cursor-pointer"
                        title={c.enabled ? 'Pause schedule' : 'Resume schedule'}
                      >
                        {c.enabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveCollector(c.id)}
                        className="p-1 border border-[var(--t-border)] text-[var(--t-dim)] hover:text-[var(--t-loss)] cursor-pointer"
                        title="Delete schedule (keeps accumulated dataset)"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {autoCollectors.length === 0 && (
              <tr>
                <td colSpan={9} className="text-center py-6 text-[var(--t-muted)]">
                  No auto-collectors armed yet. Add a symbol above to start accumulating bars.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>

    <Panel
      code="HYGIENE"
      title={`Collector Audit Log (${collectorLog.length})`}
      headerRight={
        collectorLog.length > 0 && (
          <button
            type="button"
            onClick={onClearLog}
            className="text-[10px] font-num text-[var(--t-muted)] hover:text-[var(--t-loss)] cursor-pointer"
          >
            CLEAR LOG
          </button>
        )
      }
      bodyClassName="p-0"
    >
      <div className="max-h-56 overflow-y-auto divide-y divide-[var(--t-rule)] font-num text-[10.5px]">
        {collectorLog.map((e) => (
          <div key={e.id} className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="font-bold"
                style={{ color: e.status === 'ok' ? 'var(--t-gain)' : 'var(--t-loss)' }}
              >
                {e.status === 'ok' ? '[OK]' : '[ERR]'}
              </span>
              <span className="text-[var(--t-dim)]">{formatUtcShort(e.timestampUtc)}</span>
              <span className="text-[var(--t-accent)] font-bold">{e.symbol} {e.interval}</span>
              <span className="text-[var(--t-text)]">{e.message}</span>
            </div>
            <span className="text-[var(--t-muted)]">TOTAL {e.totalBars.toLocaleString()}</span>
          </div>
        ))}
        {collectorLog.length === 0 && (
          <div className="px-3 py-5 text-center text-[var(--t-muted)]">
            Collector hygiene runs will be logged here with before/after quality scores and anomaly counts.
          </div>
        )}
      </div>
    </Panel>
  </div>
);
