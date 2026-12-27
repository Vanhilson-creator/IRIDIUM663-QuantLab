import React from 'react';
import { AlertTriangle, Play } from 'lucide-react';
import { Panel } from '../../components/terminal';
import {
  DatasetManifest,
  Instrument,
  StrategyParamDef,
  SpreadSource,
  Strategy,
} from '../../types/quant';

interface OptimizationConfigPanelProps {
  envMode: 'futures' | 'cfd';
  orderedStrategies: Strategy[];
  strategyId: string;
  setStrategyId: (id: string) => void;
  availableDatasets: DatasetManifest[];
  dataset?: DatasetManifest;
  setDatasetId: (id: string) => void;
  availableInstruments: Instrument[];
  instrument?: Instrument;
  setInstrumentId: (id: string) => void;
  isCfd: boolean;
  positionSize: number;
  setPositionSize: (n: number) => void;
  mode: 'grid' | 'random' | 'walk_forward';
  setMode: (m: 'grid' | 'random' | 'walk_forward') => void;
  objective: 'composite' | 'sharpe' | 'net_pnl' | 'calmar';
  setObjective: (o: 'composite' | 'sharpe' | 'net_pnl' | 'calmar') => void;
  trainPct: number;
  setTrainPct: (n: number) => void;
  valPct: number;
  setValPct: (n: number) => void;
  testPct: number;
  seed: number;
  setSeed: (n: number) => void;
  spreadSource: SpreadSource;
  setSpreadSource: (s: SpreadSource) => void;
  spreadFloor: string;
  setSpreadFloor: (s: string) => void;
  fixedSpread: string;
  setFixedSpread: (s: string) => void;
  spreadMultiplier: number;
  setSpreadMultiplier: (n: number) => void;
  missingDukascopyFloor: boolean;
  numericParams: StrategyParamDef[];
  param1Key: string;
  setParam1Key: (k: string) => void;
  p1Min: number;
  setP1Min: (n: number) => void;
  p1Max: number;
  setP1Max: (n: number) => void;
  p1Step: number;
  setP1Step: (n: number) => void;
  param2Key: string;
  setParam2Key: (k: string) => void;
  p2Min: number;
  setP2Min: (n: number) => void;
  p2Max: number;
  setP2Max: (n: number) => void;
  p2Step: number;
  setP2Step: (n: number) => void;
  running: boolean;
  onRun: () => void;
}

export const OptimizationConfigPanel: React.FC<OptimizationConfigPanelProps> = (p) => (
  <Panel code="CFG" title="Optimization & Walk-Forward Configuration">
    <div className="space-y-3">
      {p.envMode === 'cfd' && (p.availableDatasets.length === 0 || p.availableInstruments.length === 0) && (
        <div className="px-2.5 py-1.5 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] text-[10.5px] font-num text-[var(--t-warn)]">
          {p.availableDatasets.length === 0 ? 'Pull a CFD dataset in F2 DATA first. ' : ''}
          {p.availableInstruments.length === 0 ? 'Create a CFD Broker Spec in F3 SPECS first.' : ''}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5">
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Strategy</label>
          <select value={p.strategyId} onChange={(e) => p.setStrategyId(e.target.value)} className="term-input w-full">
            {p.orderedStrategies.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Dataset</label>
          <select value={p.dataset?.id || ''} onChange={(e) => p.setDatasetId(e.target.value)} className="term-input w-full">
            {p.availableDatasets.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Instrument Spec</label>
          <select value={p.instrument?.id || ''} onChange={(e) => p.setInstrumentId(e.target.value)} className="term-input w-full">
            {p.availableInstruments.map((i) => (
              <option key={i.id} value={i.id}>
                {i.symbol} {i.assetClass === 'cfd' ? '(CFD)' : '(FUT)'}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
            {p.isCfd ? 'Lot Size' : 'Contracts'}
          </label>
          <input
            type="number"
            min={p.isCfd ? (p.instrument?.volumeMin ?? 0.01) : 1}
            step={p.isCfd ? (p.instrument?.volumeStep ?? 0.01) : 1}
            max={p.isCfd ? (p.instrument?.volumeMax ?? 100) : 100}
            value={p.positionSize}
            onChange={(e) => p.setPositionSize(Number(e.target.value))}
            className="term-input w-full"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Search Mode</label>
          <select
            value={p.mode}
            onChange={(e) => p.setMode(e.target.value as 'grid' | 'random' | 'walk_forward')}
            className="term-input w-full"
          >
            <option value="grid">Grid Search + WF</option>
            <option value="random">Seeded Random Search</option>
            <option value="walk_forward">Walk-Forward Focus</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Objective</label>
          <select
            value={p.objective}
            onChange={(e) => p.setObjective(e.target.value as typeof p.objective)}
            className="term-input w-full"
          >
            <option value="composite">Composite (Risk/Sample)</option>
            <option value="sharpe">Sharpe Ratio</option>
            <option value="calmar">Calmar (Ret/DD)</option>
            <option value="net_pnl">Net P&amp;L</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 pt-2 border-t border-[var(--t-rule)]">
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
            Split IS / VAL / OOS (%)
          </label>
          <div className="flex items-center gap-1 font-num text-[11px]">
            <input
              type="number"
              min={30}
              max={80}
              value={p.trainPct}
              onChange={(e) => p.setTrainPct(Number(e.target.value))}
              className="term-input w-12 text-center"
            />
            <input
              type="number"
              min={0}
              max={40}
              value={p.valPct}
              onChange={(e) => p.setValPct(Number(e.target.value))}
              className="term-input w-12 text-center"
            />
            <span className="text-[var(--t-accent)] font-bold w-10 text-center">{p.testPct}%</span>
          </div>
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Random Seed</label>
          <input
            type="number"
            value={p.seed}
            onChange={(e) => p.setSeed(Number(e.target.value))}
            className="term-input w-full"
          />
        </div>
        {p.isCfd && (
          <>
            <div>
              <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Spread Source</label>
              <select
                value={p.spreadSource}
                onChange={(e) => p.setSpreadSource(e.target.value as SpreadSource)}
                className="term-input w-full"
              >
                <option value="bar">Bar Recorded</option>
                <option value="floor">Max(Bar, Floor)</option>
                <option value="fixed">Fixed Override</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">
                {p.spreadSource === 'fixed' ? 'Fixed Spread (px)' : 'Spread Floor (px)'}
              </label>
              <input
                type="number"
                step="any"
                disabled={p.spreadSource === 'bar'}
                value={p.spreadSource === 'fixed' ? p.fixedSpread : p.spreadFloor}
                onChange={(e) =>
                  p.spreadSource === 'fixed'
                    ? p.setFixedSpread(e.target.value)
                    : p.setSpreadFloor(e.target.value)
                }
                placeholder={p.spreadSource === 'bar' ? 'N/A' : 'e.g. 0.25'}
                className="term-input w-full disabled:opacity-40"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Spread Mult (×)</label>
              <input
                type="number"
                step="0.25"
                min={0.5}
                max={5}
                value={p.spreadMultiplier}
                onChange={(e) => p.setSpreadMultiplier(Number(e.target.value))}
                className="term-input w-full"
              />
            </div>
            <div className="flex items-end">
              <div className="text-[10px] font-num text-[var(--t-dim)]">
                CFD comm/swap from spec · futures fees = $0
              </div>
            </div>
          </>
        )}
      </div>

      {p.missingDukascopyFloor && (
        <div className="px-2.5 py-1.5 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] text-[10.5px] font-num text-[var(--t-warn)] flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            Dukascopy raw feed spreads may understate retail broker spreads. Set a spread floor or fixed spread before trusting optimization results.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-[var(--t-rule)]">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[120px]">
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Axis X Parameter</label>
            <select value={p.param1Key} onChange={(e) => p.setParam1Key(e.target.value)} className="term-input w-full">
              {p.numericParams.map((param) => (
                <option key={param.key} value={param.key}>{param.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-dim)] mb-1">Min</label>
            <input type="number" step="0.25" value={p.p1Min} onChange={(e) => p.setP1Min(Number(e.target.value))} className="term-input w-16" />
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-dim)] mb-1">Max</label>
            <input type="number" step="0.25" value={p.p1Max} onChange={(e) => p.setP1Max(Number(e.target.value))} className="term-input w-16" />
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-dim)] mb-1">Step</label>
            <input type="number" step="0.25" value={p.p1Step} onChange={(e) => p.setP1Step(Number(e.target.value))} className="term-input w-16" />
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[120px]">
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Axis Y Parameter</label>
            <select value={p.param2Key} onChange={(e) => p.setParam2Key(e.target.value)} className="term-input w-full">
              <option value="">(None — 1D)</option>
              {p.numericParams.map((param) => (
                <option key={param.key} value={param.key}>{param.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-dim)] mb-1">Min</label>
            <input type="number" step="0.25" value={p.p2Min} onChange={(e) => p.setP2Min(Number(e.target.value))} className="term-input w-16" />
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-dim)] mb-1">Max</label>
            <input type="number" step="0.25" value={p.p2Max} onChange={(e) => p.setP2Max(Number(e.target.value))} className="term-input w-16" />
          </div>
          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-dim)] mb-1">Step</label>
            <input type="number" step="0.25" value={p.p2Step} onChange={(e) => p.setP2Step(Number(e.target.value))} className="term-input w-16" />
          </div>
          <button
            type="button"
            disabled={p.running || !p.dataset || !p.instrument}
            onClick={p.onRun}
            className="term-btn-primary inline-flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" />
            {p.running ? 'Running...' : 'Run Study'}
          </button>
        </div>
      </div>
    </div>
  </Panel>
);
