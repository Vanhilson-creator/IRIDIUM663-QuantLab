import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Plug, PlugZap, Radio, ShieldCheck } from 'lucide-react';
import { Panel } from '../../components/terminal';
import { CandlestickChart, ChartPriceLine, ChartSignalMarker } from '../../components/CandlestickChart';
import {
  ClosedBarSignalGate,
  fetchLiveFeedStatus,
  LiveFeedEvent,
  LiveFeedSnapshot,
  LiveProviderId,
  startLiveFeed,
  stopLiveFeed,
} from '../../core/liveFeedEngine';
import { buildStrategyHelpers, compileStrategyCode, StrategySignalIntent } from '../../core/strategies';
import { isInMacroBlackout, MacroBlackoutRule } from '../../core/macroCalendar';
import { formatUtcShort } from '../../core/math';
import { Bar, RollEvent, Strategy, StrategyVersion, Timeframe } from '../../types/quant';

export interface PaperLiveFeedModeProps {
  strategies: Strategy[];
  strategyId: string;
  onStrategyChange: (id: string) => void;
  selectedStrategy: Strategy | undefined;
  selectedVersion: StrategyVersion | undefined;
  initialCapital: number;
  killSwitchActive: boolean;
  macroRules: MacroBlackoutRule[];
  onHeartbeatUtc: (iso: string) => void;
  pushToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface SignalEntry {
  id: string;
  timestampUtc: string;
  barTimeSec: number;
  action: string;
  reason: string;
  source: 'stream' | 'backfill';
  contractCode?: string;
}

const DEFAULT_DISCONNECTED: LiveFeedSnapshot = {
  provider: 'databento-live',
  symbol: 'MES.v.0',
  timeframe: '1m',
  status: 'disconnected',
  connectedSinceUtc: null,
  lastUpdateUtc: null,
  staleAfterMs: 30_000,
  isStale: false,
  staleAgeMs: null,
  reconnectAttempt: 0,
  lastError: null,
  openBar: null,
  closedBarsCount: 0,
  backfillCount: 0,
  paperDeskOnly: true,
  orderPlacementEnabled: false,
};

const TF_OPTIONS: Array<Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>> = ['1m', '5m', '15m', '1h'];

export const PaperLiveFeedMode: React.FC<PaperLiveFeedModeProps> = ({
  strategies,
  strategyId,
  onStrategyChange,
  selectedStrategy,
  selectedVersion,
  initialCapital,
  killSwitchActive,
  macroRules,
  onHeartbeatUtc,
  pushToast,
}) => {
  const [provider, setProvider] = useState<LiveProviderId>('databento-live');
  const [symbol, setSymbol] = useState('MES.v.0');
  const [timeframe, setTimeframe] = useState<Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>>('1m');
  const [staleAfterSec, setStaleAfterSec] = useState(30);

  const [snapshot, setSnapshot] = useState<LiveFeedSnapshot>(DEFAULT_DISCONNECTED);
  const [closedBars, setClosedBars] = useState<Bar[]>([]);
  const [rollEvents, setRollEvents] = useState<RollEvent[]>([]);
  const [signalLog, setSignalLog] = useState<SignalEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const signalGateRef = useRef(new ClosedBarSignalGate());
  const closedBarsRef = useRef<Bar[]>([]);
  const snapshotRef = useRef<LiveFeedSnapshot>(DEFAULT_DISCONNECTED);
  const strategyRef = useRef<{ strategy?: Strategy; version?: StrategyVersion }>({
    strategy: selectedStrategy,
    version: selectedVersion,
  });
  const guardRef = useRef({ killSwitchActive, macroRules, initialCapital });

  strategyRef.current = { strategy: selectedStrategy, version: selectedVersion };
  guardRef.current = { killSwitchActive, macroRules, initialCapital };
  closedBarsRef.current = closedBars;
  snapshotRef.current = snapshot;

  // Periodic UI clock for live last-update age display.
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Adjust default symbol/timeframe when switching adapter.
  const handleProviderChange = (next: LiveProviderId) => {
    setProvider(next);
    if (next === 'databento-live') {
      setSymbol('MES.v.0');
      setTimeframe('1m');
    } else {
      setSymbol('XAUUSD');
      setTimeframe((prev) => (prev === '1m' ? '5m' : prev));
    }
  };

  const evaluateClosedBarSignal = (bar: Bar, source: 'stream' | 'backfill') => {
    const curSnap = snapshotRef.current;
    const gate = signalGateRef.current.evaluate({
      bar,
      isClosed: true,
      isStale: curSnap.isStale,
    });
    if (!gate.shouldSignal) return;

    const { strategy, version } = strategyRef.current;
    const { killSwitchActive: ks, macroRules: rules, initialCapital: cap } = guardRef.current;

    if (ks) {
      setSignalLog((prev) => [
        {
          id: `${bar.timeSec}-ks`,
          timestampUtc: bar.timestampUtc,
          barTimeSec: bar.timeSec,
          action: 'BLOCKED (KILL SWITCH)',
          reason: 'Paper Desk kill switch active — signal suppressed.',
          source,
          contractCode: bar.contractCode,
        },
        ...prev.slice(0, 49),
      ]);
      return;
    }

    const macro = isInMacroBlackout(bar.timestampUtc, rules);
    if (macro.blocked) {
      setSignalLog((prev) => [
        {
          id: `${bar.timeSec}-macro`,
          timestampUtc: bar.timestampUtc,
          barTimeSec: bar.timeSec,
          action: 'BLOCKED (MACRO)',
          reason: `${macro.eventLabel} (${macro.action})`,
          source,
          contractCode: bar.contractCode,
        },
        ...prev.slice(0, 49),
      ]);
      return;
    }

    if (!strategy || !version) return;
    const { fn, errors } = compileStrategyCode(version.code);
    if (!fn || errors.length > 0) {
      setSignalLog((prev) => [
        {
          id: `${bar.timeSec}-err`,
          timestampUtc: bar.timestampUtc,
          barTimeSec: bar.timeSec,
          action: 'COMPILE_ERROR',
          reason: errors.join(' | '),
          source,
          contractCode: bar.contractCode,
        },
        ...prev.slice(0, 49),
      ]);
      return;
    }

    const history = [...closedBarsRef.current.filter((b) => b.timeSec < bar.timeSec), bar];
    const idx = history.length - 1;
    try {
      const intent = fn({
        bar,
        barIndex: idx,
        bars: Object.freeze(history),
        positionQty: 0,
        avgEntryPrice: 0,
        equity: cap,
        dayTradeCount: 0,
        pointValue: 1,
        symbol: curSnap.symbol || bar.contractCode || '',
        params: Object.freeze({ ...version.defaultParams }),
        state: {},
        helpers: buildStrategyHelpers(history, idx),
      }) as StrategySignalIntent | null | void;

      setSignalLog((prev) => [
        {
          id: `${bar.timeSec}-${Date.now()}`,
          timestampUtc: bar.timestampUtc,
          barTimeSec: bar.timeSec,
          action: intent?.action ? `PAPER ${intent.action.toUpperCase()}` : 'NO SIGNAL',
          reason: intent?.reason || 'Evaluated on closed bar (no order sent).',
          source,
          contractCode: bar.contractCode,
        },
        ...prev.slice(0, 49),
      ]);
    } catch (err) {
      setSignalLog((prev) => [
        {
          id: `${bar.timeSec}-runerr`,
          timestampUtc: bar.timestampUtc,
          barTimeSec: bar.timeSec,
          action: 'SIGNAL_ERROR',
          reason: err instanceof Error ? err.message : String(err),
          source,
          contractCode: bar.contractCode,
        },
        ...prev.slice(0, 49),
      ]);
    }
  };

  // Subscribe to server-sent live feed events (auto-reconnecting EventSource).
  useEffect(() => {
    let active = true;
    fetchLiveFeedStatus()
      .then((st) => {
        if (active) setSnapshot(st);
      })
      .catch(() => undefined);

    const es = new EventSource('/api/live/stream');

    const onSnapshot = (e: MessageEvent) => {
      try {
        const ev = JSON.parse(e.data) as Extract<LiveFeedEvent, { type: 'snapshot' }>;
        setSnapshot(ev.snapshot);
        if (ev.snapshot.lastUpdateUtc) onHeartbeatUtc(ev.snapshot.lastUpdateUtc);
        if (Array.isArray(ev.closedBars)) {
          setClosedBars((prev) => {
            const byTs = new Map<number, Bar>();
            for (const b of prev) byTs.set(b.timeSec, b);
            for (const b of ev.closedBars!) byTs.set(b.timeSec, b);
            return Array.from(byTs.values()).sort((a, b) => a.timeSec - b.timeSec).slice(-500);
          });
        }
      } catch {
        // ignore malformed event
      }
    };

    const onBarClosed = (e: MessageEvent) => {
      try {
        const ev = JSON.parse(e.data) as Extract<LiveFeedEvent, { type: 'bar:closed' }>;
        setClosedBars((prev) => {
          if (prev.some((b) => b.timeSec === ev.bar.timeSec)) return prev;
          return [...prev, ev.bar].sort((a, b) => a.timeSec - b.timeSec).slice(-500);
        });
        onHeartbeatUtc(ev.bar.timestampUtc);
        evaluateClosedBarSignal(ev.bar, ev.source);
      } catch {
        // ignore
      }
    };

    const onBarOpen = (e: MessageEvent) => {
      try {
        const ev = JSON.parse(e.data) as Extract<LiveFeedEvent, { type: 'bar:open' }>;
        setSnapshot((prev) => ({ ...prev, openBar: ev.bar }));
      } catch {
        // ignore
      }
    };

    const onRoll = (e: MessageEvent) => {
      try {
        const ev = JSON.parse(e.data) as Extract<LiveFeedEvent, { type: 'roll' }>;
        setRollEvents((prev) => [ev.rollEvent, ...prev.slice(0, 19)]);
      } catch {
        // ignore
      }
    };

    const onStale = (e: MessageEvent) => {
      try {
        const ev = JSON.parse(e.data) as Extract<LiveFeedEvent, { type: 'stale' }>;
        setSnapshot((prev) => ({
          ...prev,
          isStale: ev.isStale,
          staleAgeMs: ev.staleAgeMs,
          status: ev.isStale ? 'stale' : prev.status === 'stale' ? 'connected' : prev.status,
        }));
      } catch {
        // ignore
      }
    };

    const onError = (e: MessageEvent) => {
      try {
        const ev = JSON.parse(e.data) as Extract<LiveFeedEvent, { type: 'error' }>;
        setLocalError(ev.message);
      } catch {
        // EventSource native connection drop — auto-reconnect handled by browser
      }
    };

    es.addEventListener('snapshot', onSnapshot as EventListener);
    es.addEventListener('bar:closed', onBarClosed as EventListener);
    es.addEventListener('bar:open', onBarOpen as EventListener);
    es.addEventListener('roll', onRoll as EventListener);
    es.addEventListener('stale', onStale as EventListener);
    es.addEventListener('error', onError as EventListener);

    return () => {
      active = false;
      es.close();
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('iridium663_live_feed_status', {
        detail: {
          status: snapshot.status,
          isStale: snapshot.isStale,
          provider: snapshot.provider,
          symbol: snapshot.symbol,
          lastUpdateUtc: snapshot.lastUpdateUtc,
        },
      })
    );
  }, [snapshot.status, snapshot.isStale, snapshot.provider, snapshot.symbol, snapshot.lastUpdateUtc]);

  const handleStart = async () => {
    setBusy(true);
    setLocalError(null);
    signalGateRef.current.reset();
    setClosedBars([]);
    setRollEvents([]);
    setSignalLog([]);
    try {
      const snap = await startLiveFeed({
        provider,
        symbol: symbol.trim(),
        timeframe,
        staleAfterMs: staleAfterSec * 1000,
      });
      setSnapshot(snap);
      pushToast(`Started ${provider} read-only feed for ${symbol.trim()} (${timeframe}).`, 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
      pushToast(`Live feed error: ${msg}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      const snap = await stopLiveFeed();
      setSnapshot(snap);
      pushToast('Live feed disconnected.', 'info');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const lastUpdateAgeSec = useMemo(() => {
    if (!snapshot.lastUpdateUtc) return null;
    const ms = Date.parse(snapshot.lastUpdateUtc);
    if (!Number.isFinite(ms)) return null;
    return Math.max(0, Math.round((nowTick - ms) / 1000));
  }, [snapshot.lastUpdateUtc, nowTick]);

  const statusColor =
    snapshot.isStale || snapshot.status === 'stale' || snapshot.status === 'error'
      ? 'var(--t-loss)'
      : snapshot.status === 'connected'
      ? 'var(--t-gain)'
      : snapshot.status === 'connecting' || snapshot.status === 'reconnecting'
      ? 'var(--t-warn)'
      : 'var(--t-muted)';

  const isRunning = snapshot.status !== 'disconnected';

  const chartSignals = useMemo<ChartSignalMarker[]>(() => {
    const out: ChartSignalMarker[] = [];
    for (const s of signalLog) {
      const upper = s.action.toUpperCase();
      if (!upper.startsWith('PAPER ')) continue;
      const bar = closedBars.find((b) => b.timeSec === s.barTimeSec);
      const price = bar?.close ?? 0;
      if (upper.includes('BUY') || upper.includes('LONG')) {
        out.push({ timeSec: s.barTimeSec, type: 'long_entry', price, label: upper.replace('PAPER ', '') });
      } else if (upper.includes('SELL') || upper.includes('SHORT')) {
        out.push({ timeSec: s.barTimeSec, type: 'short_entry', price, label: upper.replace('PAPER ', '') });
      } else if (upper.includes('EXIT') || upper.includes('FLAT') || upper.includes('CLOSE')) {
        out.push({ timeSec: s.barTimeSec, type: 'exit', price, label: upper.replace('PAPER ', '') });
      }
    }
    return out;
  }, [signalLog, closedBars]);

  const chartPriceLines = useMemo<ChartPriceLine[]>(() => {
    const lines: ChartPriceLine[] = [];
    if (snapshot.openBar) {
      lines.push({
        price: snapshot.openBar.close,
        color: '#F59E0B',
        label: 'LIVE',
        dashed: true,
      });
    }
    return lines;
  }, [snapshot.openBar]);

  return (
    <div className="space-y-2.5">
      {/* Paper-Only Hard Safety Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--t-accent)] bg-[var(--t-panel-alt)] px-3 py-2 font-num text-[10.5px]">
        <div className="flex items-center gap-2 text-[var(--t-accent)] font-bold">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          PAPER DESK ONLY · READ-ONLY MARKET DATA · NO ORDER PLACEMENT
        </div>
        <span className="text-[var(--t-muted)]">
          Signals evaluate strictly on <strong>closed bars</strong>. Forming bars are quarantined from strategy logic.
        </span>
      </div>

      {/* Prominent STALE Warning Banner */}
      {snapshot.isStale && (
        <div className="flex items-center gap-2 border border-[var(--t-loss)] bg-[#2b0f12] px-3 py-2 font-num text-[11px] font-bold text-[var(--t-loss)]">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            STALE FEED WARNING — No market update received for{' '}
            {lastUpdateAgeSec !== null ? `${lastUpdateAgeSec}s` : 'longer than threshold'} (limit{' '}
            {Math.round(snapshot.staleAfterMs / 1000)}s). Paper Desk signals are halted fail-closed.
          </span>
        </div>
      )}

      {/* Adapter Controls */}
      <Panel code="LIVE" title="Unified Live Feed Adapter (Databento Futures · MT5 CFDs)" collapsible={false}>
        <div className="grid grid-cols-1 md:grid-cols-6 gap-2 items-end font-num text-[11px]">
          <div className="md:col-span-2">
            <label className="block text-[9.5px] uppercase text-[var(--t-muted)] mb-1">Feed Adapter</label>
            <select
              value={provider}
              disabled={isRunning}
              onChange={(e) => handleProviderChange(e.target.value as LiveProviderId)}
              className="term-input w-full font-bold"
            >
              <option value="databento-live">Databento Live · Futures (GLBX.MDP3)</option>
              <option value="mt5-live">MT5 Live · CFDs (Local Terminal)</option>
            </select>
          </div>

          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-muted)] mb-1">Symbol</label>
            <input
              value={symbol}
              disabled={isRunning}
              onChange={(e) => setSymbol(e.target.value)}
              placeholder={provider === 'databento-live' ? 'MES.v.0' : 'XAUUSD'}
              className="term-input w-full font-bold"
            />
          </div>

          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-muted)] mb-1">Timeframe</label>
            <select
              value={timeframe}
              disabled={isRunning}
              onChange={(e) => setTimeframe(e.target.value as Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>)}
              className="term-input w-full"
            >
              {TF_OPTIONS.map((tf) => (
                <option key={tf} value={tf} disabled={provider === 'mt5-live' && tf === '1m'}>
                  {tf}
                  {provider === 'mt5-live' && tf === '1m' ? ' (N/A on MT5)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[9.5px] uppercase text-[var(--t-muted)] mb-1">Stale Limit (s)</label>
            <input
              type="number"
              min={5}
              max={300}
              disabled={isRunning}
              value={staleAfterSec}
              onChange={(e) => setStaleAfterSec(Math.max(5, Math.min(300, Number(e.target.value) || 30)))}
              className="term-input w-full"
            />
          </div>

          <div>
            {isRunning ? (
              <button
                type="button"
                onClick={handleStop}
                disabled={busy}
                className="term-btn-danger w-full py-1.5 flex items-center justify-center gap-1.5 font-bold"
              >
                <PlugZap className="w-3.5 h-3.5" /> DISCONNECT
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStart}
                disabled={busy}
                className="term-btn-primary w-full py-1.5 flex items-center justify-center gap-1.5 font-bold"
              >
                <Plug className="w-3.5 h-3.5" /> CONNECT FEED
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--t-border)] mt-2.5 pt-2 font-num text-[10.5px]">
          <div className="flex items-center gap-2">
            <span className="text-[var(--t-muted)] uppercase">Paper Strategy (Closed Bars):</span>
            <select
              value={strategyId}
              onChange={(e) => onStrategyChange(e.target.value)}
              className="term-input"
            >
              {strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <span className="text-[var(--t-dim)]">
            {provider === 'databento-live'
              ? 'Uses server .env DATABENTO_API_KEY + Python databento package. Never enter keys in browser.'
              : 'Reads already-open local MetaTrader 5 terminal via Python bridge (no credentials stored).'}
          </span>
        </div>
      </Panel>

      {/* Live Status Strip */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-px bg-[var(--t-border)] border border-[var(--t-border)] font-num">
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9px] uppercase text-[var(--t-muted)]">Connection</div>
          <div className="text-[12.5px] font-bold flex items-center gap-1.5 mt-0.5 uppercase" style={{ color: statusColor }}>
            <Radio className="w-3 h-3" />
            {snapshot.status}
          </div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9px] uppercase text-[var(--t-muted)]">Last Update (UTC)</div>
          <div className="text-[12px] font-bold text-[var(--t-text)] mt-0.5">
            {snapshot.lastUpdateUtc ? formatUtcShort(snapshot.lastUpdateUtc) : '—'}
          </div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9px] uppercase text-[var(--t-muted)]">Feed Age</div>
          <div className="text-[12.5px] font-bold mt-0.5" style={{ color: snapshot.isStale ? 'var(--t-loss)' : 'var(--t-text)' }}>
            {lastUpdateAgeSec !== null ? `${lastUpdateAgeSec}s` : '—'}
          </div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9px] uppercase text-[var(--t-muted)]">Closed Bars</div>
          <div className="text-[12.5px] font-bold text-[var(--t-text)] mt-0.5">{closedBars.length}</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9px] uppercase text-[var(--t-muted)]">Backfilled Bars</div>
          <div className="text-[12.5px] font-bold text-[var(--t-text)] mt-0.5">{snapshot.backfillCount}</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9px] uppercase text-[var(--t-muted)]">Reconnects</div>
          <div className="text-[12.5px] font-bold text-[var(--t-text)] mt-0.5">{snapshot.reconnectAttempt}</div>
        </div>
      </div>

      {(localError || snapshot.lastError) && (
        <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-3 py-2 font-num text-[10.5px] text-[var(--t-loss)]">
          {localError || snapshot.lastError}
        </div>
      )}

      {/* Forming Bar (Quarantined) */}
      {snapshot.openBar && (
        <div className="border border-[var(--t-warn)] bg-[var(--t-panel-alt)] px-3 py-2 font-num text-[10.5px] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[var(--t-warn)] font-bold">
            FORMING BAR (NO SIGNALS) · {snapshot.openBar.timestampUtc}
            {snapshot.openBar.contractCode ? ` · ${snapshot.openBar.contractCode}` : ''}
          </span>
          <span className="text-[var(--t-text)]">
            O: {snapshot.openBar.open} · H: {snapshot.openBar.high} · L: {snapshot.openBar.low} · C: {snapshot.openBar.close} · V: {snapshot.openBar.volume}
          </span>
        </div>
      )}

      {rollEvents.length > 0 && (
        <div className="border border-[var(--t-accent)] bg-[var(--t-panel-alt)] px-3 py-1.5 font-num text-[10px] text-[var(--t-accent)]">
          Live contract roll detected: {rollEvents[0].fromContract} → {rollEvents[0].toContract} ({rollEvents[0].dateUtc})
        </div>
      )}

      {/* Interactive Live TradingView-style Chart */}
      <CandlestickChart
        bars={closedBars}
        liveBar={snapshot.openBar}
        isLive={snapshot.status === 'connected' && !snapshot.isStale}
        symbol={snapshot.symbol || symbol}
        timeframe={timeframe}
        timezone="UTC"
        sourceLabel={provider === 'databento-live' ? 'Databento Live · GLBX.MDP3' : 'MT5 Live · Local Terminal'}
        signals={chartSignals}
        priceLines={chartPriceLines}
        height={440}
        defaultEma
        defaultVwap
        storageKey={`live_${provider}_${snapshot.symbol || symbol}_${timeframe}`}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
        <Panel code="BARS" title="Closed Live Bars (UTC · Roll-Safe)" bodyClassName="p-0">
          <div className="max-h-64 overflow-auto">
            <table className="term-table font-num text-[10.5px]">
              <thead>
                <tr>
                  <th>Time (UTC)</th>
                  <th>Contract</th>
                  <th className="text-right">O</th>
                  <th className="text-right">H</th>
                  <th className="text-right">L</th>
                  <th className="text-right">C</th>
                  <th className="text-right">Vol</th>
                </tr>
              </thead>
              <tbody>
                {[...closedBars].reverse().slice(0, 40).map((b) => (
                  <tr key={b.timeSec}>
                    <td className="text-[var(--t-muted)]">{b.timestampUtc.slice(11, 19)}</td>
                    <td className="text-[var(--t-accent)]">{b.contractCode || snapshot.symbol}</td>
                    <td className="text-right">{b.open}</td>
                    <td className="text-right">{b.high}</td>
                    <td className="text-right">{b.low}</td>
                    <td className="text-right font-bold">{b.close}</td>
                    <td className="text-right text-[var(--t-muted)]">{b.volume}</td>
                  </tr>
                ))}
                {closedBars.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-[var(--t-muted)]">
                      No closed bars received yet. Connect Databento Live or MT5 Live above.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel code="SIG" title="Paper Desk Signal Log (Closed Bars Only · Zero Orders)" bodyClassName="p-0">
          <div className="max-h-64 overflow-auto">
            <table className="term-table font-num text-[10.5px]">
              <thead>
                <tr>
                  <th>Bar (UTC)</th>
                  <th>Action</th>
                  <th>Source</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {signalLog.map((s) => (
                  <tr key={s.id}>
                    <td className="text-[var(--t-muted)]">{s.timestampUtc.slice(11, 19)}</td>
                    <td className="font-bold text-[var(--t-text)]">{s.action}</td>
                    <td className="text-[var(--t-muted)]">{s.source}</td>
                    <td className="text-[var(--t-muted)]">{s.reason}</td>
                  </tr>
                ))}
                {signalLog.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[var(--t-muted)]">
                      Signals appear here strictly when a new closed bar arrives and feed is healthy.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
};
