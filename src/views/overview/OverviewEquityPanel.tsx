import React from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { BacktestRunSummary } from '../../types/quant';

const RUN_COLORS = ['#FFA028', '#5CC8FF', '#00D26A', '#F2F2F2', '#FF4D4D', '#A7B1BE'];

interface OverviewEquityPanelProps {
  curveMode: 'return' | 'drawdown';
  setCurveMode: (mode: 'return' | 'drawdown') => void;
  curveRuns: BacktestRunSummary[];
  comparisonData: Array<Record<string, string | number>>;
  onOpenRun: (runId: string) => void;
}

export const OverviewEquityPanel: React.FC<OverviewEquityPanelProps> = ({
  curveMode,
  setCurveMode,
  curveRuns,
  comparisonData,
  onOpenRun,
}) => (
  <Panel
    code="EQ"
    title={curveMode === 'return' ? 'Strategy Return Overlay %' : 'Underwater Drawdown %'}
    bodyClassName="p-0"
    className="xl:col-span-5"
    caption="Good shape: steady upward slope with shallow, brief drawdowns across independent runs."
    headerRight={
      <div className="flex items-center border border-[var(--t-border)]">
        <button
          type="button"
          onClick={() => setCurveMode('return')}
          className={`px-2 py-0.5 text-[9.5px] font-bold cursor-pointer ${
            curveMode === 'return'
              ? 'bg-[var(--t-accent)] text-[var(--t-accent-text)]'
              : 'bg-[var(--t-panel-alt)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
          }`}
        >
          RET%
        </button>
        <button
          type="button"
          onClick={() => setCurveMode('drawdown')}
          className={`px-2 py-0.5 text-[9.5px] font-bold cursor-pointer ${
            curveMode === 'drawdown'
              ? 'bg-[var(--t-loss)] text-[var(--t-bg)]'
              : 'bg-[var(--t-panel-alt)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
          }`}
        >
          DD%
        </button>
      </div>
    }
  >
    <div className="px-2 py-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 bg-[var(--t-panel-alt)] border-b border-[var(--t-rule)] text-[9.5px]">
      {curveRuns.map((r, i) => (
        <button
          key={r.id}
          type="button"
          onClick={() => onOpenRun(r.id)}
          className="inline-flex items-center gap-1 text-[var(--t-muted)] hover:text-[var(--t-text)] cursor-pointer"
        >
          <span
            className="w-2.5 h-[2px]"
            style={{ backgroundColor: RUN_COLORS[i % RUN_COLORS.length] }}
          />
          <span>{r.id}</span>
          <SignedValue
            value={r.metrics.returnPct}
            suffix="%"
            decimals={2}
            className="font-bold text-[9.5px]"
          />
        </button>
      ))}
    </div>
    <div className="h-[220px] p-1.5 bg-[var(--t-bg)]">
      {comparisonData.length > 0 ? (
        <ResponsiveContainer width="100%" height="100%">
          {curveMode === 'return' ? (
            <LineChart data={comparisonData} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid stroke="var(--t-rule)" />
              <XAxis dataKey="day" tick={{ fill: 'var(--t-muted)', fontSize: 9.5 }} />
              <YAxis tick={{ fill: 'var(--t-muted)', fontSize: 9.5 }} tickFormatter={(v) => `${v}%`} />
              <ReferenceLine y={0} stroke="var(--t-border)" strokeDasharray="3 3" />
              <Tooltip
                contentStyle={{
                  background: 'var(--t-panel)',
                  border: '1px solid var(--t-border-strong)',
                  fontSize: 10.5,
                  color: 'var(--t-text)',
                }}
                formatter={(val: unknown) => [`${Number(val).toFixed(2)}%`, '']}
              />
              {curveRuns.map((r, i) => (
                <Line
                  key={r.id}
                  type="monotone"
                  dataKey={`ret_${r.id}`}
                  name={r.label}
                  stroke={RUN_COLORS[i % RUN_COLORS.length]}
                  strokeWidth={i === 0 ? 1.8 : 1.3}
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          ) : (
            <AreaChart data={comparisonData} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid stroke="var(--t-rule)" />
              <XAxis dataKey="day" tick={{ fill: 'var(--t-muted)', fontSize: 9.5 }} />
              <YAxis tick={{ fill: 'var(--t-muted)', fontSize: 9.5 }} tickFormatter={(v) => `${v}%`} />
              <ReferenceLine y={0} stroke="var(--t-border)" />
              <Tooltip
                contentStyle={{
                  background: 'var(--t-panel)',
                  border: '1px solid var(--t-loss)',
                  fontSize: 10.5,
                  color: 'var(--t-text)',
                }}
                formatter={(val: unknown) => [`${Number(val).toFixed(2)}%`, '']}
              />
              {curveRuns.map((r, i) => (
                <Area
                  key={r.id}
                  type="monotone"
                  dataKey={`dd_${r.id}`}
                  name={r.label}
                  stroke={RUN_COLORS[i % RUN_COLORS.length]}
                  fill={RUN_COLORS[i % RUN_COLORS.length]}
                  fillOpacity={0.12}
                  strokeWidth={1.4}
                  isAnimationActive={false}
                />
              ))}
            </AreaChart>
          )}
        </ResponsiveContainer>
      ) : (
        <div className="h-full flex items-center justify-center p-3">
          <SmallSampleBanner
            count={0}
            insufficient
            reason="No completed backtest equity curves loaded yet."
          />
        </div>
      )}
    </div>
  </Panel>
);
