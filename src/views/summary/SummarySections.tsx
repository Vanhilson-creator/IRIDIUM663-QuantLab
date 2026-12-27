import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import { DataTable, DataTableColumn, InfoPopover, Panel } from '../../components/terminal';
import { DSR_TRIALS_DISCLOSURE, type ConcentrationRow, type StrategySummaryData } from '../../core/analytics';
import { formatCurrency, formatPct } from '../../core/math';
import type { PropDrawdownMode, PropFirmConfig } from '../../core/propSimEngine';
import { SUMMARY_INFO } from './summaryInfoDocs';

interface RobustnessProps {
  summary: StrategySummaryData;
}

const NA: React.FC<{ reason: string }> = ({ reason }) => (
  <div>
    <div className="font-bold text-[var(--t-muted)]">Not available</div>
    <div className="text-[9.5px] text-[var(--t-dim)] mt-0.5">{reason}</div>
  </div>
);

export const SummaryRobustnessSection: React.FC<RobustnessProps> = ({ summary }) => {
  const { robustness, dailyStats, sectionsHaveWarnings } = summary;
  const { psr, dsr, bootstrapResult, monteCarloResult, costStress, concentration, walkForward, paramRobustness } = robustness;

  const concCols: DataTableColumn<ConcentrationRow>[] = [
    { key: 'label', label: 'Slice', render: (r) => <span className="font-semibold text-[var(--t-text)]">{r.label}</span> },
    { key: 'rem', label: 'Left', align: 'right', render: (r) => r.remainingCount },
    {
      key: 'net',
      label: 'Net P&L',
      align: 'right',
      render: (r) => (
        <span style={{ color: r.remainingNetPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}>
          {formatCurrency(r.remainingNetPnl, true)}
        </span>
      ),
    },
    {
      key: 'exp',
      label: 'Exp ($)',
      align: 'right',
      render: (r) =>
        r.expectancyUsd !== null ? (
          <span style={{ color: r.expectancyUsd >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}>
            {formatCurrency(r.expectancyUsd, true)}
          </span>
        ) : (
          'Not available'
        ),
    },
    {
      key: 'ret',
      label: 'Retained',
      align: 'right',
      render: (r) => (r.retentionPct !== null ? `${r.retentionPct.toFixed(0)}%` : 'Not available'),
    },
  ];

  const stressRows = costStress.cells.filter((c) => c.spreadMultiplier === 1 && (c.extraSlippageTicks === 0 || c.extraSlippageTicks === 1 || c.extraSlippageTicks === 2));

  return (
    <Panel
      code="ROB"
      title="Robustness & Statistical Checks"
      subtitle={sectionsHaveWarnings.robustness ? 'Auto-expanded (checks need review)' : 'PSR, DSR, resampling, costs, concentration, WF'}
      defaultCollapsed={!sectionsHaveWarnings.robustness}
    >
      <div className="space-y-3 text-[10.5px]">
        {/* Row 1: PSR, DSR, Bootstrap, Monte Carlo */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
          {/* PSR */}
          <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2.5">
            <div className="flex items-center gap-1 text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">
              <span>PSR (SR* = 0)</span>
              <InfoPopover info={SUMMARY_INFO.psr} />
            </div>
            <div className="mt-1.5 font-num">
              {psr.status === 'ok' ? (
                <>
                  <div className="text-[18px] font-bold" style={{ color: psr.psr >= 0.95 ? 'var(--t-gain)' : psr.psr >= 0.8 ? 'var(--t-warn)' : 'var(--t-loss)' }}>
                    {(psr.psr * 100).toFixed(1)}%
                  </div>
                  <div className="text-[9.5px] text-[var(--t-muted)] mt-0.5">
                    z = {psr.zScore.toFixed(2)} · T = {dailyStats.periodsT} daily
                  </div>
                </>
              ) : (
                <NA reason={psr.reason} />
              )}
            </div>
          </div>

          {/* DSR */}
          <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2.5">
            <div className="flex items-center gap-1 text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">
              <span>DSR (Deflated Sharpe)</span>
              <InfoPopover info={SUMMARY_INFO.dsr} />
            </div>
            <div className="mt-1.5 font-num">
              {dsr.status === 'ok' ? (
                <>
                  <div className="text-[18px] font-bold" style={{ color: dsr.dsr >= 0.95 ? 'var(--t-gain)' : dsr.dsr >= 0.8 ? 'var(--t-warn)' : 'var(--t-loss)' }}>
                    {(dsr.dsr * 100).toFixed(1)}%
                  </div>
                  <div className="text-[9.5px] text-[var(--t-muted)] mt-0.5 leading-snug">
                    N={dsr.trialsN} · V={dsr.varianceV.toFixed(5)} · SR₀={dsr.sr0.toFixed(4)} · T={dsr.periodsT}
                  </div>
                </>
              ) : (
                <NA reason={dsr.reason} />
              )}
              <div className="text-[9px] text-[var(--t-dim)] mt-1">
                Dedup: {robustness.deduplicatedCount} · Excl split: {robustness.excludedSplitCount} · Excl date: {robustness.excludedDateMismatchCount}
              </div>
            </div>
          </div>

          {/* Bootstrap */}
          <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2.5">
            <div className="flex items-center gap-1 text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">
              <span>Bootstrap 95% CI</span>
              <InfoPopover info={SUMMARY_INFO.bootstrap} />
            </div>
            <div className="mt-1.5 font-num">
              {bootstrapResult ? (
                <>
                  <div className="text-[12px] font-bold text-[var(--t-text)]">
                    [{formatCurrency(bootstrapResult.expectancyUsd.low95 ?? 0, true)}, {formatCurrency(bootstrapResult.expectancyUsd.high95 ?? 0, true)}]
                  </div>
                  <div className="text-[9.5px] text-[var(--t-muted)] mt-0.5">
                    Exp/trade ({bootstrapResult.iterations.toLocaleString()} iter)
                  </div>
                  <div className="text-[9.5px] text-[var(--t-muted)]">
                    PF CI: [{bootstrapResult.profitFactor.low95 !== null ? bootstrapResult.profitFactor.low95.toFixed(2) : 'N/A'}, {bootstrapResult.profitFactor.high95 !== null ? bootstrapResult.profitFactor.high95.toFixed(2) : 'N/A'}]
                  </div>
                </>
              ) : (
                <NA reason="Not computed yet. Run Analytics → Confidence → Bootstrap to populate." />
              )}
            </div>
          </div>

          {/* Monte Carlo */}
          <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2.5">
            <div className="flex items-center gap-1 text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">
              <span>Monte Carlo Max DD</span>
              <InfoPopover info={SUMMARY_INFO.monteCarlo} />
            </div>
            <div className="mt-1.5 font-num">
              {monteCarloResult ? (
                <>
                  <div className="text-[13px] font-bold" style={{ color: 'var(--t-loss)' }}>
                    P95: {monteCarloResult.maxDdPctP95 !== null ? formatPct(monteCarloResult.maxDdPctP95, 2) : 'N/A'}
                  </div>
                  <div className="text-[9.5px] text-[var(--t-muted)] mt-0.5">
                    P50: {monteCarloResult.maxDdPctP50 !== null ? formatPct(monteCarloResult.maxDdPctP50, 2) : 'N/A'} · P99: {monteCarloResult.maxDdPctP99 !== null ? formatPct(monteCarloResult.maxDdPctP99, 2) : 'N/A'}
                  </div>
                  <div className="text-[9.5px] text-[var(--t-dim)]">
                    {monteCarloResult.iterations.toLocaleString()} paths ({monteCarloResult.mode})
                  </div>
                </>
              ) : (
                <NA reason="Not computed yet. Run Analytics → Confidence → Monte Carlo to populate." />
              )}
            </div>
          </div>
        </div>

        {/* DSR disclosure line */}
        <div className="px-2.5 py-1.5 border border-[var(--t-rule)] bg-[var(--t-bg)] text-[9.5px] text-[var(--t-muted)]">
          <strong>DSR Note:</strong> {DSR_TRIALS_DISCLOSURE}
        </div>

        {/* Row 2: Cost Stress + Concentration */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-6 border border-[var(--t-rule)] p-2 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-1 text-[10px] uppercase font-bold text-[var(--t-cyan)]">
                <span>Cost Stress &amp; Break-Even</span>
                <InfoPopover info={SUMMARY_INFO.costStress} />
              </div>
              <span className="font-num text-[10px] text-[var(--t-text)]">
                Break-even extra ticks:{' '}
                <strong style={{ color: costStress.breakEvenExtraSlippageTicks !== null && costStress.breakEvenExtraSlippageTicks > 1 ? 'var(--t-gain)' : 'var(--t-warn)' }}>
                  {costStress.breakEvenExtraSlippageTicks !== null ? costStress.breakEvenExtraSlippageTicks.toFixed(2) : 'Not available'}
                </strong>
              </span>
            </div>
            {stressRows.length === 0 ? (
              <NA reason="No closed trades available to re-price under higher costs." />
            ) : (
              <div className="overflow-x-auto">
                <table className="term-table font-num text-[10px]">
                  <thead>
                    <tr>
                      <th>Fees ×</th>
                      <th className="text-right">Extra Ticks</th>
                      <th className="text-right">Net P&amp;L</th>
                      <th className="text-right">Exp ($)</th>
                      <th className="text-right">PF</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stressRows.map((c, idx) => (
                      <tr key={idx}>
                        <td>{c.feeMultiplier.toFixed(1)}×</td>
                        <td className="text-right">+{c.extraSlippageTicks}</td>
                        <td className="text-right" style={{ color: c.netPnl >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}>
                          {formatCurrency(c.netPnl, true)}
                        </td>
                        <td className="text-right" style={{ color: c.expectancyUsd >= 0 ? 'var(--t-gain)' : 'var(--t-loss)' }}>
                          {formatCurrency(c.expectancyUsd, true)}
                        </td>
                        <td className="text-right">{c.profitFactor !== null ? c.profitFactor.toFixed(2) : 'Not available'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="lg:col-span-6 border border-[var(--t-rule)] p-2 min-w-0">
            <div className="flex items-center gap-1 text-[10px] uppercase font-bold text-[var(--t-cyan)] mb-1.5">
              <span>Concentration (Excl. Best Trades)</span>
              <InfoPopover info={SUMMARY_INFO.concentration} />
            </div>
            {concentration.length === 0 ? (
              <NA reason="No closed trades available for concentration tests." />
            ) : (
              <DataTable columns={concCols} rows={concentration} rowKey={(r) => r.label} />
            )}
          </div>
        </div>

        {/* Row 3: Walk-Forward & Parameter Stability */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2.5">
            <div className="flex items-center gap-1 text-[10px] uppercase font-bold text-[var(--t-cyan)] mb-1">
              <span>Walk-Forward Stability</span>
              <InfoPopover info={SUMMARY_INFO.walkForward} />
            </div>
            {walkForward.windowCount === 0 ? (
              <NA reason="No walk-forward experiment recorded for this strategy yet." />
            ) : (
              <div className="grid grid-cols-3 gap-2 font-num text-[10.5px]">
                <div>
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">Windows</div>
                  <div className="font-bold">{walkForward.windowCount}</div>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">WF Efficiency</div>
                  <div className="font-bold">
                    {walkForward.walkForwardEfficiency !== null ? `${(walkForward.walkForwardEfficiency * 100).toFixed(0)}%` : 'Not available'}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">OOS Profitable</div>
                  <div className="font-bold">
                    {walkForward.pctOosProfitable !== null ? `${walkForward.pctOosProfitable.toFixed(0)}%` : 'Not available'}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2.5">
            <div className="flex items-center gap-1 text-[10px] uppercase font-bold text-[var(--t-cyan)] mb-1">
              <span>Parameter Neighbourhood Stability</span>
              <InfoPopover info={SUMMARY_INFO.paramStability} />
            </div>
            {!paramRobustness || paramRobustness.classification === 'INSUFFICIENT' ? (
              <NA reason="No 2-parameter optimization grid recorded for this strategy yet." />
            ) : (
              <div className="grid grid-cols-3 gap-2 font-num text-[10.5px]">
                <div>
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">Profile</div>
                  <div className="font-bold" style={{ color: paramRobustness.classification === 'PLATEAU' ? 'var(--t-gain)' : paramRobustness.classification === 'MIXED' ? 'var(--t-warn)' : 'var(--t-loss)' }}>
                    {paramRobustness.classification}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">Stability Score</div>
                  <div className="font-bold">
                    {paramRobustness.stabilityScore !== null ? paramRobustness.stabilityScore.toFixed(2) : 'Not available'}
                  </div>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-[var(--t-muted)]">Neighbours</div>
                  <div className="font-bold">{paramRobustness.neighborCount}</div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
};

interface PropSectionProps {
  summary: StrategySummaryData;
  propConfig: PropFirmConfig;
  onChangePropConfig: (next: PropFirmConfig) => void;
}

export const SummaryPropSection: React.FC<PropSectionProps> = ({
  summary,
  propConfig,
  onChangePropConfig,
}) => {
  const { propCheck, sectionsHaveWarnings } = summary;
  const res = propCheck.result;
  const update = (patch: Partial<PropFirmConfig>) => onChangePropConfig({ ...propConfig, ...patch });

  return (
    <Panel
      code="PROP"
      title="Prop Firm Rule Check"
      subtitle={propCheck.hasWarning ? 'Auto-expanded (headroom or breach risk)' : `$${propConfig.accountSize.toLocaleString()} · ${propConfig.drawdownMode === 'trailing_eod' ? 'Trailing EOD' : 'Static'}`}
      info={SUMMARY_INFO.propFirm}
      defaultCollapsed={!sectionsHaveWarnings.propFirm}
    >
      <div className="space-y-3 text-[10.5px]">
        {/* User-editable rules */}
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-2 font-num">
          <label className="block">
            <span className="text-[9px] uppercase text-[var(--t-muted)]">Account ($)</span>
            <input type="number" className="term-input w-full mt-0.5" value={propConfig.accountSize} onChange={(e) => update({ accountSize: Math.max(1000, Number(e.target.value) || 0) })} />
          </label>
          <label className="block">
            <span className="text-[9px] uppercase text-[var(--t-muted)]">Target ($)</span>
            <input type="number" className="term-input w-full mt-0.5" value={propConfig.profitTarget} onChange={(e) => update({ profitTarget: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <label className="block">
            <span className="text-[9px] uppercase text-[var(--t-muted)]">Max DD ($)</span>
            <input type="number" className="term-input w-full mt-0.5" value={propConfig.maxDrawdown} onChange={(e) => update({ maxDrawdown: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <label className="block">
            <span className="text-[9px] uppercase text-[var(--t-muted)]">Daily Loss ($)</span>
            <input type="number" className="term-input w-full mt-0.5" value={propConfig.dailyLossLimit} onChange={(e) => update({ dailyLossLimit: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <label className="block">
            <span className="text-[9px] uppercase text-[var(--t-muted)]">DD Mode</span>
            <select
              className="term-input w-full mt-0.5"
              value={propConfig.drawdownMode}
              onChange={(e) => update({ drawdownMode: e.target.value as PropDrawdownMode })}
            >
              <option value="trailing_eod">Trailing EOD</option>
              <option value="static">Static</option>
            </select>
          </label>
          <label className="block">
            <span className="text-[9px] uppercase text-[var(--t-muted)]">Max Days</span>
            <input type="number" className="term-input w-full mt-0.5" value={propConfig.maxTradingDays} onChange={(e) => update({ maxTradingDays: Math.max(5, Math.min(260, Number(e.target.value) || 5)) })} />
          </label>
          <label className="block">
            <span className="text-[9px] uppercase text-[var(--t-muted)]">Paths</span>
            <input type="number" className="term-input w-full mt-0.5" value={propConfig.paths} onChange={(e) => update({ paths: Math.max(100, Math.min(3000, Number(e.target.value) || 100)) })} />
          </label>
        </div>

        {!res ? (
          <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-3">
            <NA reason={propCheck.unavailableReason || 'Insufficient daily P&L history for prop simulation.'} />
          </div>
        ) : (
          <div className="space-y-2">
            {/* Probability bar */}
            <div className="h-3 w-full flex border border-[var(--t-border)] overflow-hidden">
              <div style={{ width: `${res.passRatePct}%`, background: 'var(--t-gain)' }} title={`Pass: ${res.passRatePct.toFixed(1)}%`} />
              <div style={{ width: `${res.dailyBreachPct}%`, background: 'var(--t-loss)' }} title={`Daily Breach: ${res.dailyBreachPct.toFixed(1)}%`} />
              <div style={{ width: `${res.maxDdBreachPct}%`, background: 'var(--t-warn)' }} title={`Max DD Breach: ${res.maxDdBreachPct.toFixed(1)}%`} />
              <div style={{ width: `${res.timedOutPct}%`, background: 'var(--t-dim)' }} title={`Timed Out: ${res.timedOutPct.toFixed(1)}%`} />
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2 font-num">
              <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2">
                <div className="text-[9px] uppercase text-[var(--t-muted)]">Pass Prob</div>
                <div className="text-[15px] font-bold" style={{ color: 'var(--t-gain)' }}>{res.passRatePct.toFixed(1)}%</div>
              </div>
              <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2">
                <div className="text-[9px] uppercase text-[var(--t-muted)]">Daily Breach</div>
                <div className="text-[15px] font-bold" style={{ color: res.dailyBreachPct >= 20 ? 'var(--t-loss)' : 'var(--t-text)' }}>{res.dailyBreachPct.toFixed(1)}%</div>
              </div>
              <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2">
                <div className="text-[9px] uppercase text-[var(--t-muted)]">Max DD Breach</div>
                <div className="text-[15px] font-bold" style={{ color: res.maxDdBreachPct >= 25 ? 'var(--t-loss)' : 'var(--t-text)' }}>{res.maxDdBreachPct.toFixed(1)}%</div>
              </div>
              <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2">
                <div className="text-[9px] uppercase text-[var(--t-muted)]">Timed Out</div>
                <div className="text-[15px] font-bold text-[var(--t-muted)]">{res.timedOutPct.toFixed(1)}%</div>
              </div>
              <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2">
                <div className="text-[9px] uppercase text-[var(--t-muted)]">Daily Loss Headroom</div>
                <div className="text-[13px] font-bold" style={{ color: propCheck.dailyLossHeadroomUsd !== null && propCheck.dailyLossHeadroomUsd < 0 ? 'var(--t-loss)' : 'var(--t-text)' }}>
                  {propCheck.dailyLossHeadroomUsd !== null ? formatCurrency(propCheck.dailyLossHeadroomUsd, true) : 'Not available'}
                </div>
              </div>
              <div className="border border-[var(--t-rule)] bg-[var(--t-panel-alt)] p-2">
                <div className="text-[9px] uppercase text-[var(--t-muted)]">Trailing DD Headroom</div>
                <div className="text-[13px] font-bold" style={{ color: propCheck.trailingDdHeadroomUsd !== null && propCheck.trailingDdHeadroomUsd < 0 ? 'var(--t-loss)' : 'var(--t-text)' }}>
                  {propCheck.trailingDdHeadroomUsd !== null ? formatCurrency(propCheck.trailingDdHeadroomUsd, true) : 'Not available'}
                </div>
              </div>
            </div>
            <div className="text-[9.5px] text-[var(--t-muted)] font-num">
              Sampled {res.tradingDaysSampled} trading days · Worst day {formatCurrency(res.worstDayPnl, true)} · Best day {formatCurrency(res.bestDayPnl, true)} · Median days to pass: {res.medianDaysToPass !== null ? res.medianDaysToPass : 'Not available'}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
};

interface StrategyCardSectionProps {
  summary: StrategySummaryData;
}

export const SummaryStrategyCardSection: React.FC<StrategyCardSectionProps> = ({ summary }) => {
  const { strategyCard, sectionsHaveWarnings } = summary;
  return (
    <Panel
      code="CARD"
      title="Strategy Card (Plain English)"
      subtitle={sectionsHaveWarnings.strategyCard ? 'Auto-expanded (some rules unset)' : 'Entry, exit, stop, target, sizing, fees'}
      info={SUMMARY_INFO.strategyCard}
      defaultCollapsed={!sectionsHaveWarnings.strategyCard}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-[10.5px]">
        <div className="lg:col-span-6 space-y-1.5">
          <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)]">Trading Rules</div>
          <div className="border border-[var(--t-rule)] divide-y divide-[var(--t-rule)]">
            {strategyCard.rules.map((r) => (
              <div key={r.label} className="p-2 flex flex-col sm:flex-row sm:justify-between gap-1">
                <span className="text-[var(--t-muted)] uppercase text-[9.5px] font-bold shrink-0 sm:w-32">{r.label}</span>
                <div className="sm:text-right min-w-0">
                  <div className={r.available ? 'text-[var(--t-text)]' : 'text-[var(--t-warn)] font-semibold'}>{r.value}</div>
                  {!r.available && r.reason && (
                    <div className="text-[9.5px] text-[var(--t-dim)] mt-0.5">{r.reason}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)] mb-1.5">Parameters</div>
            {strategyCard.parameters.length === 0 ? (
              <div className="border border-[var(--t-rule)] p-2 text-[var(--t-muted)]">Not available — No frozen parameters.</div>
            ) : (
              <div className="border border-[var(--t-rule)] divide-y divide-[var(--t-rule)] font-num">
                {strategyCard.parameters.map((p) => (
                  <div key={p.key} className="px-2 py-1.5 flex items-center justify-between gap-2" title={p.description}>
                    <span className="text-[var(--t-muted)] truncate">{p.label}</span>
                    <span className="font-bold text-[var(--t-text)] shrink-0">{p.value}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="text-[10px] font-bold uppercase text-[var(--t-cyan)] mb-1.5">Fees, Slippage &amp; Execution</div>
            <div className="border border-[var(--t-rule)] divide-y divide-[var(--t-rule)] font-num">
              {strategyCard.feesAndExecution.map((f) => (
                <div key={f.label} className="px-2 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-[var(--t-muted)]">{f.label}</span>
                  <span className="font-semibold text-[var(--t-text)]">{f.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Panel>
  );
};

interface NextTestsProps {
  summary: StrategySummaryData;
}

export const SummaryNextTestsSection: React.FC<NextTestsProps> = ({ summary }) => {
  const { nextTests } = summary;
  return (
    <Panel
      code="NEXT"
      title="What to Test Next"
      subtitle="Fixed rules based on failed or missing checks"
      info={SUMMARY_INFO.nextTests}
      collapsible={false}
    >
      {nextTests.length === 0 ? (
        <div className="flex items-center gap-2 text-[11px] text-[var(--t-gain)] py-1">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>All Evidence Scorecard checks passed. Continue monitoring forward paper results for drift.</span>
        </div>
      ) : (
        <div className="divide-y divide-[var(--t-rule)] border border-[var(--t-rule)]">
          {nextTests.map((t) => {
            const Icon = t.priority === 'HIGH' ? XCircle : t.priority === 'MEDIUM' ? AlertTriangle : Info;
            const color = t.priority === 'HIGH' ? 'var(--t-loss)' : t.priority === 'MEDIUM' ? 'var(--t-warn)' : 'var(--t-cyan)';
            return (
              <div key={t.checkId} className="p-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 bg-[var(--t-panel-alt)]">
                <div className="flex items-start gap-2 min-w-0">
                  <Icon className="w-4 h-4 shrink-0 mt-0.5" style={{ color }} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-num text-[9.5px] font-bold uppercase" style={{ color }}>
                        {t.priority} · {t.status}
                      </span>
                      <span className="text-[11px] font-bold text-[var(--t-text)]">{t.title}</span>
                    </div>
                    <p className="text-[10.5px] text-[var(--t-muted)] mt-0.5 leading-snug">{t.action}</p>
                  </div>
                </div>
                <span className="font-num text-[10px] text-[var(--t-text)] shrink-0 sm:text-right">
                  {t.measured}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
};
