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
import { CandlestickChart } from '../../components/CandlestickChart';
import {
  DataTable,
  DataTableColumn,
  MetricRow,
  Panel,
  SignedValue,
  SmallSampleBanner,
} from '../../components/terminal';
import { PairsAnalysisResult, PairsTrade } from '../../core/pairsEngine';
import { formatCurrency, formatNumber, formatPct, formatUtcShort } from '../../core/math';
import { Bar as OhlcBar, DatasetManifest } from '../../types/quant';

type PairsResult = PairsAnalysisResult;

const fmtPx = (px: number): string =>
  Math.abs(px) > 0 && Math.abs(px) < 10 ? px.toFixed(5) : px.toFixed(2);

interface ResearchPairsTabProps {
  visibleDatasets: DatasetManifest[];
  pairAId: string;
  setPairAId: (s: string) => void;
  pairBId: string;
  setPairBId: (s: string) => void;
  pairZWindow: number;
  setPairZWindow: (n: number) => void;
  pairEntryZ: number;
  setPairEntryZ: (n: number) => void;
  pairExitZ: number;
  setPairExitZ: (n: number) => void;
  pairStopZ: number;
  setPairStopZ: (n: number) => void;
  pairFee: number;
  setPairFee: (n: number) => void;
  pairsResult: PairsResult | null;
}

export const ResearchPairsTab: React.FC<ResearchPairsTabProps> = ({
  visibleDatasets,
  pairAId,
  setPairAId,
  pairBId,
  setPairBId,
  pairZWindow,
  setPairZWindow,
  pairEntryZ,
  setPairEntryZ,
  pairExitZ,
  setPairExitZ,
  pairStopZ,
  setPairStopZ,
  pairFee,
  setPairFee,
  pairsResult,
}) => {
  const tradeCols: DataTableColumn<PairsTrade>[] = [
    { key: 'id', label: 'ID', render: (t) => <span className="text-[var(--t-accent)] font-bold">{t.id}</span> },
    {
      key: 'dir',
      label: 'Direction',
      render: (t) => (
        <span style={{ color: t.direction === 'long_spread' ? 'var(--t-gain)' : 'var(--t-loss)' }}>
          {t.direction === 'long_spread' ? '▲ LONG A/SHORT B' : '▼ SHORT A/LONG B'}
        </span>
      ),
    },
    { key: 'in', label: 'Entry UTC', render: (t) => <span className="text-[var(--t-muted)]">{formatUtcShort(t.entryTimeUtc)}</span> },
    { key: 'out', label: 'Exit UTC', render: (t) => <span className="text-[var(--t-muted)]">{formatUtcShort(t.exitTimeUtc)}</span> },
    { key: 'ez', label: 'Entry Z', align: 'right', sortValue: (t) => t.entryZ, sortable: true, render: (t) => <span>{t.entryZ.toFixed(2)}</span> },
    { key: 'xz', label: 'Exit Z', align: 'right', sortValue: (t) => t.exitZ, sortable: true, render: (t) => <span>{t.exitZ.toFixed(2)}</span> },
    { key: 'hold', label: 'Hold', align: 'right', sortValue: (t) => t.holdingBars, sortable: true, render: (t) => <span>{t.holdingBars}</span> },
    {
      key: 'pnl',
      label: 'Net P&L',
      align: 'right',
      sortValue: (t) => t.netPnl,
      sortable: true,
      render: (t) => <SignedValue value={t.netPnl} format={(abs) => formatCurrency(abs, false)} className="font-bold" />,
    },
    { key: 'reason', label: 'Reason', render: (t) => <span className="text-[var(--t-muted)]">{t.exitReason}</span> },
  ];

  return (
    <div className="space-y-2">
      <Panel
        code="PAIRS"
        title="Statistical Arbitrage · OLS Hedge Ratio & Z-Score Backtest"
        subtitle="Strict UTC inner join · Signal T → Fill T+1"
      >
        <div className="grid grid-cols-2 md:grid-cols-7 gap-2">
          <div className="col-span-2 md:col-span-1">
            <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Leg A (Y)</label>
            <select value={pairAId} onChange={(e) => setPairAId(e.target.value)} className="term-input w-full">
              {visibleDatasets.map((d) => (
                <option key={d.id} value={d.id}>{d.symbol} {d.timeframe}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2 md:col-span-1">
            <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Leg B (X)</label>
            <select value={pairBId} onChange={(e) => setPairBId(e.target.value)} className="term-input w-full">
              {visibleDatasets.map((d) => (
                <option key={d.id} value={d.id}>{d.symbol} {d.timeframe}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Z-Window</label>
            <input type="number" min={15} max={180} value={pairZWindow} onChange={(e) => setPairZWindow(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Entry ±Z</label>
            <input type="number" min={0.5} max={4} step={0.25} value={pairEntryZ} onChange={(e) => setPairEntryZ(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Exit ±Z</label>
            <input type="number" min={0} max={2} step={0.1} value={pairExitZ} onChange={(e) => setPairExitZ(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Stop ±Z</label>
            <input type="number" min={2} max={6} step={0.25} value={pairStopZ} onChange={(e) => setPairStopZ(Number(e.target.value))} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-cyan)] mb-1">Fee / Leg ($)</label>
            <input type="number" min={0} max={25} step={0.25} value={pairFee} onChange={(e) => setPairFee(Number(e.target.value))} className="term-input w-full" />
          </div>
        </div>
      </Panel>

      {pairsResult ? (
        <>
          <Panel code="STAT" title="Cointegration & Two-Leg Summary" bodyClassName="p-0">
            <div className="grid grid-cols-2 md:grid-cols-6 divide-x divide-[var(--t-rule)]">
              <div className="px-2">
                <MetricRow
                  label="Verdict"
                  value={pairsResult.verdict.replace('_', ' ')}
                  sublabel={`t=${pairsResult.adfTStat.toFixed(2)}`}
                  highlight={pairsResult.verdict === 'MEAN_REVERTING' ? 'default' : 'warn'}
                  borderBottom={false}
                />
              </div>
              <div className="px-2">
                <MetricRow
                  label="OLS Hedge β"
                  value={pairsResult.hedgeBeta.toFixed(4)}
                  sublabel={`ρ ${pairsResult.pearsonCorr.toFixed(2)}`}
                  borderBottom={false}
                />
              </div>
              <div className="px-2">
                <MetricRow
                  label="Half-Life"
                  value={pairsResult.halfLifeBars !== null ? `${pairsResult.halfLifeBars}b` : '∞'}
                  sublabel={`n=${pairsResult.alignedCount}`}
                  borderBottom={false}
                />
              </div>
              <div className="px-2">
                <MetricRow
                  label="Current Z"
                  value={`${pairsResult.currentZ >= 0 ? '+' : ''}${pairsResult.currentZ.toFixed(2)}σ`}
                  highlight={Math.abs(pairsResult.currentZ) >= pairEntryZ ? 'warn' : 'default'}
                  borderBottom={false}
                />
              </div>
              <div className="px-2">
                <MetricRow
                  label="Pairs Net P&L"
                  signedValue={pairsResult.metrics.netPnl}
                  signedFormat={(abs) => formatCurrency(abs, false)}
                  sublabel={`SR ${formatNumber(pairsResult.metrics.sharpeRatio)}`}
                  borderBottom={false}
                />
              </div>
              <div className="px-2">
                <MetricRow
                  label="Win % / DD"
                  value={`${pairsResult.metrics.winRatePct.toFixed(1)}%`}
                  sublabel={`DD ${formatPct(pairsResult.metrics.maxDrawdownPct, 1)}`}
                  borderBottom={false}
                />
              </div>
            </div>
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
            <Panel code="Z" title={`Rolling Spread Z-Score (${pairZWindow}-bar)`}>
              <div className="h-60 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={pairsResult.series.slice(-260).map((s) => ({
                      t: s.timestampUtc.slice(5, 16).replace('T', ' '),
                      z: s.zScore,
                    }))}
                  >
                    <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                    <XAxis dataKey="t" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                    <YAxis domain={['auto', 'auto']} tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                    <ReferenceLine y={0} stroke="var(--t-border)" />
                    <ReferenceLine y={pairEntryZ} stroke="#FF4D4D" strokeDasharray="3 3" />
                    <ReferenceLine y={-pairEntryZ} stroke="#00D26A" strokeDasharray="3 3" />
                    <Tooltip contentStyle={{ background: 'var(--t-panel)', border: '1px solid var(--t-border-strong)', fontSize: 11, color: 'var(--t-text)' }} />
                    <Line type="monotone" dataKey="z" name="Spread Z" stroke="#5CC8FF" strokeWidth={1.8} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel code="EQ" title="Two-Leg Pairs Equity Curve ($50K Notional)">
              <div className="h-60 bg-[var(--t-bg)] border border-[var(--t-rule)] p-1">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={pairsResult.equityCurve}>
                    <CartesianGrid stroke="var(--t-rule)" strokeDasharray="2 2" />
                    <XAxis dataKey="label" tick={{ fill: 'var(--t-muted)', fontSize: 10 }} />
                    <YAxis domain={['auto', 'auto']} tick={{ fill: 'var(--t-muted)', fontSize: 10 }} tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`} />
                    <ReferenceLine y={50_000} stroke="var(--t-border)" strokeDasharray="3 3" />
                    <Tooltip contentStyle={{ background: 'var(--t-panel)', border: '1px solid var(--t-border-strong)', fontSize: 11, color: 'var(--t-text)' }} />
                    <Line type="monotone" dataKey="equity" name="Pairs Equity" stroke="#FFA028" strokeWidth={2} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <Panel
            code="BLOT"
            title={`Pairs Trade Ledger (${pairsResult.trades.length})`}
            subtitle={`Avg hold: ${pairsResult.metrics.avgHoldBars} bars`}
            bodyClassName="p-0"
          >
            <DataTable
              columns={tradeCols}
              rows={pairsResult.trades.slice(-50).reverse()}
              rowKey={(t) => t.id}
              maxHeight="224px"
              emptyMessage="INSUFFICIENT DATA (n=0) — no pairs trades triggered."
            />
          </Panel>
        </>
      ) : (
        <SmallSampleBanner
          count={0}
          minRecommended={pairZWindow + 10}
          insufficient
          reason={`Select two datasets with at least ${pairZWindow + 10} overlapping UTC timestamps (e.g. MES 15m & MNQ 15m).`}
        />
      )}
    </div>
  );
};

interface ResearchQuadTabProps {
  visibleDatasets: DatasetManifest[];
  quadIds: [string, string, string, string];
  setQuadIds: React.Dispatch<React.SetStateAction<[string, string, string, string]>>;
  quadBars: Record<string, OhlcBar[]>;
}

export const ResearchQuadTab: React.FC<ResearchQuadTabProps> = ({
  visibleDatasets,
  quadIds,
  setQuadIds,
  quadBars,
}) => (
  <Panel
    code="QUAD"
    title="2×2 Multi-Market Desk · 4 Independent Charts"
    subtitle="Independent EMA / VWAP / BB / VOL toggles"
    bodyClassName="p-0"
  >
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-px bg-[var(--t-border)]">
      {quadIds.map((dsId, slotIdx) => {
        const slotDs = visibleDatasets.find((d) => d.id === dsId) || visibleDatasets[0];
        const slotBars = (slotDs ? quadBars[slotDs.id] : []) || [];
        const lastBar = slotBars[slotBars.length - 1];
        const prevBar = slotBars[Math.max(0, slotBars.length - 2)];
        const chgPct =
          lastBar && prevBar && prevBar.close > 0
            ? ((lastBar.close - prevBar.close) / prevBar.close) * 100
            : 0;
        return (
          <div key={`quad-${slotIdx}`} className="bg-[var(--t-bg)] min-w-0">
            {slotDs ? (
              <CandlestickChart
                bars={slotBars.slice(-240)}
                symbol={slotDs.symbol}
                timeframe={slotDs.timeframe}
                timezone={slotDs.timezone}
                sourceLabel={`PANE ${slotIdx + 1} · ${slotDs.sourceType === 'imported' ? 'FEED/CSV' : 'SYNTH'} · ${lastBar ? `${fmtPx(lastBar.close)} (${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%)` : 'LOADING'}`}
                height={270}
                maximizedRows={2}
                defaultEma={slotIdx === 0 || slotIdx === 2}
                defaultVwap={slotIdx === 1}
                defaultBb={slotIdx === 3}
                headerRight={
                  <select
                    value={slotDs.id}
                    onChange={(e) => {
                      const val = e.target.value;
                      setQuadIds((prev) => {
                        const next: [string, string, string, string] = [...prev] as [string, string, string, string];
                        next[slotIdx] = val;
                        return next;
                      });
                    }}
                    className="term-input text-[10px] py-0.5 max-w-[175px]"
                    aria-label={`Select dataset for chart pane ${slotIdx + 1}`}
                  >
                    {visibleDatasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.symbol} {d.timeframe} · {d.name.slice(0, 18)}
                      </option>
                    ))}
                  </select>
                }
              />
            ) : (
              <div className="h-[310px] flex items-center justify-center p-4">
                <SmallSampleBanner count={0} insufficient reason="No dataset available for this pane." />
              </div>
            )}
          </div>
        );
      })}
    </div>
  </Panel>
);
