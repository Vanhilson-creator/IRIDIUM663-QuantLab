import React from 'react';
import { ChartSignalMarker } from '../../components/CandlestickChart';
import { Panel, ProvenanceFooter, SignedValue } from '../../components/terminal';
import { formatCurrency, formatUtcShort, shortHash } from '../../core/math';
import { tradeJournalKey, TradeJournalMap } from '../../core/pnlCalendar';
import { BacktestRunArtifacts, BacktestRunSummary, Bar as OhlcBar, Trade } from '../../types/quant';
import { fmtPx, LedgerSub } from './analyticsShared';
import { TradeJournalBar, TradeReplayPanel } from './TradeReplayAndJournal';

export { AnalyticsCompareTab } from './AnalyticsCompareTab';
export type { AnalyticsCompareTabProps } from './AnalyticsCompareTab';

export interface AnalyticsLedgerTabProps {
  run: BacktestRunSummary;
  artifacts: BacktestRunArtifacts;
  isCfd: boolean;
  totalSwap: number;
  ledgerSub: LedgerSub;
  onSelectLedgerSub: (sub: LedgerSub) => void;
  searchTerm: string;
  onChangeSearch: (term: string) => void;
  tagFilter: string;
  onChangeTagFilter: (tag: string) => void;
  journal: TradeJournalMap;
  journalTradeId: string | null;
  onSetJournalTradeId: (id: string | null) => void;
  onToggleTradeTag: (runId: string, tradeId: string, tag: string) => void;
  onUpdateTradeNote: (runId: string, tradeId: string, note: string) => void;
  tagExpectancy: Array<{ tag: string; count: number; winRatePct: number; expectancy: number }>;
  replayTrade: Trade | null;
  replayWindow: { bars: OhlcBar[]; markers: ChartSignalMarker[] } | null;
  onSetReplayTrade: (t: Trade | null) => void;
  mapOrbMin: number;
  filteredTrades: Trade[];
  pagedTrades: Trade[];
  tradePage: number;
  pageSize: number;
  onChangeTradePage: (page: number) => void;
}

export const AnalyticsLedgerTab: React.FC<AnalyticsLedgerTabProps> = ({
  run,
  artifacts,
  isCfd,
  totalSwap,
  ledgerSub,
  onSelectLedgerSub,
  searchTerm,
  onChangeSearch,
  tagFilter,
  onChangeTagFilter,
  journal,
  journalTradeId,
  onSetJournalTradeId,
  onToggleTradeTag,
  onUpdateTradeNote,
  tagExpectancy,
  replayTrade,
  replayWindow,
  onSetReplayTrade,
  mapOrbMin,
  filteredTrades,
  pagedTrades,
  tradePage,
  pageSize,
  onChangeTradePage,
}) => {
  const showSwap = isCfd || Math.abs(totalSwap) > 0.0001;

  return (
    <div className="space-y-3">
      {replayTrade && replayWindow && (
        <TradeReplayPanel
          trade={replayTrade}
          windowData={replayWindow}
          timeframe={run.timeframe}
          orbMinutes={mapOrbMin}
          onClose={() => onSetReplayTrade(null)}
        />
      )}

      <Panel
        code="LEDGER"
        title="Audit Ledger"
        bodyClassName="p-0"
        headerRight={
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['trades', `Trades (${artifacts.trades.length})`],
              ['fills', `Fills (${artifacts.fills.length})`],
              ['orders', `Orders (${artifacts.orderEvents.length})`],
            ] as Array<[LedgerSub, string]>).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => onSelectLedgerSub(id)}
                className={`px-2 py-0.5 text-[10px] font-num font-bold cursor-pointer border ${
                  ledgerSub === id
                    ? 'bg-[var(--t-accent)] text-[var(--t-bg)] border-[var(--t-accent)]'
                    : 'text-[var(--t-muted)] border-[var(--t-border)] hover:text-[var(--t-text)]'
                }`}
              >
                {lbl}
              </button>
            ))}
            {ledgerSub === 'trades' && (
              <input
                value={searchTerm}
                onChange={(e) => {
                  onChangeSearch(e.target.value);
                  onChangeTradePage(0);
                }}
                placeholder="Filter ID, side, reason..."
                className="term-input w-44 py-0.5 text-[10px]"
              />
            )}
          </div>
        }
      >
        {ledgerSub === 'trades' && (
          <TradeJournalBar
            runId={run.id}
            trades={artifacts.trades}
            tagFilter={tagFilter}
            onChangeTagFilter={onChangeTagFilter}
            onResetPage={() => onChangeTradePage(0)}
            journal={journal}
            journalTradeId={journalTradeId}
            onSetJournalTradeId={onSetJournalTradeId}
            onToggleTradeTag={onToggleTradeTag}
            onUpdateTradeNote={onUpdateTradeNote}
            tagExpectancy={tagExpectancy}
          />
        )}

        <div className="overflow-x-auto max-h-[540px]">
          {ledgerSub === 'trades' && (
            <table className="term-table font-num">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Side</th>
                  <th className="text-right">Qty</th>
                  <th>Entry UTC</th>
                  <th>Exit UTC</th>
                  <th className="text-right">Entry</th>
                  <th className="text-right">Exit</th>
                  <th className="text-right">Fees</th>
                  {showSwap && <th className="text-right">Swap</th>}
                  <th className="text-right">MAE / MFE</th>
                  <th className="text-right">Net P&amp;L</th>
                  <th>Reason</th>
                  <th>Journal</th>
                </tr>
              </thead>
              <tbody>
                {pagedTrades.map((t) => {
                  const jEntry = journal[tradeJournalKey(run.id, t.id)];
                  const tagCount = jEntry?.tags.length ?? 0;
                  const hasNote = Boolean(jEntry?.note?.trim());
                  return (
                    <tr
                      key={t.id}
                      onClick={() => onSetReplayTrade(t)}
                      className={`cursor-pointer ${replayTrade?.id === t.id ? 'bg-[var(--t-selected)]' : ''}`}
                      title="Click to replay this trade on candlestick chart"
                    >
                      <td className="text-[var(--t-accent)] font-bold">{t.id}</td>
                      <td style={{ color: t.side === 'long' ? 'var(--t-gain)' : 'var(--t-loss)' }}>
                        {t.side.toUpperCase()}
                      </td>
                      <td className="text-right">{t.quantity}</td>
                      <td className="text-[var(--t-muted)]">{formatUtcShort(t.entryTimeUtc)}</td>
                      <td className="text-[var(--t-muted)]">{formatUtcShort(t.exitTimeUtc)}</td>
                      <td className="text-right">{fmtPx(t.entryPrice)}</td>
                      <td className="text-right">{fmtPx(t.exitPrice)}</td>
                      <td className="text-right text-[var(--t-muted)]">{formatCurrency(t.totalFees)}</td>
                      {showSwap && (
                        <td className="text-right">
                          <SignedValue value={t.swap ?? 0} format={(abs) => formatCurrency(abs)} />
                        </td>
                      )}
                      <td className="text-right text-[var(--t-muted)]">
                        ${t.maeCurrency.toFixed(0)} / ${t.mfeCurrency.toFixed(0)}
                      </td>
                      <td className="text-right font-bold">
                        <SignedValue value={t.netPnl} format={(abs) => formatCurrency(abs)} />
                      </td>
                      <td className="text-[10.5px] text-[var(--t-muted)]">
                        {t.exitReason}
                        {t.ambiguousBar && <span className="text-[var(--t-warn)] ml-1">[amb]</span>}
                      </td>
                      <td
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetJournalTradeId(journalTradeId === t.id ? null : t.id);
                        }}
                        className="whitespace-nowrap"
                      >
                        <button
                          type="button"
                          className={`px-1.5 py-0.5 text-[9.5px] font-num border cursor-pointer ${
                            tagCount > 0 || hasNote
                              ? 'border-[var(--t-cyan)] text-[var(--t-cyan)] bg-[var(--t-panel-alt)]'
                              : 'border-[var(--t-border)] text-[var(--t-muted)] hover:text-[var(--t-accent)]'
                          }`}
                        >
                          {tagCount > 0 ? `${tagCount} TAG${tagCount > 1 ? 'S' : ''}` : '+ TAG'}
                          {hasNote ? ' · NOTE' : ''}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {ledgerSub === 'fills' && (
            <table className="term-table font-num">
              <thead>
                <tr>
                  <th>Fill ID</th>
                  <th>Order ID</th>
                  <th>Timestamp UTC</th>
                  <th>Side</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">Comm</th>
                  <th className="text-right">Exch Fee</th>
                  <th className="text-right">Slippage</th>
                  <th>Tag</th>
                </tr>
              </thead>
              <tbody>
                {artifacts.fills.slice(0, 150).map((f) => (
                  <tr key={f.id}>
                    <td className="text-[var(--t-accent)]">{f.id}</td>
                    <td className="text-[var(--t-dim)]">{f.orderId}</td>
                    <td className="text-[var(--t-muted)]">{formatUtcShort(f.timestampUtc)}</td>
                    <td style={{ color: f.side === 'buy' ? 'var(--t-gain)' : 'var(--t-loss)' }}>
                      {f.side.toUpperCase()}
                    </td>
                    <td className="text-right">{f.quantity}</td>
                    <td className="text-right">{fmtPx(f.price)}</td>
                    <td className="text-right">{formatCurrency(f.commission)}</td>
                    <td className="text-right">{formatCurrency(f.exchangeFee)}</td>
                    <td className="text-right text-[var(--t-muted)]">{formatCurrency(f.slippageCurrency)}</td>
                    <td className="text-[var(--t-muted)]">{f.tag}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {ledgerSub === 'orders' && (
            <table className="term-table font-num">
              <thead>
                <tr>
                  <th>Event ID</th>
                  <th>Order ID</th>
                  <th>Time UTC</th>
                  <th>State</th>
                  <th>Side</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Ref Price</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {artifacts.orderEvents.slice(0, 150).map((o) => (
                  <tr key={o.id}>
                    <td className="text-[var(--t-dim)]">{o.id}</td>
                    <td className="text-[var(--t-accent)]">{o.orderId}</td>
                    <td className="text-[var(--t-muted)]">{formatUtcShort(o.eventTimeUtc)}</td>
                    <td
                      style={{
                        color:
                          o.eventType === 'filled'
                            ? 'var(--t-gain)'
                            : o.eventType === 'rejected'
                            ? 'var(--t-loss)'
                            : 'var(--t-text)',
                      }}
                    >
                      {o.eventType}
                    </td>
                    <td>{o.side.toUpperCase()}</td>
                    <td className="text-right">{o.quantity}</td>
                    <td className="text-right">{fmtPx(o.price)}</td>
                    <td className="text-[var(--t-muted)]">{o.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {ledgerSub === 'trades' && filteredTrades.length > pageSize && (
          <div className="flex items-center justify-between px-3 py-2 border-t border-[var(--t-border)] text-[10.5px] font-num text-[var(--t-muted)]">
            <span>
              Showing {tradePage * pageSize + 1}–{Math.min((tradePage + 1) * pageSize, filteredTrades.length)} of{' '}
              {filteredTrades.length}
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={tradePage === 0}
                onClick={() => onChangeTradePage(tradePage - 1)}
                className="term-btn-secondary py-0.5 px-2"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={(tradePage + 1) * pageSize >= filteredTrades.length}
                onClick={() => onChangeTradePage(tradePage + 1)}
                className="term-btn-secondary py-0.5 px-2"
              >
                Next
              </button>
            </div>
          </div>
        )}

        <ProvenanceFooter
          datasetHash={shortHash(run.datasetFingerprint)}
          codeRevision={shortHash(run.strategyCodeHash)}
          seed={run.config.randomSeed}
          extra="Click any trade row to launch bar-by-bar replay"
        />
      </Panel>
    </div>
  );
};
