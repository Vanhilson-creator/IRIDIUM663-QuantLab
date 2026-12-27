import React from 'react';
import { AlertTriangle } from 'lucide-react';

export interface SmallSampleBannerProps {
  count: number;
  minRecommended?: number;
  insufficient?: boolean;
  reason?: string;
  className?: string;
}

/**
 * Surfaces explicit low-sample or insufficient-data status rather than drawing misleading visuals.
 */
export const SmallSampleBanner: React.FC<SmallSampleBannerProps> = ({
  count,
  minRecommended = 20,
  insufficient = false,
  reason,
  className = '',
}) => {
  const label = insufficient
    ? `INSUFFICIENT DATA (n=${count})`
    : `LOW SAMPLE (n=${count} < ${minRecommended})`;
  const defaultReason = insufficient
    ? `Requires at least ${minRecommended} observations to compute this statistic without distortion.`
    : `Small sample increases estimation noise; treat results as weak evidence only.`;

  return (
    <div
      role="status"
      className={`flex items-start gap-2 px-2.5 py-2 border font-num text-[10.5px] bg-[var(--t-panel-alt)] ${
        insufficient
          ? 'border-[var(--t-loss)] text-[var(--t-loss)]'
          : 'border-[var(--t-warn)] text-[var(--t-warn)]'
      } ${className}`}
    >
      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
      <div className="min-w-0">
        <span className="font-bold uppercase tracking-wider">{label}</span>
        <span className="text-[var(--t-text)] ml-2">{reason || defaultReason}</span>
      </div>
    </div>
  );
};
