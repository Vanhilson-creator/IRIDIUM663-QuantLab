import React from 'react';

export interface SignedValueProps {
  value: number | null | undefined;
  /** Format function for the absolute numeric magnitude (e.g. "$123.45" or "1.24%"). */
  format?: (absValue: number) => string;
  /** Optional suffix such as "%", "R", or "bps". */
  suffix?: string;
  /** Optional prefix such as "$". */
  prefix?: string;
  decimals?: number;
  className?: string;
  showZeroArrow?: boolean;
}

/**
 * Displays every gain or loss with an explicit sign (+/-), directional arrow (▲/▼),
 * tabular numeric font, and semantic color (never color alone).
 */
export const SignedValue: React.FC<SignedValueProps> = ({
  value,
  format,
  suffix = '',
  prefix = '',
  decimals = 2,
  className = '',
  showZeroArrow = false,
}) => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return (
      <span className={`font-num text-[var(--t-dim)] ${className}`}>—</span>
    );
  }
  const abs = Math.abs(value);
  const formatted = format ? format(abs) : `${prefix}${abs.toFixed(decimals)}${suffix}`;

  if (abs === 0) {
    return (
      <span className={`font-num text-[var(--t-text)] ${className}`}>
        {showZeroArrow ? '▪ ' : ''}
        {formatted}
      </span>
    );
  }

  const isPos = value > 0;
  return (
    <span
      className={`font-num inline-flex items-center gap-1 whitespace-nowrap ${className}`}
      style={{ color: isPos ? 'var(--t-gain)' : 'var(--t-loss)' }}
    >
      <span aria-hidden="true" className="text-[9px] leading-none">
        {isPos ? '▲' : '▼'}
      </span>
      <span>
        {isPos ? '+' : '−'}
        {formatted}
      </span>
    </span>
  );
};
