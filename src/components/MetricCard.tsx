import React, { useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { Sparkline } from './Sparkline';

interface MetricCardProps {
  label: string;
  value: string;
  sublabel?: string;
  tone?: 'neutral' | 'positive' | 'negative' | 'amber';
  formula?: string;
  convention?: string;
  compact?: boolean;
  sparkData?: number[];
  sparkBaselineZero?: boolean;
  progressPct?: number;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  sublabel,
  tone = 'neutral',
  formula,
  convention,
  compact = false,
  sparkData,
  sparkBaselineZero = false,
  progressPct,
}) => {
  const [open, setOpen] = useState(false);

  const toneColor =
    tone === 'positive'
      ? 'text-[#00D66C]'
      : tone === 'negative'
      ? 'text-[#FF3B5C]'
      : tone === 'amber'
      ? 'text-[#FF9900]'
      : 'text-[#F0F3F7]';

  const sparkColor =
    tone === 'positive'
      ? '#00D66C'
      : tone === 'negative'
      ? '#FF3B5C'
      : tone === 'amber'
      ? '#FF9900'
      : '#66A3FF';

  return (
    <div
      className={`term-card relative flex flex-col justify-between bg-[#05070A] hover:bg-[#0B0F16] ${
        compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
      }`}
    >
      <div className="flex items-center justify-between gap-1">
        <span className="text-[9.5px] font-bold uppercase tracking-wider text-[#6EA8FE] truncate">
          {label}
        </span>
        {formula && (
          <button
            type="button"
            className="text-[#4F5B6D] hover:text-[#FF9900] shrink-0"
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => setOpen(false)}
            onClick={() => setOpen((o) => !o)}
            aria-label={`Formula for ${label}`}
          >
            <HelpCircle className="w-3 h-3" />
          </button>
        )}
      </div>

      <div className="flex items-end justify-between gap-2 mt-0.5">
        <div className="min-w-0">
          <div className={`font-bold tabular-nums leading-tight truncate ${compact ? 'text-[14px]' : 'text-[16px]'} ${toneColor}`}>
            {value}
          </div>
          {sublabel && (
            <div className="text-[9.5px] text-[#8E99A8] mt-0.5 truncate tabular-nums">
              {sublabel}
            </div>
          )}
        </div>
        {sparkData && sparkData.length >= 2 && (
          <Sparkline
            data={sparkData}
            width={compact ? 52 : 66}
            height={compact ? 20 : 24}
            color={sparkColor}
            baselineZero={sparkBaselineZero}
            showEndDot
          />
        )}
      </div>

      {progressPct !== undefined && Number.isFinite(progressPct) && (
        <div className="mt-1 h-[2px] w-full bg-[#151C26]">
          <div
            className="h-full"
            style={{
              width: `${Math.min(100, Math.max(0, progressPct))}%`,
              backgroundColor: sparkColor,
            }}
          />
        </div>
      )}

      {open && formula && (
        <div
          className="absolute z-50 left-0 top-full mt-px w-64 p-2 bg-[#000000] border border-[#FF9900] text-[10.5px] leading-snug"
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
        >
          <div className="text-[#FF9900] font-bold uppercase mb-1">{label}</div>
          <div className="text-[#F0F3F7] bg-[#0B0F15] p-1 border border-[#252D39] mb-1">
            {formula}
          </div>
          {convention && <div className="text-[#98A4B5]">{convention}</div>}
        </div>
      )}
    </div>
  );
};
