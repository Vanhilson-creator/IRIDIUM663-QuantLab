import React from 'react';
import { Sparkline } from '../../components/Sparkline';
import { Panel, SignedValue } from '../../components/terminal';

export interface WatchRow {
  datasetId: string;
  symbol: string;
  timeframe: string;
  sourceType: 'synthetic' | 'imported';
  lastClose: number;
  changePct: number;
  realizedVolPct: number;
  barCount: number;
  qaScore: number;
  spark: number[];
}

interface OverviewWatchlistPanelProps {
  rows: WatchRow[];
  activeDatasetId?: string;
  onSelectDataset: (id: string) => void;
  onOpenData: () => void;
}

export const OverviewWatchlistPanel: React.FC<OverviewWatchlistPanelProps> = ({
  rows,
  activeDatasetId,
  onSelectDataset,
  onOpenData,
}) => (
  <Panel
    code="WL"
    title="Market Watchlist & RVOL"
    bodyClassName="p-0"
    className="flex-1"
    headerRight={
      <button
        type="button"
        onClick={onOpenData}
        className="text-[10px] font-bold text-[var(--t-accent)] hover:underline cursor-pointer"
      >
        F2 DATA
      </button>
    }
  >
    <div className="overflow-auto max-h-[218px]">
      <table className="term-table tabular-nums">
        <thead>
          <tr>
            <th>TKR / TF</th>
            <th className="text-right">LAST</th>
            <th className="text-right">Δ%</th>
            <th className="text-right">RVOL</th>
            <th className="text-right">LINE</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((w) => {
            const sel = w.datasetId === activeDatasetId;
            return (
              <tr
                key={w.datasetId}
                onClick={() => onSelectDataset(w.datasetId)}
                className={`cursor-pointer ${sel ? 'bg-[var(--t-row-hover)]' : ''}`}
              >
                <td>
                  <span
                    className="font-bold"
                    style={{
                      color: sel
                        ? 'var(--t-accent)'
                        : w.sourceType === 'imported'
                        ? 'var(--t-cyan)'
                        : 'var(--t-text)',
                    }}
                  >
                    {w.symbol}
                  </span>
                  <span className="text-[var(--t-dim)] ml-1.5 text-[9.5px]">{w.timeframe}</span>
                </td>
                <td className="text-right font-bold text-[var(--t-text)]">
                  {w.lastClose > 0 ? w.lastClose.toFixed(2) : '—'}
                </td>
                <td className="text-right font-bold">
                  <SignedValue
                    value={w.changePct}
                    decimals={2}
                    suffix="%"
                  />
                </td>
                <td className="text-right text-[var(--t-cyan)]">
                  {w.realizedVolPct.toFixed(1)}%
                </td>
                <td className="text-right">
                  <div className="inline-flex justify-end">
                    <Sparkline
                      data={w.spark}
                      width={52}
                      height={16}
                      color={w.changePct >= 0 ? '#00D26A' : '#FF4D4D'}
                      fill={false}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </Panel>
);
