import React from 'react';
import { Panel } from '../../components/terminal';
import { shortHash } from '../../core/math';
import { DatasetManifest, Strategy, Timeframe } from '../../types/quant';

interface OverviewBlotterPanelProps {
  blotterTab: 'fetch' | 'lifecycle' | 'datasets';
  setBlotterTab: (t: 'fetch' | 'lifecycle' | 'datasets') => void;
  liveSym: string;
  setLiveSym: (s: string) => void;
  liveTf: Timeframe;
  setLiveTf: (tf: Timeframe) => void;
  liveRange: '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y';
  setLiveRange: (r: '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y') => void;
  fetching: boolean;
  onFetchLive: (e?: React.FormEvent, symOverride?: string, tfOverride?: Timeframe) => void;
  strategies: Strategy[];
  datasets: DatasetManifest[];
  onOpenStrategies: () => void;
  onSelectDataset: (id: string) => void;
}

const BENCHMARKS: Array<[string, Timeframe]> = [
  ['ES=F', '5m'],
  ['MES=F', '5m'],
  ['NQ=F', '5m'],
  ['GC=F', '1h'],
  ['SPY', '15m'],
  ['BTC-USD', '1h'],
];

export const OverviewBlotterPanel: React.FC<OverviewBlotterPanelProps> = ({
  blotterTab,
  setBlotterTab,
  liveSym,
  setLiveSym,
  liveTf,
  setLiveTf,
  liveRange,
  setLiveRange,
  fetching,
  onFetchLive,
  strategies,
  datasets,
  onOpenStrategies,
  onSelectDataset,
}) => (
  <Panel
    code="BLOT"
    title="Blotter"
    bodyClassName="p-0"
    className="xl:col-span-3"
    headerRight={
      <div className="flex items-center border border-[var(--t-border)]">
        {([
          ['fetch', 'LIVE FEED'],
          ['lifecycle', 'GATES'],
          ['datasets', 'DATA'],
        ] as const).map(([id, lbl]) => (
          <button
            key={id}
            type="button"
            onClick={() => setBlotterTab(id)}
            className={`px-1.5 py-0.5 text-[9.5px] font-bold cursor-pointer ${
              blotterTab === id
                ? 'bg-[var(--t-accent)] text-[var(--t-accent-text)]'
                : 'bg-[var(--t-panel-alt)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>
    }
  >
    {blotterTab === 'fetch' && (
      <div className="p-2.5 flex flex-col gap-2 bg-[var(--t-panel)] h-full">
        <div className="text-[10px] text-[var(--t-cyan)] font-bold uppercase">
          Pull Real Market OHLCV (Server Proxy)
        </div>
        <form onSubmit={(e) => onFetchLive(e)} className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1">
            <input
              value={liveSym}
              onChange={(e) => setLiveSym(e.target.value.toUpperCase())}
              placeholder="ES=F"
              className="term-input col-span-1 uppercase font-bold"
            />
            <select
              value={liveTf}
              onChange={(e) => setLiveTf(e.target.value as Timeframe)}
              className="term-input"
            >
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d</option>
            </select>
            <select
              value={liveRange}
              onChange={(e) =>
                setLiveRange(e.target.value as '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y')
              }
              className="term-input"
            >
              <option value="5d">5D</option>
              <option value="1mo">1M</option>
              <option value="60d">60D</option>
              <option value="3mo">3M</option>
              <option value="6mo">6M</option>
              <option value="1y">1Y</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={fetching}
            className="term-btn-primary w-full py-1.5"
          >
            {fetching ? 'FETCHING MARKET DATA...' : `FETCH ${liveSym || 'TICKER'} <GO>`}
          </button>
        </form>

        <div className="pt-1 border-t border-[var(--t-rule)]">
          <div className="text-[9.5px] text-[var(--t-muted)] mb-1.5 font-semibold uppercase">
            One-Click Benchmarks:
          </div>
          <div className="grid grid-cols-3 gap-1">
            {BENCHMARKS.map(([sym, tf]) => (
              <button
                key={sym}
                type="button"
                disabled={fetching}
                onClick={() => {
                  setLiveSym(sym);
                  setLiveTf(tf);
                  onFetchLive(undefined, sym, tf);
                }}
                className="term-btn-secondary py-1 text-[9.5px]"
              >
                {sym}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-auto text-[9.5px] text-[var(--t-dim)] leading-snug pt-1 border-t border-[var(--t-rule)]">
          Delayed market OHLCV bars are SHA-256 fingerprinted and stored immutably in IndexedDB.
        </div>
      </div>
    )}

    {blotterTab === 'lifecycle' && (
      <div className="overflow-auto max-h-[252px]">
        <table className="term-table tabular-nums">
          <thead>
            <tr>
              <th>Strategy</th>
              <th>Ver</th>
              <th className="text-right">Gates</th>
            </tr>
          </thead>
          <tbody>
            {strategies.map((s) => {
              const passed = s.gateChecklist.filter((g) => g.passed).length;
              const tot = s.gateChecklist.length || 1;
              return (
                <tr key={s.id} onClick={onOpenStrategies} className="cursor-pointer">
                  <td>
                    <div className="text-[var(--t-text)] font-semibold truncate max-w-[140px]">
                      {s.name}
                    </div>
                    <div className="text-[9.5px] text-[var(--t-dim)] uppercase">
                      {s.promotionStage.replace(/_/g, ' ').replace(/\bapproved\b/gi, 'ready')}
                    </div>
                  </td>
                  <td className="text-[var(--t-accent)]">v{s.versions[0]?.version ?? 1}</td>
                  <td
                    className="text-right font-bold"
                    style={{ color: passed === tot ? 'var(--t-gain)' : 'var(--t-warn)' }}
                  >
                    {passed}/{tot}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )}

    {blotterTab === 'datasets' && (
      <div className="overflow-auto max-h-[252px]">
        <table className="term-table tabular-nums">
          <thead>
            <tr>
              <th>TKR / TF</th>
              <th className="text-right">Bars</th>
              <th className="text-right">Hash</th>
            </tr>
          </thead>
          <tbody>
            {datasets.map((d) => (
              <tr key={d.id} onClick={() => onSelectDataset(d.id)} className="cursor-pointer">
                <td>
                  <div
                    className="font-bold"
                    style={{ color: d.sourceType === 'imported' ? 'var(--t-cyan)' : 'var(--t-accent)' }}
                  >
                    {d.symbol} {d.timeframe}
                  </div>
                  <div className="text-[9.5px] text-[var(--t-dim)]">
                    QA {d.qualityReport.qualityScore}
                  </div>
                </td>
                <td className="text-right">{d.rowCount.toLocaleString()}</td>
                <td className="text-right text-[var(--t-dim)]">
                  {shortHash(d.fingerprint).slice(0, 8)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </Panel>
);
