import React from 'react';
import { CandlestickChart, ChartSignalMarker } from '../../components/CandlestickChart';
import { Panel, SignedValue } from '../../components/terminal';
import { formatCurrency } from '../../core/math';
import { JOURNAL_TAGS, tradeJournalKey, TradeJournalMap } from '../../core/pnlCalendar';
import { Bar as OhlcBar, Trade } from '../../types/quant';
import { fmtPx } from './analyticsShared';

export const TradeReplayPanel: React.FC<{
  trade: Trade;
  windowData: { bars: OhlcBar[]; markers: ChartSignalMarker[] };
  timeframe: string;
  orbMinutes: number;
  onClose: () => void;
}> = ({ trade, windowData, timeframe, orbMinutes, onClose }) => (
  <Panel
    code="REPLAY"
    title={`Trade ${trade.id} · ${trade.side.toUpperCase()} ${trade.quantity} ${trade.symbol} · ${formatCurrency(trade.netPnl, true)}`}
    className="border-[var(--t-accent)]"
    bodyClassName="p-0"
    headerRight={
      <button
        type="button"
        onClick={onClose}
        className="text-[10px] font-num font-bold text-[var(--t-accent)] hover:underline cursor-pointer"
      >
        CLOSE [ESC]
      </button>
    }
  >
    <div className="grid grid-cols-2 sm:grid-cols-6 gap-px bg-[var(--t-border)] border-b border-[var(--t-border)] text-[10px] font-num">
      <div className="bg-[var(--t-panel-alt)] px-2 py-1"><span className="text-[var(--t-cyan)] block">ENTRY</span><strong>{fmtPx(trade.entryPrice)}</strong></div>
      <div className="bg-[var(--t-panel-alt)] px-2 py-1"><span className="text-[var(--t-cyan)] block">EXIT</span><strong>{fmtPx(trade.exitPrice)}</strong></div>
      <div className="bg-[var(--t-panel-alt)] px-2 py-1"><span className="text-[var(--t-cyan)] block">MAE / MFE</span><strong>-${trade.maeCurrency.toFixed(0)} / +${trade.mfeCurrency.toFixed(0)}</strong></div>
      <div className="bg-[var(--t-panel-alt)] px-2 py-1"><span className="text-[var(--t-cyan)] block">HOLD</span><strong>{trade.holdingBars} bars</strong></div>
      <div className="bg-[var(--t-panel-alt)] px-2 py-1"><span className="text-[var(--t-cyan)] block">FEES</span><strong>{formatCurrency(trade.totalFees)}</strong></div>
      <div className="bg-[var(--t-panel-alt)] px-2 py-1"><span className="text-[var(--t-cyan)] block">REASON</span><strong className="truncate block">{trade.exitReason}</strong></div>
    </div>
    <div className="p-1.5">
      <CandlestickChart
        bars={windowData.bars}
        symbol={trade.symbol}
        timeframe={timeframe}
        timezone="UTC"
        sourceLabel={`REPLAY WINDOW (${windowData.bars.length} BARS)`}
        signals={windowData.markers}
        priceLines={[
          { price: trade.entryPrice, color: '#5CC8FF', label: 'ENTRY', dashed: true },
          { price: trade.exitPrice, color: trade.netPnl >= 0 ? '#00D26A' : '#FF4D4D', label: 'EXIT', dashed: false },
        ]}
        height={285}
        defaultEma
        defaultVwap
        defaultOrb
        orbMinutes={orbMinutes}
      />
    </div>
  </Panel>
);

export const TradeJournalBar: React.FC<{
  runId: string;
  trades: Trade[];
  tagFilter: string;
  onChangeTagFilter: (tag: string) => void;
  onResetPage: () => void;
  journal: TradeJournalMap;
  journalTradeId: string | null;
  onSetJournalTradeId: (id: string | null) => void;
  onToggleTradeTag: (runId: string, tradeId: string, tag: string) => void;
  onUpdateTradeNote: (runId: string, tradeId: string, note: string) => void;
  tagExpectancy: Array<{ tag: string; count: number; winRatePct: number; expectancy: number }>;
}> = ({
  runId,
  trades,
  tagFilter,
  onChangeTagFilter,
  onResetPage,
  journal,
  journalTradeId,
  onSetJournalTradeId,
  onToggleTradeTag,
  onUpdateTradeNote,
  tagExpectancy,
}) => {
  const jt = journalTradeId ? trades.find((x) => x.id === journalTradeId) : undefined;
  const entry = jt ? journal[tradeJournalKey(runId, jt.id)] || { tags: [], note: '', updatedUtc: '' } : null;

  return (
    <div className="px-3 py-2 border-b border-[var(--t-rule)] bg-[var(--t-panel-alt)] space-y-2">
      <div className="flex flex-wrap items-center gap-1 font-num text-[10px]">
        <span className="text-[var(--t-cyan)] font-bold mr-1">JOURNAL FILTER:</span>
        {['ALL', '__TAGGED__', ...JOURNAL_TAGS].map((tg) => (
          <button
            key={tg}
            type="button"
            onClick={() => {
              onChangeTagFilter(tg);
              onResetPage();
            }}
            className={`px-2 py-0.5 border cursor-pointer ${
              tagFilter === tg
                ? 'bg-[var(--t-accent)] text-[var(--t-bg)] border-[var(--t-accent)] font-bold'
                : 'bg-[var(--t-panel)] text-[var(--t-muted)] border-[var(--t-border)] hover:text-[var(--t-text)]'
            }`}
          >
            {tg === '__TAGGED__' ? 'TAGGED / NOTES' : tg}
          </button>
        ))}
      </div>

      {tagExpectancy.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 font-num text-[10px]">
          <span className="text-[var(--t-accent)] font-bold">TAG EXP:</span>
          {tagExpectancy.map((te) => (
            <span key={te.tag} className="px-2 py-0.5 bg-[var(--t-panel)] border border-[var(--t-border)] text-[var(--t-text)]">
              {te.tag}: <strong className="text-[var(--t-cyan)]">{te.count}tr</strong> · {te.winRatePct.toFixed(0)}% W ·{' '}
              <SignedValue value={te.expectancy} format={(abs) => `${formatCurrency(abs)}/tr`} className="font-bold" />
            </span>
          ))}
        </div>
      )}

      {jt && entry && (
        <div className="mt-1 p-2.5 bg-[var(--t-bg)] border border-[var(--t-accent)] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 font-num text-[10.5px]">
            <span className="text-[var(--t-accent)] font-bold">
              [JOURNAL] {jt.id} · {jt.side.toUpperCase()} {jt.quantity} ·{' '}
              <SignedValue value={jt.netPnl} format={(abs) => formatCurrency(abs)} />
            </span>
            <button
              type="button"
              onClick={() => onSetJournalTradeId(null)}
              className="text-[10px] font-bold text-[var(--t-muted)] hover:text-[var(--t-accent)] cursor-pointer"
            >
              DONE [×]
            </button>
          </div>
          <div className="flex flex-wrap gap-1 font-num text-[10px]">
            {JOURNAL_TAGS.map((tag) => {
              const active = entry.tags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onToggleTradeTag(runId, jt.id, tag)}
                  className={`px-2 py-0.5 border cursor-pointer ${
                    active
                      ? 'bg-[var(--t-cyan)] text-[var(--t-bg)] border-[var(--t-cyan)] font-bold'
                      : 'bg-[var(--t-panel)] text-[var(--t-muted)] border-[var(--t-border)] hover:text-[var(--t-text)]'
                  }`}
                >
                  {active ? '✓ ' : '+ '}
                  {tag}
                </button>
              );
            })}
          </div>
          <textarea
            rows={2}
            value={entry.note}
            onChange={(e) => onUpdateTradeNote(runId, jt.id, e.target.value)}
            placeholder="Post-mortem note (execution quality, macro context, lesson learned)..."
            className="term-input w-full text-[11px] resize-y"
          />
        </div>
      )}
    </div>
  );
};
