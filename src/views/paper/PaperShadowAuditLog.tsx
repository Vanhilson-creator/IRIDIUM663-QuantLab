import React from 'react';
import { Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { formatUtcShort } from '../../core/math';
import { ShadowPollEvent } from './paperShared';

interface PaperShadowAuditLogProps {
  shadowLog: ShadowPollEvent[];
  staleFeedInjected: boolean;
  onToggleStaleFault: () => void;
}

export const PaperShadowAuditLog: React.FC<PaperShadowAuditLogProps> = ({
  shadowLog,
  staleFeedInjected,
  onToggleStaleFault,
}) => (
  <Panel
    code="AUDIT"
    title={`Shadow Poll & Risk Gateway Log (${shadowLog.length})`}
    headerRight={
      <button
        type="button"
        onClick={onToggleStaleFault}
        className={`text-[10px] font-num font-bold cursor-pointer ${
          staleFeedInjected
            ? 'text-[var(--t-loss)]'
            : 'text-[var(--t-muted)] hover:text-[var(--t-accent)]'
        }`}
      >
        {staleFeedInjected ? 'STALE FAULT ACTIVE [CLEAR]' : 'INJECT STALE FAULT'}
      </button>
    }
    bodyClassName="p-0"
  >
    {shadowLog.length === 0 ? (
      <div className="p-3">
        <SmallSampleBanner
          count={0}
          minRecommended={1}
          insufficient
          reason="No live delayed-feed polls recorded yet. Click POLL <GO> or enable AUTO to evaluate signals on closed bars."
        />
      </div>
    ) : (
      <div className="max-h-64 overflow-y-auto">
        <table className="term-table font-num text-[11px] tabular-nums">
          <thead>
            <tr>
              <th>Polled UTC</th>
              <th>Bar UTC</th>
              <th>Symbol</th>
              <th className="text-right">Close</th>
              <th>Signal</th>
              <th>Gate</th>
              <th>Rule</th>
              <th className="text-right">Shadow %</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {shadowLog.map((ev) => (
              <tr key={ev.id}>
                <td className="text-[var(--t-dim)] whitespace-nowrap">
                  {formatUtcShort(ev.polledAtUtc)}
                </td>
                <td className="text-[var(--t-muted)] whitespace-nowrap">
                  {formatUtcShort(ev.barTimeUtc)}
                </td>
                <td className="text-[var(--t-accent)] font-bold">
                  {ev.symbol} {ev.interval}
                </td>
                <td className="text-right text-[var(--t-text)]">{ev.close.toFixed(2)}</td>
                <td className="text-[var(--t-accent)] font-bold">{ev.signal}</td>
                <td
                  className={
                    ev.gateway === 'ALLOW'
                      ? 'text-[var(--t-gain)] font-bold'
                      : ev.gateway === 'BLOCK'
                      ? 'text-[var(--t-loss)] font-bold'
                      : 'text-[var(--t-dim)]'
                  }
                >
                  {ev.gateway}
                </td>
                <td className="text-[var(--t-text)]">{ev.rule}</td>
                <td className="text-right">
                  <SignedValue value={ev.simReturnPct} decimals={2} suffix="%" />
                </td>
                <td className="text-[var(--t-muted)]">{ev.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </Panel>
);
