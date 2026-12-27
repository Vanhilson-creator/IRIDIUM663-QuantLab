import React, { useMemo } from 'react';
import { Download } from 'lucide-react';
import { Panel, SmallSampleBanner } from '../../components/terminal';
import type { TimeBreakdownSummary } from '../../core/analytics';
import { formatCurrency } from '../../core/math';
import { ANALYTICS_INFO } from './analyticsDocs';
import { exportCsv } from './analyticsCsv';

interface InstitutionalHeatmapsProps {
  runId: string;
  accountSize: number | null;
  timeBreakdowns: TimeBreakdownSummary;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function heatStyle(val: number, maxAbs: number): React.CSSProperties {
  if (!Number.isFinite(val) || val === 0 || maxAbs <= 0) {
    return { backgroundColor: 'var(--t-panel-alt)', color: 'var(--t-text)' };
  }
  const intensity = Math.min(1, Math.abs(val) / maxAbs);
  if (val > 0) {
    if (intensity >= 0.65) return { backgroundColor: '#006B35', color: '#F2F2F2' };
    if (intensity >= 0.3) return { backgroundColor: '#0D5230', color: '#F2F2F2' };
    return { backgroundColor: '#0B2F1E', color: '#D7F5E5' };
  }
  if (intensity >= 0.65) return { backgroundColor: '#A81E2B', color: '#F2F2F2' };
  if (intensity >= 0.3) return { backgroundColor: '#691820', color: '#F2F2F2' };
  return { backgroundColor: '#3B1216', color: '#F8D4D8' };
}

export const InstitutionalHeatmaps: React.FC<InstitutionalHeatmapsProps> = ({
  runId,
  accountSize,
  timeBreakdowns,
}) => {
  const { years, monthLookup, maxMonthAbs } = useMemo(() => {
    const yrs = Array.from(new Set(timeBreakdowns.monthlyReturns.map((m) => m.year))).sort((a, b) => a - b);
    const map = new Map<string, (typeof timeBreakdowns.monthlyReturns)[number]>();
    let maxA = 0;
    for (const m of timeBreakdowns.monthlyReturns) {
      map.set(`${m.year}-${m.month}`, m);
      maxA = Math.max(maxA, Math.abs(m.netPnl));
    }
    return { years: yrs, monthLookup: map, maxMonthAbs: maxA };
  }, [timeBreakdowns.monthlyReturns]);

  const maxDayAbs = useMemo(
    () => timeBreakdowns.dailyPnl.reduce((a, d) => Math.max(a, Math.abs(d.netPnl)), 0),
    [timeBreakdowns.dailyPnl]
  );

  const { hours, hwLookup, maxHwAbs, activeDays } = useMemo(() => {
    const hrSet = new Set<number>();
    const daySet = new Set<string>();
    const map = new Map<string, (typeof timeBreakdowns.hourByWeekday)[number]>();
    let maxA = 0;
    for (const cell of timeBreakdowns.hourByWeekday) {
      hrSet.add(cell.hour);
      daySet.add(cell.weekday);
      map.set(`${cell.weekday}|${cell.hour}`, cell);
      maxA = Math.max(maxA, Math.abs(cell.netPnl));
    }
    return {
      hours: Array.from(hrSet).sort((a, b) => a - b),
      hwLookup: map,
      maxHwAbs: maxA,
      activeDays: WEEKDAYS.filter((d) => daySet.has(d)),
    };
  }, [timeBreakdowns.hourByWeekday]);

  return (
    <div className="space-y-2.5">
      <Panel
        code="MON"
        title={`Monthly Returns Heatmap (${timeBreakdowns.timezone})`}
        info={ANALYTICS_INFO.chartMonthlyHeatmap}
        caption="Good shape: broadly distributed positive months across multiple years; bad shape: total profit driven by one isolated outlier month."
        headerRight={
          <button
            type="button"
            onClick={() =>
              exportCsv(
                `${runId}_monthly_returns.csv`,
                ['year', 'month', 'tradeCount', 'netPnl', 'returnPct', 'winRate'],
                timeBreakdowns.monthlyReturns.map((m) => [
                  m.year,
                  m.month,
                  m.tradeCount,
                  m.netPnl,
                  m.returnPct ?? '',
                  m.winRate ?? '',
                ])
              )
            }
            className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
          >
            <Download className="w-3 h-3" /> CSV
          </button>
        }
        bodyClassName="p-0"
      >
        {timeBreakdowns.monthlyReturns.length === 0 ? (
          <div className="p-3">
            <SmallSampleBanner
              count={0}
              minRecommended={1}
              insufficient
              reason="No closed trades available to populate monthly returns."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse font-num text-[10.5px] tabular-nums">
              <thead>
                <tr className="bg-[var(--t-panel-alt)] border-b border-[var(--t-border)]">
                  <th className="px-2 py-1.5 text-left text-[var(--t-accent)] border-r border-[var(--t-rule)]">
                    YEAR
                  </th>
                  {MONTHS.map((m) => (
                    <th key={m} className="px-1.5 py-1.5 text-center text-[var(--t-muted)] border-r border-[var(--t-rule)]">
                      {m}
                    </th>
                  ))}
                  <th className="px-2 py-1.5 text-right text-[var(--t-accent)]">YTD</th>
                </tr>
              </thead>
              <tbody>
                {years.map((yr) => {
                  const yRow = timeBreakdowns.byYear.find((y) => y.key === String(yr));
                  return (
                    <tr key={yr} className="border-b border-[var(--t-rule)]">
                      <td className="px-2 py-1.5 font-bold text-[var(--t-text)] border-r border-[var(--t-rule)]">
                        {yr}
                      </td>
                      {MONTHS.map((_, idx) => {
                        const cell = monthLookup.get(`${yr}-${idx + 1}`);
                        if (!cell) {
                          return (
                            <td key={idx} className="px-1.5 py-1.5 text-center text-[var(--t-dim)] border-r border-[var(--t-rule)]">
                              —
                            </td>
                          );
                        }
                        const showPct = accountSize && accountSize > 0 && cell.returnPct !== null;
                        return (
                          <td
                            key={idx}
                            style={heatStyle(cell.netPnl, maxMonthAbs)}
                            title={`${cell.key}: ${formatCurrency(cell.netPnl, true)} (${cell.tradeCount} trades)`}
                            className="px-1.5 py-1.5 text-center border-r border-[var(--t-rule)] whitespace-nowrap"
                          >
                            {showPct
                              ? `${cell.returnPct! >= 0 ? '+' : ''}${cell.returnPct!.toFixed(2)}%`
                              : `${cell.netPnl >= 0 ? '+' : ''}${Math.round(cell.netPnl)}`}
                          </td>
                        );
                      })}
                      <td
                        className="px-2 py-1.5 text-right font-bold whitespace-nowrap"
                        style={{
                          color: (yRow?.netPnl ?? 0) >= 0 ? 'var(--t-gain)' : 'var(--t-loss)',
                        }}
                      >
                        {yRow ? `${yRow.netPnl >= 0 ? '▲ +' : '▼ '}${formatCurrency(yRow.netPnl)}` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        <Panel
          code="CAL"
          title={`Calendar Heatmap of Daily P&L (${timeBreakdowns.dailyPnl.length} active days)`}
          info={ANALYTICS_INFO.chartDailyCalendar}
          caption="Good shape: consistent distribution of green sessions without deep red clusters; bad shape: jagged alternating extreme spikes."
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_daily_pnl.csv`,
                  ['date', 'tradeCount', 'netPnl', 'winRate', 'expectancyUsd', 'lowSample'],
                  timeBreakdowns.dailyPnl.map((d) => [
                    d.key,
                    d.tradeCount,
                    d.netPnl,
                    d.winRate ?? '',
                    d.expectancyUsd ?? '',
                    d.lowSample,
                  ])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
        >
          {timeBreakdowns.dailyPnl.length === 0 ? (
            <SmallSampleBanner count={0} minRecommended={1} insufficient reason="No closed trades available for daily calendar." />
          ) : (
            <div className="flex flex-wrap gap-1 max-h-48 overflow-y-auto">
              {timeBreakdowns.dailyPnl.map((d) => (
                <div
                  key={d.key}
                  style={heatStyle(d.netPnl, maxDayAbs)}
                  title={`${d.key} · n=${d.tradeCount} · ${formatCurrency(d.netPnl, true)}`}
                  className="px-1.5 py-1 border border-[var(--t-border)] font-num text-[9.5px] leading-tight min-w-[66px]"
                >
                  <div className="opacity-85">{d.key.slice(5)}</div>
                  <div className="font-bold">
                    {d.netPnl >= 0 ? '+' : ''}
                    {Math.round(d.netPnl)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel
          code="HR×DOW"
          title={`Hour-of-Day × Weekday Heatmap (${timeBreakdowns.timezone})`}
          info={ANALYTICS_INFO.chartHourWeekday}
          caption="Good shape: coherent clusters aligned with liquid session opens; bad shape: isolated green cells with low sample counts."
          headerRight={
            <button
              type="button"
              onClick={() =>
                exportCsv(
                  `${runId}_hour_weekday.csv`,
                  ['weekday', 'hour', 'tradeCount', 'netPnl', 'expectancyUsd'],
                  timeBreakdowns.hourByWeekday.map((c) => [
                    c.weekday,
                    c.hour,
                    c.tradeCount,
                    c.netPnl,
                    c.expectancyUsd ?? '',
                  ])
                )
              }
              className="term-btn-secondary py-0.5 px-2 inline-flex items-center gap-1 text-[10px]"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          }
          bodyClassName="p-0"
        >
          {timeBreakdowns.hourByWeekday.length === 0 ? (
            <div className="p-3">
              <SmallSampleBanner count={0} minRecommended={1} insufficient reason="No entry timestamps available." />
            </div>
          ) : (
            <div className="overflow-x-auto max-h-52">
              <table className="w-full border-collapse font-num text-[9.5px] tabular-nums">
                <thead>
                  <tr className="bg-[var(--t-panel-alt)] border-b border-[var(--t-border)]">
                    <th className="px-2 py-1 text-left text-[var(--t-accent)] border-r border-[var(--t-rule)]">
                      DAY
                    </th>
                    {hours.map((h) => (
                      <th key={h} className="px-1.5 py-1 text-center text-[var(--t-muted)] border-r border-[var(--t-rule)]">
                        {String(h).padStart(2, '0')}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {activeDays.map((day) => (
                    <tr key={day} className="border-b border-[var(--t-rule)]">
                      <td className="px-2 py-1 font-bold text-[var(--t-text)] border-r border-[var(--t-rule)]">
                        {day}
                      </td>
                      {hours.map((h) => {
                        const cell = hwLookup.get(`${day}|${h}`);
                        if (!cell) {
                          return (
                            <td key={h} className="px-1.5 py-1 text-center text-[var(--t-dim)] border-r border-[var(--t-rule)]">
                              ·
                            </td>
                          );
                        }
                        return (
                          <td
                            key={h}
                            style={heatStyle(cell.netPnl, maxHwAbs)}
                            title={`${day} ${String(h).padStart(2, '0')}:00 · n=${cell.tradeCount} · net=${formatCurrency(cell.netPnl, true)}`}
                            className="px-1.5 py-1 text-center border-r border-[var(--t-rule)] whitespace-nowrap"
                          >
                            {Math.round(cell.netPnl)}
                            <span className="opacity-75 text-[8.5px]"> ({cell.tradeCount})</span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
};
