import React from 'react';
import { DatabentoPanel } from '../../components/DatabentoPanel';
import { DukascopyPanel } from '../../components/DukascopyPanel';
import { Mt5BridgePanel } from '../../components/Mt5BridgePanel';
import { AlpacaPanel } from '../../components/AlpacaPanel';
import { Panel } from '../../components/terminal';
import { Timeframe } from '../../types/quant';

export type DataSourceId = 'alpaca' | 'databento' | 'yahoo' | 'mt5' | 'dukascopy' | 'csv';
export type LiveRange = '5d' | '1mo' | '60d' | '3mo' | '6mo' | '1y' | '2y';

export interface DataSourcePullBarProps {
  dataSource: DataSourceId;
  onSelectSource: (src: DataSourceId) => void;
  onOpenCsvWizard: () => void;
  onSelectDatasetInspect: (datasetId: string) => void;
  liveSymbol: string;
  liveTf: Timeframe;
  liveRange: LiveRange;
  liveLoading: boolean;
  onSetLiveSymbol: (sym: string) => void;
  onSetLiveTf: (tf: Timeframe) => void;
  onSetLiveRange: (r: LiveRange) => void;
  onPullLiveMarket: (e?: React.FormEvent, symOverride?: string, tfOverride?: Timeframe) => void;
  onLoadVerified5m: () => void;
}

export const DataSourcePullBar: React.FC<DataSourcePullBarProps> = ({
  dataSource,
  onSelectSource,
  onOpenCsvWizard,
  onSelectDatasetInspect,
  liveSymbol,
  liveTf,
  liveRange,
  liveLoading,
  onSetLiveSymbol,
  onSetLiveTf,
  onSetLiveRange,
  onPullLiveMarket,
  onLoadVerified5m,
}) => (
  <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--t-panel)] border border-[var(--t-border)] px-3 py-1.5">
      <span className="text-[10.5px] font-num font-bold text-[var(--t-accent)] tracking-[0.04em]">
        DATA SOURCE
      </span>
      <div className="flex flex-wrap items-center gap-1">
        {([
          ['alpaca', 'Alpaca (Equities / ETFs)'],
          ['databento', 'Databento (Futures)'],
          ['mt5', 'MT5 Bridge'],
          ['dukascopy', 'Dukascopy'],
          ['csv', 'CSV Import'],
          ['yahoo', 'Yahoo Futures'],
        ] as Array<[DataSourceId, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              onSelectSource(id);
              if (id === 'csv') onOpenCsvWizard();
            }}
            className={`px-2.5 py-1 text-[10.5px] font-num border cursor-pointer ${
              dataSource === id
                ? 'bg-[var(--t-accent)] border-[var(--t-accent)] text-[var(--t-bg)] font-bold'
                : 'bg-[var(--t-panel-alt)] border-[var(--t-border)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>

    {dataSource === 'yahoo' && (
      <form onSubmit={(e) => onPullLiveMarket(e)}>
        <Panel
          code="HIST"
          title="Historical Market Data Pull (Server Proxy · Yahoo Finance Delayed OHLCV)"
          collapsible={false}
          maximizable={false}
          headerRight={
            <div className="flex flex-wrap items-center gap-1">
              {(['ES=F', 'NQ=F', 'MES=F', 'SPY', 'QQQ', 'GC=F', 'CL=F', 'BTC-USD'] as const).map((sym) => (
                <button
                  key={sym}
                  type="button"
                  disabled={liveLoading}
                  onClick={() => {
                    onSetLiveSymbol(sym);
                    onPullLiveMarket(undefined, sym, liveTf);
                  }}
                  className="term-btn-secondary py-0.5 px-1.5 text-[9.5px]"
                >
                  {sym}
                </button>
              ))}
            </div>
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={liveSymbol}
              onChange={(e) => onSetLiveSymbol(e.target.value.toUpperCase())}
              placeholder="Ticker (e.g. ES=F, AAPL, EURUSD=X)"
              className="term-input w-44 uppercase font-bold"
            />
            <select
              value={liveTf}
              onChange={(e) => onSetLiveTf(e.target.value as Timeframe)}
              className="term-input"
            >
              <option value="5m">5m</option>
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d</option>
            </select>
            <select
              value={liveRange}
              onChange={(e) => onSetLiveRange(e.target.value as LiveRange)}
              className="term-input"
            >
              <option value="5d">5D</option>
              <option value="1mo">1M</option>
              <option value="60d">60D (MAX 5m/15m)</option>
              <option value="3mo">3M</option>
              <option value="6mo">6M</option>
              <option value="1y">1Y</option>
              <option value="2y">2Y</option>
            </select>
            <button type="submit" disabled={liveLoading} className="term-btn-primary">
              {liveLoading ? 'FETCHING...' : `FETCH ${liveSymbol} <GO>`}
            </button>
            <button
              type="button"
              disabled={liveLoading}
              onClick={onLoadVerified5m}
              className="term-btn-secondary border-[var(--t-gain)] text-[var(--t-gain)]"
              title="Load bundled hygiene-cleaned 60-day 5m ES=F and MES=F snapshots"
            >
              LOAD VERIFIED 5M ES &amp; MES
            </button>
          </div>
        </Panel>
      </form>
    )}

    {dataSource === 'alpaca' && (
      <AlpacaPanel onSelectDataset={onSelectDatasetInspect} />
    )}

    {dataSource === 'databento' && (
      <DatabentoPanel onSelectDataset={onSelectDatasetInspect} />
    )}

    {dataSource === 'mt5' && (
      <Mt5BridgePanel onSelectDataset={onSelectDatasetInspect} />
    )}

    {dataSource === 'dukascopy' && (
      <DukascopyPanel onSelectDataset={onSelectDatasetInspect} />
    )}

    {dataSource === 'csv' && (
      <div className="px-3 py-2 bg-[var(--t-panel-alt)] border border-[var(--t-border)] text-[11px] font-num text-[var(--t-muted)] flex flex-wrap items-center justify-between gap-2">
        <span>
          CSV Import active — upload a generic OHLCV CSV/TSV below, or switch to MT5 Bridge for MT5 Export Bars files.
        </span>
        <button
          type="button"
          onClick={onOpenCsvWizard}
          className="term-btn-secondary py-0.5 px-2 text-[10px]"
        >
          OPEN CSV WIZARD
        </button>
      </div>
    )}
  </div>
);
