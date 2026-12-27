import React from 'react';
import { Play, RefreshCw, Trash2 } from 'lucide-react';
import { Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { formatCurrency, formatNumber, formatPct, formatUtcShort } from '../../core/math';
import {
  AmbiguousBarRule,
  BacktestRunSummary,
  DatasetManifest,
  ExecutionTiming,
  Instrument,
  SessionFilter,
  SpreadSource,
  Strategy,
  StrategyVersion,
} from '../../types/quant';
import { StressRow } from './cfdShared';

interface CfdBtstTabProps {
  strategies: Strategy[];
  strategyId: string;
  setStrategyId: (id: string) => void;
  selectedVersion?: StrategyVersion;
  cfdDatasets: DatasetManifest[];
  selectedDataset: DatasetManifest | null;
  setDatasetId: (id: string) => void;
  cfdInstruments: Instrument[];
  selectedSpec: Instrument | null;
  setSpecId: (id: string) => void;
  lots: number;
  setLots: (n: number) => void;
  initialCapital: number;
  setInitialCapital: (n: number) => void;
  executionTiming: ExecutionTiming;
  setExecutionTiming: (t: ExecutionTiming) => void;
  sessionFilter: SessionFilter;
  setSessionFilter: (s: SessionFilter) => void;
  ambiguousBarRule: AmbiguousBarRule;
  setAmbiguousBarRule: (r: AmbiguousBarRule) => void;
  runLabel: string;
  setRunLabel: (s: string) => void;
  spreadSource: SpreadSource;
  setSpreadSource: (s: SpreadSource) => void;
  spreadFloor: string;
  setSpreadFloor: (s: string) => void;
  fixedSpread: string;
  setFixedSpread: (s: string) => void;
  spreadMultiplier: number;
  setSpreadMultiplier: (n: number) => void;
  missingDukascopyFloor: boolean;
  paramValues: Record<string, number | boolean | string>;
  setParamValues: (v: Record<string, number | boolean | string>) => void;
  activeJob: boolean;
  stressBusy: boolean;
  stressRows: StressRow[];
  cfdRuns: BacktestRunSummary[];
  onChangeTab: (tab: 'data' | 'specs') => void;
  onRunCfd: () => void;
  onQuickStress: () => void;
  onOpenAnalytics: (runId: string) => void;
  onOpenSummary?: (runId: string) => void;
  onDeleteRun: (runId: string) => void;
}

export const CfdBtstTab: React.FC<CfdBtstTabProps> = (p) => (
  <div className="grid grid-cols-1 xl:grid-cols-12 gap-2">
    <Panel code="BTST" title="CFD Backtest & Spread Stress" className="xl:col-span-5">
      <div className="space-y-2.5 text-[10.5px] font-num">
        {(p.cfdDatasets.length === 0 || p.cfdInstruments.length === 0) && (
          <div className="px-2.5 py-1.5 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] text-[var(--t-warn)] flex flex-wrap items-center justify-between gap-2">
            <span>
              {p.cfdDatasets.length === 0 ? 'Pull a CFD dataset first. ' : ''}
              {p.cfdInstruments.length === 0 ? 'Create a CFD Broker Spec first.' : ''}
            </span>
            <div className="flex gap-2">
              {p.cfdDatasets.length === 0 && (
                <button type="button" onClick={() => p.onChangeTab('data')} className="underline cursor-pointer">Data Hub</button>
              )}
              {p.cfdInstruments.length === 0 && (
                <button type="button" onClick={() => p.onChangeTab('specs')} className="underline cursor-pointer">Broker Specs</button>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="sm:col-span-2">
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Strategy</label>
            <select value={p.strategyId} onChange={(e) => p.setStrategyId(e.target.value)} className="term-input w-full">
              {p.strategies.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">CFD Dataset</label>
            <select value={p.selectedDataset?.id || ''} onChange={(e) => p.setDatasetId(e.target.value)} className="term-input w-full">
              {p.cfdDatasets.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Broker Spec</label>
            <select value={p.selectedSpec?.id || ''} onChange={(e) => p.setSpecId(e.target.value)} className="term-input w-full">
              {p.cfdInstruments.map((i) => (
                <option key={i.id} value={i.id}>{i.symbol} · {i.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Lots / Order</label>
            <input
              type="number"
              step={p.selectedSpec?.volumeStep || 0.01}
              min={p.selectedSpec?.volumeMin || 0.01}
              value={p.lots}
              onChange={(e) => p.setLots(Math.max(0, Number(e.target.value)))}
              className="term-input w-full"
            />
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Initial Capital ($)</label>
            <input type="number" step={1000} value={p.initialCapital} onChange={(e) => p.setInitialCapital(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Timing</label>
            <select value={p.executionTiming} onChange={(e) => p.setExecutionTiming(e.target.value as ExecutionTiming)} className="term-input w-full">
              <option value="next_bar_open">Next-Bar Open</option>
              <option value="close_of_bar_fill">Close-of-Bar Fill</option>
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Session Filter</label>
            <select value={p.sessionFilter} onChange={(e) => p.setSessionFilter(e.target.value as SessionFilter)} className="term-input w-full">
              <option value="ALL">ALL (24/5 FX &amp; Metals)</option>
              <option value="RTH">RTH Only (09:30–16:00 ET)</option>
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Ambiguous Bar</label>
            <select value={p.ambiguousBarRule} onChange={(e) => p.setAmbiguousBarRule(e.target.value as AmbiguousBarRule)} className="term-input w-full">
              <option value="stop_first">Stop First</option>
              <option value="mark_ambiguous">Flag &amp; Stop First</option>
              <option value="target_first">Target First</option>
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-cyan)] mb-1">Run Label</label>
            <input value={p.runLabel} onChange={(e) => p.setRunLabel(e.target.value)} placeholder="Optional label" className="term-input w-full" />
          </div>
        </div>

        <div className="pt-2 border-t border-[var(--t-rule)] space-y-2">
          <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)]">Bid / Ask Spread Policy</div>
          {p.missingDukascopyFloor && (
            <div className="px-2 py-1.5 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] text-[var(--t-warn)] text-[10px]">
              Dukascopy feed spread may understate retail broker spreads. Set a spread floor or fixed spread to avoid overly optimistic fills; runs halt on any unpaired null-spread bar.
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-muted)] mb-1">Source</label>
              <select value={p.spreadSource} onChange={(e) => p.setSpreadSource(e.target.value as SpreadSource)} className="term-input w-full">
                <option value="bar">Bar Recorded</option>
                <option value="floor">max(Bar, Floor)</option>
                <option value="fixed">Fixed Override</option>
              </select>
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-muted)] mb-1">
                {p.spreadSource === 'fixed' ? 'Fixed (px)' : 'Floor (px)'}
              </label>
              <input
                type="number"
                step="any"
                min={0}
                placeholder="No default"
                disabled={p.spreadSource === 'bar'}
                value={p.spreadSource === 'fixed' ? p.fixedSpread : p.spreadFloor}
                onChange={(e) => (p.spreadSource === 'fixed' ? p.setFixedSpread(e.target.value) : p.setSpreadFloor(e.target.value))}
                className="term-input w-full disabled:opacity-40"
              />
            </div>
            <div>
              <label className="block text-[9.5px] uppercase text-[var(--t-muted)] mb-1">Multiplier</label>
              <input type="number" step="0.1" min={0} value={p.spreadMultiplier} onChange={(e) => p.setSpreadMultiplier(Number(e.target.value))} className="term-input w-full" />
            </div>
          </div>
        </div>

        {p.selectedVersion && p.selectedVersion.parametersSchema.length > 0 && (
          <div className="pt-2 border-t border-[var(--t-rule)]">
            <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)] mb-1.5">Strategy Parameters</div>
            <div className="grid grid-cols-2 gap-2">
              {p.selectedVersion.parametersSchema.map((param) => (
                <div key={param.key}>
                  <label className="block text-[9.5px] text-[var(--t-muted)] mb-1">{param.label}</label>
                  {param.type === 'select' && param.options ? (
                    <select
                      value={String(p.paramValues[param.key] ?? param.defaultValue)}
                      onChange={(e) => p.setParamValues({ ...p.paramValues, [param.key]: e.target.value })}
                      className="term-input w-full"
                    >
                      {param.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : param.type === 'boolean' ? (
                    <input
                      type="checkbox"
                      checked={Boolean(p.paramValues[param.key] ?? param.defaultValue)}
                      onChange={(e) => p.setParamValues({ ...p.paramValues, [param.key]: e.target.checked })}
                      className="accent-[var(--t-cyan)]"
                    />
                  ) : (
                    <input
                      type="number"
                      step={param.step ?? 'any'}
                      value={Number(p.paramValues[param.key] ?? param.defaultValue)}
                      onChange={(e) => p.setParamValues({ ...p.paramValues, [param.key]: Number(e.target.value) })}
                      className="term-input w-full"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {p.selectedSpec && (
          <div className="term-well px-2.5 py-1.5 text-[10px] text-[var(--t-muted)]">
            {p.selectedSpec.symbol} · Size {p.selectedSpec.contractSize ?? 0} · Comm ${(p.selectedSpec.commissionPerLotPerSide ?? 0).toFixed(2)}/lot/side · Swap {p.selectedSpec.swapLongPerLotPerNight ?? 0}/{p.selectedSpec.swapShortPerLotPerNight ?? 0} · Lev {p.selectedSpec.leverage ?? 0}:1 · StopOut {p.selectedSpec.stopOutLevelPercent ?? 0}%
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            disabled={p.activeJob || !p.selectedDataset || !p.selectedSpec}
            onClick={p.onRunCfd}
            className="term-btn-primary py-2 inline-flex items-center justify-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" /> Run CFD Backtest
          </button>
          <button
            type="button"
            disabled={p.stressBusy || !p.selectedDataset || !p.selectedSpec}
            onClick={p.onQuickStress}
            className="term-btn-secondary py-2 inline-flex items-center justify-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> {p.stressBusy ? 'Running...' : 'Stress 1× / 1.5× / 2×'}
          </button>
        </div>
      </div>
    </Panel>

    <div className="xl:col-span-7 space-y-2">
      {p.stressRows.length > 0 && (
        <Panel
          code="STRESS"
          title={`Spread Multiplier Stress · ${p.selectedSpec?.symbol || ''} (${p.selectedDataset?.timeframe || ''})`}
          bodyClassName="p-0"
        >
          <div className="overflow-x-auto">
            <table className="term-table font-num">
              <thead>
                <tr>
                  <th>Spread ×</th>
                  <th className="text-right">Trades</th>
                  <th className="text-right">Net P&amp;L</th>
                  <th className="text-right">PF</th>
                  <th className="text-right">Max DD</th>
                  <th className="text-right">Win %</th>
                  <th className="text-right">Comm</th>
                  <th className="text-right">Swap</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {p.stressRows.map((row) => (
                  <tr key={row.multiplier}>
                    <td className="text-[var(--t-cyan)] font-bold">{row.multiplier.toFixed(1)}×</td>
                    <td className="text-right">{row.trades}</td>
                    <td className="text-right font-bold">
                      <SignedValue value={row.netPnl} format={(abs) => formatCurrency(abs, false)} />
                    </td>
                    <td className="text-right">{row.profitFactor}</td>
                    <td className="text-right" style={{ color: 'var(--t-loss)' }}>{formatPct(row.maxDrawdownPct, 2)}</td>
                    <td className="text-right">{formatPct(row.winRatePct, 1)}</td>
                    <td className="text-right text-[var(--t-muted)]">{formatCurrency(row.totalCommission)}</td>
                    <td className="text-right text-[var(--t-muted)]">{formatCurrency(row.totalSwap)}</td>
                    <td style={{ color: row.status === 'completed' ? 'var(--t-gain)' : 'var(--t-loss)' }}>{row.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Panel code="ARCH" title={`CFD Run Archive (${p.cfdRuns.length})`} bodyClassName="p-0">
        <div className="overflow-x-auto">
          <table className="term-table font-num">
            <thead>
              <tr>
                <th>Run ID</th>
                <th>Label</th>
                <th className="text-right">Net P&amp;L</th>
                <th className="text-right">PF</th>
                <th className="text-right">DD%</th>
                <th className="text-right">Trades</th>
                <th>Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {p.cfdRuns.map((r) => (
                <tr key={r.id}>
                  <td>
                    <button type="button" onClick={() => p.onOpenAnalytics(r.id)} className="text-[var(--t-accent)] font-bold hover:underline cursor-pointer">
                      {r.id}
                    </button>
                  </td>
                  <td className="text-[var(--t-text)] max-w-[200px] truncate" title={r.label}>
                    {r.label}
                    <div className="text-[9.5px] text-[var(--t-dim)]">{formatUtcShort(r.completedAtUtc)}</div>
                  </td>
                  <td className="text-right font-bold">
                    <SignedValue value={r.metrics.netPnl} format={(abs) => formatCurrency(abs, false)} />
                  </td>
                  <td className="text-right">{r.metrics.profitFactorLabel}</td>
                  <td className="text-right" style={{ color: 'var(--t-loss)' }}>{formatPct(r.metrics.maxDrawdownPct, 2)}</td>
                  <td className="text-right">{formatNumber(r.metrics.tradeCount, 0)}</td>
                  <td style={{ color: r.status === 'completed' ? 'var(--t-gain)' : 'var(--t-loss)' }}>{r.status}</td>
                  <td className="text-right">
                    <div className="inline-flex items-center gap-2">
                      {p.onOpenSummary && r.status === 'completed' && (
                        <button type="button" onClick={() => p.onOpenSummary!(r.id)} className="text-[var(--t-accent)] font-bold hover:underline cursor-pointer whitespace-nowrap">View summary</button>
                      )}
                      <button type="button" onClick={() => p.onOpenAnalytics(r.id)} className="text-[var(--t-cyan)] hover:underline cursor-pointer">View</button>
                      <button type="button" onClick={() => p.onDeleteRun(r.id)} className="p-1 text-[var(--t-muted)] hover:text-[var(--t-loss)] cursor-pointer">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.cfdRuns.length === 0 && (
            <div className="p-3">
              <SmallSampleBanner
                count={0}
                insufficient
                reason="No CFD backtest runs recorded yet. Configure a run on the left and click Run CFD Backtest or Stress 1× / 1.5× / 2×."
              />
            </div>
          )}
        </div>
      </Panel>
    </div>
  </div>
);
