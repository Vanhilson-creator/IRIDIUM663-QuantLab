import React from 'react';
import { CandlestickChart, ChartSignalMarker } from '../../components/CandlestickChart';
import { Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { formatCurrency, formatPct } from '../../core/math';
import { Bar as OhlcBar } from '../../types/quant';

export interface AnalyticsChartMapTabProps {
  runId: string;
  symbol: string;
  timeframe: string;
  mapOrbMin: number;
  mapWindowBars: number;
  fullChartOverlay: { bars: OhlcBar[]; markers: ChartSignalMarker[] };
  onChangeOrbMin: (v: number) => void;
  onChangeWindowBars: (v: number) => void;
}

export const AnalyticsChartMapTab: React.FC<AnalyticsChartMapTabProps> = ({
  runId,
  symbol,
  timeframe,
  mapOrbMin,
  mapWindowBars,
  fullChartOverlay,
  onChangeOrbMin,
  onChangeWindowBars,
}) => {
  return (
    <div className="space-y-2.5">
      <Panel
        code="MAP"
        title="Full Run Candlestick Inspector · Entries, Exits & ORB Overlay"
        headerRight={
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-num">
            <label className="text-[var(--t-muted)] flex items-center gap-1">
              <span>ORB:</span>
              <select
                value={mapOrbMin}
                onChange={(e) => onChangeOrbMin(Number(e.target.value))}
                className="term-input py-0.5 text-[10px]"
              >
                <option value={15}>15m</option>
                <option value={30}>30m</option>
                <option value={45}>45m</option>
                <option value={60}>60m</option>
              </select>
            </label>
            <label className="text-[var(--t-muted)] flex items-center gap-1">
              <span>BARS:</span>
              <select
                value={mapWindowBars}
                onChange={(e) => onChangeWindowBars(Number(e.target.value))}
                className="term-input py-0.5 text-[10px]"
              >
                <option value={150}>Last 150</option>
                <option value={280}>Last 280</option>
                <option value={500}>Last 500</option>
                <option value={1000}>Last 1000</option>
                <option value={99999}>All Bars</option>
              </select>
            </label>
          </div>
        }
        bodyClassName="p-1.5"
        caption={`Toggle ORB ${mapOrbMin}m to inspect opening-range breakouts. Click any row in LEDGERS to zoom into a single trade with entry/exit lines.`}
      >
        <CandlestickChart
          bars={fullChartOverlay.bars}
          symbol={symbol}
          timeframe={timeframe}
          timezone="UTC"
          sourceLabel={`${runId} · ${fullChartOverlay.markers.length} MARKERS`}
          signals={fullChartOverlay.markers}
          height={430}
          defaultEma
          defaultVwap
          defaultOrb
          orbMinutes={mapOrbMin}
        />
      </Panel>
    </div>
  );
};

export interface PnlCalendarData {
  totalDays: number;
  bestDay: { dateKey: string; netPnl: number; tradeCount: number } | null;
  worstDay: { dateKey: string; netPnl: number; tradeCount: number } | null;
  greenDaysPct: number;
  winningMonthsPct: number;
  maxAbsMonthPnl: number;
  maxAbsDayPnl: number;
  years: Array<{ year: number; months: Array<number | null>; ytd: number }>;
  days: Array<{ dateKey: string; netPnl: number; tradeCount: number; winRatePct: number }>;
}

export interface AnalyticsCalendarTabProps {
  pnlCalendar: PnlCalendarData | null;
}

export const AnalyticsCalendarTab: React.FC<AnalyticsCalendarTabProps> = ({ pnlCalendar }) => {
  if (!pnlCalendar || pnlCalendar.totalDays === 0) {
    return (
      <SmallSampleBanner
        count={0}
        minRecommended={1}
        insufficient
        reason="No closed trades yet to construct the monthly matrix or daily P&L calendar heatmap."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-[var(--t-border)] border border-[var(--t-border)] font-num">
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9.5px] font-bold text-[var(--t-accent)] uppercase">Best Day</div>
          <div className="text-[14px] font-bold mt-0.5">
            {pnlCalendar.bestDay ? (
              <SignedValue value={pnlCalendar.bestDay.netPnl} format={(abs) => formatCurrency(abs)} />
            ) : (
              '—'
            )}
          </div>
          <div className="text-[9.5px] text-[var(--t-muted)]">
            {pnlCalendar.bestDay ? `${pnlCalendar.bestDay.dateKey} (${pnlCalendar.bestDay.tradeCount}tr)` : ''}
          </div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9.5px] font-bold text-[var(--t-accent)] uppercase">Worst Day</div>
          <div className="text-[14px] font-bold mt-0.5">
            {pnlCalendar.worstDay ? (
              <SignedValue value={pnlCalendar.worstDay.netPnl} format={(abs) => formatCurrency(abs)} />
            ) : (
              '—'
            )}
          </div>
          <div className="text-[9.5px] text-[var(--t-muted)]">
            {pnlCalendar.worstDay ? `${pnlCalendar.worstDay.dateKey} (${pnlCalendar.worstDay.tradeCount}tr)` : ''}
          </div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9.5px] font-bold text-[var(--t-accent)] uppercase">Green Days %</div>
          <div
            className="text-[14px] font-bold mt-0.5"
            style={{ color: pnlCalendar.greenDaysPct >= 50 ? 'var(--t-gain)' : 'var(--t-warn)' }}
          >
            {formatPct(pnlCalendar.greenDaysPct, 1)}
          </div>
          <div className="text-[9.5px] text-[var(--t-muted)]">{pnlCalendar.totalDays} active sessions</div>
        </div>
        <div className="bg-[var(--t-panel)] px-3 py-2">
          <div className="text-[9.5px] font-bold text-[var(--t-accent)] uppercase">Winning Months %</div>
          <div
            className="text-[14px] font-bold mt-0.5"
            style={{ color: pnlCalendar.winningMonthsPct >= 55 ? 'var(--t-gain)' : 'var(--t-warn)' }}
          >
            {formatPct(pnlCalendar.winningMonthsPct, 1)}
          </div>
          <div className="text-[9.5px] text-[var(--t-muted)]">
            {pnlCalendar.years.length} calendar year{pnlCalendar.years.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      <Panel
        code="CAL"
        title="Monthly Returns Matrix (Year × Month + YTD)"
        subtitle="ET EXIT DATE · NET P&L ($)"
        bodyClassName="p-0"
      >
        <div className="overflow-x-auto">
          <table className="term-table font-num text-[10.5px]">
            <thead>
              <tr>
                <th>Year</th>
                {['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((mo) => (
                  <th key={mo} className="text-right">
                    {mo}
                  </th>
                ))}
                <th className="text-right text-[var(--t-accent)]">YTD</th>
              </tr>
            </thead>
            <tbody>
              {pnlCalendar.years.map((row) => (
                <tr key={row.year}>
                  <td className="text-[var(--t-accent)] font-bold">{row.year}</td>
                  {row.months.map((val, mIdx) => {
                    if (val === null) {
                      return (
                        <td key={mIdx} className="text-right text-[var(--t-dim)]">
                          —
                        </td>
                      );
                    }
                    const ratio = Math.min(1, Math.abs(val) / Math.max(1, pnlCalendar.maxAbsMonthPnl));
                    const isPos = val >= 0;
                    return (
                      <td
                        key={mIdx}
                        className="text-right font-semibold"
                        style={{
                          borderBottomWidth: 2,
                          borderBottomColor: isPos ? 'var(--t-gain)' : 'var(--t-loss)',
                          borderBottomStyle: ratio > 0.35 ? 'solid' : 'dashed',
                        }}
                      >
                        <SignedValue value={val} format={(abs) => formatCurrency(abs)} />
                      </td>
                    );
                  })}
                  <td className="text-right font-bold bg-[var(--t-panel-alt)]">
                    <SignedValue value={row.ytd} format={(abs) => formatCurrency(abs)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        code="DAYS"
        title={`Daily Session P&L Heatmap (${pnlCalendar.totalDays} Sessions)`}
        subtitle="Hover tile for date, trade count & win %"
      >
        <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 xl:grid-cols-12 gap-1 font-num">
          {pnlCalendar.days.map((d) => {
            const ratio = Math.min(1, Math.abs(d.netPnl) / Math.max(1, pnlCalendar.maxAbsDayPnl));
            const isPos = d.netPnl >= 0;
            return (
              <div
                key={d.dateKey}
                title={`${d.dateKey} · ${formatCurrency(d.netPnl, true)} · ${d.tradeCount} trade${d.tradeCount === 1 ? '' : 's'} · ${d.winRatePct.toFixed(0)}% win`}
                className="px-1.5 py-1 border bg-[var(--t-panel-alt)] text-[9.5px]"
                style={{
                  borderColor: 'var(--t-border)',
                  borderLeftWidth: Math.max(2, Math.round(ratio * 5)),
                  borderLeftColor: isPos ? 'var(--t-gain)' : 'var(--t-loss)',
                }}
              >
                <div className="text-[var(--t-muted)]">{d.dateKey.slice(5)}</div>
                <div className="font-bold truncate">
                  <SignedValue value={Math.round(d.netPnl)} format={(abs) => `${Math.round(abs)}`} />
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
};
