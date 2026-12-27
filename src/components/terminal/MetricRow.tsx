import React from 'react';
import { InfoPopover, InfoPopoverContent } from './InfoPopover';
import { SignedValue } from './SignedValue';

export interface MetricRowProps {
  label: string;
  value?: React.ReactNode;
  signedValue?: number | null;
  signedFormat?: (absValue: number) => string;
  sublabel?: string;
  info?: InfoPopoverContent;
  highlight?: 'default' | 'accent' | 'cyan' | 'warn';
  borderBottom?: boolean;
  className?: string;
}

/**
 * Institutional label/value row with amber/secondary label, white tabular value,
 * optional signed arrow delta, and optional InfoPopover.
 */
export const MetricRow: React.FC<MetricRowProps> = ({
  label,
  value,
  signedValue,
  signedFormat,
  sublabel,
  info,
  highlight = 'default',
  borderBottom = true,
  className = '',
}) => {
  const valColor =
    highlight === 'accent'
      ? 'text-[var(--t-accent)]'
      : highlight === 'cyan'
      ? 'text-[var(--t-cyan)]'
      : highlight === 'warn'
      ? 'text-[var(--t-warn)]'
      : 'text-[var(--t-text)]';

  return (
    <div
      className={`flex items-center justify-between gap-3 ${
        borderBottom ? 'border-b border-[var(--t-rule)]' : ''
      } ${className}`}
      style={{ paddingTop: 'var(--t-metric-y)', paddingBottom: 'var(--t-metric-y)' }}
    >
      <div className="flex items-center gap-1 min-w-0">
        <span className="text-[10.5px] uppercase tracking-[0.02em] text-[var(--t-muted)] truncate">
          {label}
        </span>
        {info && <InfoPopover info={info} />}
      </div>
      <div className="flex items-baseline gap-2 shrink-0">
        {sublabel && (
          <span className="text-[9.5px] text-[var(--t-dim)] font-num">{sublabel}</span>
        )}
        {signedValue !== undefined ? (
          <SignedValue
            value={signedValue}
            format={signedFormat}
            className="text-[11px] font-semibold"
          />
        ) : (
          <span className={`font-num text-[11px] font-semibold ${valColor}`}>
            {value ?? '—'}
          </span>
        )}
      </div>
    </div>
  );
};
