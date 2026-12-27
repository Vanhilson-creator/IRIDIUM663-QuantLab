import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MetricRow, Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { computeResearchSummary } from '../../core/researchEngine';
import { formatNumber } from '../../core/math';
import { DatasetManifest } from '../../types/quant';

type ResearchSummary = ReturnType<typeof computeResearchSummary>;

interface ResearchDistributionsTabProps {
  summary: ResearchSummary;
  dataset?: DatasetManifest;
}

export const ResearchDistributionsTab: React.FC<ResearchDistributionsTabProps> = ({
  summary,
  dataset,
}) => (
  <div className="space-y-2">
    <Panel code="MOM" title="Return Distribution Moments" bodyClassName="p-0">
      <div className="grid grid-cols-2 md:grid-cols-6 divide-x divide-[var(--t-rule)]">
        <div className="px-2">
          <MetricRow
            label="Observations"
            value={summary.nBars.toLocaleString()}
            sublabel={`${dataset?.timeframe || ''}`}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="Mean Return"
            signedValue={summary.meanReturnBps}
            signedFormat={(abs) => `${abs.toFixed(2)} bps`}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="Bar Volatility"
            value={`${summary.stdReturnBps.toFixed(2)} bps`}
            sublabel={`Ann ${summary.annualisedVolPct.toFixed(1)}%`}
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="Skewness"
            value={formatNumber(summary.skew, 2)}
            sublabel="0 = sym"
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="Excess Kurtosis"
            value={formatNumber(summary.kurtosis, 2)}
            sublabel=">0 fat"
            borderBottom={false}
          />
        </div>
        <div className="px-2">
          <MetricRow
            label="Avg Range"
            value={`${summary.avgRangePts.toFixed(2)} pts`}
            sublabel={`${summary.p5ReturnBps.toFixed(0)}/${summary.p95ReturnBps.toFixed(0)}`}
            borderBottom={false}
          />
        </div>
      </div>
    </Panel>

    <div className="grid grid-cols-1 xl:grid-cols-3 gap-2">
      <Panel
        code="HIST"
        title="Bar Return Distribution (bps, clipped 1–99th pct)"
        subtitle={`${dataset?.symbol || ''} · ${dataset?.timeframe || ''} · UTC`}
        caption="Good diagnostic: check skewness and extreme tail bars before choosing fixed stops or normal assumptions."
        className="xl:col-span-2"
      >
        <div className="h-64 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={summary.returnHistogram}>
              <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
              <XAxis dataKey="label" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
              <YAxis tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
              <Tooltip
                contentStyle={{
                  background: 'var(--t-panel)',
                  border: '1px solid var(--t-border-strong)',
                  fontSize: 11,
                  color: 'var(--t-text)',
                }}
              />
              <Bar dataKey="count" name="Bars" isAnimationActive={false}>
                {summary.returnHistogram.map((entry, idx) => (
                  <Cell key={idx} fill={entry.positive ? '#00D26A' : '#FF4D4D'} fillOpacity={0.8} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <Panel
        code="AR1"
        title="Lag-1 Autocorrelation OLS Regression"
        caption="Serial dependence |t| > 1.96 suggests weak momentum (β₁ > 0) or mean reversion (β₁ < 0)."
      >
        {summary.lagRegression ? (
          <div>
            <MetricRow label="Sample Size (n)" value={summary.lagRegression.n.toLocaleString()} />
            <MetricRow
              label="Slope (β₁)"
              value={<SignedValue value={summary.lagRegression.slope} decimals={4} />}
            />
            <MetricRow
              label="95% CI"
              value={`[${summary.lagRegression.ci95Low.toFixed(3)}, ${summary.lagRegression.ci95High.toFixed(3)}]`}
              highlight="cyan"
            />
            <MetricRow
              label="t-Statistic"
              value={summary.lagRegression.tStat.toFixed(2)}
              highlight={Math.abs(summary.lagRegression.tStat) > 1.96 ? 'warn' : 'default'}
            />
            <MetricRow
              label="R²"
              value={summary.lagRegression.rSquared.toFixed(5)}
              borderBottom={false}
            />
          </div>
        ) : (
          <SmallSampleBanner
            count={summary.nBars}
            insufficient
            reason="Requires more observations to fit lag-1 autocorrelation OLS regression."
          />
        )}
        <div className="text-[10px] text-[var(--t-dim)] mt-2 pt-2 border-t border-[var(--t-rule)]">
          Assumes linear homoscedastic errors. Treat small R² values as exploratory evidence only.
        </div>
      </Panel>
    </div>
  </div>
);
