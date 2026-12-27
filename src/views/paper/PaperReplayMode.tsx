import React, { useState } from 'react';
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
import {
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  WifiOff,
} from 'lucide-react';
import { Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { appendPaperDeskSession } from '../../core/analytics/confidenceStore';
import { formatCurrency, formatUtcShort } from '../../core/math';
import {
  Bar,
  DatasetManifest,
  DeploymentAuditEvent,
  DeploymentPackage,
  Instrument,
  RiskGatewayEvent,
  RiskGatewayLimits,
  Strategy,
} from '../../types/quant';
import { PaperPosition, ReplayEquityPt } from './paperShared';
import { PaperReplayStageA } from './PaperReplayStageA';

interface PaperReplayModeProps {
  envMode: 'futures' | 'cfd';
  isCfd: boolean;
  visibleStrategies: Strategy[];
  visibleDatasets: DatasetManifest[];
  visibleInstruments: Instrument[];
  strategyId: string;
  datasetId: string;
  selectedInstrument: Instrument | undefined;
  orderQty: number;
  initialCapital: number;
  limits: RiskGatewayLimits;
  pkg: DeploymentPackage | null;
  bars: Bar[];
  cursorIdx: number;
  playing: boolean;
  speed: 1 | 3 | 10;
  staleFeedInjected: boolean;
  killSwitchActive: boolean;
  equityPoints: ReplayEquityPt[];
  riskEvents: RiskGatewayEvent[];
  auditEvents: DeploymentAuditEvent[];
  posState: PaperPosition | null;
  liveEquity: number;
  realisedPnl: number;
  unrealisedPnl: number;
  sessionOrders: number;
  allowedCount: number;
  blockedCount: number;
  tradesClosed: number;
  heartbeatUtc: string;
  onStrategyChange: (id: string) => void;
  onDatasetChange: (id: string) => void;
  onInstrumentChange: (id: string) => void;
  onOrderQtyChange: (qty: number) => void;
  onInitialCapitalChange: (val: number) => void;
  onLimitsChange: React.Dispatch<React.SetStateAction<RiskGatewayLimits>>;
  onSealPackage: () => void;
  onTogglePlay: () => void;
  onStep: () => void;
  onReset: () => void;
  onSpeedChange: (s: 1 | 3 | 10) => void;
  onToggleStaleFault: () => void;
}

export const PaperReplayMode: React.FC<PaperReplayModeProps> = (props) => {
  const {
    pkg,
    bars,
    cursorIdx,
    playing,
    speed,
    staleFeedInjected,
    killSwitchActive,
    equityPoints,
    riskEvents,
    auditEvents,
    posState,
    initialCapital,
    liveEquity,
    realisedPnl,
    unrealisedPnl,
    sessionOrders,
    allowedCount,
    blockedCount,
    tradesClosed,
    heartbeatUtc,
    onTogglePlay,
    onStep,
    onReset,
    onSpeedChange,
    onToggleStaleFault,
  } = props;

  const [loggedNotice, setLoggedNotice] = useState<string | null>(null);

  return (
    <div className="space-y-2.5">
      <PaperReplayStageA
        envMode={props.envMode}
        isCfd={props.isCfd}
        visibleStrategies={props.visibleStrategies}
        visibleDatasets={props.visibleDatasets}
        visibleInstruments={props.visibleInstruments}
        strategyId={props.strategyId}
        datasetId={props.datasetId}
        selectedInstrument={props.selectedInstrument}
        orderQty={props.orderQty}
        initialCapital={props.initialCapital}
        limits={props.limits}
        pkg={pkg}
        onStrategyChange={props.onStrategyChange}
        onDatasetChange={props.onDatasetChange}
        onInstrumentChange={props.onInstrumentChange}
        onOrderQtyChange={props.onOrderQtyChange}
        onInitialCapitalChange={props.onInitialCapitalChange}
        onLimitsChange={props.onLimitsChange}
        onSealPackage={props.onSealPackage}
      />

      {!pkg ? (
        <Panel code="STAGE B" title="Replay Runtime" collapsible={false} maximizable={false}>
          <SmallSampleBanner
            count={0}
            minRecommended={1}
            insufficient
            reason="No paper deployment package sealed. Choose a strategy and dataset above, configure fail-closed risk limits, and click Seal Immutable Paper Package to arm the replay runtime."
          />
        </Panel>
      ) : (
        <>
          <div className="bg-[var(--t-panel)] border border-[var(--t-border)] px-3 py-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={killSwitchActive || cursorIdx >= bars.length}
                onClick={onTogglePlay}
                className="term-btn-primary flex items-center gap-1.5 py-1 px-3 text-[11px]"
              >
                {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {playing ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                disabled={playing || cursorIdx >= bars.length}
                onClick={onStep}
                className="term-btn-secondary flex items-center gap-1 py-1 px-2.5 text-[11px]"
              >
                <SkipForward className="w-3.5 h-3.5" /> Step
              </button>
              <button
                type="button"
                onClick={onReset}
                className="term-btn-secondary flex items-center gap-1 py-1 px-2.5 text-[11px]"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset
              </button>
              {tradesClosed > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    appendPaperDeskSession({
                      strategyId: pkg.strategyId,
                      source: 'replay',
                      tradesClosed,
                      netPnl: Number(realisedPnl.toFixed(2)),
                      note: `Replay ${pkg.symbol} (${bars.length} bars)`,
                    });
                    setLoggedNotice(`Logged ${tradesClosed} trades`);
                  }}
                  className="term-btn-secondary py-1 px-2.5 text-[10px] text-[var(--t-cyan)]"
                >
                  {loggedNotice || 'Log to Scorecard'}
                </button>
              )}
              <div className="flex items-center gap-1 ml-2 font-num text-[11px]">
                {([1, 3, 10] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onSpeedChange(s)}
                    className={`px-2 py-0.5 border cursor-pointer ${
                      speed === s
                        ? 'bg-[var(--t-accent)] text-[#000000] border-[var(--t-accent)] font-bold'
                        : 'border-[var(--t-border)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
                    }`}
                  >
                    {s}×
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 font-num text-[11px]">
              <button
                type="button"
                onClick={onToggleStaleFault}
                className={`px-2.5 py-1 border flex items-center gap-1.5 cursor-pointer ${
                  staleFeedInjected
                    ? 'border-[var(--t-loss)] bg-[var(--t-panel-alt)] text-[var(--t-loss)] font-bold'
                    : 'border-[var(--t-border)] text-[var(--t-muted)] hover:border-[var(--t-warn)]'
                }`}
              >
                <WifiOff className="w-3.5 h-3.5" />
                {staleFeedInjected ? 'Stale Feed ACTIVE (Fail-Closed)' : 'Inject Stale Feed Fault'}
              </button>
              <span className="text-[var(--t-muted)] tabular-nums">
                Bar {cursorIdx}/{bars.length} · Heartbeat:{' '}
                <span className="text-[var(--t-text)]">
                  {heartbeatUtc === '—' ? '—' : formatUtcShort(heartbeatUtc)}
                </span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-6 gap-px bg-[var(--t-border)] border border-[var(--t-border)] font-num tabular-nums">
            <div className="bg-[var(--t-panel)] px-3 py-2">
              <div className="text-[10px] uppercase text-[var(--t-accent)]">Paper Equity</div>
              <div className="text-[15px] font-bold mt-0.5">
                <SignedValue
                  value={liveEquity - initialCapital}
                  format={() => formatCurrency(liveEquity)}
                />
              </div>
            </div>
            <div className="bg-[var(--t-panel)] px-3 py-2">
              <div className="text-[10px] uppercase text-[var(--t-accent)]">
                Realised / Unrealised
              </div>
              <div className="text-[12px] font-semibold mt-0.5 flex flex-wrap gap-1">
                <SignedValue value={realisedPnl} format={(v) => formatCurrency(v)} />
                <span className="text-[var(--t-dim)]">/</span>
                <SignedValue value={unrealisedPnl} format={(v) => formatCurrency(v)} />
              </div>
            </div>
            <div className="bg-[var(--t-panel)] px-3 py-2">
              <div className="text-[10px] uppercase text-[var(--t-accent)]">
                Open Paper Position
              </div>
              <div
                className={`text-[13px] font-bold mt-0.5 ${
                  posState
                    ? posState.side === 'long'
                      ? 'text-[var(--t-gain)]'
                      : 'text-[var(--t-loss)]'
                    : 'text-[var(--t-muted)]'
                }`}
              >
                {posState
                  ? `${posState.side.toUpperCase()} ${posState.qty} @ ${posState.entryPrice.toFixed(2)}`
                  : 'FLAT'}
              </div>
            </div>
            <div className="bg-[var(--t-panel)] px-3 py-2">
              <div className="text-[10px] uppercase text-[var(--t-accent)]">Session Orders</div>
              <div className="text-[15px] font-bold mt-0.5 text-[var(--t-text)]">
                {sessionOrders} / {pkg.riskLimits.maxOrdersPerSession}
              </div>
            </div>
            <div className="bg-[var(--t-panel)] px-3 py-2">
              <div className="text-[10px] uppercase text-[var(--t-accent)]">
                Gateway Allow / Block
              </div>
              <div className="text-[15px] font-bold mt-0.5">
                <span className="text-[var(--t-gain)]">{allowedCount}</span>
                <span className="text-[var(--t-dim)]"> / </span>
                <span
                  className={blockedCount > 0 ? 'text-[var(--t-loss)]' : 'text-[var(--t-muted)]'}
                >
                  {blockedCount}
                </span>
              </div>
            </div>
            <div className="bg-[var(--t-panel)] px-3 py-2">
              <div className="text-[10px] uppercase text-[var(--t-accent)]">Closed Legs</div>
              <div className="text-[15px] font-bold mt-0.5 text-[var(--t-accent)]">
                {tradesClosed}
              </div>
            </div>
          </div>

          <Panel
            code="EQ"
            title={`Live Replay Equity Stream — ${pkg.symbol} (${pkg.strategyName} v${pkg.strategyVersion})`}
            caption="Bar-by-bar mark-to-market paper equity relative to initial paper capital (dashed line)."
          >
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={equityPoints}>
                  <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: 'var(--t-muted)', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fill: 'var(--t-muted)', fontSize: 10, fontFamily: 'IBM Plex Mono' }}
                    tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
                  />
                  <ReferenceLine y={initialCapital} stroke="var(--t-dim)" strokeDasharray="3 3" />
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
                    dataKey="equity"
                    name="Paper Equity"
                    stroke="var(--t-accent)"
                    strokeWidth={1.75}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
            <Panel
              code="RISK"
              title="Pre-Trade Risk Gateway Log (Independent)"
              headerRight={
                <span className="font-num text-[10px] text-[var(--t-muted)]">Fail-Closed</span>
              }
              bodyClassName="p-0"
            >
              <div className="max-h-60 overflow-y-auto">
                <table className="term-table font-num text-[11px] tabular-nums">
                  <thead>
                    <tr>
                      <th>Decision</th>
                      <th>Rule</th>
                      <th>Observed / Limit</th>
                      <th>Intent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {riskEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td
                          className={
                            ev.action === 'ALLOW'
                              ? 'text-[var(--t-gain)] font-bold'
                              : 'text-[var(--t-loss)] font-bold'
                          }
                        >
                          {ev.action === 'ALLOW' ? (
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> ALLOW
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <ShieldAlert className="w-3 h-3" /> BLOCK
                            </span>
                          )}
                        </td>
                        <td className="text-[var(--t-text)]">{ev.rule}</td>
                        <td className="text-[var(--t-muted)]">
                          {ev.observedValue} / {ev.threshold}
                        </td>
                        <td className="text-[var(--t-muted)]">{ev.intentSummary}</td>
                      </tr>
                    ))}
                    {riskEvents.length === 0 && (
                      <tr>
                        <td colSpan={4} className="text-center py-6 text-[var(--t-dim)]">
                          Press Play or Step to stream strategy intents through the risk gateway.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel
              code="AUDIT"
              title="Immutable Operational Audit Trail (§19.8)"
              bodyClassName="p-0"
            >
              <div className="max-h-60 overflow-y-auto">
                <table className="term-table font-num text-[11px]">
                  <thead>
                    <tr>
                      <th>UTC Time</th>
                      <th>Event</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditEvents.map((a) => (
                      <tr key={a.id}>
                        <td className="text-[var(--t-dim)] whitespace-nowrap">
                          {formatUtcShort(a.timestampUtc)}
                        </td>
                        <td
                          className={
                            a.eventType.includes('KILL') ||
                            a.eventType === 'RISK_BLOCKED' ||
                            a.eventType === 'STALE_FEED_TRIGGERED'
                              ? 'text-[var(--t-loss)]'
                              : 'text-[var(--t-accent)]'
                          }
                        >
                          {a.eventType}
                        </td>
                        <td className="text-[var(--t-muted)]">{a.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
};
