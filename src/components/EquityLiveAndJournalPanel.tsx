import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Panel } from './terminal';
import {
  equityTradesToExpectedFills,
  getAlpacaFeedBadge,
  matchFillsToExpectedTrades,
  parseAlpacaFillActivities,
  type AlpacaFillActivity,
  type ExpectedEquityFill,
} from '../core/equityPortfolioAndJournal';
import type { EquityBacktestResult } from '../core/equityBacktestEngine';
import { formatCurrency } from '../core/math';
import type { AlpacaFeed } from '../types/quant';

interface LiveTickRow {
  kind: string;
  symbol?: string;
  timestampUtc: string;
  price?: number;
  close?: number;
  volume?: number;
  size?: number;
  feedBadge: string;
}

interface EquityLiveFeedPanelProps {
  defaultSymbol?: string;
}

export const EquityLiveFeedPanel: React.FC<EquityLiveFeedPanelProps> = ({ defaultSymbol = '' }) => {
  const [symbolsInput, setSymbolsInput] = useState(defaultSymbol);
  const [feed, setFeed] = useState<AlpacaFeed>('iex');
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'stale' | 'error'>('idle');
  const [activeBadge, setActiveBadge] = useState<string>(getAlpacaFeedBadge('iex'));
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastMsgUtc, setLastMsgUtc] = useState<string | null>(null);
  const [msgCount, setMsgCount] = useState(0);
  const [ticks, setTicks] = useState<LiveTickRow[]>([]);
  const [busy, setBusy] = useState(false);
  const sseRef = useRef<EventSource | null>(null);

  const emitGlobalStatus = (nextStatus: string, isStale: boolean, badge: string, ts: string | null) => {
    window.dispatchEvent(
      new CustomEvent('iridium663_live_feed_status', {
        detail: {
          status: nextStatus,
          isStale,
          provider: `Alpaca ${badge}`,
          symbol: symbolsInput.trim().toUpperCase(),
          lastUpdateUtc: ts,
        },
      })
    );
  };

  useEffect(() => {
    const es = new EventSource('/api/alpaca/live/stream');
    sseRef.current = es;

    es.addEventListener('status', (ev) => {
      try {
        const snap = JSON.parse((ev as MessageEvent).data);
        setStatus(snap.status);
        setActiveBadge(snap.feedBadge || getAlpacaFeedBadge(snap.feed || 'iex'));
        setLastError(snap.lastError || null);
        setLastMsgUtc(snap.lastMessageUtc || null);
        setMsgCount(Number(snap.messageCount || 0));
        emitGlobalStatus(
          snap.status === 'stale' ? 'stale' : snap.status,
          snap.status === 'stale',
          snap.feedBadge || 'IEX',
          snap.lastMessageUtc || null
        );
      } catch {
        // ignore parse errors
      }
    });

    es.addEventListener('tick', (ev) => {
      try {
        const row = JSON.parse((ev as MessageEvent).data) as LiveTickRow;
        setTicks((prev) => [row, ...prev].slice(0, 60));
      } catch {
        // ignore
      }
    });

    es.addEventListener('feed_error', (ev) => {
      try {
        const err = JSON.parse((ev as MessageEvent).data);
        setLastError(err.message || 'Alpaca stream error.');
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
      sseRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStart = async () => {
    const symbols = symbolsInput
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (symbols.length === 0) {
      setLastError('Enter at least one US equity/ETF symbol (e.g. SPY or AAPL).');
      return;
    }
    setBusy(true);
    setLastError(null);
    try {
      const resp = await fetch('/api/alpaca/live/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols, feed }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setLastError(data.error || `Failed to start live feed (HTTP ${resp.status}).`);
      }
    } catch (err) {
      setLastError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      await fetch('/api/alpaca/live/stop', { method: 'POST' });
    } finally {
      setBusy(false);
    }
  };

  const badgeColor =
    status === 'connected'
      ? 'var(--t-gain)'
      : status === 'stale' || status === 'connecting'
      ? 'var(--t-warn)'
      : status === 'error'
      ? 'var(--t-loss)'
      : 'var(--t-muted)';

  return (
    <Panel
      code="EQ-LIVE"
      title="Alpaca Live Market Data Feed (Paper Desk Observation Only)"
      headerRight={
        <div className="flex items-center gap-2 text-[9.5px] font-num font-bold">
          <span style={{ color: badgeColor }}>
            {status === 'stale' ? 'STALE' : status.toUpperCase()} · {activeBadge}
          </span>
          <span className="text-[var(--t-dim)]">READ-ONLY · NO ORDERS</span>
        </div>
      }
    >
      <div className="space-y-3 font-num text-[10.5px]">
        <div className="border border-[#818CF8]/40 bg-[var(--t-panel-alt)] px-3 py-2 text-[var(--t-muted)]">
          Feeds live bars and trades to the Paper Desk via a single server-side WebSocket relay (respecting Alpaca&apos;s 1-concurrent-connection limit per tier).{' '}
          <strong className="text-[var(--t-text)]">No order placement endpoints exist.</strong> Choose your feed explicitly — SIP entitlement errors never silently fall back to IEX.
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
          <label className="flex flex-col gap-1 md:col-span-5">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Symbols (comma-separated)</span>
            <input
              value={symbolsInput}
              onChange={(e) => setSymbolsInput(e.target.value.toUpperCase())}
              placeholder="e.g. SPY, QQQ, AAPL"
              className="term-input uppercase"
            />
          </label>
          <label className="flex flex-col gap-1 md:col-span-3">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Alpaca Feed</span>
            <select value={feed} onChange={(e) => setFeed(e.target.value as AlpacaFeed)} className="term-input">
              <option value="iex">IEX (Free real-time, ~2-3% vol)</option>
              <option value="delayed_sip">DELAYED SIP (15-min delayed all-exchange)</option>
              <option value="sip">SIP (Paid real-time all-exchange)</option>
            </select>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={handleStart}
            className="term-btn-primary md:col-span-2 font-bold py-1.5"
          >
            CONNECT
          </button>
          <button
            type="button"
            disabled={busy || status === 'idle'}
            onClick={handleStop}
            className="term-btn-secondary md:col-span-2 py-1.5"
          >
            DISCONNECT
          </button>
        </div>

        {lastError && (
          <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-3 py-2 text-[var(--t-loss)]">
            {lastError}
          </div>
        )}

        <div className="flex flex-wrap gap-4 text-[10px] text-[var(--t-dim)]">
          <span>Messages: <strong className="text-[var(--t-text)]">{msgCount}</strong></span>
          <span>Last update: <strong className="text-[var(--t-text)]">{lastMsgUtc ? lastMsgUtc.slice(11, 19) + 'Z' : '—'}</strong></span>
        </div>

        <div className="overflow-x-auto max-h-64 overflow-y-auto border border-[var(--t-rule)]">
          <table className="term-table tabular-nums">
            <thead>
              <tr>
                <th>Time UTC</th>
                <th>Feed</th>
                <th>Type</th>
                <th>Symbol</th>
                <th className="text-right">Price / Close</th>
                <th className="text-right">Size / Vol</th>
              </tr>
            </thead>
            <tbody>
              {ticks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-4 text-[var(--t-dim)]">
                    No live stream messages yet. Connect with server-side Alpaca keys configured in .env.
                  </td>
                </tr>
              ) : (
                ticks.map((t, idx) => (
                  <tr key={`${t.timestampUtc}-${idx}`}>
                    <td>{t.timestampUtc.slice(11, 19)}Z</td>
                    <td className="text-[#818CF8]">{t.feedBadge}</td>
                    <td className="uppercase">{t.kind}</td>
                    <td className="font-bold">{t.symbol}</td>
                    <td className="text-right">${(t.price ?? t.close ?? 0).toFixed(2)}</td>
                    <td className="text-right">{(t.size ?? t.volume ?? 0).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
};

interface EquityFillJournalPanelProps {
  lastBacktestResult: EquityBacktestResult | null;
}

export const EquityFillJournalPanel: React.FC<EquityFillJournalPanelProps> = ({ lastBacktestResult }) => {
  const [afterDate, setAfterDate] = useState('');
  const [untilDate, setUntilDate] = useState('');
  const [actualFills, setActualFills] = useState<AlpacaFillActivity[]>([]);
  const [jsonInput, setJsonInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const expectedFills: ExpectedEquityFill[] = useMemo(() => {
    if (!lastBacktestResult) return [];
    return equityTradesToExpectedFills(lastBacktestResult.symbol, lastBacktestResult.trades);
  }, [lastBacktestResult]);

  const comparison = useMemo(
    () => matchFillsToExpectedTrades(actualFills, expectedFills),
    [actualFills, expectedFills]
  );

  const handlePullAlpacaFills = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams();
      if (afterDate) qs.set('after', afterDate);
      if (untilDate) qs.set('until', untilDate);
      const resp = await fetch(`/api/alpaca/fills?${qs.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        setErrorMsg(data.error || `Failed to load fills (HTTP ${resp.status}).`);
        return;
      }
      setActualFills(Array.isArray(data.fills) ? data.fills : []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImportJson = () => {
    setErrorMsg(null);
    try {
      const parsed = JSON.parse(jsonInput);
      const fills = parseAlpacaFillActivities(parsed);
      setActualFills(fills);
      if (fills.length === 0) {
        setErrorMsg('No valid FILL activity rows found in JSON.');
      }
    } catch {
      setErrorMsg('Invalid JSON. Paste an Alpaca /v2/account/activities?activity_types=FILL array.');
    }
  };

  return (
    <Panel
      code="EQ-JRN"
      title="Read-Only Fill Journal (Actual Alpaca Fills vs Expected Backtest)"
      headerRight={<span className="text-[9.5px] font-num text-[var(--t-dim)]">READ-ONLY · NO ORDER PLACEMENT</span>}
    >
      <div className="space-y-3 font-num text-[10.5px]">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
          <label className="flex flex-col gap-1 md:col-span-3">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">After Date (opt)</span>
            <input type="date" value={afterDate} onChange={(e) => setAfterDate(e.target.value)} className="term-input" />
          </label>
          <label className="flex flex-col gap-1 md:col-span-3">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Until Date (opt)</span>
            <input type="date" value={untilDate} onChange={(e) => setUntilDate(e.target.value)} className="term-input" />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={handlePullAlpacaFills}
            className="term-btn-primary md:col-span-3 font-bold py-1.5"
          >
            {busy ? 'LOADING...' : 'PULL ALPACA FILLS (READ-ONLY)'}
          </button>
          <div className="md:col-span-3 text-[10px] text-[var(--t-dim)]">
            Expected trades loaded: <strong className="text-[var(--t-text)]">{expectedFills.length}</strong>
            {lastBacktestResult ? ` (${lastBacktestResult.symbol})` : ' (run a backtest in F4 BTST)'}
          </div>
        </div>

        <div className="flex gap-2">
          <textarea
            rows={2}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder='Optional offline import: paste Alpaca FILL activities JSON array here...'
            className="term-input flex-1 text-[10px]"
          />
          <button type="button" onClick={handleImportJson} className="term-btn-secondary px-3 self-stretch">
            PARSE JSON
          </button>
        </div>

        {errorMsg && (
          <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-3 py-2 text-[var(--t-loss)]">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Matched Fills</div>
            <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">{comparison.matchedCount}</div>
          </div>
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Partial / Qty Drift</div>
            <div className="text-[14px] font-bold tabular-nums text-[var(--t-warn)]">{comparison.partialDriftCount}</div>
          </div>
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Unmatched Actual / Exp</div>
            <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">
              {comparison.unmatchedActualCount} / {comparison.unmatchedExpectedCount}
            </div>
          </div>
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Avg Slippage (bps)</div>
            <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">
              {comparison.avgSlippageBps === null ? '—' : `${comparison.avgSlippageBps >= 0 ? '+' : ''}${comparison.avgSlippageBps.toFixed(2)}`}
            </div>
          </div>
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Adverse Slippage ($)</div>
            <div
              className="text-[14px] font-bold tabular-nums"
              style={{ color: comparison.totalAdverseSlippageDollars > 0 ? 'var(--t-loss)' : 'var(--t-gain)' }}
            >
              {formatCurrency(-comparison.totalAdverseSlippageDollars, true)}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-64 overflow-y-auto border border-[var(--t-rule)]">
          <table className="term-table tabular-nums">
            <thead>
              <tr>
                <th>Status</th>
                <th>Symbol</th>
                <th>Side</th>
                <th className="text-right">Act Qty</th>
                <th className="text-right">Exp Qty</th>
                <th className="text-right">Act Px</th>
                <th className="text-right">Exp Px</th>
                <th className="text-right">Slip ¢/sh</th>
                <th className="text-right">Slip bps</th>
                <th className="text-right">Slip $</th>
              </tr>
            </thead>
            <tbody>
              {comparison.rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="text-center py-4 text-[var(--t-dim)]">
                    Pull read-only Alpaca FILL activities or paste JSON above to compare against backtest trades.
                  </td>
                </tr>
              ) : (
                comparison.rows.map((r) => (
                  <tr key={r.matchId}>
                    <td
                      className="uppercase font-bold"
                      style={{
                        color:
                          r.status === 'matched'
                            ? 'var(--t-gain)'
                            : r.status === 'partial_drift'
                            ? 'var(--t-warn)'
                            : 'var(--t-muted)',
                      }}
                    >
                      {r.status.replace('_', ' ')}
                    </td>
                    <td className="font-bold text-[#818CF8]">{r.symbol}</td>
                    <td className="uppercase">{r.side}</td>
                    <td className="text-right">{r.actual ? r.actual.qty : '—'}</td>
                    <td className="text-right">{r.expected ? r.expected.qty : '—'}</td>
                    <td className="text-right">{r.actual ? `$${r.actual.price.toFixed(2)}` : '—'}</td>
                    <td className="text-right">{r.expected ? `$${r.expected.price.toFixed(2)}` : '—'}</td>
                    <td className="text-right">{r.slippageCentsPerShare !== null ? `${r.slippageCentsPerShare >= 0 ? '+' : ''}${r.slippageCentsPerShare.toFixed(2)}¢` : '—'}</td>
                    <td className="text-right">{r.slippageBps !== null ? `${r.slippageBps >= 0 ? '+' : ''}${r.slippageBps.toFixed(2)}` : '—'}</td>
                    <td
                      className="text-right font-bold"
                      style={{
                        color:
                          r.slippageDollars === null
                            ? 'var(--t-dim)'
                            : r.slippageDollars > 0
                            ? 'var(--t-loss)'
                            : 'var(--t-gain)',
                      }}
                    >
                      {r.slippageDollars !== null ? formatCurrency(-r.slippageDollars, true) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
};
