import React from 'react';
import {
  Bar,
  BarChart,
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
  DataTable,
  DataTableColumn,
  MetricRow,
  Panel,
  SignedValue,
  SmallSampleBanner,
} from '../../components/terminal';
import { computeResearchSummary } from '../../core/researchEngine';
import { formatPct } from '../../core/math';

type ResearchSummary = ReturnType<typeof computeResearchSummary>;
type WeekdayRow = ResearchSummary['weekdaySeasonality'][number];

interface ResearchSeasonalityTabProps {
  summary: ResearchSummary;
}

export const ResearchSeasonalityTab: React.FC<ResearchSeasonalityTabProps> = ({ summary }) => {
  const columns: DataTableColumn<WeekdayRow>[] = [
    {
      key: 'day',
      label: 'Weekday',
      sortable: true,
      sortValue: (w) => w.day,
      render: (w) => <span className="text-[var(--t-text)] font-bold">{w.day}</span>,
    },
    {
      key: 'count',
      label: 'Bars',
      align: 'right',
      sortable: true,
      sortValue: (w) => w.count,
      render: (w) => <span className="text-[var(--t-muted)]">{w.count.toLocaleString()}</span>,
    },
    {
      key: 'avgRet',
      label: 'Avg Ret (bps)',
      align: 'right',
      sortable: true,
      sortValue: (w) => w.avgRetBps,
      render: (w) => <SignedValue value={w.avgRetBps} decimals={2} />,
    },
    {
      key: 'avgRange',
      label: 'Avg Range (pts)',
      align: 'right',
      sortable: true,
      sortValue: (w) => w.avgRangePts,
      render: (w) => <span>{w.avgRangePts.toFixed(2)}</span>,
    },
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
      <Panel
        code="VOL"
        title="Intraday Volatility Profile (Avg Bar Range, pts · ET)"
        caption="Good diagnostic: identify liquid high-range sessions vs. thin low-range hours where spreads dominate."
      >
        <div className="h-64 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={summary.hourlySeasonality}>
              <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
              <XAxis dataKey="hourLabel" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
              <YAxis tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
              <Tooltip
                contentStyle={{
                  background: 'var(--t-panel)',
                  border: '1px solid var(--t-border-strong)',
                  fontSize: 11,
                  color: 'var(--t-text)',
                }}
              />
              <Bar
                dataKey="avgRangePts"
                name="Avg Range (pts)"
                fill="#FFA028"
                fillOpacity={0.85}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <Panel code="WDAY" title="Weekday Return & Range Breakdown" bodyClassName="p-0">
        <DataTable
          columns={columns}
          rows={summary.weekdaySeasonality}
          rowKey={(w) => w.day}
          maxHeight="280px"
        />
      </Panel>
    </div>
  );
};

interface ResearchEventsTabProps {
  summary: ResearchSummary;
  eventThreshBps: number;
  setEventThreshBps: (n: number) => void;
  eventHorizon: number;
  setEventHorizon: (n: number) => void;
}

export const ResearchEventsTab: React.FC<ResearchEventsTabProps> = ({
  summary,
  eventThreshBps,
  setEventThreshBps,
  eventHorizon,
  setEventHorizon,
}) => (
  <div className="space-y-2">
    <Panel code="EVT" title="Impulse Event Study Parameters">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
            Impulse Threshold (bps)
          </label>
          <input
            type="number"
            min={5}
            max={200}
            step={5}
            value={eventThreshBps}
            onChange={(e) => setEventThreshBps(Number(e.target.value))}
            className="term-input w-28"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
            Forward Horizon (bars)
          </label>
          <input
            type="number"
            min={2}
            max={24}
            step={1}
            value={eventHorizon}
            onChange={(e) => setEventHorizon(Number(e.target.value))}
            className="term-input w-28"
          />
        </div>
        <div className="text-[11px] font-num text-[var(--t-muted)] pb-1">
          Trigger: <span className="text-[var(--t-accent)] font-bold">{summary.eventStudy.triggerLabel}</span> · Matched:{' '}
          <span className="text-[var(--t-text)] font-bold">{summary.eventStudy.eventCount}</span>
        </div>
      </div>
    </Panel>

    {summary.eventStudy.eventCount < 30 && (
      <SmallSampleBanner
        count={summary.eventStudy.eventCount}
        minRecommended={30}
        reason="Low event count makes forward drift averages noisy; widen range or lower threshold."
      />
    )}

    <Panel code="STAT" title="Event Study Metrics" bodyClassName="p-0">
      <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-[var(--t-rule)]">
        <div className="px-2">
          <MetricRow
            label="Event Count"
            value={String(summary.eventStudy.eventCount)}
            highlight={summary.eventStudy.eventCount < 30 ? 'warn' : 'default'}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label={`Avg Fwd Ret (t+${eventHorizon})`}
            signedValue={summary.eventStudy.avgForwardRetBps}
            signedFormat={(abs) => `${abs.toFixed(1)} bps`}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="Positive Win %"
            value={formatPct(summary.eventStudy.winPct, 1)}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="Avg MFE / MAE"
            value={`${summary.eventStudy.avgMfeBps.toFixed(1)} / ${summary.eventStudy.avgMaeBps.toFixed(1)} bps`}
            borderBottom={false}
          />
        </div>
      </div>
    </Panel>

    <Panel
      code="PATH"
      title="Average Cumulative Post-Event Return Path (bps)"
      caption="Good shape: consistent drift away from 0 bps across forward bars (momentum) or snap-back (reversion)."
    >
      <div className="h-60 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={summary.eventStudy.path}>
            <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
            <XAxis dataKey="step" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
            <YAxis tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
            <ReferenceLine y={0} stroke="var(--t-border)" strokeDasharray="3 3" />
            <Tooltip
              contentStyle={{
                background: 'var(--t-panel)',
                border: '1px solid var(--t-border-strong)',
                fontSize: 11,
                color: 'var(--t-text)',
              }}
            />
            <Line
              type="monotone"
              dataKey="avgBps"
              name="Avg Ret (bps)"
              stroke="#FFA028"
              strokeWidth={2}
              dot={{ fill: '#FFA028', r: 3 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  </div>
);
