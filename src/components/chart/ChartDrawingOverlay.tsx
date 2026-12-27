import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IChartApi, ISeriesApi, SeriesType, Time } from 'lightweight-charts';
import { Bar } from '../../types/quant';
import { formatChartPrice } from './chartIndicators';
import { ChartLineStyleKey, hexToRgba, toSvgDashArray } from './chartSettings';

export type DrawingTool =
  | 'cursor'
  | 'trendline'
  | 'hline'
  | 'hray'
  | 'fib'
  | 'rect'
  | 'measure'
  | 'long_pos'
  | 'short_pos';

export interface ChartAnchor {
  /** Unix timestamp in seconds (may sit past the latest bar via logical extrapolation). */
  timeSec: number;
  price: number;
}

export interface ChartDrawing {
  id: string;
  tool: Exclude<DrawingTool, 'cursor'>;
  p1: ChartAnchor;
  p2?: ChartAnchor;
  color: string;
  label?: string;
  lineWidth?: number;
  lineStyle?: ChartLineStyleKey;
  fillOpacity?: number;
  extendRight?: boolean;
  showPriceLabel?: boolean;
  fibLevels?: number[];
  stopPrice?: number;
  locked?: boolean;
  visible?: boolean;
}

export const DEFAULT_FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export const TOOL_DEFAULT_COLOR: Record<Exclude<DrawingTool, 'cursor'>, string> = {
  trendline: '#FF9900',
  hline: '#4DA3FF',
  hray: '#38BDF8',
  fib: '#A78BFA',
  rect: '#F59E0B',
  measure: '#00D066',
  long_pos: '#00D066',
  short_pos: '#FF4560',
};

interface ChartDrawingOverlayProps {
  chartRef: React.MutableRefObject<IChartApi | null>;
  seriesRef: React.MutableRefObject<ISeriesApi<SeriesType> | null>;
  bars: Bar[];
  precision: number;
  activeTool: DrawingTool;
  magnetMode: boolean;
  drawings: ChartDrawing[];
  selectedId: string | null;
  onAddDrawing: (d: ChartDrawing) => void;
  onSelectDrawing: (id: string | null) => void;
  onDeleteDrawing: (id: string) => void;
  onToolComplete: () => void;
  width: number;
  height: number;
  renderTick: number;
}

function estimateBarStepSec(bars: Bar[]): number {
  if (bars.length < 2) return 60;
  const tail = bars.slice(-30);
  const diffs: number[] = [];
  for (let i = 1; i < tail.length; i++) {
    const d = tail[i].timeSec - tail[i - 1].timeSec;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 60;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

function formatDuration(sec: number): string {
  const abs = Math.abs(Math.round(sec));
  if (abs < 60) return `${abs}s`;
  if (abs < 3600) return `${Math.round(abs / 60)}m`;
  if (abs < 86400) {
    const h = Math.floor(abs / 3600);
    const m = Math.round((abs % 3600) / 60);
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  const d = Math.floor(abs / 86400);
  const h = Math.round((abs % 86400) / 3600);
  return h > 0 ? `${d}d ${h}h` : `${d}d`;
}

function makeId(): string {
  return `drw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export const ChartDrawingOverlay: React.FC<ChartDrawingOverlayProps> = ({
  chartRef,
  seriesRef,
  bars,
  precision,
  activeTool,
  magnetMode,
  drawings,
  selectedId,
  onAddDrawing,
  onSelectDrawing,
  onDeleteDrawing,
  onToolComplete,
  width,
  height,
  renderTick,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draftP1, setDraftP1] = useState<ChartAnchor | null>(null);
  const [hoverAnchor, setHoverAnchor] = useState<ChartAnchor | null>(null);

  useEffect(() => {
    setDraftP1(null);
    setHoverAnchor(null);
  }, [activeTool]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape') {
        if (draftP1) {
          setDraftP1(null);
          setHoverAnchor(null);
        } else if (selectedId) {
          onSelectDrawing(null);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        const match = drawings.find((item) => item.id === selectedId);
        if (match?.locked) return;
        onDeleteDrawing(selectedId);
        onSelectDrawing(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftP1, selectedId, drawings, onDeleteDrawing, onSelectDrawing]);

  const timeSecToX = useCallback(
    (timeSec: number): number | null => {
      const chart = chartRef.current;
      if (!chart || bars.length === 0) return null;
      const ts = chart.timeScale();
      const direct = ts.timeToCoordinate(timeSec as Time);
      if (direct !== null && Number.isFinite(direct)) return direct;

      const step = estimateBarStepSec(bars);
      const first = bars[0];
      const last = bars[bars.length - 1];
      if (timeSec < first.timeSec) {
        const deltaBars = (timeSec - first.timeSec) / step;
        const c = ts.logicalToCoordinate(deltaBars as any);
        return c !== null && Number.isFinite(c) ? c : null;
      }
      if (timeSec > last.timeSec) {
        const deltaBars = (timeSec - last.timeSec) / step;
        const c = ts.logicalToCoordinate((bars.length - 1 + deltaBars) as any);
        return c !== null && Number.isFinite(c) ? c : null;
      }

      let lo = 0;
      let hi = bars.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].timeSec < timeSec) lo = mid + 1;
        else hi = mid;
      }
      const c = ts.logicalToCoordinate(lo as any);
      return c !== null && Number.isFinite(c) ? c : null;
    },
    [chartRef, bars]
  );

  const priceToY = useCallback(
    (price: number): number | null => {
      const series = seriesRef.current;
      if (!series) return null;
      const y = series.priceToCoordinate(price);
      return y !== null && Number.isFinite(y) ? y : null;
    },
    [seriesRef]
  );

  const coordsToAnchor = useCallback(
    (x: number, y: number): ChartAnchor | null => {
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (!chart || !series || bars.length === 0) return null;

      let price: number | null = series.coordinateToPrice(y);
      if (price === null || !Number.isFinite(price)) return null;

      const ts = chart.timeScale();
      const rawTime = ts.coordinateToTime(x);
      let timeSec: number | null = typeof rawTime === 'number' ? rawTime : null;

      const logical = ts.coordinateToLogical(x);
      const step = estimateBarStepSec(bars);

      if (timeSec === null && logical !== null && Number.isFinite(logical)) {
        const idx = Math.round(logical);
        if (idx >= 0 && idx < bars.length) {
          timeSec = bars[idx].timeSec;
        } else if (idx < 0) {
          timeSec = bars[0].timeSec + idx * step;
        } else {
          timeSec = bars[bars.length - 1].timeSec + (idx - (bars.length - 1)) * step;
        }
      }

      if (timeSec === null) return null;

      if (magnetMode && logical !== null && Number.isFinite(logical)) {
        const idx = Math.max(0, Math.min(bars.length - 1, Math.round(logical)));
        const bar = bars[idx];
        if (bar) {
          const candidates = [bar.open, bar.high, bar.low, bar.close];
          let best = price;
          let bestDist = Infinity;
          for (const c of candidates) {
            const cy = series.priceToCoordinate(c);
            if (cy === null) continue;
            const d = Math.abs(cy - y);
            if (d < bestDist) {
              bestDist = d;
              best = c;
            }
          }
          if (bestDist < 36) {
            price = best;
            timeSec = bar.timeSec;
          }
        }
      }

      return { timeSec, price };
    },
    [chartRef, seriesRef, bars, magnetMode]
  );

  const getPointerAnchor = (e: React.MouseEvent<SVGSVGElement>): ChartAnchor | null => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    return coordsToAnchor(x, y);
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === 'cursor') return;
    const a = getPointerAnchor(e);
    if (a) setHoverAnchor(a);
  };

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === 'cursor') return;
    e.stopPropagation();
    const anchor = getPointerAnchor(e);
    if (!anchor) return;

    if (activeTool === 'hline') {
      const d: ChartDrawing = {
        id: makeId(),
        tool: 'hline',
        p1: anchor,
        color: TOOL_DEFAULT_COLOR.hline,
        lineWidth: 1.5,
        lineStyle: 'dashed',
        showPriceLabel: true,
      };
      onAddDrawing(d);
      onToolComplete();
      return;
    }

    if (activeTool === 'hray') {
      const d: ChartDrawing = {
        id: makeId(),
        tool: 'hray',
        p1: anchor,
        color: TOOL_DEFAULT_COLOR.hray,
        lineWidth: 1.5,
        lineStyle: 'solid',
        showPriceLabel: true,
      };
      onAddDrawing(d);
      onToolComplete();
      return;
    }

    if (!draftP1) {
      setDraftP1(anchor);
      setHoverAnchor(anchor);
      return;
    }

    onAddDrawing({
      id: makeId(),
      tool: activeTool,
      p1: draftP1,
      p2: anchor,
      color: TOOL_DEFAULT_COLOR[activeTool],
      lineWidth: 1.5,
      lineStyle: 'solid',
      fillOpacity: activeTool === 'rect' ? 0.14 : 0.16,
      showPriceLabel: true,
      fibLevels: activeTool === 'fib' ? [...DEFAULT_FIB_LEVELS] : undefined,
    });
    setDraftP1(null);
    setHoverAnchor(null);
    onToolComplete();
  };

  const countBarsBetween = (t1: number, t2: number): number => {
    const minT = Math.min(t1, t2);
    const maxT = Math.max(t1, t2);
    let count = 0;
    for (const b of bars) {
      if (b.timeSec >= minT && b.timeSec <= maxT) count++;
    }
    return count;
  };

  const plotWidth = Math.max(0, width - 64);

  const renderDrawing = (d: ChartDrawing, isPreview = false) => {
    if (!isPreview && d.visible === false) return null;

    const isSelected = !isPreview && d.id === selectedId;
    const baseWidth = d.lineWidth ?? 1.5;
    const strokeW = isSelected ? Math.max(baseWidth + 0.8, 2) : baseWidth;
    const dash = toSvgDashArray(d.lineStyle ?? (d.tool === 'hline' ? 'dashed' : 'solid'));
    const fillOp = d.fillOpacity ?? 0.14;
    const showPrice = d.showPriceLabel !== false;

    const selectProps = isPreview
      ? {}
      : {
          style: { cursor: 'pointer', pointerEvents: 'stroke' as const },
          onClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            onSelectDrawing(isSelected ? null : d.id);
          },
        };

    const y1 = priceToY(d.p1.price);
    const x1 = timeSecToX(d.p1.timeSec);

    if (d.tool === 'hline') {
      if (y1 === null) return null;
      const badgeText = [
        showPrice ? formatChartPrice(d.p1.price, precision) : '',
        d.label?.trim() || '',
      ]
        .filter(Boolean)
        .join(' · ');
      const boxW = Math.max(58, badgeText.length * 6.4 + 12);
      return (
        <g key={d.id} opacity={isPreview ? 0.65 : 1}>
          <line x1={0} y1={y1} x2={plotWidth} y2={y1} stroke="transparent" strokeWidth={12} {...selectProps} />
          <line
            x1={0}
            y1={y1}
            x2={plotWidth}
            y2={y1}
            stroke={d.color}
            strokeWidth={strokeW}
            strokeDasharray={dash}
          />
          {badgeText && (
            <>
              <rect x={6} y={y1 - 16} width={boxW} height={14} rx={2} fill="#0B1018" stroke={d.color} strokeWidth={isSelected ? 1.2 : 0.8} />
              <text x={11} y={y1 - 6} fill={d.color} fontSize={9.5} fontFamily='"IBM Plex Mono", monospace'>
                {badgeText}
              </text>
            </>
          )}
        </g>
      );
    }

    if (d.tool === 'hray') {
      if (x1 === null || y1 === null) return null;
      const rx1 = Math.max(0, x1);
      const text = [
        showPrice ? formatChartPrice(d.p1.price, precision) : '',
        d.label?.trim() || '',
      ]
        .filter(Boolean)
        .join(' · ');
      return (
        <g key={d.id} opacity={isPreview ? 0.65 : 1}>
          <line x1={rx1} y1={y1} x2={plotWidth} y2={y1} stroke="transparent" strokeWidth={12} {...selectProps} />
          <line
            x1={rx1}
            y1={y1}
            x2={plotWidth}
            y2={y1}
            stroke={d.color}
            strokeWidth={strokeW}
            strokeDasharray={dash}
          />
          <circle cx={x1} cy={y1} r={isSelected ? 4.2 : 2.8} fill={d.color} />
          {text && (
            <text x={rx1 + 6} y={y1 - 4} fill={d.color} fontSize={9.5} fontFamily='"IBM Plex Mono", monospace'>
              {text}
            </text>
          )}
        </g>
      );
    }

    if (!d.p2 || x1 === null || y1 === null) return null;
    const x2 = timeSecToX(d.p2.timeSec);
    const y2 = priceToY(d.p2.price);
    if (x2 === null || y2 === null) return null;

    if (d.tool === 'trendline') {
      let endX = x2;
      let endY = y2;
      if (d.extendRight && x2 !== x1) {
        const slope = (y2 - y1) / (x2 - x1);
        if (x2 > x1) {
          endX = plotWidth;
          endY = y1 + slope * (endX - x1);
        } else {
          endX = 0;
          endY = y1 + slope * (endX - x1);
        }
      }
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2;
      return (
        <g key={d.id} opacity={isPreview ? 0.7 : 1}>
          <line x1={x1} y1={y1} x2={endX} y2={endY} stroke="transparent" strokeWidth={12} {...selectProps} />
          <line
            x1={x1}
            y1={y1}
            x2={endX}
            y2={endY}
            stroke={d.color}
            strokeWidth={strokeW}
            strokeDasharray={dash}
          />
          <circle cx={x1} cy={y1} r={isSelected ? 4.2 : 2.5} fill="#000" stroke={d.color} strokeWidth={1.3} />
          <circle cx={x2} cy={y2} r={isSelected ? 4.2 : 2.5} fill="#000" stroke={d.color} strokeWidth={1.3} />
          {d.label && (
            <text
              x={midX}
              y={midY - 6}
              textAnchor="middle"
              fill={d.color}
              fontSize={9.5}
              fontFamily='"IBM Plex Mono", monospace'
            >
              {d.label}
            </text>
          )}
        </g>
      );
    }

    if (d.tool === 'rect') {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.max(2, Math.abs(x2 - x1));
      const rh = Math.max(2, Math.abs(y2 - y1));
      return (
        <g key={d.id} opacity={isPreview ? 0.7 : 1}>
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill={hexToRgba(d.color, fillOp)}
            stroke={d.color}
            strokeWidth={strokeW}
            strokeDasharray={dash}
            {...selectProps}
            style={{ cursor: 'pointer', pointerEvents: isPreview ? 'none' : 'all' }}
          />
          {d.label && (
            <text
              x={rx + 6}
              y={ry + 12}
              fill={d.color}
              fontSize={9.5}
              fontFamily='"IBM Plex Mono", monospace'
            >
              {d.label}
            </text>
          )}
          <circle cx={x1} cy={y1} r={isSelected ? 3.8 : 2} fill={d.color} />
          <circle cx={x2} cy={y2} r={isSelected ? 3.8 : 2} fill={d.color} />
        </g>
      );
    }

    if (d.tool === 'measure') {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      const rw = Math.max(2, Math.abs(x2 - x1));
      const rh = Math.max(2, Math.abs(y2 - y1));
      const delta = d.p2.price - d.p1.price;
      const pct = d.p1.price !== 0 ? (delta / d.p1.price) * 100 : 0;
      const barCount = countBarsBetween(d.p1.timeSec, d.p2.timeSec);
      const dur = formatDuration(d.p2.timeSec - d.p1.timeSec);
      const up = delta >= 0;
      const color = up ? '#00D066' : '#FF4560';
      const fill = hexToRgba(color, fillOp);
      const midX = rx + rw / 2;
      const boxX = Math.max(4, Math.min(Math.max(4, plotWidth - 178), midX - 87));
      const labelY = up ? Math.max(24, ry - 8) : Math.min(height - 34, ry + rh + 18);

      return (
        <g key={d.id} opacity={isPreview ? 0.85 : 1}>
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill={fill}
            stroke={color}
            strokeWidth={isSelected ? Math.max(baseWidth, 1.8) : Math.min(baseWidth, 1.4)}
            strokeDasharray={dash === 'none' ? '3 2' : dash}
            {...selectProps}
            style={{ cursor: 'pointer', pointerEvents: isPreview ? 'none' : 'all' }}
          />
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={1.2} />
          <rect
            x={boxX}
            y={labelY - 14}
            width={174}
            height={28}
            rx={2}
            fill="#0A0F18"
            stroke={color}
            strokeWidth={0.9}
          />
          <text
            x={boxX + 87}
            y={labelY - 2}
            textAnchor="middle"
            fill={color}
            fontSize={9.5}
            fontWeight={600}
            fontFamily='"IBM Plex Mono", monospace'
          >
            {up ? '+' : ''}
            {formatChartPrice(delta, precision)} ({up ? '+' : ''}
            {pct.toFixed(2)}%)
          </text>
          <text
            x={boxX + 87}
            y={labelY + 10}
            textAnchor="middle"
            fill="#98A4B5"
            fontSize={9}
            fontFamily='"IBM Plex Mono", monospace'
          >
            {barCount} bars · {dur}
            {d.label ? ` · ${d.label}` : ''}
          </text>
        </g>
      );
    }

    if (d.tool === 'fib') {
      const lx = Math.min(x1, x2);
      const diff = d.p2.price - d.p1.price;
      const levels = d.fibLevels && d.fibLevels.length > 0 ? d.fibLevels : DEFAULT_FIB_LEVELS;
      const endX = d.extendRight ? plotWidth : Math.min(plotWidth, Math.max(lx + 120, Math.max(x1, x2) + 80));
      return (
        <g key={d.id} opacity={isPreview ? 0.72 : 1}>
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={d.color} strokeWidth={1} strokeDasharray="2 3" {...selectProps} />
          {levels.map((lvl) => {
            const p = d.p1.price + diff * lvl;
            const ly = priceToY(p);
            if (ly === null) return null;
            const isGold = lvl === 0.618 || lvl === 0.5;
            const lc = isGold ? '#FF9900' : d.color;
            return (
              <g key={lvl}>
                <line x1={lx} y1={ly} x2={endX} y2={ly} stroke="transparent" strokeWidth={8} {...selectProps} />
                <line
                  x1={lx}
                  y1={ly}
                  x2={endX}
                  y2={ly}
                  stroke={lc}
                  strokeWidth={isGold ? Math.max(baseWidth, 1.3) : Math.max(0.8, baseWidth - 0.3)}
                  strokeDasharray={dash}
                  strokeOpacity={isSelected ? 1 : 0.8}
                />
                {showPrice && (
                  <text
                    x={lx + 4}
                    y={ly - 3}
                    fill={lc}
                    fontSize={9}
                    fontFamily='"IBM Plex Mono", monospace'
                  >
                    {(lvl * 100).toFixed(1)}% ({formatChartPrice(p, precision)})
                  </text>
                )}
              </g>
            );
          })}
          {d.label && (
            <text x={lx + 4} y={Math.min(y1, y2) - 14} fill={d.color} fontSize={9.5} fontFamily='"IBM Plex Mono", monospace'>
              {d.label}
            </text>
          )}
        </g>
      );
    }

    if (d.tool === 'long_pos' || d.tool === 'short_pos') {
      const entry = d.p1.price;
      const target = d.p2.price;
      const reward = Math.abs(target - entry);
      const defaultStop = d.tool === 'long_pos' ? entry - reward * 0.5 : entry + reward * 0.5;
      const stop = d.stopPrice ?? defaultStop;
      const risk = Math.abs(entry - stop);
      const rr = risk > 0 ? (reward / risk).toFixed(2) : '—';

      const yEntry = priceToY(entry);
      const yTarget = priceToY(target);
      const yStop = priceToY(stop);
      if (yEntry === null || yTarget === null || yStop === null) return null;

      const lx = Math.min(x1, x2);
      const rw = Math.max(82, Math.abs(x2 - x1));
      const tpTop = Math.min(yEntry, yTarget);
      const tpH = Math.max(2, Math.abs(yTarget - yEntry));
      const slTop = Math.min(yEntry, yStop);
      const slH = Math.max(2, Math.abs(yStop - yEntry));

      return (
        <g key={d.id} opacity={isPreview ? 0.8 : 1}>
          <rect
            x={lx}
            y={tpTop}
            width={rw}
            height={tpH}
            fill={hexToRgba('#00D066', fillOp)}
            stroke="#00D066"
            strokeWidth={isSelected ? Math.max(baseWidth, 1.5) : 0.9}
            strokeDasharray={dash}
            {...selectProps}
            style={{ cursor: 'pointer', pointerEvents: isPreview ? 'none' : 'all' }}
          />
          <rect
            x={lx}
            y={slTop}
            width={rw}
            height={slH}
            fill={hexToRgba('#FF4560', fillOp)}
            stroke="#FF4560"
            strokeWidth={isSelected ? Math.max(baseWidth, 1.5) : 0.9}
            strokeDasharray={dash}
            {...selectProps}
            style={{ cursor: 'pointer', pointerEvents: isPreview ? 'none' : 'all' }}
          />
          <line x1={lx} y1={yEntry} x2={lx + rw} y2={yEntry} stroke="#E6EBF2" strokeWidth={1.1} />
          <text x={lx + 4} y={yEntry - 4} fill="#E6EBF2" fontSize={9.2} fontFamily='"IBM Plex Mono", monospace'>
            {d.tool === 'long_pos' ? 'LONG' : 'SHORT'} R:R 1:{rr} · TP {formatChartPrice(target, precision)} · SL {formatChartPrice(stop, precision)}
            {d.label ? ` · ${d.label}` : ''}
          </text>
        </g>
      );
    }

    return null;
  };

  const previewDrawing: ChartDrawing | null =
    activeTool !== 'cursor' && hoverAnchor
      ? activeTool === 'hline' || activeTool === 'hray'
        ? {
            id: '__preview__',
            tool: activeTool,
            p1: hoverAnchor,
            color: TOOL_DEFAULT_COLOR[activeTool],
            lineWidth: 1.5,
            lineStyle: activeTool === 'hline' ? 'dashed' : 'solid',
            showPriceLabel: true,
          }
        : draftP1
        ? {
            id: '__preview__',
            tool: activeTool,
            p1: draftP1,
            p2: hoverAnchor,
            color: TOOL_DEFAULT_COLOR[activeTool],
            lineWidth: 1.5,
            lineStyle: 'solid',
            fillOpacity: 0.14,
            showPriceLabel: true,
          }
        : null
      : null;

  const isDrawingMode = activeTool !== 'cursor';

  return (
    <svg
      ref={svgRef}
      width={width}
      height={height}
      data-render-tick={renderTick}
      className="absolute inset-0 z-10 select-none"
      style={{
        pointerEvents: isDrawingMode ? 'all' : 'none',
        cursor: isDrawingMode ? 'crosshair' : 'default',
      }}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverAnchor(null)}
      onClick={handleClick}
    >
      {drawings.map((d) => renderDrawing(d, false))}
      {previewDrawing && renderDrawing(previewDrawing, true)}
      {isDrawingMode && hoverAnchor && (() => {
        const hx = timeSecToX(hoverAnchor.timeSec);
        const hy = priceToY(hoverAnchor.price);
        if (hx === null || hy === null) return null;
        return (
          <circle
            cx={hx}
            cy={hy}
            r={magnetMode ? 4.5 : 3}
            fill={magnetMode ? '#FF9900' : '#E6EBF2'}
            fillOpacity={0.85}
            pointerEvents="none"
          />
        );
      })()}
    </svg>
  );
};
