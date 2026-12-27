import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { formatCurrency, formatPct } from '../../core/math';
import { PropDrawdownMode } from '../../core/propSimEngine';
import {
  CHART_GRID_STROKE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from './analyticsShared';

export interface AnalyticsPropTabProps {
  propAccount: number;
  propTarget: number;
  propMaxDd: number;
  propDailyLoss: number;
  propDdMode: PropDrawdownMode;
  propMaxDays: number;
  propPaths: number;
  onSetAccount: (v: number) => void;
  onSetTarget: (v: number) => void;
  onSetMaxDd: (v: number) => void;
  onSetDailyLoss: (v: number) => void;
  onSetDdMode: (v: PropDrawdownMode) => void;
  onSetMaxDays: (v: number) => void;
  onSetPaths: (v: number) => void;
  propResult: {
    passRatePct: number;
    maxDdBreachPct: number;
    dailyBreachPct: number;
    medianDaysToPass: number | null;
    avgMaxDd: number;
    medianFinalPnl: number;
    tradingDaysSampled: number;
    avgDailyPnl: number;
    bestDayPnl: number;
    worstDayPnl: number;
    p5FinalEquity: number;
    p95FinalEquity: number;
    outcomeBars: Array<{ name: string; pct: number; fill: string }>;
    samplePaths: Array<{ day: number; p1: number; p2: number; p3: number; p4: number; p5: number }>;
  } | null;
}

export const AnalyticsPropTab: React.FC<AnalyticsPropTabProps> = ({
  propAccount,
  propTarget,
  propMaxDd,
  propDailyLoss,
  propDdMode,
  propMaxDays,
  propPaths,
  onSetAccount,
  onSetTarget,
  onSetMaxDd,
  onSetDailyLoss,
  onSetDdMode,
  onSetMaxDays,
  onSetPaths,
  propResult,
}) => (
  <div className="space-y-3">
    <Panel
      code="PROP"
      title="Funded-Account & Drawdown Rule Simulator"
      headerRight={
        <div className="flex flex-wrap gap-1 text-[10px] font-num">
          <button
            type="button"
            onClick={() => {
              onSetAccount(50000);
              onSetTarget(3000);
              onSetMaxDd(2000);
              onSetDailyLoss(1000);
              onSetDdMode('trailing_eod');
            }}
            className="term-btn-secondary py-0.5 px-2 text-[10px]"
          >
            $50K Trailing
          </button>
          <button
            type="button"
            onClick={() => {
              onSetAccount(100000);
              onSetTarget(6000);
              onSetMaxDd(3000);
              onSetDailyLoss(1500);
              onSetDdMode('trailing_eod');
            }}
            className="term-btn-secondary py-0.5 px-2 text-[10px]"
          >
            $100K Trailing
          </button>
          <button
            type="button"
            onClick={() => {
              onSetAccount(100000);
              onSetTarget(8000);
              onSetMaxDd(5000);
              onSetDailyLoss(2500);
              onSetDdMode('static');
            }}
            className="term-btn-secondary py-0.5 px-2 text-[10px]"
          >
            $100K Static
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-7 gap-2.5 text-[10.5px] font-num">
        <div>
          <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">ACCOUNT $</label>
          <input type="number" step={5000} value={propAccount} onChange={(e) => onSetAccount(Math.max(5000, Number(e.target.value)))} className="term-input w-full" />
        </div>
        <div>
          <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">TARGET $</label>
          <input type="number" step={250} value={propTarget} onChange={(e) => onSetTarget(Math.max(100, Number(e.target.value)))} className="term-input w-full" />
        </div>
        <div>
          <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">MAX DD $</label>
          <input type="number" step={250} value={propMaxDd} onChange={(e) => onSetMaxDd(Math.max(100, Number(e.target.value)))} className="term-input w-full" />
        </div>
        <div>
          <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">DAILY LOSS $</label>
          <input type="number" step={100} value={propDailyLoss} onChange={(e) => onSetDailyLoss(Math.max(0, Number(e.target.value)))} className="term-input w-full" />
        </div>
        <div>
          <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">DD RULE</label>
          <select value={propDdMode} onChange={(e) => onSetDdMode(e.target.value as PropDrawdownMode)} className="term-input w-full">
            <option value="trailing_eod">Trailing EOD</option>
            <option value="static">Static Floor</option>
          </select>
        </div>
        <div>
          <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">MAX DAYS</label>
          <input type="number" min={5} max={252} value={propMaxDays} onChange={(e) => onSetMaxDays(Math.max(5, Number(e.target.value)))} className="term-input w-full" />
        </div>
        <div>
          <label className="block text-[9.5px] text-[var(--t-cyan)] font-bold mb-1">MC PATHS</label>
          <select value={propPaths} onChange={(e) => onSetPaths(Number(e.target.value))} className="term-input w-full">
            <option value={400}>400 paths</option>
            <option value={800}>800 paths</option>
            <option value={1500}>1,500 paths</option>
          </select>
        </div>
      </div>
    </Panel>

    {propResult ? (
      <>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-px bg-[var(--t-border)] border border-[var(--t-border)] font-num">
          {[
            { k: 'Pass Rate', v: formatPct(propResult.passRatePct, 1), sub: `Hit +${formatCurrency(propTarget)}`, c: propResult.passRatePct >= 45 ? 'var(--t-gain)' : propResult.passRatePct >= 20 ? 'var(--t-warn)' : 'var(--t-loss)' },
            { k: 'Max DD Breach', v: formatPct(propResult.maxDdBreachPct, 1), sub: propDdMode === 'trailing_eod' ? 'Trailing EOD' : 'Static floor', c: propResult.maxDdBreachPct > 40 ? 'var(--t-loss)' : 'var(--t-warn)' },
            { k: 'Daily Breach', v: formatPct(propResult.dailyBreachPct, 1), sub: `≤ -${formatCurrency(propDailyLoss)}`, c: propResult.dailyBreachPct > 20 ? 'var(--t-loss)' : 'var(--t-text)' },
            { k: 'Median Days', v: propResult.medianDaysToPass !== null ? `${propResult.medianDaysToPass}d` : '—', sub: `of ${propMaxDays}d window`, c: 'var(--t-text)' },
            { k: 'Avg Max DD', v: formatCurrency(propResult.avgMaxDd), sub: `Limit ${formatCurrency(propMaxDd)}`, c: 'var(--t-loss)' },
          ].map((item) => (
            <div key={item.k} className="bg-[var(--t-panel)] px-2.5 py-2">
              <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)]">{item.k}</div>
              <div className="text-[13px] font-bold mt-0.5" style={{ color: item.c }}>{item.v}</div>
              <div className="text-[9.5px] text-[var(--t-muted)]">{item.sub}</div>
            </div>
          ))}
          <div className="bg-[var(--t-panel)] px-2.5 py-2">
            <div className="text-[9.5px] font-bold uppercase text-[var(--t-accent)]">Median Final P&amp;L</div>
            <div className="text-[13px] font-bold mt-0.5">
              <SignedValue value={propResult.medianFinalPnl} format={(abs) => formatCurrency(abs)} />
            </div>
            <div className="text-[9.5px] text-[var(--t-muted)]">{propResult.tradingDaysSampled} days sampled</div>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          <Panel className="xl:col-span-5" code="OUT" title="Evaluation Outcome Probabilities" subtitle={`${propPaths} paths`}>
            <div className="h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={propResult.outcomeBars} layout="vertical" margin={{ top: 6, right: 20, left: 10, bottom: 4 }}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis type="number" domain={[0, 100]} tick={CHART_TICK_STYLE} tickFormatter={(v) => `${v}%`} />
                  <YAxis type="category" dataKey="name" width={115} tick={CHART_TICK_STYLE} />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} formatter={(v: unknown) => [`${Number(v).toFixed(1)}%`, 'Probability']} />
                  <Bar dataKey="pct" isAnimationActive={false}>
                    {propResult.outcomeBars.map((b) => (
                      <Cell key={b.name} fill={b.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
          <Panel
            className="xl:col-span-7"
            code="PATHS"
            title="5 Sample Bootstrapped Evaluation Paths"
            subtitle={`TARGET ${formatCurrency(propAccount + propTarget)} · FLOOR ${formatCurrency(propAccount - propMaxDd)}`}
          >
            <div className="h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={propResult.samplePaths} margin={{ top: 6, right: 12, left: 6, bottom: 4 }}>
                  <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="2 2" />
                  <XAxis dataKey="day" tick={CHART_TICK_STYLE} tickFormatter={(v) => `D${v}`} />
                  <YAxis domain={['auto', 'auto']} tick={CHART_TICK_STYLE} tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`} />
                  <ReferenceLine y={propAccount + propTarget} stroke="var(--t-gain)" strokeDasharray="4 4" />
                  <ReferenceLine y={propAccount - propMaxDd} stroke="var(--t-loss)" strokeDasharray="4 4" />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} formatter={(v: unknown) => formatCurrency(Number(v))} />
                  <Line type="monotone" dataKey="p1" stroke="var(--t-accent)" strokeWidth={1.6} dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="p2" stroke="var(--t-cyan)" strokeWidth={1.3} dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="p3" stroke="var(--t-gain)" strokeWidth={1.3} dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="p4" stroke="var(--t-warn)" strokeWidth={1.2} dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="p5" stroke="var(--t-muted)" strokeWidth={1.1} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </div>

        <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] px-3 py-1.5 text-[10.5px] font-num text-[var(--t-muted)]">
          Sampled from {propResult.tradingDaysSampled} realised ET trading days · Avg day {formatCurrency(propResult.avgDailyPnl, true)} · Best day {formatCurrency(propResult.bestDayPnl, true)} · Worst day {formatCurrency(propResult.worstDayPnl, true)} · P5/P95 final equity {formatCurrency(propResult.p5FinalEquity)} / {formatCurrency(propResult.p95FinalEquity)}
        </div>
      </>
    ) : (
      <SmallSampleBanner
        count={0}
        minRecommended={3}
        insufficient
        reason="Need at least 3 closed trades across ≥ 2 distinct trading days to run the funded-account Monte Carlo simulation."
      />
    )}
  </div>
);
