import React, { useMemo, useState } from 'react';
import { AlertTriangle, Lock, Play, Unlock } from 'lucide-react';
import { MetricRow, Panel, SmallSampleBanner } from '../../components/terminal';
import { useWorkspace } from '../../context/WorkspaceContext';
import { runBacktest } from '../../core/backtestEngine';
import {
  computeHoldoutSplit,
  computeParameterRobustness,
  createDefaultHoldoutLock,
  getHoldoutContaminationWarning,
  recordHoldoutEvaluation,
  saveHoldoutLock,
  unsealHoldoutLock,
  type HoldoutLockState,
} from '../../core/analytics';
import type { BacktestRunSummary, Bar, Experiment } from '../../types/quant';

interface ConfidenceRobustnessHoldoutPanelProps {
  datasetId: string;
  datasetName: string;
  datasetRowCount: number;
  strategyVersion: string;
  params: Record<string, number | boolean | string>;
  experiment: Experiment | null;
  holdoutLock: HoldoutLockState;
  onUpdateHoldoutLock: (next: HoldoutLockState) => void;
  run?: BacktestRunSummary;
  bars?: Bar[];
}

function cellBg(val: number | null, maxAbs: number): React.CSSProperties {
  if (val === null || !Number.isFinite(val) || maxAbs <= 0) {
    return { backgroundColor: 'var(--t-panel-alt)', color: 'var(--t-muted)' };
  }
  const r = Math.min(1, Math.abs(val) / maxAbs);
  if (val > 0) {
    if (r >= 0.65) return { backgroundColor: '#006B35', color: '#F2F2F2' };
    if (r >= 0.3) return { backgroundColor: '#0D5230', color: '#F2F2F2' };
    return { backgroundColor: '#0B2F1E', color: '#D7F5E5' };
  }
  if (r >= 0.65) return { backgroundColor: '#A81E2B', color: '#F2F2F2' };
  if (r >= 0.3) return { backgroundColor: '#691820', color: '#F2F2F2' };
  return { backgroundColor: '#3B1216', color: '#F8D4D8' };
}

export const ConfidenceRobustnessHoldoutPanel: React.FC<ConfidenceRobustnessHoldoutPanelProps> = ({
  datasetId,
  datasetName,
  datasetRowCount,
  strategyVersion,
  params,
  experiment,
  holdoutLock,
  onUpdateHoldoutLock,
  run,
  bars = [],
}) => {
  const { meta, pushToast } = useWorkspace();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [unsealNote, setUnsealNote] = useState('');
  const [metricView, setMetricView] = useState<'expectancy' | 'pf'>('expectancy');
  const [holdoutErr, setHoldoutErr] = useState<string | null>(null);

  const split = useMemo(
    () => computeHoldoutSplit(datasetRowCount, holdoutLock.holdoutPct),
    [datasetRowCount, holdoutLock.holdoutPct]
  );
  const contaminationWarn = getHoldoutContaminationWarning(holdoutLock);

  const handlePctChange = (pct: number) => {
    const clamped = Math.max(5, Math.min(50, Math.round(pct) || 20));
    const next: HoldoutLockState = { ...holdoutLock, holdoutPct: clamped };
    saveHoldoutLock(next);
    onUpdateHoldoutLock(next);
  };

  const handleReseal = () => {
    const next: HoldoutLockState = holdoutLock.firstViewedAtUtc
      ? { ...holdoutLock, sealed: true }
      : createDefaultHoldoutLock(datasetId, holdoutLock.holdoutPct);
    saveHoldoutLock(next);
    onUpdateHoldoutLock(next);
  };

  const handleConfirmUnseal = () => {
    const next = unsealHoldoutLock(holdoutLock, {
      strategyVersion,
      params,
      note: unsealNote.trim() || undefined,
    });
    saveHoldoutLock(next);
    onUpdateHoldoutLock(next);
    setUnsealNote('');
    setConfirmOpen(false);
  };

  // Parameter robustness heatmaps from experiment variants
  const robustnessData = useMemo(() => {
    if (!experiment || !experiment.heatmapAxes) return null;
    const { xParam, yParam, xValues, yValues } = experiment.heatmapAxes;
    const expMap = new Map<string, { sum: number; count: number; pfSum: number; pfCount: number }>();

    for (const v of experiment.variants) {
      if (v.splitLabel !== 'IS') continue;
      const xv = Number(v.params[xParam]);
      const yv = Number(v.params[yParam]);
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
      const key = `${xv}|${yv}`;
      const cur = expMap.get(key) || { sum: 0, count: 0, pfSum: 0, pfCount: 0 };
      const expUsd = v.tradeCount > 0 ? v.netPnl / v.tradeCount : 0;
      cur.sum += expUsd;
      cur.count += 1;
      if (v.profitFactor !== null && Number.isFinite(v.profitFactor)) {
        cur.pfSum += v.profitFactor;
        cur.pfCount += 1;
      }
      expMap.set(key, cur);
    }

    const cells = xValues.flatMap((x) =>
      yValues.map((y) => {
        const agg = expMap.get(`${x}|${y}`);
        return {
          x,
          y,
          expectancy: agg ? agg.sum / agg.count : null,
          pf: agg && agg.pfCount > 0 ? agg.pfSum / agg.pfCount : null,
          tradeCount: agg ? agg.count : 0,
        };
      })
    );

    const best = [...cells]
      .filter((c) => c.expectancy !== null)
      .sort((a, b) => (b.expectancy ?? -1e9) - (a.expectancy ?? -1e9))[0];
    const chosenX = best?.x ?? xValues[0];
    const chosenY = best?.y ?? yValues[0];

    const rob = computeParameterRobustness({
      xValues,
      yValues,
      chosenX,
      chosenY,
      cells: cells.map((c) => ({ x: c.x, y: c.y, value: c.expectancy, tradeCount: c.tradeCount })),
    });

    const maxAbs = cells.reduce(
      (m, c) => Math.max(m, Math.abs((metricView === 'expectancy' ? c.expectancy : c.pf) ?? 0)),
      0
    );

    return { xParam, yParam, xValues, yValues, cells, chosenX, chosenY, rob, maxAbs };
  }, [experiment, metricView]);

  const handleRunHoldoutEval = () => {
    setHoldoutErr(null);
    if (!run) return;
    if (holdoutLock.sealed || holdoutLock.unsealLog.length === 0) {
      setHoldoutErr('Holdout evaluation requires an explicit, logged unseal first.');
      return;
    }
    const strategy = meta.strategies.find((s) => s.id === run.strategyId);
    const version = strategy?.versions.find((v) => v.id === run.strategyVersionId) || strategy?.versions[0];
    const dataset = meta.datasets.find((d) => d.id === run.datasetId);
    const instrument = meta.instruments.find((i) => i.id === run.instrumentId);
    if (!strategy || !version || !dataset || !instrument || bars.length < 10) {
      setHoldoutErr('Missing strategy, dataset, instrument, or bars to evaluate holdout tail.');
      return;
    }
    const splitInfo = computeHoldoutSplit(bars.length, holdoutLock.holdoutPct);
    const tailBars = bars.slice(splitInfo.holdoutStartIndex);
    if (tailBars.length < 5) {
      setHoldoutErr(`Holdout tail too short (${tailBars.length} bars).`);
      return;
    }
    try {
      const res = runBacktest({
        strategy,
        version,
        dataset,
        instrument,
        bars: tailBars,
        holdoutLock,
        allowHoldoutEvaluation: true,
        splitTag: 'OOS',
        config: {
          ...run.config,
          startDateUtc: tailBars[0].timestampUtc,
          endDateUtc: tailBars[tailBars.length - 1].timestampUtc,
        },
      });
      const m = res.summary.metrics;
      const next = recordHoldoutEvaluation(holdoutLock, {
        strategyId: run.strategyId,
        strategyVersion: strategyVersion,
        holdoutBars: tailBars.length,
        holdoutTradeCount: m.tradeCount,
        holdoutNetPnl: m.netPnl,
        holdoutExpectancyUsd: m.expectancy,
        isNetPnl: run.metrics.netPnl,
      });
      saveHoldoutLock(next);
      onUpdateHoldoutLock(next);
      pushToast(`Holdout evaluated (${tailBars.length} bars, ${m.tradeCount} trades) — synced to Scorecard.`, 'success');
    } catch (err) {
      setHoldoutErr(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
      <Panel
        code="HLD"
        title={`Holdout Lock — ${datasetName}`}
        caption="Good practice: keep the final 20% sealed until you lock strategy logic; unsealing once contaminates further tuning."
        info={{
          title: 'Holdout Lock',
          whatItIs: 'Seals the final X% of a dataset so optimization cannot inspect those bars.',
          formula: 'IS = bars[0 .. floor(N × (1 − X/100)) − 1]; Holdout = final X% of bars.',
          howToRead: 'Unsealing requires explicit confirmation and permanently logs the first-viewed timestamp, strategy version, and parameters.',
          commonTrap: 'Unsealing to peek, tweaking a parameter, and treating the re-run holdout as out-of-sample.',
        }}
        headerRight={
          <span
            className="font-num text-[9.5px] font-bold px-1.5 py-0.5 border inline-flex items-center gap-1"
            style={{
              borderColor: holdoutLock.sealed ? 'var(--t-accent)' : 'var(--t-loss)',
              color: holdoutLock.sealed ? 'var(--t-accent)' : 'var(--t-loss)',
            }}
          >
            {holdoutLock.sealed ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
            {holdoutLock.sealed ? 'SEALED' : 'UNSEALED'}
          </span>
        }
      >
        <div className="space-y-2">
          {contaminationWarn && (
            <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] p-2 text-[10.5px] font-num text-[var(--t-loss)] flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{contaminationWarn}</span>
            </div>
          )}

          <div className="grid grid-cols-3 gap-1.5 font-num text-[10px]">
            <label className="text-[var(--t-muted)] uppercase">
              Holdout %
              <input
                type="number"
                min={5}
                max={50}
                step={5}
                value={holdoutLock.holdoutPct}
                onChange={(e) => handlePctChange(Number(e.target.value))}
                className="term-input w-full mt-0.5 text-right"
              />
            </label>
            <div className="border border-[var(--t-rule)] p-1.5">
              <div className="text-[9px] text-[var(--t-muted)] uppercase">Visible IS Bars</div>
              <div className="text-[11.5px] text-[var(--t-text)] font-bold tabular-nums">{split.isBarCount.toLocaleString()}</div>
            </div>
            <div className="border border-[var(--t-rule)] p-1.5">
              <div className="text-[9px] text-[var(--t-muted)] uppercase">Holdout Tail Bars</div>
              <div className="text-[11.5px] text-[var(--t-accent)] font-bold tabular-nums">{split.holdoutBarCount.toLocaleString()}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {holdoutLock.sealed ? (
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="term-btn-danger py-1 px-2.5 text-[10px] inline-flex items-center gap-1"
              >
                <Unlock className="w-3 h-3" /> Unseal holdout
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleReseal}
                  className="term-btn-secondary py-1 px-2.5 text-[10px] inline-flex items-center gap-1"
                >
                  <Lock className="w-3 h-3" /> Re-seal holdout
                </button>
                {run && (
                  <button
                    type="button"
                    onClick={handleRunHoldoutEval}
                    className="term-btn-primary py-1 px-2.5 text-[10px] inline-flex items-center gap-1"
                  >
                    <Play className="w-3 h-3" /> Run Frozen Strategy on Holdout
                  </button>
                )}
              </>
            )}
          </div>

          {holdoutErr && <div className="text-[10px] font-num text-[var(--t-loss)]">{holdoutErr}</div>}

          {holdoutLock.lastHoldoutEval && (
            <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2 text-[10px] font-num space-y-0.5">
              <div className="text-[var(--t-accent)] uppercase font-bold">Last Holdout Tail Evaluation</div>
              <div className="text-[var(--t-text)]">
                {holdoutLock.lastHoldoutEval.holdoutTradeCount} trades · Net{' '}
                {holdoutLock.lastHoldoutEval.holdoutNetPnl >= 0 ? '+' : '−'}${Math.abs(holdoutLock.lastHoldoutEval.holdoutNetPnl).toFixed(2)} · Exp{' '}
                {holdoutLock.lastHoldoutEval.holdoutExpectancyUsd >= 0 ? '+' : '−'}${Math.abs(holdoutLock.lastHoldoutEval.holdoutExpectancyUsd).toFixed(2)}
                {holdoutLock.lastHoldoutEval.holdoutToIsRatio !== null
                  ? ` · Ratio ${(holdoutLock.lastHoldoutEval.holdoutToIsRatio * 100).toFixed(1)}% of IS`
                  : ''}
              </div>
              <div className="text-[var(--t-muted)] text-[9px]">
                Evaluated {holdoutLock.lastHoldoutEval.evaluatedAtUtc.slice(0, 19).replace('T', ' ')}Z · {holdoutLock.lastHoldoutEval.holdoutBars} bars
              </div>
            </div>
          )}

          {confirmOpen && (
            <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] p-2.5 space-y-2">
              <div className="text-[10.5px] font-num font-bold text-[var(--t-loss)] uppercase">
                Confirm Unseal Holdout
              </div>
              <div className="text-[10px] text-[var(--t-text)]">
                Viewing the holdout permanently stamps today&apos;s date on this dataset. Logs strategy version <span className="font-num">{strategyVersion}</span> and current parameters.
              </div>
              <input
                type="text"
                placeholder="Optional reason/note..."
                value={unsealNote}
                onChange={(e) => setUnsealNote(e.target.value)}
                className="term-input w-full text-[10px]"
              />
              <div className="flex gap-2">
                <button type="button" onClick={handleConfirmUnseal} className="term-btn-danger py-0.5 px-2 text-[9.5px]">
                  CONFIRM UNSEAL
                </button>
                <button type="button" onClick={() => setConfirmOpen(false)} className="term-btn-secondary py-0.5 px-2 text-[9.5px]">
                  CANCEL
                </button>
              </div>
            </div>
          )}

          {holdoutLock.unsealLog.length > 0 && (
            <div className="border-t border-[var(--t-rule)] pt-1.5 space-y-1 max-h-28 overflow-auto">
              <div className="text-[9px] font-num uppercase text-[var(--t-muted)]">Unseal Audit Log</div>
              {holdoutLock.unsealLog.map((e, i) => (
                <div key={i} className="text-[9.5px] font-num text-[var(--t-muted)]">
                  {e.unsealedAtUtc.slice(0, 19).replace('T', ' ')}Z · {e.strategyVersion} · {e.paramsSummary}
                  {e.note ? ` · "${e.note}"` : ''}
                </div>
              ))}
            </div>
          )}
        </div>
      </Panel>

      <Panel
        code="ROB"
        title="Parameter Robustness (Plateau vs Spike)"
        caption="Good shape: broad green plateau around chosen params (stability ≥ 0.70); bad shape: isolated sharp spike surrounded by red."
        info={{
          title: 'Parameter Neighbourhood Stability',
          whatItIs: 'Checks how sharply performance changes one grid step away from the chosen optimization parameters.',
          formula: 'Stability = mean(1-step neighbor expectancy) / chosen expectancy. PLATEAU ≥ 0.70 & min > 0; SPIKE < 0.40 or mean ≤ 0.',
          howToRead: 'Prefer broad plateaus over single-cell peaks, which rarely hold out-of-sample.',
          commonTrap: 'Picking the highest single cell inside a noisy grid surrounded by losing neighbors.',
        }}
        headerRight={
          <div className="flex gap-1">
            {(['expectancy', 'pf'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMetricView(m)}
                className={`px-1.5 py-0.5 text-[9px] font-num uppercase border ${
                  metricView === m
                    ? 'border-[var(--t-accent)] bg-[var(--t-accent)] text-[#000000] font-bold'
                    : 'border-[var(--t-border)] text-[var(--t-muted)]'
                }`}
              >
                {m === 'expectancy' ? 'EXP $' : 'PF'}
              </button>
            ))}
          </div>
        }
      >
        {!robustnessData ? (
          <SmallSampleBanner
            count={0}
            insufficient
            reason="No 2-parameter optimization heatmap found for this strategy yet. Run Optimization (Grid) first."
          />
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-1">
              <MetricRow
                label="Structure"
                value={
                  <span
                    style={{
                      color:
                        robustnessData.rob.classification === 'PLATEAU'
                          ? 'var(--t-gain)'
                          : robustnessData.rob.classification === 'SPIKE'
                          ? 'var(--t-loss)'
                          : 'var(--t-accent)',
                    }}
                  >
                    {robustnessData.rob.classification}
                  </span>
                }
              />
              <MetricRow
                label="Stability Score"
                value={robustnessData.rob.stabilityScore !== null ? robustnessData.rob.stabilityScore.toFixed(2) : '—'}
              />
              <MetricRow
                label="1-Step Drop"
                value={robustnessData.rob.dropPct !== null ? `${robustnessData.rob.dropPct.toFixed(1)}%` : '—'}
              />
            </div>

            <div className="overflow-auto">
              <table className="w-full border-collapse font-num text-[9.5px] tabular-nums">
                <thead>
                  <tr>
                    <th className="border border-[var(--t-rule)] px-1 py-0.5 text-[var(--t-muted)]">
                      {robustnessData.yParam} \ {robustnessData.xParam}
                    </th>
                    {robustnessData.xValues.map((x) => (
                      <th key={x} className="border border-[var(--t-rule)] px-1 py-0.5 text-center text-[var(--t-muted)]">
                        {x}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {robustnessData.yValues.map((y) => (
                    <tr key={y}>
                      <td className="border border-[var(--t-rule)] px-1 py-0.5 text-[var(--t-muted)] font-bold">{y}</td>
                      {robustnessData.xValues.map((x) => {
                        const cell = robustnessData.cells.find((c) => c.x === x && c.y === y);
                        const val = metricView === 'expectancy' ? cell?.expectancy ?? null : cell?.pf ?? null;
                        const isChosen = x === robustnessData.chosenX && y === robustnessData.chosenY;
                        return (
                          <td
                            key={`${x}-${y}`}
                            className="px-1 py-1 text-center"
                            style={{
                              ...cellBg(val, robustnessData.maxAbs),
                              border: isChosen ? '2px solid var(--t-accent)' : '1px solid var(--t-rule)',
                            }}
                          >
                            {val !== null ? (metricView === 'expectancy' ? `$${val.toFixed(0)}` : val.toFixed(2)) : '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
};
