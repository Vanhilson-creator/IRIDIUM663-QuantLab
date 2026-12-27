import React, { useRef } from 'react';
import { Plus, Save, Trash2, Zap } from 'lucide-react';
import { Sparkline } from '../../components/Sparkline';
import { Panel, SignedValue } from '../../components/terminal';
import { validateStrategyOnSample } from '../../core/strategies';
import { formatCurrency, formatNumber, formatPct } from '../../core/math';
import { ParamType, StrategyParamDef } from '../../types/quant';

export interface QuickBacktestResult {
  symbol: string;
  timeframe: string;
  barsUsed: number;
  netPnl: number;
  returnPct: number;
  sharpe: number | null;
  maxDdPct: number;
  winRatePct: number;
  pfLabel: string;
  trades: number;
  reconciled: boolean;
  equitySpark: number[];
}

export interface StrategyEditorTabProps {
  codeDraft: string;
  warmupDraft: number;
  paramsDraft: StrategyParamDef[];
  changelog: string;
  previewSymbol: string;
  quickResult: QuickBacktestResult | null;
  cfdGuardrailWarnings: string[];
  validationResult: ReturnType<typeof validateStrategyOnSample> | null;
  onSetCodeDraft: (v: string) => void;
  onSetWarmupDraft: (v: number) => void;
  onSetChangelog: (v: string) => void;
  onValidate: () => void;
  onQuickBacktest: () => void;
  onSaveVersion: () => void;
  onAddParam: () => void;
  onUpdateParam: (idx: number, patch: Partial<StrategyParamDef>) => void;
  onRemoveParam: (idx: number) => void;
}

export const StrategyEditorTab: React.FC<StrategyEditorTabProps> = ({
  codeDraft,
  warmupDraft,
  paramsDraft,
  changelog,
  previewSymbol,
  quickResult,
  cfdGuardrailWarnings,
  validationResult,
  onSetCodeDraft,
  onSetWarmupDraft,
  onSetChangelog,
  onValidate,
  onQuickBacktest,
  onSaveVersion,
  onAddParam,
  onUpdateParam,
  onRemoveParam,
}) => {
  const gutterRef = useRef<HTMLPreElement | null>(null);

  return (
    <div className="space-y-3">
      <Panel
        code="IDE"
        title="onBar(ctx) Strategy Editor"
        subtitle="sma, ema, atr, rsi, bollinger, donchianMid, prevDayHighLow, pctChange, highestHigh, lowestLow, vwapSession, stdClose, ker, etHourMinute, htfBar, htfTrend"
        bodyClassName="p-0"
        headerRight={
          <div className="flex items-center gap-1.5 font-num text-[10px]">
            <label className="text-[var(--t-muted)] flex items-center gap-1">
              <span>Warm-up:</span>
              <input
                type="number"
                min={0}
                max={200}
                value={warmupDraft}
                onChange={(e) => onSetWarmupDraft(Number(e.target.value))}
                className="term-input w-14 py-0.5 text-right"
              />
            </label>
            <button type="button" onClick={onValidate} className="term-btn-secondary py-0.5 px-2">
              Validate
            </button>
            <button
              type="button"
              onClick={onQuickBacktest}
              className="term-btn-primary py-0.5 px-2 inline-flex items-center gap-1"
            >
              <Zap className="w-3 h-3" /> Test ({previewSymbol})
            </button>
          </div>
        }
      >
        <div className="flex bg-[var(--t-bg)]">
          <pre
            ref={gutterRef}
            aria-hidden="true"
            className="w-10 shrink-0 h-[360px] overflow-hidden py-3 pr-2 text-right font-num text-[11px] leading-[18px] text-[var(--t-dim)] bg-[var(--t-panel-alt)] border-r border-[var(--t-border)] select-none"
          >
            {codeDraft
              .split('\n')
              .map((_, i) => i + 1)
              .join('\n')}
          </pre>
          <textarea
            value={codeDraft}
            onChange={(e) => onSetCodeDraft(e.target.value)}
            onScroll={(e) => {
              if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
            }}
            spellCheck={false}
            className="flex-1 h-[360px] bg-[var(--t-bg)] text-[var(--t-text)] font-num text-[12px] leading-[18px] p-3 outline-none resize-y border-0"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-[var(--t-border)] bg-[var(--t-panel-alt)]">
          <input
            value={changelog}
            onChange={(e) => onSetChangelog(e.target.value)}
            placeholder="Version changelog note (e.g. tightened ATR stop multiplier)"
            className="term-input flex-1 min-w-[220px]"
          />
          <button type="button" onClick={onSaveVersion} className="term-btn-primary inline-flex items-center gap-1.5">
            <Save className="w-3.5 h-3.5" />
            Save Immutable Version
          </button>
        </div>
      </Panel>

      {quickResult && (
        <Panel
          code="SMOKE"
          title={`Quick Sandbox Result · ${quickResult.symbol} ${quickResult.timeframe}`}
          subtitle={`${quickResult.barsUsed.toLocaleString()} bars, 1 ct, 1t slip`}
          className="border-[var(--t-accent)]"
          headerRight={
            <span
              className="font-num text-[10px] font-bold"
              style={{ color: quickResult.reconciled ? 'var(--t-gain)' : 'var(--t-loss)' }}
            >
              {quickResult.reconciled ? 'LEDGER EXACT' : 'DIFF DETECTED'}
            </span>
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-4 font-num">
            <div className="flex flex-wrap items-center gap-5 text-[11.5px]">
              <div>
                <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Net P&amp;L</div>
                <SignedValue value={quickResult.netPnl} format={(abs) => formatCurrency(abs)} className="text-[13px] font-bold" />
              </div>
              <div>
                <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Return</div>
                <SignedValue value={quickResult.returnPct} format={(abs) => `${abs.toFixed(2)}%`} className="text-[13px] font-bold" />
              </div>
              <div>
                <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Sharpe</div>
                <div className="text-[13px] text-[var(--t-text)]">{formatNumber(quickResult.sharpe)}</div>
              </div>
              <div>
                <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Max DD</div>
                <div className="text-[13px] text-[var(--t-loss)]">{formatPct(quickResult.maxDdPct, 2)}</div>
              </div>
              <div>
                <div className="text-[9.5px] uppercase text-[var(--t-muted)]">PF</div>
                <div className="text-[13px] text-[var(--t-text)]">{quickResult.pfLabel}</div>
              </div>
              <div>
                <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Win %</div>
                <div className="text-[13px] text-[var(--t-text)]">{formatPct(quickResult.winRatePct, 1)}</div>
              </div>
              <div>
                <div className="text-[9.5px] uppercase text-[var(--t-muted)]">Trades</div>
                <div className="text-[13px] text-[var(--t-text)]">{quickResult.trades}</div>
              </div>
            </div>
            <Sparkline
              data={quickResult.equitySpark}
              width={150}
              height={32}
              color={quickResult.netPnl >= 0 ? '#00D26A' : '#FF4D4D'}
              showEndDot
            />
          </div>
        </Panel>
      )}

      {cfdGuardrailWarnings.length > 0 && (
        <div className="border border-[var(--t-cyan)] bg-[var(--t-panel-alt)] p-2.5 font-num text-[10.5px] space-y-1">
          <div className="text-[var(--t-cyan)] font-bold">CFD GUARDRAIL CHECKS (non-blocking)</div>
          {cfdGuardrailWarnings.map((w, idx) => (
            <div key={idx} className="text-[var(--t-text)]">• {w}</div>
          ))}
        </div>
      )}

      {validationResult && (
        <div
          className="border bg-[var(--t-panel-alt)] p-2.5 font-num text-[10.5px] space-y-1"
          style={{ borderColor: validationResult.ok ? 'var(--t-gain)' : 'var(--t-loss)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="font-bold"
              style={{ color: validationResult.ok ? 'var(--t-gain)' : 'var(--t-loss)' }}
            >
              {validationResult.ok ? 'VALIDATION PASSED' : 'VALIDATION FAILED'}
            </span>
            <span className="text-[var(--t-muted)]">
              Signals: {validationResult.signalCount} · Deterministic: {validationResult.deterministicCheckPassed ? 'YES' : 'NO'} · Look-Ahead Guard: {validationResult.lookaheadGuardPassed ? 'LOCKED' : 'FAIL'}
            </span>
          </div>
          {validationResult.errors.map((e, idx) => (
            <div key={idx} className="text-[var(--t-loss)]">{e}</div>
          ))}
          {validationResult.sampleSignals.slice(0, 4).map((s, idx) => (
            <div key={idx} className="text-[var(--t-muted)]">
              bar[{s.index}] {s.timestampUtc.slice(0, 16)}Z → <span className="text-[var(--t-accent)] font-bold">{s.action.toUpperCase()}</span> — {s.reason}
            </div>
          ))}
        </div>
      )}

      <Panel
        code="PARAMS"
        title="Typed Parameter Schema Builder (Saved Immutably per Version)"
        bodyClassName="p-0"
        headerRight={
          <button
            type="button"
            onClick={onAddParam}
            className="text-[10px] font-num font-bold text-[var(--t-accent)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
          >
            <Plus className="w-3 h-3" /> Add Parameter
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="term-table font-num">
            <thead>
              <tr>
                <th>Key</th>
                <th>Label</th>
                <th>Type</th>
                <th>Default</th>
                <th>Min / Max / Step</th>
                <th>Unit</th>
                <th>Description</th>
                <th className="text-right">Del</th>
              </tr>
            </thead>
            <tbody>
              {paramsDraft.map((p, idx) => (
                <tr key={idx}>
                  <td>
                    <input value={p.key} onChange={(e) => onUpdateParam(idx, { key: e.target.value })} className="term-input w-24 py-0.5 text-[var(--t-accent)]" />
                  </td>
                  <td>
                    <input value={p.label} onChange={(e) => onUpdateParam(idx, { label: e.target.value })} className="term-input w-32 py-0.5" />
                  </td>
                  <td>
                    <select
                      value={p.type}
                      onChange={(e) => {
                        const nextType = e.target.value as ParamType;
                        onUpdateParam(idx, {
                          type: nextType,
                          defaultValue: nextType === 'boolean' ? false : nextType === 'select' ? 'default' : Number(p.defaultValue) || 1,
                        });
                      }}
                      className="term-input w-24 py-0.5"
                    >
                      <option value="integer">integer</option>
                      <option value="number">number</option>
                      <option value="boolean">boolean</option>
                      <option value="select">select</option>
                    </select>
                  </td>
                  <td>
                    {p.type === 'boolean' ? (
                      <input type="checkbox" checked={Boolean(p.defaultValue)} onChange={(e) => onUpdateParam(idx, { defaultValue: e.target.checked })} className="accent-[var(--t-accent)]" />
                    ) : p.type === 'select' && p.options && p.options.length > 0 ? (
                      <select value={String(p.defaultValue)} onChange={(e) => onUpdateParam(idx, { defaultValue: e.target.value })} className="term-input w-28 py-0.5">
                        {p.options.map((opt) => (
                          <option key={opt} value={opt}>{opt}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={p.type === 'select' ? 'text' : 'number'}
                        step={p.step ?? 1}
                        value={String(p.defaultValue)}
                        onChange={(e) => onUpdateParam(idx, { defaultValue: p.type === 'select' ? e.target.value : Number(e.target.value) })}
                        className="term-input w-20 py-0.5"
                      />
                    )}
                  </td>
                  <td>
                    <div className="flex items-center gap-1">
                      <input type="number" placeholder="min" value={p.min ?? ''} onChange={(e) => onUpdateParam(idx, { min: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-14 py-0.5" />
                      <input type="number" placeholder="max" value={p.max ?? ''} onChange={(e) => onUpdateParam(idx, { max: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-14 py-0.5" />
                      <input type="number" step="0.25" placeholder="step" value={p.step ?? ''} onChange={(e) => onUpdateParam(idx, { step: e.target.value === '' ? undefined : Number(e.target.value) })} className="term-input w-14 py-0.5" />
                    </div>
                  </td>
                  <td>
                    <input value={p.unit ?? ''} onChange={(e) => onUpdateParam(idx, { unit: e.target.value })} className="term-input w-16 py-0.5" />
                  </td>
                  <td>
                    <input value={p.description} onChange={(e) => onUpdateParam(idx, { description: e.target.value })} className="term-input w-44 py-0.5" />
                  </td>
                  <td className="text-right">
                    <button type="button" onClick={() => onRemoveParam(idx)} className="p-1 text-[var(--t-dim)] hover:text-[var(--t-loss)] cursor-pointer" title="Remove parameter">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {paramsDraft.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center py-4 text-[var(--t-muted)]">
                    No typed parameters defined. Click &ldquo;Add Parameter&rdquo; to expose knobs to Backtester &amp; Optimizer.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
};
