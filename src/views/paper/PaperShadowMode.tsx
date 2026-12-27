import React from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw } from 'lucide-react';
import { Panel, SignedValue } from '../../components/terminal';
import { formatUtcShort } from '../../core/math';
import { BacktestRunSummary, RiskGatewayLimits, Strategy } from '../../types/quant';
import { SHADOW_TICKERS, ShadowDriftStats, ShadowPollEvent } from './paperShared';
import { PaperShadowAuditLog } from './PaperShadowAuditLog';

interface PaperShadowModeProps {
  strategies: Strategy[];
  runs: BacktestRunSummary[];
  strategyId: string;
  shadowSymbol: string;
  shadowInterval: '5m' | '15m' | '1h';
  baselineRun: BacktestRunSummary | null;
  orderQty: number;
  limits: RiskGatewayLimits;
  shadowPolling: boolean;
  shadowAutoPoll: boolean;
  shadowError: string | null;
  shadowStats: ShadowDriftStats | null;
  shadowLog: ShadowPollEvent[];
  staleFeedInjected: boolean;
  onStrategyChange: (id: string) => void;
  onSymbolChange: (sym: string) => void;
  onIntervalChange: (val: '5m' | '15m' | '1h') => void;
  onBaselineChange: (id: string) => void;
  onOrderQtyChange: (qty: number) => void;
  onMaxOrderQtyChange: (qty: number) => void;
  onPoll: () => void;
  onToggleAutoPoll: () => void;
  onToggleStaleFault: () => void;
}

export const PaperShadowMode: React.FC<PaperShadowModeProps> = ({
  strategies,
  runs,
  strategyId,
  shadowSymbol,
  shadowInterval,
  baselineRun,
  orderQty,
  limits,
  shadowPolling,
  shadowAutoPoll,
  shadowError,
  shadowStats,
  shadowLog,
  staleFeedInjected,
  onStrategyChange,
  onSymbolChange,
  onIntervalChange,
  onBaselineChange,
  onOrderQtyChange,
  onMaxOrderQtyChange,
  onPoll,
  onToggleAutoPoll,
  onToggleStaleFault,
}) => {
  return (
    <div className="space-y-2.5">
      <Panel
        code="SHADOW"
        title="Automated Delayed-Feed Runner · Fail-Closed Gateway"
        headerRight={
          <span className="font-num text-[10px] text-[var(--t-accent)]">
            SOURCE: /api/market-data · NO LIVE CAPITAL ROUTING
          </span>
        }
        bodyClassName="space-y-2.5"
      >
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5">
          <div>
            <label className="block text-[10px] font-num text-[var(--t-accent)] mb-1 uppercase">
              Strategy
            </label>
            <select
              value={strategyId}
              onChange={(e) => onStrategyChange(e.target.value)}
              className="term-input w-full"
            >
              {strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-num text-[var(--t-accent)] mb-1 uppercase">
              Live Ticker
            </label>
            <select
              value={shadowSymbol}
              onChange={(e) => onSymbolChange(e.target.value)}
              className="term-input w-full"
            >
              {SHADOW_TICKERS.map((sym) => (
                <option key={sym} value={sym}>
                  {sym}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-num text-[var(--t-accent)] mb-1 uppercase">
              Bar Interval
            </label>
            <select
              value={shadowInterval}
              onChange={(e) => onIntervalChange(e.target.value as '5m' | '15m' | '1h')}
              className="term-input w-full"
            >
              <option value="5m">5m (5d window)</option>
              <option value="15m">15m (5d window)</option>
              <option value="1h">1h (1mo window)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-num text-[var(--t-accent)] mb-1 uppercase">
              Baseline Backtest
            </label>
            <select
              value={baselineRun?.id || ''}
              onChange={(e) => onBaselineChange(e.target.value)}
              className="term-input w-full"
            >
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} · {r.symbol} ({r.metrics.returnPct.toFixed(1)}%)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-num text-[var(--t-accent)] mb-1 uppercase">
              Order Qty / Limit
            </label>
            <div className="flex gap-1">
              <input
                type="number"
                min={1}
                max={10}
                value={orderQty}
                onChange={(e) => onOrderQtyChange(Math.max(1, Number(e.target.value)))}
                className="term-input w-1/2"
              />
              <input
                type="number"
                min={1}
                max={20}
                value={limits.maxOrderQty}
                onChange={(e) => onMaxOrderQtyChange(Math.max(1, Number(e.target.value)))}
                className="term-input w-1/2"
              />
            </div>
          </div>
          <div className="flex flex-col justify-end gap-1.5">
            <div className="flex gap-1">
              <button
                type="button"
                disabled={shadowPolling}
                onClick={onPoll}
                className="term-btn-primary flex-1 flex items-center justify-center gap-1 py-1.5 text-[11px] font-num font-bold disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" />
                {shadowPolling ? 'POLLING' : 'POLL <GO>'}
              </button>
              <button
                type="button"
                onClick={onToggleAutoPoll}
                className={`px-2 py-1.5 text-[10px] font-num font-bold border cursor-pointer ${
                  shadowAutoPoll
                    ? 'bg-[var(--t-gain)] text-[#000000] border-[var(--t-gain)]'
                    : 'bg-[var(--t-bg)] text-[var(--t-muted)] border-[var(--t-border)] hover:border-[var(--t-accent)]'
                }`}
                title="Auto-poll live delayed feed every 60 seconds"
              >
                {shadowAutoPoll ? '60S ON' : 'AUTO'}
              </button>
            </div>
          </div>
        </div>

        {shadowError && (
          <div className="px-2.5 py-1.5 border border-[var(--t-loss)] bg-[var(--t-panel-alt)] text-[var(--t-loss)] font-num text-[11px]">
            FEED ERROR: {shadowError}
          </div>
        )}
      </Panel>

      {shadowStats && (
        <>
          <Panel
            code="DRIFT"
            title={`Shadow Live Feed vs. Backtest Baseline (${
              baselineRun ? `${baselineRun.id} · ${baselineRun.symbol}` : 'NONE'
            })`}
            headerRight={
              <span className="font-num text-[10px] text-[var(--t-muted)]">
                LAST CLOSED BAR: {formatUtcShort(shadowStats.lastBarUtc)} · {shadowStats.barCount}{' '}
                BARS
              </span>
            }
            bodyClassName="p-0"
          >
            <div className="grid grid-cols-2 md:grid-cols-6 gap-px bg-[var(--t-border)] font-num tabular-nums">
              <div className="bg-[var(--t-panel)] px-3 py-2">
                <div className="text-[10px] text-[var(--t-accent)]">
                  LAST PX ({shadowStats.symbol})
                </div>
                <div className="text-[15px] font-bold text-[var(--t-text)] mt-0.5">
                  {shadowStats.lastClose.toFixed(2)}
                </div>
                <div className="text-[10px] text-[var(--t-muted)]">
                  lag {shadowStats.freshnessSec}s ({shadowStats.interval})
                </div>
              </div>
              <div className="bg-[var(--t-panel)] px-3 py-2">
                <div className="text-[10px] text-[var(--t-accent)]">LATEST SIGNAL / GATE</div>
                <div
                  className={`text-[14px] font-bold mt-0.5 ${
                    shadowStats.latestGateway === 'ALLOW'
                      ? 'text-[var(--t-gain)]'
                      : shadowStats.latestGateway === 'BLOCK'
                      ? 'text-[var(--t-loss)]'
                      : 'text-[var(--t-muted)]'
                  }`}
                >
                  {shadowStats.latestAction} · {shadowStats.latestGateway}
                </div>
                <div className="text-[10px] text-[var(--t-muted)] truncate">
                  {shadowStats.latestRule}
                </div>
              </div>
              <div className="bg-[var(--t-panel)] px-3 py-2">
                <div className="text-[10px] text-[var(--t-accent)]">SHADOW RETURN %</div>
                <div className="text-[15px] font-bold mt-0.5">
                  <SignedValue value={shadowStats.shadowReturnPct} decimals={2} suffix="%" />
                </div>
                <div className="text-[10px] text-[var(--t-muted)]">
                  BT:{' '}
                  {baselineRun
                    ? `${baselineRun.metrics.returnPct >= 0 ? '+' : ''}${baselineRun.metrics.returnPct.toFixed(2)}%`
                    : '—'}
                </div>
              </div>
              <div className="bg-[var(--t-panel)] px-3 py-2">
                <div className="text-[10px] text-[var(--t-accent)]">SHADOW WIN %</div>
                <div className="text-[15px] font-bold text-[var(--t-text)] mt-0.5">
                  {shadowStats.shadowWinPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-[var(--t-muted)]">
                  BT: {baselineRun ? `${baselineRun.metrics.winRatePct.toFixed(1)}%` : '—'} (
                  {shadowStats.shadowTrades} closed)
                </div>
              </div>
              <div className="bg-[var(--t-panel)] px-3 py-2">
                <div className="text-[10px] text-[var(--t-accent)]">SIGNAL RATE / 100</div>
                <div className="text-[15px] font-bold text-[var(--t-accent)] mt-0.5">
                  {shadowStats.signalRatePer100.toFixed(1)}
                </div>
                <div className="text-[10px] text-[var(--t-muted)]">
                  {shadowStats.signalCount} signals total
                </div>
              </div>
              <div className="bg-[var(--t-panel)] px-3 py-2">
                <div className="text-[10px] text-[var(--t-accent)]">WIN% DRIFT (Δ)</div>
                {baselineRun ? (
                  <>
                    <div className="text-[15px] font-bold mt-0.5">
                      <SignedValue
                        value={shadowStats.shadowWinPct - baselineRun.metrics.winRatePct}
                        decimals={1}
                        suffix=" pp"
                      />
                    </div>
                    <div className="text-[10px] text-[var(--t-muted)]">
                      {Math.abs(shadowStats.shadowWinPct - baselineRun.metrics.winRatePct) <= 10
                        ? 'ALIGNED'
                        : 'MONITOR DRIFT'}
                    </div>
                  </>
                ) : (
                  <div className="text-[14px] text-[var(--t-dim)] mt-0.5">—</div>
                )}
              </div>
            </div>
          </Panel>

          <Panel
            code="EQ"
            title={`Shadow Simulated Return % — ${shadowStats.symbol} (${shadowStats.interval})`}
            caption="Rising line indicates simulated live-bar return above 0% baseline; flat or declining segments show drawdown drift."
          >
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={shadowStats.shadowEquityCurve}>
                  <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: 'var(--t-muted)', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                  />
                  <YAxis
                    tick={{ fill: 'var(--t-muted)', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                    tickFormatter={(v) => `${v}%`}
                  />
                  <ReferenceLine y={0} stroke="var(--t-dim)" strokeDasharray="3 3" />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--t-panel)',
                      border: '1px solid var(--t-border-strong)',
                      fontSize: 11,
                      fontFamily: 'IBM Plex Mono',
                      color: 'var(--t-text)',
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="returnPct"
                    name="Shadow Return %"
                    stroke="var(--t-gain)"
                    strokeWidth={1.75}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </>
      )}

      <PaperShadowAuditLog
        shadowLog={shadowLog}
        staleFeedInjected={staleFeedInjected}
        onToggleStaleFault={onToggleStaleFault}
      />
    </div>
  );
};
