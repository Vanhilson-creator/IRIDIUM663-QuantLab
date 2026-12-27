import React from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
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
  Panel,
  SignedValue,
  SmallSampleBanner,
} from '../../components/terminal';
import { PortfolioAnalysis } from '../../core/portfolioEngine';
import { formatCurrency, formatNumber, formatPct } from '../../core/math';

interface ChartPoint {
  day: string;
  equity: number;
  drawdownPct: number;
  gross: number;
  net: number;
}

interface PortfolioChartsAndRiskProps {
  analysis: PortfolioAnalysis;
  chartData: ChartPoint[];
}

type MarginalRiskRow = PortfolioAnalysis['marginalRisk'][number];
type StressRow = PortfolioAnalysis['stressScenarios'][number];

const SERIES_PALETTE = ['#5CC8FF', '#00D26A', '#FFA028', '#F2F2F2', '#FF4D4D'];

export const PortfolioChartsAndRisk: React.FC<PortfolioChartsAndRiskProps> = ({
  analysis,
  chartData,
}) => {
  const stressCols: DataTableColumn<StressRow>[] = [
    { key: 'scenario', label: 'Scenario', render: (s) => <span className="text-[var(--t-text)]">{s.scenario}</span> },
    {
      key: 'adjNet',
      label: 'Adj. Net',
      align: 'right',
      sortable: true,
      sortValue: (s) => s.adjustedNetPnl,
      render: (s) => (
        <SignedValue value={s.adjustedNetPnl} format={(abs) => formatCurrency(abs, false)} className="font-bold" />
      ),
    },
    {
      key: 'adjDd',
      label: 'Adj. DD%',
      align: 'right',
      sortable: true,
      sortValue: (s) => s.adjustedMaxDdPct,
      render: (s) => <span style={{ color: 'var(--t-loss)' }}>{formatPct(s.adjustedMaxDdPct, 2)}</span>,
    },
  ];

  const marginalCols: DataTableColumn<MarginalRiskRow>[] = [
    { key: 'runId', label: 'Run ID', render: (mr) => <span className="text-[var(--t-accent)] font-bold">{mr.runId}</span> },
    { key: 'label', label: 'Leg', render: (mr) => <span className="text-[var(--t-text)]">{mr.label}</span> },
    { key: 'weight', label: 'Weight', align: 'right', sortable: true, sortValue: (mr) => mr.weight, render: (mr) => <span>{mr.weight.toFixed(2)}×</span> },
    { key: 'vol', label: 'Vol %', align: 'right', sortable: true, sortValue: (mr) => mr.standaloneVolPct, render: (mr) => <span className="text-[var(--t-muted)]">{mr.standaloneVolPct.toFixed(2)}%</span> },
    { key: 'sharpe', label: 'Sharpe', align: 'right', sortable: true, sortValue: (mr) => mr.standaloneSharpe, render: (mr) => <span>{formatNumber(mr.standaloneSharpe)}</span> },
    {
      key: 'risk',
      label: 'Component Risk %',
      align: 'right',
      sortable: true,
      sortValue: (mr) => mr.componentRiskPct,
      render: (mr) => {
        const barW = Math.min(100, Math.max(0, Math.abs(mr.componentRiskPct)));
        const barColor =
          mr.componentRiskPct > 50 ? 'var(--t-loss)' : mr.componentRiskPct >= 0 ? 'var(--t-cyan)' : 'var(--t-gain)';
        return (
          <div className="inline-flex items-center gap-2 justify-end">
            <div className="w-16 h-1.5 bg-[var(--t-bg)] border border-[var(--t-rule)] overflow-hidden">
              <div className="h-full" style={{ width: `${barW}%`, backgroundColor: barColor }} />
            </div>
            <span className="font-bold" style={{ color: mr.componentRiskPct > 50 ? 'var(--t-loss)' : mr.componentRiskPct < 0 ? 'var(--t-gain)' : 'var(--t-text)' }}>
              {mr.componentRiskPct.toFixed(1)}%
            </span>
          </div>
        );
      },
    },
    {
      key: 'pnlShare',
      label: 'P&L Share %',
      align: 'right',
      sortable: true,
      sortValue: (mr) => mr.netPnlSharePct,
      render: (mr) => <SignedValue value={mr.netPnlSharePct} decimals={1} suffix="%" className="font-bold" />,
    },
  ];

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <Panel
          code="PORT-EQ"
          title="Aggregate Portfolio Equity Curve (UTC Aligned)"
          caption="Good shape: smoother upward trajectory than individual constituents."
        >
          <div className="h-60 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                <XAxis dataKey="day" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fill: 'var(--t-muted)', fontSize: 10 }}
                  tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
                />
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
                  dataKey="equity"
                  name="Portfolio Equity"
                  stroke="#FFA028"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          code="EXP"
          title="Concurrent Gross vs Net Contracts Exposure"
          caption="Watch for overlapping spikes that concentrate intraday gap risk."
        >
          <div className="h-60 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                <XAxis dataKey="day" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                <YAxis tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--t-panel)',
                    border: '1px solid var(--t-border-strong)',
                    fontSize: 11,
                    color: 'var(--t-text)',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="gross"
                  name="Gross Contracts"
                  stroke="#5CC8FF"
                  fill="#5CC8FF"
                  fillOpacity={0.18}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="net"
                  name="Net Contracts"
                  stroke="#FFA028"
                  fill="#FFA028"
                  fillOpacity={0.12}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
        <Panel code="NORM" title="Normalized Constituent vs. Portfolio Return (%)">
          <div className="h-56 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={analysis.constituentEquitySeries}>
                <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                <XAxis dataKey="day" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                <YAxis
                  tick={{ fill: 'var(--t-muted)', fontSize: 10 }}
                  tickFormatter={(v) => `${v}%`}
                />
                <ReferenceLine y={0} stroke="var(--t-border)" strokeDasharray="3 3" />
                <Tooltip
                  contentStyle={{
                    background: 'var(--t-panel)',
                    border: '1px solid var(--t-border-strong)',
                    fontSize: 11,
                    color: 'var(--t-text)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 10 }} />
                <Line
                  type="monotone"
                  dataKey="portfolio"
                  name="Combined Portfolio"
                  stroke="#FFA028"
                  strokeWidth={2.2}
                  dot={false}
                  isAnimationActive={false}
                />
                {analysis.constituentSeriesKeys.map((sk, idx) => (
                  <Line
                    key={sk.key}
                    type="monotone"
                    dataKey={sk.key}
                    name={sk.label}
                    stroke={SERIES_PALETTE[idx % SERIES_PALETTE.length]}
                    strokeWidth={1.3}
                    strokeDasharray="3 2"
                    dot={false}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          code="RCORR"
          title={
            analysis.rollingCorrelation
              ? `${analysis.rollingCorrelation.windowDays}-Day Rolling Correlation (${analysis.rollingCorrelation.pairLabel})`
              : 'Rolling Pairwise Correlation'
          }
        >
          {analysis.rollingCorrelation ? (
            <div className="h-56 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={analysis.rollingCorrelation.series}>
                  <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                  <XAxis dataKey="day" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                  <YAxis domain={[-1, 1]} tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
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
                    dataKey="corr"
                    name="Pearson ρ"
                    stroke="#5CC8FF"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-56 flex items-center justify-center p-3">
              <SmallSampleBanner
                count={0}
                minRecommended={21}
                insufficient
                reason="Activate at least 2 runs with ≥ 21 overlapping trading days to plot rolling correlation."
              />
            </div>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-2">
        <Panel code="MAT" title="Daily Return Correlation Matrix" bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="term-table font-num">
              <thead>
                <tr>
                  <th>Leg</th>
                  {analysis.correlationLabels.map((l, idx) => (
                    <th key={`${l}-${idx}`} className="text-right">
                      {l}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {analysis.correlationLabels.map((lbl, i) => (
                  <tr key={`${lbl}-${i}`}>
                    <td className="text-[var(--t-text)] font-bold">{lbl}</td>
                    {analysis.correlationMatrix[i].map((v, j) => (
                      <td
                        key={j}
                        className="text-right font-bold"
                        style={{
                          backgroundColor:
                            v === null
                              ? 'transparent'
                              : v >= 0
                              ? `rgba(0,210,106,${Math.min(0.42, Math.abs(v) * 0.38)})`
                              : `rgba(255,77,77,${Math.min(0.42, Math.abs(v) * 0.38)})`,
                        }}
                      >
                        {v !== null ? `${v >= 0 ? '+' : ''}${v.toFixed(2)}` : '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel code="CONC" title="Instrument Concentration">
          <div className="space-y-2.5 font-num text-[11px]">
            {analysis.instrumentConcentration.map((c) => (
              <div key={c.symbol}>
                <div className="flex justify-between items-center mb-1">
                  <span className="text-[var(--t-accent)] font-bold">{c.symbol}</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-[var(--t-muted)]">{c.sharePct.toFixed(1)}%</span>
                    <SignedValue
                      value={c.netPnl}
                      format={(abs) => formatCurrency(abs, false)}
                      className="font-bold"
                    />
                  </span>
                </div>
                <div className="h-1.5 bg-[var(--t-bg)] border border-[var(--t-rule)] overflow-hidden">
                  <div className="h-full bg-[var(--t-accent)]" style={{ width: `${c.sharePct}%` }} />
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel code="STRESS" title="Portfolio Stress Scenarios" bodyClassName="p-0">
          <DataTable
            columns={stressCols}
            rows={analysis.stressScenarios}
            rowKey={(s) => s.scenario}
          />
        </Panel>
      </div>

      <Panel
        code="RISK-CONTRIB"
        title="Marginal Risk Contribution & Sharpe Attribution"
        subtitle={`Portfolio Ann. Vol: ${analysis.portfolioAnnVolPct.toFixed(2)}%`}
        bodyClassName="p-0"
      >
        <DataTable
          columns={marginalCols}
          rows={analysis.marginalRisk}
          rowKey={(mr) => mr.runId}
        />
      </Panel>
    </div>
  );
};
