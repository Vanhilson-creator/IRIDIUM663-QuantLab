import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Panel } from '../../components/terminal';
import { shortHash } from '../../core/math';
import { Strategy, StrategyVersion } from '../../types/quant';

export interface StrategyRailProps {
  strategies: Strategy[];
  filteredStrategies: Strategy[];
  selectedStrategy: Strategy;
  activeVersion: StrategyVersion;
  stratFilter: 'ALL' | 'CFD' | 'FUT';
  isCfdStrategy: (s: Strategy) => boolean;
  creating: boolean;
  newName: string;
  newDesc: string;
  newCat: Strategy['category'];
  onSetCreating: (v: boolean) => void;
  onSetNewName: (v: string) => void;
  onSetNewDesc: (v: string) => void;
  onSetNewCat: (v: Strategy['category']) => void;
  onCreate: (e: React.FormEvent) => void;
  onOpenComposer: () => void;
  onSetFilter: (mode: 'ALL' | 'CFD' | 'FUT') => void;
  onSelectStrategy: (id: string) => void;
  onDeleteStrategy: (id: string) => void;
}

export const StrategyRail: React.FC<StrategyRailProps> = ({
  strategies,
  filteredStrategies,
  selectedStrategy,
  activeVersion,
  stratFilter,
  isCfdStrategy,
  creating,
  newName,
  newDesc,
  newCat,
  onSetCreating,
  onSetNewName,
  onSetNewDesc,
  onSetNewCat,
  onCreate,
  onOpenComposer,
  onSetFilter,
  onSelectStrategy,
  onDeleteStrategy,
}) => (
  <div className="xl:col-span-3 space-y-3">
    <Panel
      code="CAT"
      title="Strategy Catalogue"
      bodyClassName="p-0"
      collapsible={false}
      maximizable={false}
      headerRight={
        <button
          type="button"
          onClick={() => onSetCreating(!creating)}
          className="text-[10px] font-num font-bold text-[var(--t-accent)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
        >
          <Plus className="w-3 h-3" /> New
        </button>
      }
    >
      {creating && (
        <form onSubmit={onCreate} className="p-2.5 border-b border-[var(--t-border)] bg-[var(--t-panel-alt)] space-y-2">
          <div className="text-[9.5px] font-num font-bold text-[var(--t-cyan)] uppercase">
            New Blank Strategy (No Preset)
          </div>
          <input value={newName} onChange={(e) => onSetNewName(e.target.value)} placeholder="Strategy name" className="term-input w-full" />
          <input value={newDesc} onChange={(e) => onSetNewDesc(e.target.value)} placeholder="Short description" className="term-input w-full" />
          <select value={newCat} onChange={(e) => onSetNewCat(e.target.value as Strategy['category'])} className="term-input w-full">
            <option value="custom">Custom</option>
            <option value="breakout">Breakout</option>
            <option value="trend">Trend</option>
            <option value="mean_reversion">Mean Reversion</option>
            <option value="volatility">Volatility</option>
          </select>
          <div className="flex justify-between items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => {
                onSetCreating(false);
                onOpenComposer();
              }}
              className="text-[10px] font-num text-[var(--t-accent)] hover:underline cursor-pointer"
            >
              Use Visual Builder →
            </button>
            <div className="flex gap-1">
              <button type="button" onClick={() => onSetCreating(false)} className="term-btn-secondary py-0.5 px-2 text-[10px]">
                Cancel
              </button>
              <button type="submit" className="term-btn-primary py-0.5 px-2 text-[10px]">
                Create
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="p-2 border-b border-[var(--t-border)] bg-[var(--t-panel-alt)] space-y-1.5">
        <button
          type="button"
          onClick={onOpenComposer}
          className="term-btn-primary w-full py-1 text-[10px] font-num font-bold inline-flex items-center justify-center gap-1"
        >
          <Plus className="w-3 h-3" /> BUILD FROM SCRATCH &lt;GO&gt;
        </button>
        <div className="grid grid-cols-3 gap-1 font-num text-[9.5px]">
          {(['ALL', 'CFD', 'FUT'] as const).map((mode) => {
            const count =
              mode === 'ALL'
                ? strategies.length
                : mode === 'CFD'
                ? strategies.filter(isCfdStrategy).length
                : strategies.filter((x) => !isCfdStrategy(x)).length;
            const active = stratFilter === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onSetFilter(mode)}
                className={`py-0.5 px-1 border text-center cursor-pointer font-bold ${
                  active
                    ? mode === 'CFD'
                      ? 'bg-[var(--t-selected)] border-[var(--t-cyan)] text-[var(--t-cyan)]'
                      : 'bg-[var(--t-selected)] border-[var(--t-accent)] text-[var(--t-accent)]'
                    : 'bg-[var(--t-panel)] border-[var(--t-border)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
                }`}
              >
                {mode} ({count})
              </button>
            );
          })}
        </div>
      </div>

      <div className="divide-y divide-[var(--t-rule)]">
        {filteredStrategies.map((s) => {
          const cfd = isCfdStrategy(s);
          const selected = s.id === selectedStrategy.id;
          return (
            <div
              key={s.id}
              onClick={() => onSelectStrategy(s.id)}
              className={`w-full text-left px-2.5 py-2 cursor-pointer group ${
                selected ? 'bg-[var(--t-selected)]' : 'hover:bg-[var(--t-hover)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[11.5px] font-bold truncate"
                  style={{ color: selected ? (cfd ? 'var(--t-cyan)' : 'var(--t-accent)') : 'var(--t-text)' }}
                >
                  {s.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <span
                    className="font-num text-[9px] px-1 border font-bold"
                    style={{
                      borderColor: cfd ? 'var(--t-cyan)' : 'var(--t-accent)',
                      color: cfd ? 'var(--t-cyan)' : 'var(--t-accent)',
                    }}
                  >
                    {cfd ? 'CFD' : 'FUT'}
                  </span>
                  <span className="font-num text-[9.5px] text-[var(--t-dim)]">v{s.versions[0]?.version}</span>
                  {strategies.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteStrategy(s.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--t-dim)] hover:text-[var(--t-loss)] cursor-pointer"
                      title={`Delete ${s.name}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="text-[10px] font-num text-[var(--t-muted)] mt-0.5 truncate">
                {s.category} · {s.promotionStage.replace(/_/g, ' ')}
              </div>
            </div>
          );
        })}
        {filteredStrategies.length === 0 && (
          <div className="p-4 text-center font-num text-[10.5px] text-[var(--t-muted)]">
            No strategies match {stratFilter} filter.
          </div>
        )}
      </div>
    </Panel>

    <Panel code="HIST" title="Version History (Immutable)" collapsible maximizable={false}>
      <div className="space-y-1.5 max-h-48 overflow-y-auto font-num text-[10.5px]">
        {selectedStrategy.versions.map((v) => (
          <div key={v.id} className="p-2 bg-[var(--t-panel-alt)] border border-[var(--t-border)]">
            <div className="flex justify-between">
              <span
                className="font-bold"
                style={{ color: v.id === activeVersion.id ? 'var(--t-accent)' : 'var(--t-text)' }}
              >
                v{v.version}
              </span>
              <span className="text-[var(--t-dim)]">{shortHash(v.codeHash)}</span>
            </div>
            <div className="text-[var(--t-muted)] mt-0.5">{v.changelog}</div>
          </div>
        ))}
      </div>
    </Panel>
  </div>
);
