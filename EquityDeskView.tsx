import React, { useMemo, useState } from 'react';
import { PyBacktestView } from '../python/PyBacktestView';
import { useWorkspace } from '../context/WorkspaceContext';
import { Panel } from '../components/terminal';
import { AlpacaPanel } from '../components/AlpacaPanel';
import { EquityBacktestPanel } from '../components/EquityBacktestPanel';
import { EquityUniversePanel } from '../components/EquityUniversePanel';
import { EquityFillJournalPanel, EquityLiveFeedPanel } from '../components/EquityLiveAndJournalPanel';
import { shortHash } from '../core/math';
import { fetchAndBuildAlpacaDataset } from '../core/alpacaAutoPull';
import type { EquityBacktestResult } from '../core/equityBacktestEngine';
import type { DatasetManifest, Instrument } from '../types/quant';

export type EquityTab = 'desk' | 'data' | 'specs' | 'universe' | 'btst' | 'live' | 'journal';

interface EquityDeskViewProps {
  activeTab: EquityTab;
  onChangeTab: (tab: EquityTab) => void;
  onOpenAnalytics?: (runId: string) => void;
  onOpenSummary?: (runId: string) => void;
  onOpenReports?: (runId: string) => void;
}

export function isEquityDataset(ds: DatasetManifest, instruments: Instrument[]): boolean {
  if (ds.provider === 'alpaca') return true;
  const inst = instruments.find((i) => i.id === ds.instrumentId);
  if (inst && (inst.assetClass === 'equity' || inst.assetClass === 'etf')) return true;
  return ds.id.startsWith('DS-EQ');
}

export const EquityDeskView: React.FC<EquityDeskViewProps> = ({
  activeTab,
  onChangeTab,
  onOpenAnalytics,
  onOpenSummary,
  onOpenReports,
}) => {
  const { meta, setActiveDatasetId, updateInstrument, addDataset, pushToast } = useWorkspace();
  const [editingBorrowId, setEditingBorrowId] = useState<string | null>(null);
  const [borrowDraft, setBorrowDraft] = useState<string>('0');
  const [btstMode, setBtstMode] = useState<'equity_engine' | 'custom_rules'>('equity_engine');
  const [lastBtResult, setLastBtResult] = useState<EquityBacktestResult | null>(null);
  const [pullingSym, setPullingSym] = useState<string | null>(null);

  const handleQuickAutoPull = async (sym: string) => {
    const clean = sym.trim().toUpperCase();
    if (!clean || pullingSym) return;
    setPullingSym(clean);
    try {
      const { payload, instrument, manifest, bars } = await fetchAndBuildAlpacaDataset({
        symbol: clean,
        timeframe: '15m',
        range: '1mo',
        feed: 'sip',
        adjustment: 'raw',
        session: 'RTH',
        existingInstruments: meta.instruments,
        existingDatasets: meta.datasets,
      });
      updateInstrument(instrument);
      await addDataset(manifest, bars);
      setActiveDatasetId(manifest.id);
      pushToast(
        `ALPACA SIP AUTO-PULLED: ${clean} (${bars.length} 15m bars · ${payload.corporateActions.length} CA · ${payload.fromCache ? 'cache' : 'live'})`,
        'success'
      );
    } catch (err) {
      pushToast(`ALPACA AUTO-PULL FAILED (${clean}): ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setPullingSym(null);
    }
  };

  const equityInstruments = useMemo(
    () => meta.instruments.filter((i) => i.assetClass === 'equity' || i.assetClass === 'etf'),
    [meta.instruments]
  );

  const equityDatasets = useMemo(
    () => meta.datasets.filter((d) => isEquityDataset(d, meta.instruments)),
    [meta.datasets, meta.instruments]
  );

  const totalActions = useMemo(
    () => equityDatasets.reduce((sum, d) => sum + (d.corporateActions?.length ?? 0), 0),
    [equityDatasets]
  );

  const equityRuns = useMemo(() => {
    const dsIds = new Set(equityDatasets.map((d) => d.id));
    return meta.runs.filter((r) => dsIds.has(r.datasetId));
  }, [meta.runs, equityDatasets]);

  const handleSaveBorrow = (inst: Instrument) => {
    const rate = Math.max(0, Number(borrowDraft) || 0);
    updateInstrument({ ...inst, borrowRateAnnualPct: rate });
    setEditingBorrowId(null);
  };

  return (
    <div className="space-y-3">
      {/* Desk Header */}
      <div className="pb-2 border-b border-[#818CF8]/50 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-[14px] font-bold uppercase tracking-[0.04em] text-[#818CF8]">
            [EQ] US Equities &amp; ETFs Desk
          </h1>
          <p className="text-[11px] font-num text-[var(--t-muted)] mt-0.5">
            Dedicated cash-equity &amp; ETF environment · Alpaca SIP/IEX data · Corporate actions · Reg T / FINRA Rule 4210 intraday margin (no $25k PDT rule).
          </p>
        </div>
        <div className="w-full flex flex-wrap items-center gap-1 border border-[var(--t-border)] bg-[var(--t-titlebar)]">
          {([
            ['desk', 'DESK'],
            ['data', 'ALPACA DATA'],
            ['specs', 'SPECS'],
            ['universe', 'WATCHLISTS & RISK'],
            ['btst', 'BACKTEST'],
            ['live', 'LIVE PAPER FEED'],
            ['journal', 'FILL JOURNAL'],
          ] as Array<[EquityTab, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onChangeTab(id)}
              className={`flex-1 px-2.5 py-1 text-[10px] font-num font-bold uppercase cursor-pointer whitespace-nowrap ${
                activeTab === id
                  ? 'bg-[#818CF8] text-[#000000]'
                  : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'desk' && (
        <div className="space-y-3">
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 font-num">
            <div className="term-card p-2.5">
              <div className="text-[9.5px] uppercase text-[#818CF8] font-bold">Equity / ETF Datasets</div>
              <div className="text-[18px] font-bold text-[var(--t-text)] mt-0.5 tabular-nums">{equityDatasets.length}</div>
              <div className="text-[10px] text-[var(--t-dim)]">Separate from Futures &amp; CFD</div>
            </div>
            <div className="term-card p-2.5">
              <div className="text-[9.5px] uppercase text-[#818CF8] font-bold">Tracked Corporate Actions</div>
              <div className="text-[18px] font-bold text-[var(--t-text)] mt-0.5 tabular-nums">{totalActions}</div>
              <div className="text-[10px] text-[var(--t-dim)]">Splits, dividends &amp; spin-offs</div>
            </div>
            <div className="term-card p-2.5">
              <div className="text-[9.5px] uppercase text-[#818CF8] font-bold">Margin Rule Regime</div>
              <div className="text-[15px] font-bold text-[var(--t-text)] mt-1">Rule 4210 Intraday</div>
              <div className="text-[10px] text-[var(--t-dim)]">$2,000 min · 2x overnight · 4x intraday · No $25k PDT</div>
            </div>
            <div className="term-card p-2.5">
              <div className="text-[9.5px] uppercase text-[#818CF8] font-bold">Equity Backtest Runs</div>
              <div className="text-[18px] font-bold text-[var(--t-text)] mt-0.5 tabular-nums">{equityRuns.length}</div>
              <div className="text-[10px] text-[var(--t-dim)]">Live feed strictly Paper Desk only</div>
            </div>
          </div>

          {/* 1-Click Auto-Pull Selected Ticker (mirrors Futures instant pull) */}
          <div className="border border-[#818CF8]/40 bg-[var(--t-panel)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 font-num text-[10.5px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[#818CF8] font-bold uppercase mr-1">Auto-Pull Ticker (Alpaca SIP):</span>
              {['SPY', 'QQQ', 'IWM', 'AAPL', 'MSFT', 'NVDA'].map((sym) => (
                <button
                  key={sym}
                  type="button"
                  disabled={pullingSym !== null}
                  onClick={() => void handleQuickAutoPull(sym)}
                  className="px-2 py-0.5 border border-[var(--t-border)] hover:border-[#818CF8] text-[var(--t-text)] hover:text-[#818CF8] font-bold cursor-pointer disabled:opacity-50"
                >
                  {pullingSym === sym ? `${sym}...` : sym}
                </button>
              ))}
            </div>
            <span className="text-[10px] text-[var(--t-dim)]">
              Tip: type any ticker (e.g. <strong className="text-[var(--t-text)]">TSLA</strong>) in the top command bar &amp; press GO.
            </span>
          </div>

          {/* Survivorship & Historical Modeling Notice */}
          <div className="border border-[var(--t-warn)]/50 bg-[var(--t-panel-alt)] px-3 py-2 text-[10.5px] font-num text-[var(--t-muted)] space-y-1">
            <div className="font-bold text-[var(--t-warn)] uppercase">
              Survivorship Bias &amp; Historical Bar Limitations
            </div>
            <div>
              Selecting symbols from today&apos;s market excludes delisted/merged stocks. Historical OHLCV bars cannot verify exact LULD halt seconds, historical point-in-time borrow rates/locates, true NBBO bid/ask spreads, or limit-order queue priority.
            </div>
          </div>

          {/* Loaded Equity Datasets */}
          <Panel
            code="EQ-DS"
            title="Loaded US Equity & ETF Datasets"
            bodyClassName="p-0"
            headerRight={
              <button
                type="button"
                onClick={() => onChangeTab('data')}
                className="term-btn-primary py-0.5 px-2.5 text-[9.5px]"
              >
                + DOWNLOAD FROM ALPACA
              </button>
            }
          >
            {equityDatasets.length === 0 ? (
              <div className="p-6 text-center space-y-2 font-num text-[11px] text-[var(--t-muted)]">
                <div className="font-bold text-[#818CF8] uppercase">No US Equity or ETF Datasets Yet</div>
                <div>Open Alpaca Data to download SIP/IEX historical bars with corporate actions and automated quality checks.</div>
                <button
                  type="button"
                  onClick={() => onChangeTab('data')}
                  className="term-btn-primary mt-1"
                >
                  Open Alpaca Data
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="term-table tabular-nums">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>TF</th>
                      <th>Feed</th>
                      <th>Adj</th>
                      <th>Session</th>
                      <th className="text-right">Bars</th>
                      <th className="text-right">CA</th>
                      <th className="text-right">QA</th>
                      <th className="text-right">Hash</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {equityDatasets.map((ds) => (
                      <tr key={ds.id}>
                        <td className="font-bold text-[#818CF8]">{ds.symbol}</td>
                        <td>{ds.timeframe}</td>
                        <td className="uppercase text-[var(--t-cyan)]">{ds.alpacaFeed || '—'}</td>
                        <td>{ds.alpacaAdjustment || '—'}</td>
                        <td>{ds.equitySession || 'RTH'}</td>
                        <td className="text-right">{ds.rowCount.toLocaleString()}</td>
                        <td className="text-right">{ds.corporateActions?.length ?? 0}</td>
                        <td
                          className="text-right font-bold"
                          style={{
                            color:
                              ds.qualityReport.qualityScore >= 85
                                ? 'var(--t-gain)'
                                : 'var(--t-warn)',
                          }}
                        >
                          {ds.qualityReport.qualityScore}
                        </td>
                        <td className="text-right text-[var(--t-dim)]">{shortHash(ds.fingerprint).slice(0, 8)}</td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveDatasetId(ds.id);
                              onChangeTab('btst');
                            }}
                            className="term-btn-secondary py-0.5 px-2 text-[9.5px]"
                          >
                            BACKTEST
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {activeTab === 'data' && (
        <AlpacaPanel
          onSelectDataset={(id) => {
            setActiveDatasetId(id);
            onChangeTab('desk');
          }}
        />
      )}

      {activeTab === 'specs' && (
        <Panel code="SPECS" title="US Equity & ETF Instrument Specifications & Short Borrow Assumptions" bodyClassName="p-0">
          {equityInstruments.length === 0 ? (
            <div className="p-6 text-center font-num text-[11px] text-[var(--t-muted)]">
              No equity or ETF instrument specs saved yet. Download a symbol from Alpaca Data to auto-populate exchange, marginable, shortable, ETB/HTB, and fractionable flags.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="term-table tabular-nums">
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Type</th>
                    <th>Exchange</th>
                    <th>Tick</th>
                    <th>Marginable</th>
                    <th>Shortable</th>
                    <th>ETB / HTB</th>
                    <th>Fractional</th>
                    <th className="text-right">Borrow %/yr</th>
                  </tr>
                </thead>
                <tbody>
                  {equityInstruments.map((inst) => (
                    <tr key={inst.id}>
                      <td className="font-bold text-[#818CF8]">{inst.symbol}</td>
                      <td className="uppercase">{inst.assetClass}</td>
                      <td>{inst.exchange}</td>
                      <td>${inst.tickSize.toFixed(2)}</td>
                      <td>{inst.marginable === false ? 'NO' : 'YES'}</td>
                      <td>{inst.shortable === false ? 'NO' : 'YES'}</td>
                      <td style={{ color: inst.easyToBorrow === false ? 'var(--t-warn)' : 'var(--t-cyan)' }}>
                        {inst.easyToBorrow === false ? 'HTB (Snapshot)' : 'ETB (Snapshot)'}
                      </td>
                      <td>{inst.fractionable ? 'YES' : 'NO'}</td>
                      <td className="text-right">
                        {editingBorrowId === inst.id ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              step="0.25"
                              min="0"
                              value={borrowDraft}
                              onChange={(e) => setBorrowDraft(e.target.value)}
                              className="term-input w-16 text-right py-0 px-1"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveBorrow(inst)}
                              className="term-btn-primary py-0 px-1.5 text-[9px]"
                            >
                              SAVE
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBorrowId(inst.id);
                              setBorrowDraft(String(inst.borrowRateAnnualPct ?? 0));
                            }}
                            className="hover:underline text-[var(--t-text)] cursor-pointer"
                            title="Override assumed annualized short borrow fee %"
                          >
                            {(inst.borrowRateAnnualPct ?? 0).toFixed(2)}%
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="px-3 py-2 border-t border-[var(--t-rule)] text-[10px] font-num text-[var(--t-dim)]">
                Note: ETB/HTB and shortable flags from Alpaca /v2/assets reflect today&apos;s snapshot only, not historical point-in-time borrow availability. On Alpaca, ETB shares carry $0 borrow fee; enter an explicit annual % override above to stress-test HTB short costs.
              </div>
            </div>
          )}
        </Panel>
      )}

      {activeTab === 'btst' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--t-border)] bg-[var(--t-panel-alt)] px-2.5 py-1.5 font-num text-[10px]">
            <span className="text-[var(--t-muted)] uppercase font-bold">Backtest Mode</span>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setBtstMode('equity_engine')}
                className={`px-2.5 py-0.5 font-bold cursor-pointer ${
                  btstMode === 'equity_engine'
                    ? 'bg-[#818CF8] text-[#000000]'
                    : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
                }`}
              >
                EQUITY EXECUTION &amp; RULE 4210
              </button>
              <button
                type="button"
                onClick={() => setBtstMode('custom_rules')}
                className={`px-2.5 py-0.5 font-bold cursor-pointer ${
                  btstMode === 'custom_rules'
                    ? 'bg-[#818CF8] text-[#000000]'
                    : 'text-[var(--t-muted)] hover:text-[var(--t-text)]'
                }`}
              >
                SHARED STRATEGY / CUSTOM RULES
              </button>
            </div>
          </div>
          {btstMode === 'equity_engine' ? (
            <EquityBacktestPanel
              equityDatasets={equityDatasets}
              equityInstruments={equityInstruments}
              onOpenDataTab={() => onChangeTab('data')}
              onResult={setLastBtResult}
              onOpenSummary={onOpenSummary}
              onOpenAnalytics={onOpenAnalytics}
              onOpenReports={onOpenReports}
            />
          ) : (
            <PyBacktestView desk="equity" />
          )}
        </div>
      )}

      {activeTab === 'universe' && (
        <EquityUniversePanel
          equityDatasets={equityDatasets}
          equityInstruments={equityInstruments}
          onOpenDownloadForSymbol={() => onChangeTab('data')}
          onOpenSummary={onOpenSummary}
          onOpenAnalytics={onOpenAnalytics}
        />
      )}

      {activeTab === 'live' && (
        <EquityLiveFeedPanel defaultSymbol={equityDatasets[0]?.symbol || ''} />
      )}

      {activeTab === 'journal' && (
        <EquityFillJournalPanel lastBacktestResult={lastBtResult} />
      )}
    </div>
  );
};
