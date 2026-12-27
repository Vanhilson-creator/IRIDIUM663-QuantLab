import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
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
import {
  SCORECARD_CRITERIA_LABEL,
  SCORECARD_DISCLAIMER,
  type AllocationModelResult,
  type PitchDeckMeta,
} from '../../../core/analytics';
import type { BacktestRunSummary } from '../../../types/quant';
import { fmtNum, fmtPct, fmtUsd, type PitchPalette } from './pitchStyles';
import type { PitchDeckData } from './usePitchDeckData';

export interface AllocationControlsState {
  allocationUsd: number;
  riskScale: number;
  mgmtFeeAnnualPct: number;
  perfFeePct: number;
  highWaterMark: boolean;
}

const MONTH_COLS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const SlideTeam: React.FC<{ meta: PitchDeckMeta; palette: PitchPalette }> = ({ meta, palette }) => {
  const rows: Array<[string, string]> = [];
  if (meta.presenterName.trim()) rows.push(['Lead / Presenter', meta.presenterName.trim()]);
  if (meta.presenterTitle.trim()) rows.push(['Role / Title', meta.presenterTitle.trim()]);
  if (meta.firmName.trim()) rows.push(['Firm / Desk', meta.firmName.trim()]);
  if (meta.contactEmail.trim()) rows.push(['Contact', meta.contactEmail.trim()]);
  if (meta.teamBio.trim()) rows.push(['Background', meta.teamBio.trim()]);

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-5">
      <div className="space-y-4">
        <div className="space-y-1 pb-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
            08 · Team
          </div>
          <h2 className="text-[26px] font-bold tracking-[-0.015em]" style={{ color: palette.text }}>
            {meta.presenterName.trim() || meta.firmName.trim() || 'Team details not yet entered'}
          </h2>
        </div>

        {rows.length > 0 ? (
          <div style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
            <table className="w-full text-[13.5px]" style={{ borderCollapse: 'collapse' }}>
              <tbody>
                {rows.map(([k, v]) => (
                  <tr key={k} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                    <td className="px-4 py-3 w-[220px] font-num text-[11.5px] font-bold uppercase align-top" style={{ color: palette.accent, background: palette.surfaceAlt }}>
                      {k}
                    </td>
                    <td className="px-4 py-3 leading-[1.6]" style={{ color: palette.text }}>
                      {v}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-6 text-[14px]" style={{ background: palette.surface, border: `1px solid ${palette.border}`, color: palette.muted }}>
            No team details entered yet. Open <strong>Edit Details</strong> to add presenter name, role, firm, contact email, and background. Blank fields are hidden and never fabricated.
          </div>
        )}
      </div>

      <div className="pt-2.5 text-[10.5px] font-num" style={{ borderTop: `1px solid ${palette.rule}`, color: palette.muted }}>
        Only user-entered team details are displayed.
      </div>
    </div>
  );
};

interface AskSlideProps {
  meta: PitchDeckMeta;
  palette: PitchPalette;
  controls: AllocationControlsState;
  model: AllocationModelResult;
  onChangeControls: (next: AllocationControlsState) => void;
}

export const SlideTheAsk: React.FC<AskSlideProps> = ({
  meta,
  palette,
  controls,
  model,
  onChangeControls,
}) => {
  const [showSim, setShowSim] = useState(false);

  const termRows: Array<[string, string]> = [];
  if (meta.targetRaiseLabel.trim()) termRows.push(['Target Raise', meta.targetRaiseLabel.trim()]);
  if (meta.minAllocationUsd !== null && Number.isFinite(meta.minAllocationUsd)) {
    termRows.push(['Minimum Allocation', fmtUsd(meta.minAllocationUsd)]);
  }
  if (meta.mgmtFeeAnnualPct !== null && Number.isFinite(meta.mgmtFeeAnnualPct)) {
    termRows.push(['Management Fee', `${meta.mgmtFeeAnnualPct}% / yr`]);
  }
  if (meta.perfFeePct !== null && Number.isFinite(meta.perfFeePct)) {
    termRows.push(['Performance Fee', `${meta.perfFeePct}%`]);
  }
  if (meta.liquidityTerms.trim()) termRows.push(['Redemption / Liquidity', meta.liquidityTerms.trim()]);
  if (meta.custodianBroker.trim()) termRows.push(['Custodian / Executing Broker', meta.custodianBroker.trim()]);
  if (meta.allocationUseNote.trim()) termRows.push(['Mandate Notes', meta.allocationUseNote.trim()]);

  const step = Math.max(1, Math.ceil(model.curve.length / 220));
  const chartData = model.curve.filter((_, i) => i % step === 0 || i === model.curve.length - 1);

  const inputStyle: React.CSSProperties = {
    background: palette.surfaceAlt,
    border: `1px solid ${palette.border}`,
    color: palette.text,
    padding: '5px 8px',
    fontSize: 12,
    width: '100%',
    fontFamily: 'var(--t-font-num)',
  };

  return (
    <div className="flex flex-col justify-between h-full min-h-[420px] space-y-4">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2 pb-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <div className="space-y-1">
            <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
              09 · The Ask
            </div>
            <h2 className="text-[26px] font-bold tracking-[-0.015em]" style={{ color: palette.text }}>
              {termRows.length > 0 ? 'Mandate Terms (User-Entered)' : 'Mandate terms not yet configured'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowSim((v) => !v)}
            className="px-2.5 py-1 text-[10.5px] font-num font-semibold border cursor-pointer"
            style={{
              background: showSim ? palette.accent : palette.surface,
              color: showSim ? palette.accentText : palette.text,
              borderColor: showSim ? palette.accent : palette.border,
            }}
          >
            {showSim ? 'Hide Allocation Simulator' : 'Open Allocation Simulator'}
          </button>
        </div>

        {!showSim && (
          termRows.length > 0 ? (
            <div style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
              <table className="w-full text-[13.5px]" style={{ borderCollapse: 'collapse' }}>
                <tbody>
                  {termRows.map(([k, v]) => (
                    <tr key={k} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                      <td className="px-4 py-3 w-[260px] font-num text-[11.5px] font-bold uppercase align-top" style={{ color: palette.accent, background: palette.surfaceAlt }}>
                        {k}
                      </td>
                      <td className="px-4 py-3" style={{ color: palette.text }}>{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-6 text-[14px]" style={{ background: palette.surface, border: `1px solid ${palette.border}`, color: palette.muted }}>
              No raise target, minimum allocation, fees, redemption terms, or custodian have been entered yet. Open <strong>Edit Details</strong> to populate terms. Empty fields are strictly hidden and never invented.
            </div>
          )
        )}

        {showSim && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 p-3.5 space-y-2.5" style={{ background: palette.surface, border: `1px solid ${palette.border}` }}>
              <div className="text-[10px] font-num font-bold uppercase" style={{ color: palette.accent }}>
                Illustrative Scaling Inputs
              </div>
              <label className="block space-y-1 text-[11px]">
                <span style={{ color: palette.muted }}>Allocation ($)</span>
                <input type="number" min={1000} step={25000} value={controls.allocationUsd} onChange={(e) => onChangeControls({ ...controls, allocationUsd: Math.max(1000, Number(e.target.value) || 0) })} style={inputStyle} />
              </label>
              <label className="block space-y-1 text-[11px]">
                <span className="flex justify-between" style={{ color: palette.muted }}>
                  <span>Risk Multiplier</span>
                  <strong style={{ color: palette.text }}>{controls.riskScale.toFixed(1)}×</strong>
                </span>
                <input type="range" min={0.5} max={3} step={0.1} value={controls.riskScale} onChange={(e) => onChangeControls({ ...controls, riskScale: Number(e.target.value) })} className="w-full" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1 text-[11px]">
                  <span style={{ color: palette.muted }}>Mgmt %/yr</span>
                  <input type="number" min={0} max={10} step={0.25} value={controls.mgmtFeeAnnualPct} onChange={(e) => onChangeControls({ ...controls, mgmtFeeAnnualPct: Math.max(0, Number(e.target.value) || 0) })} style={inputStyle} />
                </label>
                <label className="block space-y-1 text-[11px]">
                  <span style={{ color: palette.muted }}>Perf %</span>
                  <input type="number" min={0} max={50} step={1} value={controls.perfFeePct} onChange={(e) => onChangeControls({ ...controls, perfFeePct: Math.max(0, Number(e.target.value) || 0) })} style={inputStyle} />
                </label>
              </div>
              <label className="flex items-center gap-2 text-[11px] cursor-pointer" style={{ color: palette.text }}>
                <input type="checkbox" checked={controls.highWaterMark} onChange={(e) => onChangeControls({ ...controls, highWaterMark: e.target.checked })} />
                <span>High-Water Mark</span>
              </label>
            </div>

            <div className="lg:col-span-8 space-y-2.5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-px" style={{ background: palette.border, border: `1px solid ${palette.border}` }}>
                {[
                  { label: 'Net Ending', val: fmtUsd(model.netEndingEquity) },
                  { label: 'Net Return', val: fmtPct(model.netReturnPct, 1, true) },
                  { label: 'Total Fee Drag', val: fmtUsd(model.totalFees) },
                  { label: 'Scaled Max DD', val: fmtPct(-model.netMaxDdPct, 1) },
                ].map((k) => (
                  <div key={k.label} className="px-3 py-2" style={{ background: palette.surface }}>
                    <div className="text-[9.5px] font-num uppercase" style={{ color: palette.muted }}>{k.label}</div>
                    <div className="text-[15px] font-bold font-num tabular-nums">{k.val}</div>
                  </div>
                ))}
              </div>
              <div className="p-2.5" style={{ background: palette.surface, border: `1px solid ${palette.border}` }}>
                <div className="h-[175px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData}>
                      <CartesianGrid stroke={palette.grid} strokeDasharray="2 2" />
                      <XAxis dataKey="label" tick={{ fill: palette.muted, fontSize: 10 }} minTickGap={48} />
                      <YAxis domain={['auto', 'auto']} tick={{ fill: palette.muted, fontSize: 10 }} tickFormatter={(v) => `$${Math.round(Number(v) / 1000)}k`} width={60} />
                      <Tooltip contentStyle={{ background: palette.surface, border: `1px solid ${palette.border}`, color: palette.text, fontSize: 11 }} formatter={(v, name) => [fmtUsd(Number(v ?? 0)), name === 'netEquity' ? 'Net of Fees' : 'Gross']} />
                      <ReferenceLine y={model.allocationUsd} stroke={palette.dim} strokeDasharray="3 3" />
                      <Line type="monotone" dataKey="grossEquity" stroke={palette.muted} strokeDasharray="4 3" dot={false} strokeWidth={1.4} isAnimationActive={false} />
                      <Line type="monotone" dataKey="netEquity" stroke={palette.accent} dot={false} strokeWidth={2.2} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="pt-2.5 text-[10.5px] font-num" style={{ borderTop: `1px solid ${palette.rule}`, color: palette.muted }}>
        Informational discussion only — not an offer or solicitation. Simulator fees default to your entered terms (0% if blank).
      </div>
    </div>
  );
};

export const SlideAppendixMonthly: React.FC<{ data: PitchDeckData; palette: PitchPalette }> = ({ data, palette }) => {
  const { monthlyMatrix, annualReturns } = data;
  const maxAbsMonth = [1,
    ...monthlyMatrix.rows.flatMap((r) => r.months.filter((v): v is number => v !== null).map((v) => Math.abs(v)))].reduce((a, b) => Math.max(a, b), -Infinity);

  const cellBg = (val: number | null): string => {
    if (val === null) return 'transparent';
    const intensity = Math.min(0.32, 0.06 + (Math.abs(val) / maxAbsMonth) * 0.26);
    if (val >= 0) {
      return palette.bg === '#FBF9F5'
        ? `rgba(11, 110, 53, ${intensity.toFixed(2)})`
        : `rgba(0, 210, 106, ${intensity.toFixed(2)})`;
    }
    return palette.bg === '#FBF9F5'
      ? `rgba(166, 29, 36, ${intensity.toFixed(2)})`
      : `rgba(255, 77, 77, ${intensity.toFixed(2)})`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2 pb-2.5" style={{ borderBottom: `1px solid ${palette.border}` }}>
        <div>
          <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
            Appendix A · Monthly &amp; Annual Returns
          </div>
          <h2 className="text-[22px] font-bold" style={{ color: palette.text }}>Monthly Net P&amp;L Matrix ($) &amp; Annual %</h2>
        </div>
        <span className="text-[10px] font-num px-2 py-0.5 border" style={{ background: palette.surfaceAlt, borderColor: palette.border, color: palette.muted }}>
          Data source: {data.dataSourceLabel}
        </span>
      </div>

      <div className="overflow-x-auto" style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
        <table className="w-full text-[11px] font-num tabular-nums" style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: palette.surfaceAlt, borderBottom: `1px solid ${palette.border}` }}>
              <th className="px-2 py-1.5 text-left" style={{ color: palette.accent }}>Year</th>
              {MONTH_COLS.map((m) => (
                <th key={m} className="px-2 py-1.5 text-right" style={{ color: palette.accent }}>{m}</th>
              ))}
              <th className="px-2 py-1.5 text-right" style={{ color: palette.accent }}>YTD ($)</th>
              <th className="px-2 py-1.5 text-right" style={{ color: palette.accent }}>YTD %</th>
            </tr>
          </thead>
          <tbody>
            {monthlyMatrix.rows.length === 0 ? (
              <tr><td colSpan={15} className="px-4 py-5 text-center" style={{ color: palette.muted }}>No closed trades available.</td></tr>
            ) : (
              monthlyMatrix.rows.map((r) => (
                <tr key={r.year} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                  <td className="px-2 py-1.5 font-bold">{r.year}</td>
                  {r.months.map((v, i) => (
                    <td key={i} className="px-2 py-1.5 text-right" style={{ background: cellBg(v), color: v === null ? palette.dim : v >= 0 ? palette.gain : palette.loss, fontWeight: v !== null ? 600 : 400 }}>
                      {v === null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(0)}`}
                    </td>
                  ))}
                  <td className="px-2 py-1.5 text-right font-bold" style={{ color: r.ytdPnl >= 0 ? palette.gain : palette.loss }}>{fmtUsd(r.ytdPnl, true)}</td>
                  <td className="px-2 py-1.5 text-right font-bold" style={{ color: r.ytdPct >= 0 ? palette.gain : palette.loss }}>{fmtPct(r.ytdPct, 1, true)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="p-3" style={{ background: palette.surface, border: `1px solid ${palette.border}` }}>
        <div className="text-[10px] font-num uppercase mb-1.5" style={{ color: palette.muted }}>
          Annual Net Return (%) · {monthlyMatrix.profitableMonths}/{monthlyMatrix.totalActiveMonths} profitable months
        </div>
        <div className="h-[145px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={annualReturns}>
              <CartesianGrid stroke={palette.grid} strokeDasharray="2 2" />
              <XAxis dataKey="year" tick={{ fill: palette.muted, fontSize: 10 }} />
              <YAxis tick={{ fill: palette.muted, fontSize: 10 }} tickFormatter={(v) => `${Number(v).toFixed(0)}%`} />
              <Tooltip contentStyle={{ background: palette.surface, border: `1px solid ${palette.border}`, color: palette.text, fontSize: 11 }} formatter={(v) => [fmtPct(Number(v ?? 0), 2, true), 'Annual Return']} />
              <ReferenceLine y={0} stroke={palette.dim} />
              <Bar dataKey="ytdPct" isAnimationActive={false}>
                {annualReturns.map((entry) => (
                  <Cell key={entry.year} fill={entry.ytdPct >= 0 ? palette.gain : palette.loss} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};

export const SlideAppendixDistribution: React.FC<{ data: PitchDeckData; palette: PitchPalette }> = ({ data, palette }) => {
  const tm = data.tradeMetrics;
  const topDrawdowns = data.ddAnalysis.top5Drawdowns;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2 pb-2.5" style={{ borderBottom: `1px solid ${palette.border}` }}>
        <div>
          <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
            Appendix B · Distribution, Sides &amp; Worst Drawdowns
          </div>
          <h2 className="text-[22px] font-bold" style={{ color: palette.text }}>Trade P&amp;L Histogram &amp; Episode Tables</h2>
        </div>
        <span className="text-[10px] font-num px-2 py-0.5 border" style={{ background: palette.surfaceAlt, borderColor: palette.border, color: palette.muted }}>
          Data source: {data.dataSourceLabel}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 p-3" style={{ background: palette.surface, border: `1px solid ${palette.border}` }}>
          <div className="text-[10px] font-num uppercase mb-1.5" style={{ color: palette.muted }}>Net Trade P&amp;L Bins (n={tm.tradeCount})</div>
          <div className="h-[175px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.histogram}>
                <CartesianGrid stroke={palette.grid} strokeDasharray="2 2" />
                <XAxis dataKey="label" tick={{ fill: palette.muted, fontSize: 9 }} interval={1} />
                <YAxis tick={{ fill: palette.muted, fontSize: 10 }} />
                <Tooltip contentStyle={{ background: palette.surface, border: `1px solid ${palette.border}`, color: palette.text, fontSize: 11 }} formatter={(v) => [`${Number(v ?? 0)} trade(s)`, 'Count']} />
                <Bar dataKey="count" isAnimationActive={false}>
                  {data.histogram.map((b, idx) => (
                    <Cell key={idx} fill={b.isPositive ? palette.gain : palette.loss} fillOpacity={0.82} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5" style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
          <table className="w-full text-[11px] font-num tabular-nums" style={{ borderCollapse: 'collapse' }}>
            <tbody>
              {[
                ['Payoff Ratio', fmtNum(tm.payoffRatio)],
                ['Avg Win / Avg Loss', `${fmtUsd(tm.avgWin, true)} / ${fmtUsd(tm.avgLoss, true)}`],
                ['SQN', fmtNum(tm.sqn.uncapped)],
                ['Skew / Excess Kurtosis', `${fmtNum(tm.skewness)} / ${fmtNum(tm.excessKurtosis)}`],
                ['Tail Ratio (P95 / |P05|)', fmtNum(tm.tailRatio)],
                ['Long P&L / Short P&L', `${fmtUsd(tm.longSplit.netProfit, true)} / ${fmtUsd(tm.shortSplit.netProfit, true)}`],
              ].map(([k, v]) => (
                <tr key={k} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                  <td className="px-3 py-1.5" style={{ color: palette.muted }}>{k}</td>
                  <td className="px-3 py-1.5 text-right font-semibold">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="overflow-x-auto" style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
        <table className="w-full text-[10.5px] font-num tabular-nums" style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: palette.surfaceAlt, borderBottom: `1px solid ${palette.border}`, color: palette.accent }}>
              <th className="px-2.5 py-1.5 text-left">#</th>
              <th className="px-2.5 py-1.5 text-left">Peak</th>
              <th className="px-2.5 py-1.5 text-left">Trough</th>
              <th className="px-2.5 py-1.5 text-left">Recovered</th>
              <th className="px-2.5 py-1.5 text-right">Depth %</th>
              <th className="px-2.5 py-1.5 text-right">Depth $</th>
              <th className="px-2.5 py-1.5 text-right">Days</th>
            </tr>
          </thead>
          <tbody>
            {topDrawdowns.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-2 text-center" style={{ color: palette.muted }}>No drawdown episodes recorded.</td></tr>
            ) : (
              topDrawdowns.map((ev) => (
                <tr key={ev.rank} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                  <td className="px-2.5 py-1">{ev.rank}</td>
                  <td className="px-2.5 py-1">{ev.startUtc.slice(0, 10)}</td>
                  <td className="px-2.5 py-1">{ev.troughUtc.slice(0, 10)}</td>
                  <td className="px-2.5 py-1">{ev.recoveryUtc ? ev.recoveryUtc.slice(0, 10) : 'Unrecovered'}</td>
                  <td className="px-2.5 py-1 text-right font-bold" style={{ color: palette.loss }}>−{ev.depthPct.toFixed(2)}%</td>
                  <td className="px-2.5 py-1 text-right">−${ev.depthAbs.toFixed(0)}</td>
                  <td className="px-2.5 py-1 text-right">{ev.durationDays.toFixed(1)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const SlideAppendixAudit: React.FC<{ run: BacktestRunSummary; data: PitchDeckData; palette: PitchPalette }> = ({ run, data, palette }) => {
  const [openQaId, setOpenQaId] = useState<string>(data.qaItems[0]?.id ?? '');
  const statusColor = (st: string) =>
    st === 'PASS' ? palette.gain : st === 'WARNING' ? palette.accent : st === 'FAIL' ? palette.loss : palette.dim;

  return (
    <div className="space-y-3.5">
      <div className="pb-2" style={{ borderBottom: `1px solid ${palette.border}` }}>
        <div className="text-[11px] font-num uppercase tracking-[0.08em]" style={{ color: palette.accent }}>
          Appendix C · Stress Tables, Full Scorecard, Q&amp;A &amp; Disclosures
        </div>
        <h2 className="text-[20px] font-bold" style={{ color: palette.text }}>Detailed Audit &amp; Reproducibility Record</h2>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <div style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
          <div className="px-2.5 py-1.5 text-[9.5px] font-num font-bold uppercase" style={{ background: palette.surfaceAlt, color: palette.accent, borderBottom: `1px solid ${palette.border}` }}>
            Cost Stress &amp; Outlier Concentration
          </div>
          <table className="w-full text-[10px] font-num tabular-nums" style={{ borderCollapse: 'collapse' }}>
            <tbody>
              {data.stressSummaryRows.map((row) => (
                <tr key={row.label} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                  <td className="px-2.5 py-1">{row.label}</td>
                  <td className="px-2.5 py-1 text-right">{fmtUsd(row.netPnl, true)}</td>
                  <td className="px-2.5 py-1 text-right font-bold">{fmtUsd(row.expectancyUsd, true)}</td>
                </tr>
              ))}
              {data.conc.map((c) => (
                <tr key={c.label} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                  <td className="px-2.5 py-1">{c.label} (n={c.remainingCount})</td>
                  <td className="px-2.5 py-1 text-right">{fmtUsd(c.remainingNetPnl, true)}</td>
                  <td className="px-2.5 py-1 text-right font-bold">{fmtUsd(c.expectancyUsd, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="max-h-[210px] overflow-y-auto" style={{ border: `1px solid ${palette.border}`, background: palette.surface }}>
          <table className="w-full text-[10px] font-num tabular-nums" style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: palette.surfaceAlt, borderBottom: `1px solid ${palette.border}`, color: palette.accent }}>
                <th className="px-2 py-1 text-left">Check</th>
                <th className="px-2 py-1 text-right">Measured</th>
                <th className="px-2 py-1 text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.scorecard.checks.map((c) => (
                <tr key={c.id} style={{ borderBottom: `1px solid ${palette.rule}` }}>
                  <td className="px-2 py-1">{c.label}</td>
                  <td className="px-2 py-1 text-right font-semibold">{c.measured}</td>
                  <td className="px-2 py-1 text-center font-bold" style={{ color: statusColor(c.status) }}>{c.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-1.5">
        {data.qaItems.slice(0, 4).map((q) => {
          const isOpen = openQaId === q.id;
          return (
            <div key={q.id} style={{ border: `1px solid ${isOpen ? palette.accent : palette.border}`, background: palette.surface }}>
              <button type="button" onClick={() => setOpenQaId(isOpen ? '' : q.id)} className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer">
                <span className="text-[11.5px] font-semibold" style={{ color: palette.text }}>{q.question}</span>
                <span className="flex items-center gap-1.5 shrink-0 font-num text-[10px]" style={{ color: palette.accent }}>
                  {q.metricBadge}
                  {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </span>
              </button>
              {isOpen && (
                <div className="px-3 pb-2 pt-1 text-[11px] leading-[1.45]" style={{ color: palette.muted, borderTop: `1px solid ${palette.rule}` }}>
                  {q.answer}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-2.5 text-[10px] leading-[1.45]" style={{ background: palette.surfaceAlt, border: `1px solid ${palette.border}`, color: palette.muted }}>
        <strong style={{ color: palette.text }}>Important Hypothetical Performance Disclosure:</strong> {SCORECARD_DISCLAIMER} {SCORECARD_CRITERIA_LABEL} Backtested and simulated results have inherent limitations and do not reflect actual trading. This presentation is strictly for informational discussion and is not an offer or solicitation.
        <div className="mt-1 font-num">
          RUN: {run.id} · DATA: {run.datasetFingerprint.slice(0, 16)} · CODE: {run.strategyCodeHash.slice(0, 16)} · SEED: {run.config.randomSeed || 663} · RECON: {data.pnlReconciliation.isReconciled ? 'OK' : `DIFF ${data.pnlReconciliation.diffCents}¢`}
        </div>
      </div>
    </div>
  );
};
