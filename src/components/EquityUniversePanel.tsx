import React, { useMemo, useState } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { Panel } from './terminal';
import {
  computeEquityPortfolioRisk,
  runEquityPortfolioBacktest,
  SURVIVORSHIP_BIAS_WARNING,
  type EquityPortfolioBacktestResult,
  type EquityPortfolioPositionInput,
  type EquityWatchlist,
} from '../core/equityPortfolioAndJournal';
import type { EquityStrategyId } from '../core/equityBacktestEngine';
import { equityPortfolioResultToStandardRun } from '../core/equityRunAdapter';
import { getOrCreateHoldoutLock } from '../core/analytics/holdoutLock';
import { formatCurrency } from '../core/math';
import type { DatasetManifest, Instrument } from '../types/quant';

const STORAGE_KEY = 'iridium663_equity_watchlists_v1';

function loadWatchlists(): EquityWatchlist[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveWatchlists(list: EquityWatchlist[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

interface EquityUniversePanelProps {
  equityDatasets: DatasetManifest[];
  equityInstruments: Instrument[];
  onOpenDownloadForSymbol?: () => void;
  onOpenSummary?: (runId: string) => void;
  onOpenAnalytics?: (runId: string) => void;
}

export const EquityUniversePanel: React.FC<EquityUniversePanelProps> = ({
  equityDatasets,
  equityInstruments,
  onOpenDownloadForSymbol,
  onOpenSummary,
  onOpenAnalytics,
}) => {
  const { getBars, saveExternalRun, pushToast } = useWorkspace();
  const [watchlists, setWatchlists] = useState<EquityWatchlist[]>(() => loadWatchlists());
  const [wlName, setWlName] = useState('');
  const [wlSymbols, setWlSymbols] = useState('');
  const [accountEquity, setAccountEquity] = useState(25000);
  const [concLimitPct, setConcLimitPct] = useState(25);
  const [positions, setPositions] = useState<EquityPortfolioPositionInput[]>([]);
  const [posSym, setPosSym] = useState('');
  const [posShares, setPosShares] = useState('100');
  const [posPrice, setPosPrice] = useState('');

  // Portfolio backtest state (enforces every symbol's sealed Holdout Lock)
  const [selectedDsIds, setSelectedDsIds] = useState<string[]>(() => equityDatasets.map((d) => d.id));
  const [portStrategy, setPortStrategy] = useState<EquityStrategyId>('sma_cross');
  const [portRunning, setPortRunning] = useState(false);
  const [portResult, setPortResult] = useState<EquityPortfolioBacktestResult | null>(null);
  const [portRunId, setPortRunId] = useState<string | null>(null);

  const toggleDsId = (id: string) => {
    setSelectedDsIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleRunPortfolio = async () => {
    const chosen = equityDatasets.filter((d) => selectedDsIds.includes(d.id));
    if (chosen.length === 0) {
      pushToast('Select at least one equity dataset for the portfolio backtest.', 'warning');
      return;
    }
    setPortRunning(true);
    try {
      const legs = await Promise.all(
        chosen.map(async (ds) => ({
          datasetId: ds.id,
          symbol: ds.symbol,
          timeframe: ds.timeframe,
          bars: await getBars(ds.id),
          corporateActions: ds.corporateActions ?? [],
          assetFlags: ds.equityAssetFlags ?? null,
          instrument: equityInstruments.find((i) => i.id === ds.instrumentId) ?? null,
          holdoutLock: getOrCreateHoldoutLock(ds.id),
        }))
      );
      const res = runEquityPortfolioBacktest({
        legs,
        startingCapital: accountEquity,
        strategyId: portStrategy,
      });
      setPortResult(res);
      const primaryDataset = chosen[0];
      const primaryInst: Instrument = equityInstruments.find((i) => i.id === primaryDataset.instrumentId) ?? {
        id: primaryDataset.instrumentId,
        symbol: primaryDataset.symbol,
        root: primaryDataset.symbol,
        name: primaryDataset.symbol,
        exchange: 'US',
        assetClass: 'equity',
        currency: 'USD',
        multiplier: 1,
        tickSize: 0.01,
        tickValue: 0.01,
        defaultCommissionPerSide: 0,
        defaultExchangeFeePerSide: 0,
        rthStartEt: '09:30',
        rthEndEt: '16:00',
        rollPolicy: 'None',
        timezone: 'America/New_York',
      };
      const canonical = equityPortfolioResultToStandardRun({
        portfolio: res,
        primaryDataset,
        primaryInstrument: primaryInst,
        strategyName: portStrategy.toUpperCase(),
      });
      await saveExternalRun(canonical.summary, canonical.artifacts);
      setPortRunId(canonical.summary.id);
      if (res.status === 'failed') {
        pushToast(`PORTFOLIO BLOCKED: ${res.errorMessage}`, 'error');
      } else {
        pushToast(
          `SAVED PORTFOLIO ${canonical.summary.id}: ${res.legs.length} sym · NET ${formatCurrency(res.netPnl, true)}${res.holdoutEnforced ? ` · HOLDOUT EXCL ${res.holdoutExcludedCount} bars` : ''}`,
          'success'
        );
      }
    } catch (err) {
      pushToast(`Portfolio backtest failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setPortRunning(false);
    }
  };

  const handleAddWatchlist = (e: React.FormEvent) => {
    e.preventDefault();
    const syms = Array.from(
      new Set(
        wlSymbols
          .split(/[\s,;]+/)
          .map((s) => s.trim().toUpperCase())
          .filter((s) => /^[A-Z][A-Z0-9.\-]{0,11}$/.test(s))
      )
    );
    if (!wlName.trim() || syms.length === 0) return;
    const next: EquityWatchlist[] = [
      {
        id: `WL-${Date.now()}`,
        name: wlName.trim(),
        symbols: syms,
        createdAtUtc: new Date().toISOString(),
      },
      ...watchlists,
    ];
    setWatchlists(next);
    saveWatchlists(next);
    setWlName('');
    setWlSymbols('');
  };

  const handleDeleteWatchlist = (id: string) => {
    const next = watchlists.filter((w) => w.id !== id);
    setWatchlists(next);
    saveWatchlists(next);
  };

  const handleAddPosition = (e: React.FormEvent) => {
    e.preventDefault();
    const sym = posSym.trim().toUpperCase();
    const sh = Number(posShares);
    const px = Number(posPrice);
    if (!sym || !Number.isFinite(sh) || sh === 0 || !Number.isFinite(px) || px <= 0) return;
    setPositions((prev) => [...prev.filter((p) => p.symbol !== sym), { symbol: sym, shares: sh, lastPrice: px }]);
    setPosSym('');
    setPosPrice('');
  };

  const risk = useMemo(
    () =>
      computeEquityPortfolioRisk({
        accountEquity,
        positions,
        instruments: equityInstruments,
        overnightLeverage: 2.0,
        intradayLeverage: 4.0,
        concentrationLimitPct: concLimitPct,
      }),
    [accountEquity, positions, equityInstruments, concLimitPct]
  );

  return (
    <div className="space-y-3">
      {/* Persistent Survivorship Bias Warning */}
      <div className="border border-[var(--t-warn)]/70 bg-[var(--t-panel-alt)] px-3 py-2 text-[10.5px] font-num text-[var(--t-warn)]">
        {SURVIVORSHIP_BIAS_WARNING}
      </div>

      {/* Watchlist Builder */}
      <Panel
        code="EQ-WL"
        title="Equity & ETF Watchlists (Single Symbol or Multi-Symbol Universe)"
        headerRight={
          onOpenDownloadForSymbol && (
            <button type="button" onClick={onOpenDownloadForSymbol} className="term-btn-secondary py-0.5 px-2 text-[9.5px]">
              + DOWNLOAD SYMBOLS
            </button>
          )
        }
      >
        <form onSubmit={handleAddWatchlist} className="grid grid-cols-1 md:grid-cols-12 gap-2 text-[10.5px] font-num mb-3">
          <input
            value={wlName}
            onChange={(e) => setWlName(e.target.value)}
            placeholder="Watchlist name (e.g. Core ETFs)"
            className="term-input md:col-span-3"
          />
          <input
            value={wlSymbols}
            onChange={(e) => setWlSymbols(e.target.value)}
            placeholder="Symbols comma-separated (e.g. SPY, QQQ, IWM)"
            className="term-input md:col-span-7 uppercase"
          />
          <button type="submit" className="term-btn-primary md:col-span-2 font-bold">
            SAVE WATCHLIST
          </button>
        </form>

        {watchlists.length === 0 ? (
          <div className="py-4 text-center font-num text-[11px] text-[var(--t-muted)]">
            No saved equity watchlists yet. Create a single-symbol or multi-symbol list above (loaded datasets: {equityDatasets.length}).
          </div>
        ) : (
          <div className="divide-y divide-[var(--t-rule)] border border-[var(--t-rule)]">
            {watchlists.map((wl) => (
              <div key={wl.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-num">
                <div className="space-y-0.5">
                  <div className="font-bold text-[#818CF8]">
                    {wl.name} <span className="text-[var(--t-dim)] font-normal">({wl.symbols.length} symbols)</span>
                  </div>
                  <div className="text-[var(--t-text)]">{wl.symbols.join(' · ')}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteWatchlist(wl.id)}
                  className="term-btn-secondary py-0.5 px-2 text-[9.5px]"
                >
                  REMOVE
                </button>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {/* Portfolio-Level Risk & Rule 4210 Combined Buying Power */}
      <Panel code="EQ-RISK" title="Portfolio-Level Risk & Rule 4210 Combined Buying Power (No $25k PDT Rule)">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-[10.5px] font-num mb-3">
          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Account Equity ($)</span>
            <input
              type="number"
              min="0"
              step="1000"
              value={accountEquity}
              onChange={(e) => setAccountEquity(Math.max(0, Number(e.target.value) || 0))}
              className="term-input text-right tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Max Name Conc %</span>
            <input
              type="number"
              min="1"
              max="100"
              step="5"
              value={concLimitPct}
              onChange={(e) => setConcLimitPct(Math.max(1, Number(e.target.value) || 25))}
              className="term-input text-right tabular-nums"
            />
          </label>
          <form onSubmit={handleAddPosition} className="col-span-2 md:col-span-4 grid grid-cols-4 gap-2 items-end">
            <input
              value={posSym}
              onChange={(e) => setPosSym(e.target.value.toUpperCase())}
              placeholder="Symbol"
              className="term-input uppercase"
            />
            <input
              type="number"
              step="any"
              value={posShares}
              onChange={(e) => setPosShares(e.target.value)}
              placeholder="Shares (+/-)"
              className="term-input text-right"
            />
            <input
              type="number"
              step="0.01"
              value={posPrice}
              onChange={(e) => setPosPrice(e.target.value)}
              placeholder="Price ($)"
              className="term-input text-right"
            />
            <button type="submit" className="term-btn-primary font-bold">
              + ADD LEG
            </button>
          </form>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 mb-3 font-num">
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Gross Exposure</div>
            <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">{formatCurrency(risk.grossExposure)}</div>
            <div className="text-[9.5px] text-[var(--t-dim)]">{risk.grossLeverage.toFixed(2)}x leverage</div>
          </div>
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Net Exposure</div>
            <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">{formatCurrency(risk.netExposure, true)}</div>
            <div className="text-[9.5px] text-[var(--t-dim)]">L {formatCurrency(risk.longExposure)} / S {formatCurrency(risk.shortExposure)}</div>
          </div>
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[#818CF8]">Intraday BP (4x)</div>
            <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">{formatCurrency(risk.intradayBuyingPower)}</div>
            <div className="text-[9.5px] text-[var(--t-dim)]">Rem {formatCurrency(risk.intradayRemaining)}</div>
          </div>
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Overnight BP (2x)</div>
            <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">{formatCurrency(risk.overnightBuyingPower)}</div>
            <div className="text-[9.5px] text-[var(--t-dim)]">Rem {formatCurrency(risk.overnightRemaining)}</div>
          </div>
          <div className="term-card p-2">
            <div className="text-[9px] uppercase text-[var(--t-muted)]">Concentration</div>
            <div
              className="text-[14px] font-bold tabular-nums"
              style={{ color: risk.concentrationBreaches.length > 0 ? 'var(--t-loss)' : 'var(--t-gain)' }}
            >
              {risk.maxPositionSymbol ? `${risk.maxPositionSymbol} ${risk.maxPositionPctOfEquity.toFixed(1)}%` : '0.0%'}
            </div>
            <div className="text-[9.5px] text-[var(--t-dim)]">Cap {risk.concentrationLimitPct}%</div>
          </div>
        </div>

        {risk.concentrationBreaches.length > 0 && (
          <div className="mb-2 border border-[var(--t-loss)]/60 bg-[var(--t-panel-alt)] px-2.5 py-1.5 text-[10px] font-num text-[var(--t-loss)]">
            CONCENTRATION BREACH: {risk.concentrationBreaches.join(' · ')}
          </div>
        )}

        {risk.positions.length > 0 && (
          <div className="overflow-x-auto border border-[var(--t-rule)]">
            <table className="term-table tabular-nums">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th className="text-right">Shares</th>
                  <th className="text-right">Last Price</th>
                  <th className="text-right">Notional</th>
                  <th className="text-right">% of Equity</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {risk.positions.map((p) => (
                  <tr key={p.symbol}>
                    <td className="font-bold text-[#818CF8]">{p.symbol}</td>
                    <td className="text-right">{p.shares}</td>
                    <td className="text-right">${p.lastPrice.toFixed(2)}</td>
                    <td className="text-right">{formatCurrency(p.notional, true)}</td>
                    <td className="text-right">{p.weightPctOfEquity.toFixed(1)}%</td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() => setPositions((prev) => prev.filter((x) => x.symbol !== p.symbol))}
                        className="text-[var(--t-dim)] hover:text-[var(--t-loss)] cursor-pointer text-[10px]"
                      >
                        DEL
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Multi-Symbol Equity Portfolio Backtest (enforces sealed Holdout Lock per symbol) */}
      <Panel
        code="EQ-PORT"
        title="Multi-Symbol Equity Portfolio Backtest (Sealed Holdout Enforced)"
        headerRight={
          <span className="font-num text-[9.5px] text-[#818CF8]">
            {selectedDsIds.length} / {equityDatasets.length} selected
          </span>
        }
      >
        {equityDatasets.length === 0 ? (
          <div className="py-4 text-center font-num text-[11px] text-[var(--t-muted)]">
            No Alpaca equity datasets loaded yet. Download one or more symbols in EQ-DATA to run a portfolio backtest.
          </div>
        ) : (
          <div className="space-y-3 font-num text-[10.5px]">
            <div className="flex flex-wrap gap-1.5">
              {equityDatasets.map((ds) => {
                const checked = selectedDsIds.includes(ds.id);
                const lock = getOrCreateHoldoutLock(ds.id);
                return (
                  <button
                    key={ds.id}
                    type="button"
                    onClick={() => toggleDsId(ds.id)}
                    className="px-2 py-1 border text-[10px] cursor-pointer transition-colors"
                    style={{
                      borderColor: checked ? '#818CF8' : 'var(--t-border)',
                      color: checked ? '#818CF8' : 'var(--t-muted)',
                      background: checked ? 'rgba(129, 140, 248, 0.08)' : 'transparent',
                    }}
                  >
                    {ds.symbol} · {ds.timeframe} · {lock.sealed ? `HOLD ${lock.holdoutPct}%` : 'OPEN'}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5">
                <span className="text-[9.5px] uppercase text-[var(--t-muted)]">Strategy</span>
                <select
                  value={portStrategy}
                  onChange={(e) => setPortStrategy(e.target.value as EquityStrategyId)}
                  className="term-input text-[10.5px]"
                >
                  <option value="sma_cross">SMA Crossover</option>
                  <option value="rsi_mean_rev">RSI Mean Reversion</option>
                  <option value="orb_breakout">Opening Range Breakout (ORB)</option>
                  <option value="buy_and_hold">Buy &amp; Hold</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() => void handleRunPortfolio()}
                disabled={portRunning || selectedDsIds.length === 0}
                className="term-btn-primary font-bold"
              >
                {portRunning ? 'RUNNING…' : 'RUN & SAVE PORTFOLIO BACKTEST'}
              </button>

              {portRunId && onOpenSummary && (
                <button
                  type="button"
                  onClick={() => onOpenSummary(portRunId)}
                  className="term-btn-secondary"
                >
                  OPEN SUMMARY / DASHBOARD
                </button>
              )}
              {portRunId && onOpenAnalytics && (
                <button
                  type="button"
                  onClick={() => onOpenAnalytics(portRunId)}
                  className="term-btn-secondary"
                >
                  PSR/DSR · HOLDOUT · PITCH DECK
                </button>
              )}
            </div>

            {portResult && portResult.status === 'failed' && (
              <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] px-3 py-2 text-[var(--t-loss)]">
                {portResult.blockedByHoldout ? 'BLOCKED BY SEALED HOLDOUT: ' : 'PORTFOLIO FAILED: '}
                {portResult.errorMessage}
              </div>
            )}

            {portResult && portResult.status === 'completed' && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                <div className="term-card p-2">
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">Net P&amp;L</div>
                  <div
                    className="text-[14px] font-bold tabular-nums"
                    style={{ color: portResult.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}
                  >
                    {formatCurrency(portResult.netPnl, true)}
                  </div>
                  <div className="text-[9.5px] text-[var(--t-dim)]">{portResult.netReturnPct.toFixed(2)}%</div>
                </div>
                <div className="term-card p-2">
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">Final Equity</div>
                  <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">
                    {formatCurrency(portResult.finalEquity)}
                  </div>
                  <div className="text-[9.5px] text-[var(--t-dim)]">Start {formatCurrency(portResult.startingCapital)}</div>
                </div>
                <div className="term-card p-2">
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">Max Drawdown</div>
                  <div className="text-[14px] font-bold tabular-nums text-[var(--t-loss)]">
                    −{portResult.maxDrawdownPct.toFixed(2)}%
                  </div>
                  <div className="text-[9.5px] text-[var(--t-dim)]">No $25k PDT rule</div>
                </div>
                <div className="term-card p-2">
                  <div className="text-[9px] uppercase text-[#818CF8]">Holdout Status</div>
                  <div className="text-[14px] font-bold tabular-nums text-[var(--t-text)]">
                    {portResult.holdoutEnforced ? 'SEALED' : 'OPEN'}
                  </div>
                  <div className="text-[9.5px] text-[var(--t-dim)]">
                    {portResult.holdoutExcludedCount} bars excluded
                  </div>
                </div>
              </div>
            )}

            {portResult && portResult.holdoutSummaryBySymbol.length > 0 && (
              <div className="overflow-x-auto border border-[var(--t-rule)]">
                <table className="term-table tabular-nums">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Dataset</th>
                      <th>Holdout</th>
                      <th className="text-right">Excluded Bars</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {portResult.holdoutSummaryBySymbol.map((h) => (
                      <tr key={h.datasetId}>
                        <td className="font-bold text-[#818CF8]">{h.symbol}</td>
                        <td className="text-[var(--t-dim)]">{h.datasetId}</td>
                        <td>{h.sealed ? 'SEALED' : 'UNSEALED'}</td>
                        <td className="text-right">{h.excludedBars}</td>
                        <td style={{ color: h.blocked ? 'var(--t-loss)' : 'var(--t-gain)' }}>
                          {h.blocked ? 'BLOCKED' : 'OK'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
};
