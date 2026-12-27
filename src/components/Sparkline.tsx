import React, { useId } from 'react';

interface SparklineProps {
  data: number[];
  width?: number;
  height?: number;
  color?: string;
  fill?: boolean;
  showEndDot?: boolean;
  baselineZero?: boolean;
  className?: string;
}

export const Sparkline: React.FC<SparklineProps> = ({
  data,
  width = 88,
  height = 24,
  color = '#FF9900',
  fill = true,
  showEndDot = false,
  baselineZero = false,
  className = '',
}) => {
  const gradId = useId().replace(/:/g, '');
  if (!data || data.length < 2) {
    return (
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={className}>
        <line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke="#232D3B" strokeWidth={1} strokeDasharray="2 2" />
      </svg>
    );
  }

  let min = [...data].reduce((a, b) => Math.min(a, b), Infinity);
  let max = [...data].reduce((a, b) => Math.max(a, b), -Infinity);
  if (baselineZero) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  const range = max - min || 1;
  const padY = 2.5;
  const innerH = height - padY * 2;
  const stepX = width / (data.length - 1);

  const pts = data.map((v, i) => {
    const x = i * stepX;
    const y = padY + innerH - ((v - min) / range) * innerH;
    return [x, y] as const;
  });

  const linePath = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${width.toFixed(1)},${height} L0,${height} Z`;
  const last = pts[pts.length - 1];
  const zeroY = baselineZero ? padY + innerH - ((0 - min) / range) * innerH : null;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`overflow-visible shrink-0 ${className}`}
      aria-hidden="true"
    >
      {fill && (
        <defs>
          <linearGradient id={`sg-${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.01" />
          </linearGradient>
        </defs>
      )}
      {zeroY !== null && (
        <line
          x1={0}
          y1={zeroY}
          x2={width}
          y2={zeroY}
          stroke="#2A3444"
          strokeWidth={0.8}
          strokeDasharray="2 2"
        />
      )}
      {fill && <path d={areaPath} fill={`url(#sg-${gradId})`} />}
      <path d={linePath} fill="none" stroke={color} strokeWidth={1.35} strokeLinejoin="round" strokeLinecap="round" />
      {showEndDot && <circle cx={last[0]} cy={last[1]} r={2} fill={color} />}
    </svg>
  );
};

interface BarMeterProps {
  value: number;
  maxAbs: number;
  positiveColor?: string;
  negativeColor?: string;
  className?: string;
}

/**
 * Compact proportional horizontal bar for inline P&L / Sharpe / magnitude visuals inside tables.
 */
export const BarMeter: React.FC<BarMeterProps> = ({
  value,
  maxAbs,
  positiveColor = '#00D066',
  negativeColor = '#FF4560',
  className = '',
}) => {
  const safeMax = maxAbs > 0 ? maxAbs : 1;
  const pct = Math.min(100, Math.max(4, (Math.abs(value) / safeMax) * 100));
  const color = value >= 0 ? positiveColor : negativeColor;
  return (
    <div className={`h-1.5 w-16 bg-[#131922] rounded-[1px] overflow-hidden shrink-0 ${className}`}>
      <div
        className="h-full transition-all duration-200"
        style={{ width: `${pct}%`, backgroundColor: color, opacity: 0.9 }}
      />
    </div>
  );
};
