import React from 'react';
import { Play } from 'lucide-react';
import {
  AmbiguousBarRule,
  DatasetManifest,
  ExecutionTiming,
  Instrument,
  SessionFilter,
  SpreadSource,
  Strategy,
  StrategyVersion,
} from '../../types/quant';
import { MacroBlackoutRule } from '../../core/macroCalendar';
import { Panel, ProvenanceFooter } from '../../components/terminal';

export interface BacktestConfigPanelProps {
  strategies: Strategy[];
  datasets: DatasetManifest[];
  instruments: Instrument[];
  strategy: Strategy | undefined;
  version: StrategyVersion | undefined;
  dataset: DatasetManifest | undefined;
  instrument: Instrument | undefined;
  strategyId: string;
  datasetId: string;
  label: string;
  initialCapital: number;
  positionSize: number;
  executionTiming: ExecutionTiming;
  ambiguousBarRule: AmbiguousBarRule;
  commissionPerSide: number;
  exchangeFeePerSide: number;
  slippageTicks: number;
  maxDailyLoss: number;
  maxTradesPerDay: number;
  sessionFilter: SessionFilter;
  riskFreeRatePct: number;
  randomSeed: number;
  startDateUtc: string;
  endDateUtc: string;
  paramValues: Record<string, number | boolean | string>;
  macroRules: MacroBlackoutRule[];
  spreadSource: SpreadSource;
  spreadFloor: string;
  fixedSpread: string;
  spreadMultiplier: number;
  running: boolean;
  setStrategyId: (id: string) => void;
  setDatasetId: (id: string) => void;
  setInstrumentId: (id: string) => void;
  setLabel: (v: string) => void;
  setInitialCapital: (v: number) => void;
  setPositionSize: (v: number) => void;
  setExecutionTiming: (v: ExecutionTiming) => void;
  setAmbiguousBarRule: (v: AmbiguousBarRule) => void;
  setCommissionPerSide: (v: number) => void;
  setExchangeFeePerSide: (v: number) => void;
  setSlippageTicks: (v: number) => void;
  setMaxDailyLoss: (v: number) => void;
  setMaxTradesPerDay: (v: number) => void;
  setSessionFilter: (v: SessionFilter) => void;
  setRiskFreeRatePct: (v: number) => void;
  setRandomSeed: (v: number) => void;
  setStartDateUtc: (v: string) => void;
  setEndDateUtc: (v: string) => void;
  setParamValues: (v: Record<string, number | boolean | string>) => void;
  setMacroRules: React.Dispatch<React.SetStateAction<MacroBlackoutRule[]>>;
  setSpreadSource: (v: SpreadSource) => void;
  setSpreadFloor: (v: string) => void;
  setFixedSpread: (v: string) => void;
  setSpreadMultiplier: (v: number) => void;
  onLaunch: () => void;
}

export const BacktestConfigPanel: React.FC<BacktestConfigPanelProps> = (props) => {
  const {
    strategies, datasets, instruments, strategy, version, dataset, instrument,
    strategyId, datasetId, label, initialCapital, positionSize, executionTiming,
    ambiguousBarRule, commissionPerSide, exchangeFeePerSide, slippageTicks,
    maxDailyLoss, maxTradesPerDay, sessionFilter, riskFreeRatePct, randomSeed,
    startDateUtc, endDateUtc, paramValues, macroRules, spreadSource, spreadFloor,
    fixedSpread, spreadMultiplier, running,
  } = props;

  const isCfd = instrument?.assetClass === 'cfd';
  const showDukascopyWarn =
    isCfd &&
    dataset?.provider === 'dukascopy-node' &&
    spreadSource !== 'fixed' &&
    !(spreadSource === 'floor' && spreadFloor.trim() !== '');

  return (
    <Panel
      code="CFG"
      title="Run Configuration (Immutable Snapshot)"
      subtitle={`seed=${randomSeed}`}
      className="xl:col-span-5"
      bodyClassName="space-y-3"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Strategy Version (Python: size, stops and daily limits come from the strategy)</label>
          <select value={strategyId} onChange={(e) => props.setStrategyId(e.target.value)} className="term-input w-full">
            {[true, false].map((mine) => (
              <optgroup key={String(mine)} label={mine ? 'My Python strategies' : 'Built-in'}>
                {strategies.filter((s) => Boolean((s.versions[0] as any)?.python) === mine).map((s) => (
                  <option key={s.id} value={s.id}>{s.name} (v{s.versions[0]?.version})</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Dataset Version</label>
          <select value={datasetId} onChange={(e) => props.setDatasetId(e.target.value)} className="term-input w-full">
            {datasets.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Instrument Spec (independent of data source)</label>
          <select value={instrument?.id || ''} onChange={(e) => props.setInstrumentId(e.target.value)} className="term-input w-full">
            {instruments.map((i) => (
              <option key={i.id} value={i.id}>{i.symbol} · {i.assetClass.toUpperCase()} ({i.name})</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Run Label (optional)</label>
          <input value={label} onChange={(e) => props.setLabel(e.target.value)} placeholder={`${strategy?.name || ''} · ${instrument?.symbol || ''} Test`} className="term-input w-full" />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Start Date (UTC)</label>
          <input type="date" value={startDateUtc} onChange={(e) => props.setStartDateUtc(e.target.value)} className="term-input w-full" />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">End Date (UTC)</label>
          <input type="date" value={endDateUtc} onChange={(e) => props.setEndDateUtc(e.target.value)} className="term-input w-full" />
        </div>
      </div>

      {version && version.parametersSchema.length > 0 && (
        <div className="pt-2 border-t border-[var(--t-rule)]">
          <div className="text-[10px] uppercase font-bold text-[var(--t-accent)] mb-2">Strategy Parameters</div>
          <div className="grid grid-cols-2 gap-2">
            {version.parametersSchema.map((p) => (
              <div key={p.key}>
                <label className="block text-[10px] text-[var(--t-muted)] mb-1">
                  {p.label} {p.unit ? `(${p.unit})` : ''}
                </label>
                {p.type === 'select' && p.options && p.options.length > 0 ? (
                  <select value={String(paramValues[p.key] ?? p.defaultValue)} onChange={(e) => props.setParamValues({ ...paramValues, [p.key]: e.target.value })} className="term-input w-full">
                    {p.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                ) : p.type === 'select' ? (
                  <input type="text" value={String(paramValues[p.key] ?? p.defaultValue)} onChange={(e) => props.setParamValues({ ...paramValues, [p.key]: e.target.value })} className="term-input w-full" />
                ) : p.type === 'boolean' ? (
                  <input type="checkbox" checked={Boolean(paramValues[p.key] ?? p.defaultValue)} onChange={(e) => props.setParamValues({ ...paramValues, [p.key]: e.target.checked })} className="accent-[var(--t-accent)]" />
                ) : (
                  <input type="number" min={p.min} max={p.max} step={p.step ?? 1} value={Number(paramValues[p.key] ?? p.defaultValue)} onChange={(e) => props.setParamValues({ ...paramValues, [p.key]: Number(e.target.value) })} className="term-input w-full" />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="pt-2 border-t border-[var(--t-rule)]">
        <div className="text-[10px] uppercase font-bold text-[var(--t-accent)] mb-2">Execution, Ambiguity &amp; Cost Model</div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Signal Timing</label>
            <select value={executionTiming} onChange={(e) => props.setExecutionTiming(e.target.value as ExecutionTiming)} className="term-input w-full">
              <option value="next_bar_open">Next-Bar Open (Recommended)</option>
              <option value="close_of_bar_fill">Close-of-Bar Fill</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Same-Bar Ambiguity</label>
            <select value={ambiguousBarRule} onChange={(e) => props.setAmbiguousBarRule(e.target.value as AmbiguousBarRule)} className="term-input w-full">
              <option value="stop_first">Stop First (Conservative)</option>
              <option value="mark_ambiguous">Flag &amp; Stop First</option>
              <option value="target_first">Target First (Optimistic)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Initial Capital ($)</label>
            <input type="number" step={1000} value={initialCapital} onChange={(e) => props.setInitialCapital(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">{isCfd ? 'Lots / Order' : 'Contracts / Order'}</label>
            <input
              type="number"
              min={isCfd ? (instrument?.volumeMin ?? 0.01) : 1}
              max={isCfd ? (instrument?.volumeMax ?? 100) : 100}
              step={isCfd ? (instrument?.volumeStep ?? 0.01) : 1}
              value={positionSize}
              onChange={(e) => {
                const v = Number(e.target.value);
                props.setPositionSize(isCfd ? (Number.isFinite(v) && v >= 0 ? v : 0) : Math.max(1, Math.floor(Number.isFinite(v) ? v : 1)));
              }}
              className="term-input w-full"
            />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Commission / Side ($)</label>
            <input type="number" step={0.01} min={0} value={commissionPerSide} onChange={(e) => props.setCommissionPerSide(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Exchange Fee / Side ($)</label>
            <input type="number" step={0.01} min={0} value={exchangeFeePerSide} onChange={(e) => props.setExchangeFeePerSide(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Slippage (ticks/side)</label>
            <input type="number" min={0} max={20} step={1} value={slippageTicks} onChange={(e) => props.setSlippageTicks(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Session Filter</label>
            <select value={sessionFilter} onChange={(e) => props.setSessionFilter(e.target.value as SessionFilter)} className="term-input w-full">
              <option value="RTH">RTH Only (09:30–16:00 ET)</option>
              <option value="ALL">ALL Sessions (RTH + ETH)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Max Daily Loss ($, 0=off)</label>
            <input type="number" min={0} step={50} value={maxDailyLoss} onChange={(e) => props.setMaxDailyLoss(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Max Trades/Day (0=off)</label>
            <input type="number" min={0} step={1} value={maxTradesPerDay} onChange={(e) => props.setMaxTradesPerDay(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Risk-Free Rate (%)</label>
            <input type="number" step={0.25} value={riskFreeRatePct} onChange={(e) => props.setRiskFreeRatePct(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--t-muted)] mb-1">Deterministic Seed</label>
            <input type="number" value={randomSeed} onChange={(e) => props.setRandomSeed(Number(e.target.value))} className="term-input w-full" />
          </div>
        </div>
      </div>

      <div className="pt-2 border-t border-[var(--t-rule)] space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-num">
          <span className="font-bold text-[var(--t-accent)]">[MACRO] EVENT BLACKOUT GUARD</span>
          <span className="text-[var(--t-muted)]">{macroRules.filter((r) => r.enabled).length}/{macroRules.length} ACTIVE</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {macroRules.map((r) => (
            <button
              key={r.id}
              type="button"
              title={r.description}
              onClick={() => props.setMacroRules((prev) => prev.map((item) => (item.id === r.id ? { ...item, enabled: !item.enabled } : item)))}
              className={`px-2 py-0.5 text-[10px] font-num border cursor-pointer ${
                r.enabled
                  ? r.action === 'flatten'
                    ? 'border-[var(--t-loss)] text-[var(--t-loss)] font-bold bg-[var(--t-panel-alt)]'
                    : 'border-[var(--t-accent)] text-[var(--t-accent)] font-bold bg-[var(--t-panel-alt)]'
                  : 'border-[var(--t-border)] text-[var(--t-muted)] bg-[var(--t-bg)]'
              }`}
            >
              {r.id} · {r.action === 'flatten' ? 'FLAT' : 'BLK'}
            </button>
          ))}
        </div>
      </div>

      {isCfd && (
        <div className="pt-2 border-t border-[var(--t-rule)] space-y-2">
          <div className="text-[10px] uppercase font-bold text-[var(--t-cyan)]">CFD Spread Policy</div>
          {showDukascopyWarn && (
            <div className="px-2 py-1.5 border border-[var(--t-warn)] bg-[var(--t-panel-alt)] text-[10.5px] font-num text-[var(--t-warn)]">
              Warning: Dukascopy feed spread may understate retail spreads. Set a spread floor or fixed spread; runs halt if any unpaired bar has null spread.
            </div>
          )}
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] text-[var(--t-muted)] mb-1">Source</label>
              <select value={spreadSource} onChange={(e) => props.setSpreadSource(e.target.value as SpreadSource)} className="term-input w-full">
                <option value="bar">Bar Recorded</option>
                <option value="floor">max(Rec, Floor)</option>
                <option value="fixed">Fixed</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] text-[var(--t-muted)] mb-1">{spreadSource === 'fixed' ? 'Fixed (price)' : 'Floor (price)'}</label>
              <input type="number" step="any" min={0} placeholder="No default" value={spreadSource === 'fixed' ? fixedSpread : spreadFloor} onChange={(e) => (spreadSource === 'fixed' ? props.setFixedSpread(e.target.value) : props.setSpreadFloor(e.target.value))} disabled={spreadSource === 'bar'} className="term-input w-full disabled:opacity-40" />
            </div>
            <div>
              <label className="block text-[10px] text-[var(--t-muted)] mb-1">Multiplier</label>
              <input type="number" step="0.1" min={0} value={spreadMultiplier} onChange={(e) => props.setSpreadMultiplier(Number(e.target.value))} className="term-input w-full" />
            </div>
          </div>
        </div>
      )}

      {instrument && (
        <div className="term-well px-2.5 py-1.5 text-[10px] font-num text-[var(--t-muted)]">
          {isCfd ? (
            <>CFD: <span className="text-[var(--t-text)]">{instrument.symbol}</span> · Contract {instrument.contractSize ?? 0} · Pt {instrument.pointSize ?? instrument.tickSize} · Lots {instrument.volumeMin ?? 0.01}/{instrument.volumeStep ?? 0.01}/{instrument.volumeMax ?? 100} · Lev {instrument.leverage ?? 0}:1</>
          ) : (
            <>Contract: <span className="text-[var(--t-text)]">{instrument.symbol}</span> · Mult ${instrument.multiplier}/pt · Tick {instrument.tickSize} (${instrument.tickValue.toFixed(2)}) · Slip ${(slippageTicks * instrument.tickValue).toFixed(2)}/ct/side</>
          )}
        </div>
      )}

      <button type="button" disabled={running} onClick={props.onLaunch} className="term-btn-primary w-full flex items-center justify-center gap-1.5 py-2">
        <Play className="w-3.5 h-3.5" /> Execute Deterministic Backtest
      </button>

      <ProvenanceFooter
        datasetHash={dataset?.fingerprint ? dataset.fingerprint.slice(0, 12) : 'NONE'}
        codeRevision={version ? `v${version.version}` : 'NONE'}
        seed={randomSeed}
      />
    </Panel>
  );
};
