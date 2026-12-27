import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { MetricRow, Panel, SignedValue, SmallSampleBanner } from '../../components/terminal';
import { formatCurrency, formatPct } from '../../core/math';
import { BacktestRunSummary, DatasetManifest, Instrument } from '../../types/quant';
import { CfdSourceBadge } from './cfdShared';

interface CfdDeskTabProps {
  cfdDatasets: DatasetManifest[];
  cfdInstruments: Instrument[];
  cfdRuns: BacktestRunSummary[];
  cfdGoldenPassed: number;
  cfdGoldenTotal: number;
  onChangeTab: (tab: 'desk' | 'data' | 'specs' | 'btst') => void;
  onInspectDataset: (id: string) => void;
  onOpenAnalytics: (runId: string) => void;
}

export const CfdDeskTab: React.FC<CfdDeskTabProps> = ({
  cfdDatasets,
  cfdInstruments,
  cfdRuns,
  cfdGoldenPassed,
  cfdGoldenTotal,
  onChangeTab,
  onInspectDataset,
  onOpenAnalytics,
}) => (
  <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--t-panel)] border border-[var(--t-border)] px-2.5 py-2">
      <div>
        <div className="flex items-center gap-2">
          <span className="px-1.5 py-0.5 bg-[var(--t-cyan)] text-[var(--t-bg)] text-[9.5px] font-num font-bold">
            CFD DESK
          </span>
          <h1 className="text-[12.5px] font-bold uppercase tracking-[0.04em] text-[var(--t-text)]">
            Spot FX, Metals &amp; OTC CFD Research Environment
          </h1>
        </div>
        <p className="text-[10.5px] text-[var(--t-muted)] mt-0.5">
          Bid/ask execution workspace isolated from futures — Dukascopy &amp; MT5 data, broker contract specs, swap/margin accounting, and spread stress testing.
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => onChangeTab('data')} className="term-btn-secondary">
          + Pull CFD Data
        </button>
        <button type="button" onClick={() => onChangeTab('specs')} className="term-btn-secondary">
          Broker Specs
        </button>
        <button type="button" onClick={() => onChangeTab('btst')} className="term-btn-primary">
          Launch CFD Backtest &lt;GO&gt;
        </button>
      </div>
    </div>

    <Panel code="KPI" title="CFD Desk Status" bodyClassName="p-0">
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-[var(--t-rule)]">
        <div className="px-2.5">
          <MetricRow
            label="CFD Datasets"
            value={String(cfdDatasets.length)}
            sublabel={`${cfdDatasets.reduce((a, d) => a + d.rowCount, 0).toLocaleString()} bars`}
            highlight="cyan"
            borderBottom={false}
          />
        </div>
        <div className="px-2.5">
          <MetricRow
            label="Broker Specs"
            value={String(cfdInstruments.length)}
            sublabel={`${cfdInstruments.filter((i) => (i.contractSize ?? 0) > 0 && (i.pointSize ?? 0) > 0).length} ready`}
            borderBottom={false}
          />
        </div>
        <div className="px-2.5">
          <MetricRow
            label="CFD Runs"
            value={String(cfdRuns.length)}
            sublabel={`${cfdRuns.filter((r) => r.status === 'completed').length} done`}
            borderBottom={false}
          />
        </div>
        <div className="px-2.5">
          <MetricRow
            label="CFD Golden Tests"
            value={
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" />
                {cfdGoldenPassed}/{cfdGoldenTotal}
              </span>
            }
            highlight={cfdGoldenPassed === cfdGoldenTotal ? 'default' : 'warn'}
            borderBottom={false}
          />
        </div>
      </div>
    </Panel>

    {(cfdDatasets.length === 0 || cfdInstruments.length === 0) && (
      <Panel code="INIT" title="Getting Started on the CFD Desk">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 flex flex-col justify-between gap-2">
            <div>
              <div className="font-num text-[10px] text-[var(--t-cyan)] font-bold">STEP 1 · DATA</div>
              <div className="font-bold text-[var(--t-text)] mt-0.5">Pull BID+ASK bars</div>
              <div className="text-[var(--t-muted)] text-[10.5px] mt-1">
                Fetch Dukascopy history (m15, h1, derived M45) or connect your local MT5 terminal.
              </div>
            </div>
            <button type="button" onClick={() => onChangeTab('data')} className="term-btn-secondary w-full">
              Open Data Hub
            </button>
          </div>
          <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 flex flex-col justify-between gap-2">
            <div>
              <div className="font-num text-[10px] text-[var(--t-cyan)] font-bold">STEP 2 · BROKER SPEC</div>
              <div className="font-bold text-[var(--t-text)] mt-0.5">Set contract &amp; swaps</div>
              <div className="text-[var(--t-muted)] text-[10.5px] mt-1">
                Start from an XAUUSD or EURUSD template, or auto-prefill from MT5, then verify leverage &amp; commission.
              </div>
            </div>
            <button type="button" onClick={() => onChangeTab('specs')} className="term-btn-secondary w-full">
              Open Broker Specs
            </button>
          </div>
          <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 flex flex-col justify-between gap-2">
            <div>
              <div className="font-num text-[10px] text-[var(--t-cyan)] font-bold">STEP 3 · STRESS TEST</div>
              <div className="font-bold text-[var(--t-text)] mt-0.5">Run &amp; stress spreads</div>
              <div className="text-[var(--t-muted)] text-[10.5px] mt-1">
                Simulate fractional lots with bid/ask fills, triple-Wed swap, and 1.0× / 1.5× / 2.0× spread comparison.
              </div>
            </div>
            <button type="button" onClick={() => onChangeTab('btst')} className="term-btn-primary w-full">
              Open CFD Backtester
            </button>
          </div>
        </div>
      </Panel>
    )}

    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
      <Panel
        code="DATA"
        title={`CFD Datasets (${cfdDatasets.length})`}
        bodyClassName="p-0"
        headerRight={
          <button type="button" onClick={() => onChangeTab('data')} className="text-[10px] font-bold text-[var(--t-cyan)] hover:underline cursor-pointer">
            MANAGE ALL →
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="term-table font-num">
            <thead>
              <tr>
                <th>Symbol</th>
                <th>TF</th>
                <th>Source</th>
                <th className="text-right">Bars</th>
                <th className="text-right">Q</th>
              </tr>
            </thead>
            <tbody>
              {cfdDatasets.slice(0, 8).map((ds) => (
                <tr key={ds.id}>
                  <td>
                    <button
                      type="button"
                      onClick={() => {
                        onInspectDataset(ds.id);
                        onChangeTab('data');
                      }}
                      className="text-[var(--t-cyan)] font-bold hover:underline cursor-pointer"
                    >
                      {ds.symbol}
                    </button>
                  </td>
                  <td>{ds.timeframe}</td>
                  <td><CfdSourceBadge ds={ds} /></td>
                  <td className="text-right">{ds.rowCount.toLocaleString()}</td>
                  <td className="text-right font-bold" style={{ color: ds.qualityReport.qualityScore >= 85 ? 'var(--t-gain)' : 'var(--t-warn)' }}>
                    {ds.qualityReport.qualityScore}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cfdDatasets.length === 0 && (
            <div className="p-3">
              <SmallSampleBanner count={0} insufficient reason="No CFD datasets yet. Pull XAUUSD / EURUSD in the Data Hub." />
            </div>
          )}
        </div>
      </Panel>

      <Panel
        code="RUNS"
        title={`Recent CFD Backtests (${cfdRuns.length})`}
        bodyClassName="p-0"
        headerRight={
          <button type="button" onClick={() => onChangeTab('btst')} className="text-[10px] font-bold text-[var(--t-cyan)] hover:underline cursor-pointer">
            RUN NEW →
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="term-table font-num">
            <thead>
              <tr>
                <th>Run</th>
                <th>Symbol</th>
                <th className="text-right">Net P&amp;L</th>
                <th className="text-right">PF</th>
                <th className="text-right">DD%</th>
              </tr>
            </thead>
            <tbody>
              {cfdRuns.slice(0, 8).map((r) => (
                <tr key={r.id}>
                  <td>
                    <button
                      type="button"
                      onClick={() => onOpenAnalytics(r.id)}
                      className="text-[var(--t-accent)] font-bold hover:underline cursor-pointer"
                    >
                      {r.id}
                    </button>
                  </td>
                  <td className="text-[var(--t-text)]">{r.symbol} · {r.timeframe}</td>
                  <td className="text-right font-bold">
                    <SignedValue value={r.metrics.netPnl} format={(abs) => formatCurrency(abs, false)} />
                  </td>
                  <td className="text-right">{r.metrics.profitFactorLabel}</td>
                  <td className="text-right" style={{ color: 'var(--t-loss)' }}>
                    {formatPct(r.metrics.maxDrawdownPct, 2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cfdRuns.length === 0 && (
            <div className="p-3">
              <SmallSampleBanner count={0} insufficient reason="No CFD runs yet. Launch one in CFD Backtest." />
            </div>
          )}
        </div>
      </Panel>
    </div>
  </div>
);
