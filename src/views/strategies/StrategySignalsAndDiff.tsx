import React from 'react';
import { CandlestickChart, ChartSignalMarker } from '../../components/CandlestickChart';
import { Panel } from '../../components/terminal';
import { shortHash } from '../../core/math';
import { diffStrategySpecs } from '../../core/strategySpec';
import { Bar, Strategy, StrategyVersion } from '../../types/quant';

export interface StrategySignalsTabProps {
  previewBars: Bar[];
  previewSignals: ChartSignalMarker[];
  previewDecisions: Array<{ timestampUtc: string; action: string; reason: string }>;
  symbol: string;
  timeframe: string;
}

export const StrategySignalsTab: React.FC<StrategySignalsTabProps> = ({
  previewBars,
  previewSignals,
  previewDecisions,
  symbol,
  timeframe,
}) => (
  <div className="space-y-3">
    <Panel code="SIG" title="Signal Preview (Last 300 Bars)" subtitle={`${previewSignals.length} markers`} bodyClassName="p-1.5">
      <CandlestickChart
        bars={previewBars}
        symbol={symbol}
        timeframe={timeframe}
        timezone="UTC"
        sourceLabel={`Signal preview (last 300 bars, ${previewSignals.length} markers)`}
        signals={previewSignals}
        height={340}
      />
    </Panel>

    <Panel code="LOG" title="Traceable Decision Log (Sample)" bodyClassName="p-0">
      <div className="max-h-56 overflow-y-auto">
        <table className="term-table font-num">
          <thead>
            <tr>
              <th>Timestamp UTC</th>
              <th>Action</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {previewDecisions.map((d, idx) => (
              <tr key={idx}>
                <td className="text-[var(--t-muted)]">{d.timestampUtc.replace('T', ' ').slice(0, 16)}Z</td>
                <td className="text-[var(--t-accent)] font-bold">{d.action}</td>
                <td className="text-[var(--t-text)]">{d.reason}</td>
              </tr>
            ))}
            {previewDecisions.length === 0 && (
              <tr>
                <td colSpan={3} className="text-center py-6 text-[var(--t-muted)]">
                  No signals fired on this preview window.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  </div>
);

export interface StrategyDiffTabProps {
  strategy: Strategy;
  activeVersion: StrategyVersion;
  diffBaseIdx: number;
  diffHeadIdx: number;
  onSetDiffBaseIdx: (idx: number) => void;
  onSetDiffHeadIdx: (idx: number) => void;
  onRestoreVersion?: (versionId: string) => void;
}

export const StrategyDiffTab: React.FC<StrategyDiffTabProps> = ({
  strategy,
  activeVersion,
  diffBaseIdx,
  diffHeadIdx,
  onSetDiffBaseIdx,
  onSetDiffHeadIdx,
  onRestoreVersion,
}) => {
  const baseVer = strategy.versions[Math.min(diffBaseIdx, strategy.versions.length - 1)] || activeVersion;
  const headVer = strategy.versions[Math.min(diffHeadIdx, strategy.versions.length - 1)] || activeVersion;
  const hasBothSpecs = Boolean(baseVer.spec && headVer.spec);
  const specDiffs = hasBothSpecs && baseVer.spec && headVer.spec ? diffStrategySpecs(baseVer.spec, headVer.spec) : [];
  const baseLines = baseVer.code.split('\n');
  const headLines = headVer.code.split('\n');
  const maxLen = Math.max(baseLines.length, headLines.length);
  const changedRows = Array.from({ length: maxLen }, (_, idx) => {
    const a = baseLines[idx];
    const b = headLines[idx];
    const status: 'same' | 'mod' | 'add' | 'del' =
      a === b ? 'same' : a === undefined ? 'add' : b === undefined ? 'del' : 'mod';
    return { line: idx + 1, a, b, status };
  });
  const diffCount = hasBothSpecs ? specDiffs.length : changedRows.filter((r) => r.status !== 'same').length;

  return (
    <Panel
      code="DIFF"
      title="Immutable Version Comparison"
      subtitle={
        hasBothSpecs
          ? `${diffCount} changed field${diffCount === 1 ? '' : 's'} (history preserved for DSR)`
          : `${diffCount} changed line${diffCount === 1 ? '' : 's'}`
      }
      bodyClassName="p-0"
      headerRight={
        <div className="flex flex-wrap items-center gap-1.5 font-num text-[10px]">
          <span className="text-[var(--t-muted)]">BASE:</span>
          <select
            value={Math.min(diffBaseIdx, strategy.versions.length - 1)}
            onChange={(e) => onSetDiffBaseIdx(Number(e.target.value))}
            className="term-input py-0.5 text-[10px]"
          >
            {strategy.versions.map((v, i) => (
              <option key={v.id} value={i}>
                v{v.version} ({shortHash(v.codeHash)}){v.id === activeVersion.id ? ' [ACTIVE]' : ''}
              </option>
            ))}
          </select>
          <span className="text-[var(--t-accent)]">→</span>
          <span className="text-[var(--t-muted)]">HEAD:</span>
          <select
            value={Math.min(diffHeadIdx, strategy.versions.length - 1)}
            onChange={(e) => onSetDiffHeadIdx(Number(e.target.value))}
            className="term-input py-0.5 text-[10px]"
          >
            {strategy.versions.map((v, i) => (
              <option key={v.id} value={i}>
                v{v.version} ({shortHash(v.codeHash)}){v.id === activeVersion.id ? ' [ACTIVE]' : ''}
              </option>
            ))}
          </select>
          {onRestoreVersion && baseVer.id !== activeVersion.id && (
            <button
              type="button"
              onClick={() => onRestoreVersion(baseVer.id)}
              className="term-btn-secondary py-0.5 px-2 text-[10px] border-[var(--t-cyan)] text-[var(--t-cyan)]"
            >
              Restore BASE v{baseVer.version}
            </button>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-px bg-[var(--t-border)] border-b border-[var(--t-border)] font-num text-[10px]">
        <div className="bg-[var(--t-panel-alt)] px-3 py-1.5 space-y-1">
          <div className="flex justify-between gap-2">
            <span className="text-[var(--t-loss)] font-bold">
              BASE v{baseVer.version} · {shortHash(baseVer.codeHash)}
            </span>
            <span className="text-[var(--t-dim)] truncate">{baseVer.changelog}</span>
          </div>
          {baseVer.sourcePrompt && (
            <div className="text-[var(--t-cyan)] italic truncate" title={baseVer.sourcePrompt}>
              Prompt: &ldquo;{baseVer.sourcePrompt}&rdquo;
            </div>
          )}
        </div>
        <div className="bg-[var(--t-panel-alt)] px-3 py-1.5 space-y-1">
          <div className="flex justify-between gap-2">
            <span className="text-[var(--t-gain)] font-bold">
              HEAD v{headVer.version} · {shortHash(headVer.codeHash)}
            </span>
            <span className="text-[var(--t-dim)] truncate">{headVer.changelog}</span>
          </div>
          {headVer.sourcePrompt && (
            <div className="text-[var(--t-cyan)] italic truncate" title={headVer.sourcePrompt}>
              Prompt: &ldquo;{headVer.sourcePrompt}&rdquo;
            </div>
          )}
        </div>
      </div>

      {strategy.versions.length < 2 ? (
        <div className="p-8 text-center font-num text-[11px] text-[var(--t-muted)]">
          Save a second immutable version (form or plain-English edit) to compare versions side by side.
        </div>
      ) : hasBothSpecs ? (
        <div className="p-3 space-y-3 font-num text-[10.5px]">
          <div className="overflow-x-auto border border-[var(--t-border)]">
            <table className="term-table">
              <thead>
                <tr>
                  <th>Section</th>
                  <th>Field</th>
                  <th>BASE v{baseVer.version}</th>
                  <th>HEAD v{headVer.version}</th>
                </tr>
              </thead>
              <tbody>
                {specDiffs.map((d) => (
                  <tr key={d.path}>
                    <td className="uppercase text-[var(--t-muted)]">{d.section}</td>
                    <td className="text-[var(--t-text)] font-bold">{d.label}</td>
                    <td className="text-[var(--t-loss)]">{d.before}</td>
                    <td className="text-[var(--t-gain)]">{d.after}</td>
                  </tr>
                ))}
                {specDiffs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="text-center py-4 text-[var(--t-muted)]">
                      No structured field differences between selected versions.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {(baseVer.readback || headVer.readback) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="border border-[var(--t-border)] bg-[var(--t-bg)] p-2">
                <div className="text-[9.5px] uppercase text-[var(--t-loss)] font-bold mb-1">BASE Readback</div>
                <pre className="whitespace-pre-wrap text-[10px] text-[var(--t-muted)] leading-relaxed">{baseVer.readback || '—'}</pre>
              </div>
              <div className="border border-[var(--t-border)] bg-[var(--t-bg)] p-2">
                <div className="text-[9.5px] uppercase text-[var(--t-gain)] font-bold mb-1">HEAD Readback</div>
                <pre className="whitespace-pre-wrap text-[10px] text-[var(--t-text)] leading-relaxed">{headVer.readback || '—'}</pre>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="max-h-[440px] overflow-auto bg-[var(--t-bg)] font-num text-[10.5px] leading-[1.45]">
          {changedRows.map((row) => (
            <div
              key={row.line}
              className={`grid grid-cols-2 border-b border-[var(--t-rule)] ${
                row.status === 'same' ? '' : 'bg-[var(--t-panel-alt)]'
              }`}
            >
              <div
                className="px-2 py-0.5 whitespace-pre-wrap break-all border-r border-[var(--t-rule)]"
                style={{
                  color: row.status === 'del' || row.status === 'mod' ? 'var(--t-loss)' : 'var(--t-muted)',
                }}
              >
                <span className="inline-block w-7 text-right mr-2 text-[var(--t-dim)] select-none">
                  {row.a !== undefined ? row.line : ''}
                </span>
                {row.a !== undefined ? `${row.status === 'del' || row.status === 'mod' ? '-' : ' '} ${row.a}` : ''}
              </div>
              <div
                className="px-2 py-0.5 whitespace-pre-wrap break-all"
                style={{
                  color: row.status === 'add' || row.status === 'mod' ? 'var(--t-gain)' : 'var(--t-text)',
                }}
              >
                <span className="inline-block w-7 text-right mr-2 text-[var(--t-dim)] select-none">
                  {row.b !== undefined ? row.line : ''}
                </span>
                {row.b !== undefined ? `${row.status === 'add' || row.status === 'mod' ? '+' : ' '} ${row.b}` : ''}
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
};
