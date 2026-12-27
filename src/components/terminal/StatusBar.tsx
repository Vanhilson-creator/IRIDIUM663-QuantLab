import React from 'react';

export type DataSourceMode = 'SYNTHETIC' | 'HISTORICAL' | 'LIVE' | 'STALE' | 'NONE';
export type HoldoutStatusLabel = 'SEALED' | 'VIEWED' | 'NONE';

export interface StatusBarProps {
  datasetLabel: string;
  dataSource: string;
  sourceMode: DataSourceMode;
  lastUpdateUtc: string;
  strategyLabel: string;
  holdoutStatus: HoldoutStatusLabel;
  holdoutDetail?: string;
  runId: string;
  timezone: string;
  engineMode: string;
  themeLabel: string;
  densityLabel: string;
}

const SOURCE_MODE_COLOR: Record<DataSourceMode, string> = {
  SYNTHETIC: 'var(--t-warn)',
  HISTORICAL: 'var(--t-cyan)',
  LIVE: 'var(--t-gain)',
  STALE: 'var(--t-loss)',
  NONE: 'var(--t-dim)',
};

const HOLDOUT_COLOR: Record<HoldoutStatusLabel, string> = {
  SEALED: 'var(--t-cyan)',
  VIEWED: 'var(--t-warn)',
  NONE: 'var(--t-dim)',
};

/**
 * Persistent bottom institutional status bar.
 * Displays real data provenance, mode (SYNTHETIC / HISTORICAL / LIVE / STALE),
 * last dataset timestamp, active strategy, and holdout seal state.
 */
export const StatusBar: React.FC<StatusBarProps> = ({
  datasetLabel,
  dataSource,
  sourceMode,
  lastUpdateUtc,
  strategyLabel,
  holdoutStatus,
  holdoutDetail,
  runId,
  timezone,
  engineMode,
  themeLabel,
  densityLabel,
}) => {
  return (
    <footer className="no-print h-[24px] shrink-0 bg-[var(--t-titlebar)] border-t border-[var(--t-border)] px-2.5 flex items-center justify-between gap-3 font-num text-[10.5px] text-[var(--t-muted)] overflow-x-auto whitespace-nowrap">
      <div className="flex items-center gap-2.5 min-w-0">
        <span>
          <strong className="text-[var(--t-accent)]">SRC</strong>{' '}
          <span className="text-[var(--t-text)]">{datasetLabel}</span>
          {dataSource && (
            <span className="text-[var(--t-dim)]"> · {dataSource}</span>
          )}
        </span>
        <span className="text-[var(--t-border)]">|</span>
        <span
          className="font-bold tracking-wider"
          style={{ color: SOURCE_MODE_COLOR[sourceMode] }}
        >
          {sourceMode}
        </span>
        <span className="text-[var(--t-border)]">|</span>
        <span className="hidden lg:inline">
          <strong className="text-[var(--t-accent)]">UPD</strong>{' '}
          <span className="text-[var(--t-text)]">{lastUpdateUtc || '—'}</span>
        </span>
        <span className="hidden lg:inline text-[var(--t-border)]">|</span>
        <span className="hidden md:inline max-w-[180px] truncate">
          <strong className="text-[var(--t-accent)]">STRAT</strong>{' '}
          <span className="text-[var(--t-text)]">{strategyLabel}</span>
        </span>
        <span className="hidden md:inline text-[var(--t-border)]">|</span>
        <span>
          <strong className="text-[var(--t-accent)]">HOLDOUT</strong>{' '}
          <span className="font-bold" style={{ color: HOLDOUT_COLOR[holdoutStatus] }}>
            {holdoutStatus}
            {holdoutDetail ? ` ${holdoutDetail}` : ''}
          </span>
        </span>
      </div>
      <div className="flex items-center gap-2.5 shrink-0">
        <span className="hidden xl:inline">
          <strong className="text-[var(--t-cyan)]">RUN</strong>{' '}
          <span className="text-[var(--t-text)]">{runId}</span>
        </span>
        <span className="hidden xl:inline text-[var(--t-border)]">|</span>
        <span>
          <strong className="text-[var(--t-cyan)]">TZ</strong>{' '}
          <span className="text-[var(--t-text)]">{timezone}</span>
        </span>
        <span className="text-[var(--t-border)]">|</span>
        <span className="hidden sm:inline text-[var(--t-text)]">{engineMode}</span>
        <span className="hidden sm:inline text-[var(--t-border)]">|</span>
        <span className="hidden sm:inline text-[var(--t-muted)] uppercase">
          {themeLabel} · {densityLabel}
        </span>
        <span className="hidden md:inline text-[var(--t-dim)]">[?]</span>
      </div>
    </footer>
  );
};
