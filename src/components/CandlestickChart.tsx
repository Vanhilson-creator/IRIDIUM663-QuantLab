import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelMaximizedContext } from './terminal/Panel';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  CrosshairMode,
  HistogramSeries,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  ITextWatermarkPluginApi,
  LineSeries,
  LineStyle,
  LogicalRange,
  PriceScaleMode,
  SeriesMarker,
  SeriesType,
  TextWatermarkOptions,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import {
  AlignJustify,
  Camera,
  ChevronsRight,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  MoveRight,
  Ruler,
  Settings,
  Slash,
  Square,
  Trash2,
  TrendingDown,
  TrendingUp,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Bar } from '../types/quant';
import {
  computeBollingerSeries,
  computeEmaSeries,
  computeMacdSeries,
  computeOrbSeries,
  computeRsiSeries,
  computeSessionVwap,
  computeSmaSeries,
  formatChartPrice,
  inferPricePrecision,
} from './chart/chartIndicators';
import { ChartDrawing, ChartDrawingOverlay, DrawingTool } from './chart/ChartDrawingOverlay';
import {
  ChartSettings,
  hexToRgba,
  loadChartSettings,
  saveChartSettings,
  toLightweightLineStyle,
} from './chart/chartSettings';
import { ChartSettingsModal } from './chart/ChartSettingsModal';
import { DrawingPropertiesBar } from './chart/DrawingPropertiesBar';

export interface ChartSignalMarker {
  timeSec: number;
  type: 'long_entry' | 'short_entry' | 'exit';
  price: number;
  label: string;
}

export interface ChartPriceLine {
  price: number;
  color: string;
  label?: string;
  dashed?: boolean;
}

export type ChartStyle = 'candles' | 'hollow' | 'bars' | 'line' | 'area';
export type OscillatorMode = 'off' | 'rsi' | 'macd';

interface CandlestickChartProps {
  bars: Bar[];
  symbol: string;
  timeframe: string;
  timezone: string;
  sourceLabel: string;
  height?: number;
  /** Rows of charts sharing a maximized panel. */
  maximizedRows?: number;
  signals?: ChartSignalMarker[];
  priceLines?: ChartPriceLine[];
  defaultEma?: boolean;
  defaultVwap?: boolean;
  defaultBb?: boolean;
  defaultOrb?: boolean;
  defaultStyle?: ChartStyle;
  orbMinutes?: number;
  headerRight?: React.ReactNode;
  liveBar?: Bar | null;
  isLive?: boolean;
  storageKey?: string;
  onTimeframeChange?: (tf: string) => void;
}

const DRAWINGS_STORAGE_PREFIX = 'iridium663_chart_drawings_';

function loadSavedDrawings(key: string): ChartDrawing[] {
  try {
    const raw = window.localStorage.getItem(DRAWINGS_STORAGE_PREFIX + key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDrawings(key: string, items: ChartDrawing[]): void {
  try {
    window.localStorage.setItem(DRAWINGS_STORAGE_PREFIX + key, JSON.stringify(items.slice(-200)));
  } catch {
    // ignore storage quota errors
  }
}

function toMainSeriesPoint(bar: Bar, style: ChartStyle) {
  const time = bar.timeSec as UTCTimestamp;
  if (style === 'line' || style === 'area') {
    return { time, value: bar.close };
  }
  return {
    time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
  };
}

function buildWatermarkOptions(
  wm: ChartSettings['watermark'],
  symbol: string,
  timeframe: string
): Partial<TextWatermarkOptions> {
  const lines: TextWatermarkOptions['lines'] = [];
  const mainText = (wm.text || 'IRIDIUM663').trim();
  if (mainText) {
    lines.push({
      color: hexToRgba(wm.color, wm.opacity),
      text: mainText,
      fontSize: wm.fontSize,
      lineHeight: Math.round(wm.fontSize * 1.15),
      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
      fontStyle: wm.fontStyle,
    });
  }
  if (wm.showSymbolLine && (symbol || timeframe)) {
    const subSize = Math.max(11, Math.round(wm.fontSize * 0.32));
    lines.push({
      color: hexToRgba(wm.color, Math.min(0.45, wm.opacity * 0.85)),
      text: `${symbol} · ${timeframe}`.trim(),
      fontSize: subSize,
      lineHeight: Math.round(subSize * 1.3),
      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
      fontStyle: 'normal',
    });
  }
  return {
    visible: wm.visible && lines.length > 0,
    horzAlign: wm.horzAlign,
    vertAlign: wm.vertAlign,
    lines,
  };
}

function getMainSeriesStyleOptions(style: ChartStyle, sym: ChartSettings['symbol']) {
  const priceLine = {
    priceLineVisible: sym.priceLineVisible,
    priceLineColor: sym.priceLineColor,
    priceLineStyle: toLightweightLineStyle(sym.priceLineStyle),
  };
  if (style === 'hollow') {
    return {
      upColor: 'rgba(0, 0, 0, 0)',
      downColor: sym.downColor,
      borderVisible: sym.showBorders,
      borderUpColor: sym.borderUpColor,
      borderDownColor: sym.borderDownColor,
      wickVisible: sym.showWicks,
      wickUpColor: sym.wickUpColor,
      wickDownColor: sym.wickDownColor,
      ...priceLine,
    };
  }
  if (style === 'bars') {
    return {
      upColor: sym.upColor,
      downColor: sym.downColor,
      thinBars: false,
      ...priceLine,
    };
  }
  if (style === 'line') {
    return {
      color: sym.lineColor,
      lineWidth: 2 as const,
      ...priceLine,
    };
  }
  if (style === 'area') {
    return {
      lineColor: sym.lineColor,
      topColor: hexToRgba(sym.lineColor, 0.28),
      bottomColor: hexToRgba(sym.lineColor, 0.02),
      lineWidth: 2 as const,
      ...priceLine,
    };
  }
  return {
    upColor: sym.upColor,
    downColor: sym.downColor,
    borderVisible: sym.showBorders,
    borderUpColor: sym.borderUpColor,
    borderDownColor: sym.borderDownColor,
    wickVisible: sym.showWicks,
    wickUpColor: sym.wickUpColor,
    wickDownColor: sym.wickDownColor,
    ...priceLine,
  };
}

function createStyledMainSeries(
  chart: IChartApi,
  style: ChartStyle,
  precision: number,
  minMove: number,
  sym: ChartSettings['symbol']
): ISeriesApi<SeriesType> {
  const priceFormat = { type: 'price' as const, precision, minMove };
  const opts = getMainSeriesStyleOptions(style, sym);
  if (style === 'bars') {
    return chart.addSeries(BarSeries, { ...(opts as any), priceFormat });
  }
  if (style === 'line') {
    return chart.addSeries(LineSeries, { ...(opts as any), priceFormat });
  }
  if (style === 'area') {
    return chart.addSeries(AreaSeries, { ...(opts as any), priceFormat });
  }
  return chart.addSeries(CandlestickSeries, { ...(opts as any), priceFormat });
}

const DRAWING_TOOLS: Array<{ id: DrawingTool; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'cursor', label: 'Pan / Crosshair (Esc)', icon: MousePointer2 },
  { id: 'trendline', label: 'Trendline (2 clicks)', icon: Slash },
  { id: 'hline', label: 'Horizontal Line (1 click)', icon: Minus },
  { id: 'hray', label: 'Horizontal Ray (1 click)', icon: MoveRight },
  { id: 'fib', label: 'Fib Retracement (2 clicks)', icon: AlignJustify },
  { id: 'rect', label: 'Price Zone Box (2 clicks)', icon: Square },
  { id: 'measure', label: 'Measure Range / Bars (2 clicks)', icon: Ruler },
  { id: 'long_pos', label: 'Long R:R Position (Entry → TP)', icon: TrendingUp },
  { id: 'short_pos', label: 'Short R:R Position (Entry → TP)', icon: TrendingDown },
];

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  bars,
  symbol,
  timeframe,
  timezone,
  sourceLabel,
  height = 360,
  maximizedRows = 1,
  signals = [],
  priceLines = [],
  defaultEma = true,
  defaultVwap = false,
  defaultBb = false,
  defaultOrb = false,
  defaultStyle = 'candles',
  orbMinutes = 15,
  headerRight,
  liveBar = null,
  isLive = false,
  storageKey,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const oscContainerRef = useRef<HTMLDivElement | null>(null);

  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const watermarkRef = useRef<ITextWatermarkPluginApi<Time> | null>(null);
  const priceLineRefs = useRef<IPriceLine[]>([]);
  const overlaySeriesRef = useRef<Map<string, ISeriesApi<SeriesType>>>(new Map());
  const volSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);

  const oscChartRef = useRef<IChartApi | null>(null);
  const isSyncingRangeRef = useRef(false);

  const hasInitialFitRef = useRef(false);
  const lastDatasetKeyRef = useRef('');
  const lastStyleRef = useRef<ChartStyle>(defaultStyle);
  const lastPrecisionRef = useRef(2);
  const lastVisibleRangeRef = useRef<LogicalRange | null>(null);
  const barLookupRef = useRef<Map<number, { bar: Bar; prevClose: number }>>(new Map());
  const followLiveRef = useRef(true);
  const prevClosedLenRef = useRef(0);
  const liveBarRef = useRef<Bar | null>(liveBar);
  liveBarRef.current = liveBar;

  const [chartSettings, setChartSettings] = useState<ChartSettings>(() => loadChartSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [chartStyle, setChartStyle] = useState<ChartStyle>(defaultStyle);
  const [showEma, setShowEma] = useState(defaultEma);
  const [showSma, setShowSma] = useState(false);
  const [showVwap, setShowVwap] = useState(defaultVwap);
  const [showBb, setShowBb] = useState(defaultBb);
  const [showOrb, setShowOrb] = useState(defaultOrb);
  const [showVolume, setShowVolume] = useState(true);
  const [showSignals, setShowSignals] = useState(true);
  const [oscillator, setOscillator] = useState<OscillatorMode>('off');

  const [autoScale, setAutoScale] = useState(true);
  const [priceScaleMode, setPriceScaleMode] = useState<PriceScaleMode>(PriceScaleMode.Normal);
  const [followLive, setFollowLive] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [magnetMode, setMagnetMode] = useState(true);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);

  const drawingKey = storageKey || symbol || 'default';
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() => loadSavedDrawings(drawingKey));

  const [paneSize, setPaneSize] = useState<{ width: number; height: number }>({ width: 0, height });
  const [overlayTick, setOverlayTick] = useState(0);

  const [hoverBar, setHoverBar] = useState<{
    time: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    changePct: number;
    isForming?: boolean;
  } | null>(null);

  const inMaximizedPanel = React.useContext(PanelMaximizedContext);
  const effectiveHeight = useMemo(() => {
    if (!isFullscreen && inMaximizedPanel) {
      // 44px panel chrome; 108px chart toolbar and legend per row
      const fit = Math.floor((window.innerHeight - 44) / maximizedRows) - 108 - (oscillator !== 'off' ? 124 : 0);
      return Math.max(height, fit);
    }
    if (!isFullscreen) return height;
    const oscReserve = oscillator !== 'off' ? 136 : 0;
    return Math.max(320, window.innerHeight - 118 - oscReserve);
  }, [isFullscreen, height, oscillator, inMaximizedPanel, maximizedRows]);

  useEffect(() => {
    followLiveRef.current = followLive;
  }, [followLive]);

  // Reload drawings when symbol/storageKey changes
  useEffect(() => {
    setDrawings(loadSavedDrawings(drawingKey));
    setSelectedDrawingId(null);
  }, [drawingKey]);

  // Persist drawings whenever modified
  useEffect(() => {
    saveDrawings(drawingKey, drawings);
  }, [drawingKey, drawings]);

  // Persist chart settings whenever modified
  useEffect(() => {
    saveChartSettings(chartSettings);
  }, [chartSettings]);

  // Fullscreen Escape shortcut
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeTool === 'cursor' && !selectedDrawingId) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen, activeTool, selectedDrawingId]);

  // Clean monotonic closed bars
  const cleanBars = useMemo(() => {
    const dedup = new Map<number, Bar>();
    for (const b of bars) {
      if (
        b.timeSec > 0 &&
        Number.isFinite(b.open) &&
        Number.isFinite(b.high) &&
        Number.isFinite(b.low) &&
        Number.isFinite(b.close)
      ) {
        dedup.set(b.timeSec, b);
      }
    }
    return Array.from(dedup.values()).sort((a, b) => a.timeSec - b.timeSec);
  }, [bars]);

  const { precision, minMove } = useMemo(
    () => inferPricePrecision(liveBar ? [...cleanBars.slice(-10), liveBar] : cleanBars),
    [cleanBars, liveBar]
  );

  // Merge closed bars + forming live bar for lookup and indicators
  const displayBars = useMemo(() => {
    if (
      !liveBar ||
      liveBar.timeSec <= 0 ||
      !Number.isFinite(liveBar.open) ||
      !Number.isFinite(liveBar.high) ||
      !Number.isFinite(liveBar.low) ||
      !Number.isFinite(liveBar.close)
    ) {
      return cleanBars;
    }
    const last = cleanBars[cleanBars.length - 1];
    if (!last) return [liveBar];
    if (liveBar.timeSec === last.timeSec) {
      return [...cleanBars.slice(0, -1), liveBar];
    }
    if (liveBar.timeSec > last.timeSec) {
      return [...cleanBars, liveBar];
    }
    return cleanBars;
  }, [cleanBars, liveBar]);

  // Keep barLookupRef up to date for crosshair readout without recreating the chart
  useEffect(() => {
    const map = new Map<number, { bar: Bar; prevClose: number }>();
    for (let i = 0; i < displayBars.length; i++) {
      map.set(displayBars[i].timeSec, {
        bar: displayBars[i],
        prevClose: i > 0 ? displayBars[i - 1].close : displayBars[i].open,
      });
    }
    barLookupRef.current = map;
  }, [displayBars]);

  const bumpOverlay = useCallback(() => {
    setOverlayTick((t) => (t + 1) & 0x7fffffff);
  }, []);

  const hasChartData = displayBars.length > 0;

  // 1) CREATE CHART ONCE (never destroyed on live ticks, new bars, or indicator toggles!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasChartData) return;

    const c = chartSettings.canvas;
    const chart = createChart(el, {
      width: el.clientWidth,
      height: effectiveHeight,
      layout: {
        background: { type: ColorType.Solid, color: c.backgroundColor },
        textColor: c.textColor,
        fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
        fontSize: c.fontSize,
      },
      grid: {
        vertLines: {
          visible: c.vertGridVisible,
          color: c.gridColor,
          style: toLightweightLineStyle(c.gridStyle),
        },
        horzLines: {
          visible: c.horzGridVisible,
          color: c.gridColor,
          style: toLightweightLineStyle(c.gridStyle),
        },
      },
      crosshair: {
        mode: c.crosshairMode === 'magnet' ? CrosshairMode.Magnet : CrosshairMode.Normal,
        vertLine: {
          color: c.crosshairColor,
          width: c.crosshairWidth as 1 | 2 | 3 | 4,
          style: toLightweightLineStyle(c.crosshairStyle),
          labelBackgroundColor: c.crosshairColor,
        },
        horzLine: {
          color: c.crosshairColor,
          width: c.crosshairWidth as 1 | 2 | 3 | 4,
          style: toLightweightLineStyle(c.crosshairStyle),
          labelBackgroundColor: c.crosshairColor,
        },
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
      },
      kineticScroll: {
        mouse: true,
        touch: true,
      },
      rightPriceScale: {
        borderColor: c.borderColor,
        autoScale: true,
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      timeScale: {
        borderColor: c.borderColor,
        rightOffset: c.rightOffset,
        barSpacing: c.barSpacing,
        minBarSpacing: 1,
        shiftVisibleRangeOnNewBar: false,
        fixLeftEdge: false,
        fixRightEdge: false,
        timeVisible: timeframe !== '1d',
        secondsVisible: timeframe === '1m',
      },
    });

    chartRef.current = chart;
    const series = createStyledMainSeries(chart, chartStyle, precision, minMove, chartSettings.symbol);
    mainSeriesRef.current = series;
    watermarkRef.current = createTextWatermark(
      chart.panes()[0],
      buildWatermarkOptions(chartSettings.watermark, symbol, timeframe)
    );
    lastStyleRef.current = chartStyle;
    lastPrecisionRef.current = precision;
    hasInitialFitRef.current = false;

    const handleRangeChange = (range: LogicalRange | null) => {
      if (range) {
        lastVisibleRangeRef.current = range;
        // Detect if user scrolled away from the live edge
        const lastIdx = Math.max(0, barLookupRef.current.size - 1);
        const nearRight = range.to >= lastIdx - 1;
        if (followLiveRef.current !== nearRight && !isSyncingRangeRef.current) {
          followLiveRef.current = nearRight;
          setFollowLive(nearRight);
        }
        if (oscChartRef.current && !isSyncingRangeRef.current) {
          isSyncingRangeRef.current = true;
          try {
            oscChartRef.current.timeScale().setVisibleLogicalRange(range);
          } catch {
            // ignore during teardown
          }
          isSyncingRangeRef.current = false;
        }
      }
      bumpOverlay();
    };

    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRangeChange);

    chart.subscribeCrosshairMove((param) => {
      bumpOverlay();
      if (!param.time || typeof param.time !== 'number') {
        setHoverBar(null);
        return;
      }
      const match = barLookupRef.current.get(param.time);
      if (match) {
        const b = match.bar;
        const changePct = match.prevClose > 0 ? ((b.close - match.prevClose) / match.prevClose) * 100 : 0;
        const forming = liveBarRef.current !== null && liveBarRef.current.timeSec === b.timeSec;
        setHoverBar({
          time: b.timestampUtc.replace('T', ' ').slice(0, 19) + 'Z',
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
          changePct,
          isForming: forming,
        });
      }
    });

    // Trigger overlay re-projection after pointer drag/wheel on price axis (doesn't emit logicalRangeChange)
    const onPointerReleaseOrMove = () => bumpOverlay();
    el.addEventListener('pointermove', onPointerReleaseOrMove);
    el.addEventListener('wheel', onPointerReleaseOrMove, { passive: true });

    const ro = new ResizeObserver(() => {
      if (!el || !chartRef.current) return;
      const w = el.clientWidth;
      chartRef.current.applyOptions({ width: w, height: effectiveHeight });
      setPaneSize({ width: w, height: effectiveHeight });
      bumpOverlay();
    });
    ro.observe(el);
    setPaneSize({ width: el.clientWidth, height: effectiveHeight });

    return () => {
      el.removeEventListener('pointermove', onPointerReleaseOrMove);
      el.removeEventListener('wheel', onPointerReleaseOrMove);
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRangeChange);
      markersPluginRef.current = null;
      watermarkRef.current = null;
      priceLineRefs.current = [];
      overlaySeriesRef.current.clear();
      volSeriesRef.current = null;
      mainSeriesRef.current = null;
      chart.remove();
      chartRef.current = null;
    };
  }, [hasChartData, effectiveHeight]);

  // Live-apply Canvas / Grid / Crosshair / Axis settings without recreating the chart
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const c = chartSettings.canvas;
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: c.backgroundColor },
        textColor: c.textColor,
        fontSize: c.fontSize,
      },
      grid: {
        vertLines: {
          visible: c.vertGridVisible,
          color: c.gridColor,
          style: toLightweightLineStyle(c.gridStyle),
        },
        horzLines: {
          visible: c.horzGridVisible,
          color: c.gridColor,
          style: toLightweightLineStyle(c.gridStyle),
        },
      },
      crosshair: {
        mode: c.crosshairMode === 'magnet' ? CrosshairMode.Magnet : CrosshairMode.Normal,
        vertLine: {
          color: c.crosshairColor,
          width: c.crosshairWidth as 1 | 2 | 3 | 4,
          style: toLightweightLineStyle(c.crosshairStyle),
          labelBackgroundColor: c.crosshairColor,
        },
        horzLine: {
          color: c.crosshairColor,
          width: c.crosshairWidth as 1 | 2 | 3 | 4,
          style: toLightweightLineStyle(c.crosshairStyle),
          labelBackgroundColor: c.crosshairColor,
        },
      },
      rightPriceScale: { borderColor: c.borderColor },
      timeScale: {
        borderColor: c.borderColor,
        rightOffset: c.rightOffset,
        barSpacing: c.barSpacing,
      },
    });
  }, [chartSettings.canvas]);

  // Live-apply IRIDIUM663 background watermark settings
  useEffect(() => {
    if (!watermarkRef.current) return;
    watermarkRef.current.applyOptions(buildWatermarkOptions(chartSettings.watermark, symbol, timeframe));
  }, [chartSettings.watermark, symbol, timeframe, hasChartData, effectiveHeight]);

  // Live-apply Symbol / Candle / Line styling without resetting viewport
  useEffect(() => {
    const series = mainSeriesRef.current;
    if (!series) return;
    series.applyOptions(getMainSeriesStyleOptions(chartStyle, chartSettings.symbol) as any);
  }, [chartSettings.symbol, chartStyle, hasChartData, effectiveHeight]);

  // Update timeScale label granularity if timeframe prop changes (preserves viewport)
  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({
      timeVisible: timeframe !== '1d',
      secondsVisible: timeframe === '1m',
    });
  }, [timeframe]);

  // 2) APPLY SCALE OPTIONS (auto-scale, linear/log/%, volume margin) without resetting pan/zoom
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.priceScale('right').applyOptions({
      autoScale,
      mode: priceScaleMode,
      scaleMargins: { top: 0.08, bottom: showVolume ? 0.22 : 0.06 },
    });
    bumpOverlay();
  }, [autoScale, priceScaleMode, showVolume, bumpOverlay]);

  // 3) SWAP MAIN SERIES STYLE (Candles / Hollow / Bars / Line / Area) preserving viewport!
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || displayBars.length === 0) return;
    if (lastStyleRef.current === chartStyle && lastPrecisionRef.current === precision && mainSeriesRef.current) {
      return;
    }

    const savedRange = chart.timeScale().getVisibleLogicalRange();
    if (mainSeriesRef.current) {
      markersPluginRef.current = null;
      priceLineRefs.current = [];
      try {
        chart.removeSeries(mainSeriesRef.current);
      } catch {
        // already removed
      }
      mainSeriesRef.current = null;
    }

    const nextSeries = createStyledMainSeries(chart, chartStyle, precision, minMove, chartSettings.symbol);
    mainSeriesRef.current = nextSeries;
    lastStyleRef.current = chartStyle;
    lastPrecisionRef.current = precision;
    nextSeries.setData(displayBars.map((b) => toMainSeriesPoint(b, chartStyle)) as any);

    if (savedRange) {
      chart.timeScale().setVisibleLogicalRange(savedRange);
    }
    bumpOverlay();
  }, [chartStyle, precision, minMove, displayBars, bumpOverlay]);

  // 4) UPDATE CLOSED BAR DATA (no fitContent on appends!)
  useEffect(() => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series || displayBars.length === 0) return;

    const datasetKey = `${symbol}|${timeframe}`;
    const isNewDataset = datasetKey !== lastDatasetKeyRef.current;
    lastDatasetKeyRef.current = datasetKey;

    const prevLen = prevClosedLenRef.current;
    prevClosedLenRef.current = cleanBars.length;

    const isIncrementalAppend =
      !isNewDataset &&
      hasInitialFitRef.current &&
      cleanBars.length > prevLen &&
      cleanBars.length - prevLen <= 3;

    if (isIncrementalAppend) {
      for (let i = Math.max(0, prevLen - 1); i < cleanBars.length; i++) {
        series.update(toMainSeriesPoint(cleanBars[i], chartStyle) as any);
      }
      if (liveBar && liveBar.timeSec >= (cleanBars[cleanBars.length - 1]?.timeSec ?? 0)) {
        series.update(toMainSeriesPoint(liveBar, chartStyle) as any);
      }
      if (followLiveRef.current) {
        chart.timeScale().scrollToRealTime();
      }
    } else {
      const savedRange = !isNewDataset
        ? hasInitialFitRef.current
          ? chart.timeScale().getVisibleLogicalRange()
          : lastVisibleRangeRef.current
        : null;
      series.setData(displayBars.map((b) => toMainSeriesPoint(b, chartStyle)) as any);
      if (savedRange) {
        chart.timeScale().setVisibleLogicalRange(savedRange);
        hasInitialFitRef.current = true;
      } else if (!hasInitialFitRef.current || isNewDataset) {
        // Default to showing the latest ~180 bars so intraday/live charts feel crisp and scrollable immediately
        if (displayBars.length > 220) {
          chart.timeScale().setVisibleLogicalRange({
            from: displayBars.length - 180,
            to: displayBars.length + 10,
          });
        } else {
          chart.timeScale().fitContent();
        }
        hasInitialFitRef.current = true;
      }
    }
    bumpOverlay();
  }, [cleanBars, symbol, timeframe, chartStyle, hasChartData, effectiveHeight, bumpOverlay]);

  // 5) STREAM LIVE FORMING BAR (uses .update() — never touches viewport!)
  useEffect(() => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series || !liveBar) return;
    if (
      liveBar.timeSec <= 0 ||
      !Number.isFinite(liveBar.open) ||
      !Number.isFinite(liveBar.high) ||
      !Number.isFinite(liveBar.low) ||
      !Number.isFinite(liveBar.close)
    ) {
      return;
    }
    const lastClosedSec = cleanBars.length > 0 ? cleanBars[cleanBars.length - 1].timeSec : 0;
    if (liveBar.timeSec < lastClosedSec) return;
    try {
      series.update(toMainSeriesPoint(liveBar, chartStyle) as any);
      if (volSeriesRef.current && showVolume) {
        volSeriesRef.current.update({
          time: liveBar.timeSec as UTCTimestamp,
          value: liveBar.volume,
          color: liveBar.close >= liveBar.open ? 'rgba(0, 208, 102, 0.28)' : 'rgba(255, 69, 96, 0.28)',
        } as any);
      }
      if (followLiveRef.current) {
        chart.timeScale().scrollToRealTime();
      }
      bumpOverlay();
    } catch {
      // safe guard against timestamp rollback during reconnect
    }
  }, [liveBar, cleanBars, chartStyle, showVolume, bumpOverlay]);

  // 6) VOLUME HISTOGRAM (independent lifecycle, preserves viewport)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (!showVolume || displayBars.length === 0) {
      if (volSeriesRef.current) {
        try {
          chart.removeSeries(volSeriesRef.current);
        } catch {
          // ignore
        }
        volSeriesRef.current = null;
      }
      return;
    }
    if (!volSeriesRef.current) {
      const vol = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: 'vol',
      });
      chart.priceScale('vol').applyOptions({
        scaleMargins: { top: 0.82, bottom: 0 },
      });
      volSeriesRef.current = vol;
    }
    volSeriesRef.current.setData(
      displayBars.map((b) => ({
        time: b.timeSec as UTCTimestamp,
        value: b.volume,
        color: b.close >= b.open ? 'rgba(0, 208, 102, 0.24)' : 'rgba(255, 69, 96, 0.24)',
      })) as any
    );
  }, [showVolume, displayBars, hasChartData, effectiveHeight]);

  // 7) OVERLAY INDICATORS (EMA, SMA, VWAP, BB, ORB) without resetting viewport
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const map = overlaySeriesRef.current;

    const ensure = (key: string, opts: Record<string, unknown>, data: Array<{ time: UTCTimestamp; value: number }>) => {
      if (data.length === 0) {
        const existing = map.get(key);
        if (existing) {
          try {
            chart.removeSeries(existing);
          } catch {
            // ignore
          }
          map.delete(key);
        }
        return;
      }
      let s = map.get(key);
      if (!s) {
        s = chart.addSeries(LineSeries, {
          priceLineVisible: false,
          lastValueVisible: false,
          ...opts,
        } as any);
        map.set(key, s);
      } else {
        s.applyOptions(opts as any);
      }
      s.setData(data as any);
    };

    const removeIf = (key: string, cond: boolean) => {
      if (!cond) {
        const existing = map.get(key);
        if (existing) {
          try {
            chart.removeSeries(existing);
          } catch {
            // ignore
          }
          map.delete(key);
        }
      }
    };

    const ind = chartSettings.indicators;

    removeIf('ema12', showEma);
    removeIf('ema34', showEma);
    if (showEma) {
      ensure('ema12', { color: ind.emaFastColor, lineWidth: 1 }, computeEmaSeries(displayBars, ind.emaFast));
      ensure('ema34', { color: ind.emaSlowColor, lineWidth: 1 }, computeEmaSeries(displayBars, ind.emaSlow));
    }

    removeIf('sma20', showSma);
    removeIf('sma50', showSma);
    removeIf('sma200', showSma);
    if (showSma) {
      ensure('sma20', { color: ind.sma1Color, lineWidth: 1 }, computeSmaSeries(displayBars, ind.sma1));
      ensure('sma50', { color: ind.sma2Color, lineWidth: 1 }, computeSmaSeries(displayBars, ind.sma2));
      ensure('sma200', { color: ind.sma3Color, lineWidth: 2 }, computeSmaSeries(displayBars, ind.sma3));
    }

    removeIf('vwap', showVwap);
    if (showVwap) {
      ensure('vwap', { color: ind.vwapColor, lineWidth: 1, lineStyle: LineStyle.Dotted }, computeSessionVwap(displayBars));
    }

    removeIf('bb_u', showBb);
    removeIf('bb_m', showBb);
    removeIf('bb_l', showBb);
    if (showBb) {
      const bb = computeBollingerSeries(displayBars, ind.bbPeriod, ind.bbStdDev);
      ensure('bb_u', { color: hexToRgba(ind.bbColor, 0.55), lineWidth: 1, lineStyle: LineStyle.Dashed }, bb.upper);
      ensure('bb_m', { color: hexToRgba(ind.bbColor, 0.32), lineWidth: 1, lineStyle: LineStyle.Dotted }, bb.basis);
      ensure('bb_l', { color: hexToRgba(ind.bbColor, 0.55), lineWidth: 1, lineStyle: LineStyle.Dashed }, bb.lower);
    }

    removeIf('orb_h', showOrb);
    removeIf('orb_l', showOrb);
    removeIf('orb_m', showOrb);
    if (showOrb) {
      const orb = computeOrbSeries(displayBars, orbMinutes);
      ensure('orb_h', { color: '#00E676', lineWidth: 1, lineStyle: LineStyle.Dashed }, orb.high);
      ensure('orb_l', { color: '#FF3D57', lineWidth: 1, lineStyle: LineStyle.Dashed }, orb.low);
      ensure('orb_m', { color: 'rgba(255, 204, 0, 0.45)', lineWidth: 1, lineStyle: LineStyle.Dotted }, orb.mid);
    }
  }, [showEma, showSma, showVwap, showBb, showOrb, orbMinutes, displayBars, hasChartData, effectiveHeight, chartSettings.indicators]);

  // 8) PRICE LINES
  useEffect(() => {
    const series = mainSeriesRef.current;
    if (!series) return;
    for (const pl of priceLineRefs.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        // ignore
      }
    }
    priceLineRefs.current = [];
    for (const pl of priceLines) {
      if (!Number.isFinite(pl.price)) continue;
      const created = series.createPriceLine({
        price: pl.price,
        color: pl.color,
        lineWidth: 1,
        lineStyle: pl.dashed === false ? LineStyle.Solid : LineStyle.Dashed,
        axisLabelVisible: true,
        title: pl.label || '',
      });
      priceLineRefs.current.push(created);
    }
  }, [priceLines, chartStyle, hasChartData, effectiveHeight]);

  // 9) SIGNAL MARKERS
  useEffect(() => {
    const series = mainSeriesRef.current;
    if (!series) return;
    if (!showSignals || signals.length === 0) {
      if (markersPluginRef.current) {
        markersPluginRef.current.setMarkers([]);
      }
      return;
    }
    const validTimes = new Set(displayBars.map((b) => b.timeSec));
    const markers: SeriesMarker<Time>[] = signals
      .filter((s) => validTimes.has(s.timeSec))
      .sort((a, b) => a.timeSec - b.timeSec)
      .slice(-260)
      .map((s) => ({
        time: s.timeSec as UTCTimestamp,
        position: s.type === 'long_entry' ? 'belowBar' : s.type === 'short_entry' ? 'aboveBar' : 'inBar',
        color: s.type === 'long_entry' ? '#00D066' : s.type === 'short_entry' ? '#FF4560' : '#FF9900',
        shape: s.type === 'long_entry' ? 'arrowUp' : s.type === 'short_entry' ? 'arrowDown' : 'circle',
        text: s.label.slice(0, 12),
      }));
    if (!markersPluginRef.current) {
      markersPluginRef.current = createSeriesMarkers(series, markers);
    } else {
      markersPluginRef.current.setMarkers(markers);
    }
  }, [showSignals, signals, displayBars, chartStyle, hasChartData, effectiveHeight]);

  // 10) SYNCHRONIZED OSCILLATOR SUB-PANE (RSI 14 or MACD 12/26/9)
  useEffect(() => {
    const el = oscContainerRef.current;
    if (oscillator === 'off' || !el || displayBars.length === 0) return;

    const c = chartSettings.canvas;
    const oscChart = createChart(el, {
      width: el.clientWidth,
      height: 124,
      layout: {
        background: { type: ColorType.Solid, color: c.backgroundColor },
        textColor: c.textColor,
        fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
        fontSize: Math.max(9, c.fontSize - 0.5),
      },
      grid: {
        vertLines: { visible: c.vertGridVisible, color: c.gridColor, style: toLightweightLineStyle(c.gridStyle) },
        horzLines: { visible: c.horzGridVisible, color: c.gridColor, style: toLightweightLineStyle(c.gridStyle) },
      },
      crosshair: {
        mode: c.crosshairMode === 'magnet' ? CrosshairMode.Magnet : CrosshairMode.Normal,
        vertLine: {
          color: c.crosshairColor,
          width: c.crosshairWidth as 1 | 2 | 3 | 4,
          style: toLightweightLineStyle(c.crosshairStyle),
          labelBackgroundColor: c.crosshairColor,
        },
        horzLine: { color: '#3B475B', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#252D39' },
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: { time: true, price: false }, mouseWheel: true, pinch: true },
      rightPriceScale: {
        borderColor: c.borderColor,
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: c.borderColor,
        visible: true,
        timeVisible: timeframe !== '1d',
        secondsVisible: timeframe === '1m',
        rightOffset: c.rightOffset,
        minBarSpacing: 1,
      },
    });
    oscChartRef.current = oscChart;

    const ind = chartSettings.indicators;
    if (oscillator === 'rsi') {
      const rsiSeries = oscChart.addSeries(LineSeries, {
        color: ind.rsiColor,
        lineWidth: 2,
        priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
      });
      rsiSeries.setData(computeRsiSeries(displayBars, ind.rsiPeriod) as any);
      rsiSeries.createPriceLine({ price: ind.rsiOb, color: 'rgba(255,69,96,0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'OB' });
      rsiSeries.createPriceLine({ price: ind.rsiOs, color: 'rgba(0,208,102,0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'OS' });
      rsiSeries.createPriceLine({ price: 50, color: 'rgba(139,150,168,0.28)', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' });
    } else if (oscillator === 'macd') {
      const { macd, signal, histogram } = computeMacdSeries(displayBars, ind.macdFast, ind.macdSlow, ind.macdSignal);
      const hist = oscChart.addSeries(HistogramSeries, {
        priceLineVisible: false,
        lastValueVisible: false,
      });
      hist.setData(histogram as any);
      const macdLine = oscChart.addSeries(LineSeries, { color: ind.macdColor, lineWidth: 1, priceLineVisible: false });
      const sigLine = oscChart.addSeries(LineSeries, { color: ind.macdSignalColor, lineWidth: 1, priceLineVisible: false });
      macdLine.setData(macd as any);
      sigLine.setData(signal as any);
    }

    // Align initial range with main chart
    const mainRange = chartRef.current?.timeScale().getVisibleLogicalRange();
    if (mainRange) {
      isSyncingRangeRef.current = true;
      oscChart.timeScale().setVisibleLogicalRange(mainRange);
      isSyncingRangeRef.current = false;
    }

    const onOscRange = (range: LogicalRange | null) => {
      if (range && chartRef.current && !isSyncingRangeRef.current) {
        isSyncingRangeRef.current = true;
        try {
          chartRef.current.timeScale().setVisibleLogicalRange(range);
        } catch {
          // ignore
        }
        isSyncingRangeRef.current = false;
        bumpOverlay();
      }
    };
    oscChart.timeScale().subscribeVisibleLogicalRangeChange(onOscRange);

    const ro = new ResizeObserver(() => {
      if (el && oscChartRef.current) {
        oscChartRef.current.applyOptions({ width: el.clientWidth });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      oscChart.timeScale().unsubscribeVisibleLogicalRangeChange(onOscRange);
      oscChart.remove();
      oscChartRef.current = null;
    };
  }, [oscillator, displayBars, timeframe, bumpOverlay, chartSettings.indicators, chartSettings.canvas]);

  // Toolbar Actions
  const handleRangePreset = (barsBack: number | 'all') => {
    const chart = chartRef.current;
    if (!chart || displayBars.length === 0) return;
    if (barsBack === 'all') {
      chart.timeScale().fitContent();
      setFollowLive(true);
      followLiveRef.current = true;
    } else {
      const to = displayBars.length + 10;
      const from = Math.max(0, displayBars.length - barsBack);
      chart.timeScale().setVisibleLogicalRange({ from, to });
      setFollowLive(true);
      followLiveRef.current = true;
    }
    bumpOverlay();
  };

  const handleZoom = (factor: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const mid = (range.from + range.to) / 2;
    const half = Math.max(5, ((range.to - range.from) / 2) * factor);
    chart.timeScale().setVisibleLogicalRange({ from: mid - half, to: mid + half });
    bumpOverlay();
  };

  const handleJumpLive = () => {
    chartRef.current?.timeScale().scrollToRealTime();
    setFollowLive(true);
    followLiveRef.current = true;
    bumpOverlay();
  };

  const handleSnapshot = () => {
    const chart = chartRef.current;
    if (!chart) return;
    try {
      const canvas = chart.takeScreenshot();
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `${symbol.replace(/[^a-zA-Z0-9._-]/g, '_')}_${timeframe}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      // ignore screenshot error in restricted contexts
    }
  };

  const handleUndoDrawing = () => {
    setDrawings((prev) => prev.slice(0, -1));
    setSelectedDrawingId(null);
  };

  const handleClearDrawings = () => {
    setDrawings([]);
    setSelectedDrawingId(null);
  };

  const latest = displayBars[displayBars.length - 1];
  const prevLatest = displayBars.length > 1 ? displayBars[displayBars.length - 2] : latest;
  const display =
    hoverBar ||
    (latest
      ? {
          time: latest.timestampUtc.replace('T', ' ').slice(0, 19) + 'Z',
          open: latest.open,
          high: latest.high,
          low: latest.low,
          close: latest.close,
          volume: latest.volume,
          changePct: prevLatest && prevLatest.close > 0 ? ((latest.close - prevLatest.close) / prevLatest.close) * 100 : 0,
          isForming: liveBar !== null && liveBar.timeSec === latest.timeSec,
        }
      : null);

  const dateRange =
    displayBars.length > 0
      ? `${displayBars[0].timestampUtc.slice(0, 10)} → ${displayBars[displayBars.length - 1].timestampUtc.slice(0, 10)}`
      : 'No bars';

  const toggleCls = (active: boolean) =>
    `px-1.5 py-0.5 text-[10px] font-mono rounded-[2px] border transition-colors ${
      active
        ? 'bg-[#151D2A] text-[#E6EBF2] border-[#36455B]'
        : 'bg-transparent border-transparent text-[#626E80] hover:text-[#9AA5B5]'
    }`;

  return (
    <div
      ref={wrapperRef}
      className={`term-pane ${isFullscreen ? 'fixed inset-0 z-50 m-0 flex flex-col bg-[#000000] border border-[#252D39]' : ''}`}
    >
      {/* Primary Pane Bar */}
      <div className="term-pane-head flex-wrap gap-1.5">
        <div className="flex items-center gap-2 font-mono text-[11px] min-w-0">
          <span className="text-[#FF9900] font-semibold">{symbol}</span>
          <span className="text-[#415064]">/</span>
          <span className="text-[#E6EBF2]">{timeframe}</span>
          {isLive && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[9.5px] font-bold bg-[#082414] text-[#00D066] border border-[#00D066]/50 rounded-[2px]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#00D066] animate-pulse" />
              LIVE
            </span>
          )}
          <span className="text-[#415064]">·</span>
          <span className="text-[#7F8B9E]">{timezone}</span>
          <span className="text-[#415064] hidden sm:inline">·</span>
          <span className="text-[#7F8B9E] tabular-nums hidden sm:inline">{dateRange}</span>
          <span className="text-[#415064] hidden lg:inline">·</span>
          <span className="text-[#626E80] truncate max-w-[180px] hidden lg:inline">{sourceLabel}</span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {headerRight}

          {/* Chart Style */}
          <select
            value={chartStyle}
            onChange={(e) => setChartStyle(e.target.value as ChartStyle)}
            className="bg-[#070A0F] border border-[#1D2531] text-[#DCE2EC] text-[10px] font-mono px-1.5 py-0.5 rounded-[2px] outline-none focus:border-[#FF9900]"
            title="Chart series style"
          >
            <option value="candles">Candles</option>
            <option value="hollow">Hollow</option>
            <option value="bars">OHLC Bars</option>
            <option value="line">Line</option>
            <option value="area">Area</option>
          </select>

          {/* Indicator Toggles */}
          <div className="flex items-center gap-0.5 bg-[#070A0F] border border-[#1D2531] rounded-[2px] p-0.5">
            <button
              type="button"
              onClick={() => setShowEma((v) => !v)}
              className={toggleCls(showEma)}
              style={showEma ? { borderColor: 'rgba(255,153,0,0.5)', color: '#FF9900' } : undefined}
              title="EMA 12 / 34"
            >
              EMA
            </button>
            <button
              type="button"
              onClick={() => setShowSma((v) => !v)}
              className={toggleCls(showSma)}
              style={showSma ? { borderColor: 'rgba(34,211,238,0.5)', color: '#22D3EE' } : undefined}
              title="SMA 20 / 50 / 200"
            >
              SMA
            </button>
            <button
              type="button"
              onClick={() => setShowVwap((v) => !v)}
              className={toggleCls(showVwap)}
              style={showVwap ? { borderColor: 'rgba(167,139,250,0.5)', color: '#C4B5FD' } : undefined}
              title="Session VWAP (resets daily on ET date)"
            >
              VWAP
            </button>
            <button
              type="button"
              onClick={() => setShowBb((v) => !v)}
              className={toggleCls(showBb)}
              style={showBb ? { borderColor: 'rgba(77,163,255,0.5)', color: '#7BB9FF' } : undefined}
              title="Bollinger Bands (20, 2σ)"
            >
              BB
            </button>
            <button
              type="button"
              onClick={() => setShowOrb((v) => !v)}
              className={toggleCls(showOrb)}
              style={showOrb ? { borderColor: 'rgba(0,230,118,0.5)', color: '#00E676' } : undefined}
              title={`ET Opening Range (${orbMinutes}m)`}
            >
              ORB
            </button>
            <button
              type="button"
              onClick={() => setShowVolume((v) => !v)}
              className={toggleCls(showVolume)}
              title="Volume histogram"
            >
              VOL
            </button>
            {signals.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSignals((v) => !v)}
                className={toggleCls(showSignals)}
                style={showSignals ? { borderColor: 'rgba(0,208,102,0.5)', color: '#00D066' } : undefined}
                title="Execution / signal markers"
              >
                SIG({signals.length})
              </button>
            )}
          </div>

          {/* Sub-pane Oscillator */}
          <select
            value={oscillator}
            onChange={(e) => setOscillator(e.target.value as OscillatorMode)}
            className="bg-[#070A0F] border border-[#1D2531] text-[#DCE2EC] text-[10px] font-mono px-1.5 py-0.5 rounded-[2px] outline-none focus:border-[#FF9900]"
            title="Lower oscillator sub-pane"
          >
            <option value="off">OSC: Off</option>
            <option value="rsi">RSI ({chartSettings.indicators.rsiPeriod})</option>
            <option value="macd">
              MACD ({chartSettings.indicators.macdFast},{chartSettings.indicators.macdSlow},{chartSettings.indicators.macdSignal})
            </option>
          </select>

          {/* Scale Controls */}
          <div className="flex items-center gap-0.5 bg-[#070A0F] border border-[#1D2531] rounded-[2px] p-0.5">
            <button
              type="button"
              onClick={() => setAutoScale((v) => !v)}
              className={toggleCls(autoScale)}
              title="Auto-fit price scale"
            >
              AUTO
            </button>
            <button
              type="button"
              onClick={() =>
                setPriceScaleMode((m) => (m === PriceScaleMode.Logarithmic ? PriceScaleMode.Normal : PriceScaleMode.Logarithmic))
              }
              className={toggleCls(priceScaleMode === PriceScaleMode.Logarithmic)}
              title="Logarithmic price scale"
            >
              LOG
            </button>
            <button
              type="button"
              onClick={() =>
                setPriceScaleMode((m) => (m === PriceScaleMode.Percentage ? PriceScaleMode.Normal : PriceScaleMode.Percentage))
              }
              className={toggleCls(priceScaleMode === PriceScaleMode.Percentage)}
              title="Percentage scale"
            >
              %
            </button>
          </div>

          {/* Zoom / Snapshot / Fullscreen */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => handleZoom(0.75)}
              className="p-1 text-[#7F8B9E] hover:text-[#FF9900] border border-[#1D2531] bg-[#070A0F] rounded-[2px]"
              title="Zoom in"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(1.33)}
              className="p-1 text-[#7F8B9E] hover:text-[#FF9900] border border-[#1D2531] bg-[#070A0F] rounded-[2px]"
              title="Zoom out"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleSnapshot}
              className="p-1 text-[#7F8B9E] hover:text-[#FF9900] border border-[#1D2531] bg-[#070A0F] rounded-[2px]"
              title="Save PNG snapshot"
            >
              <Camera className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="p-1 text-[#7F8B9E] hover:text-[#FF9900] border border-[#1D2531] bg-[#070A0F] rounded-[2px]"
              title="Chart settings (Symbol, Canvas, Watermark, Indicators)"
            >
              <Settings className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className="p-1 text-[#7F8B9E] hover:text-[#FF9900] border border-[#1D2531] bg-[#070A0F] rounded-[2px]"
              title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen chart'}
            >
              {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
          </div>
        </div>
      </div>

      {/* OHLCV Readout + Range Presets */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 bg-[#080C12] border-b border-[#161D28] font-mono tabular-nums text-[10.5px]">
        {display ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-[#626E80]">{display.time}</span>
            {display.isForming && (
              <span className="text-[9px] font-bold text-[#F59E0B] border border-[#F59E0B]/40 px-1 rounded-[2px]">
                FORMING
              </span>
            )}
            <span>
              <span className="text-[#626E80]">O </span>
              <strong className="text-[#DCE2EC] font-medium">{formatChartPrice(display.open, precision)}</strong>
            </span>
            <span>
              <span className="text-[#626E80]">H </span>
              <strong className="text-[#00D066] font-medium">{formatChartPrice(display.high, precision)}</strong>
            </span>
            <span>
              <span className="text-[#626E80]">L </span>
              <strong className="text-[#FF4560] font-medium">{formatChartPrice(display.low, precision)}</strong>
            </span>
            <span>
              <span className="text-[#626E80]">C </span>
              <strong className="text-[#E6EBF2] font-medium">{formatChartPrice(display.close, precision)}</strong>
            </span>
            <span className={display.changePct >= 0 ? 'text-[#00D066]' : 'text-[#FF4560]'}>
              {display.changePct >= 0 ? '+' : ''}
              {display.changePct.toFixed(2)}%
            </span>
            <span>
              <span className="text-[#626E80]">V </span>
              <strong className="text-[#9AA5B5] font-medium">{display.volume.toLocaleString()}</strong>
            </span>
          </div>
        ) : (
          <span className="text-[#626E80]">Drag chart to pan · Scroll to zoom · Drag axes to scale</span>
        )}

        <div className="flex items-center gap-2">
          <div className="hidden xl:flex items-center gap-2 text-[9.5px]">
            {showEma && (
              <>
                <span style={{ color: chartSettings.indicators.emaFastColor }}>
                  — EMA{chartSettings.indicators.emaFast}
                </span>
                <span style={{ color: chartSettings.indicators.emaSlowColor }}>
                  — EMA{chartSettings.indicators.emaSlow}
                </span>
              </>
            )}
            {showSma && (
              <span style={{ color: chartSettings.indicators.sma1Color }}>
                — SMA{chartSettings.indicators.sma1}/{chartSettings.indicators.sma2}/{chartSettings.indicators.sma3}
              </span>
            )}
            {showVwap && <span style={{ color: chartSettings.indicators.vwapColor }}>··· VWAP</span>}
            {showBb && (
              <span style={{ color: chartSettings.indicators.bbColor }}>
                - - BB({chartSettings.indicators.bbPeriod},{chartSettings.indicators.bbStdDev})
              </span>
            )}
            {showOrb && <span className="text-[#00E676]">-- ORB</span>}
          </div>
          <div className="flex items-center gap-0.5 bg-[#05070B] border border-[#1A222E] rounded-[2px] p-0.5">
            {[50, 100, 250, 500].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => handleRangePreset(n)}
                className="px-1.5 py-0.5 text-[9.5px] text-[#7F8B9E] hover:text-[#FF9900] rounded-[2px]"
                title={`View last ${n} bars`}
              >
                {n}B
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleRangePreset('all')}
              className="px-1.5 py-0.5 text-[9.5px] text-[#7F8B9E] hover:text-[#FF9900] rounded-[2px]"
              title="Fit all loaded bars"
            >
              ALL
            </button>
          </div>
        </div>
      </div>

      {/* Main Chart Body: Left TradingView Drawing Rail + Interactive Canvas + Overlay */}
      <div className={`flex w-full bg-[#000000] ${isFullscreen ? 'flex-1 min-h-0' : ''}`}>
        {/* Left Vertical Drawing Rail */}
        <div className="flex flex-col items-center gap-1 py-1.5 px-1 bg-[#070A0F] border-r border-[#161D28] shrink-0">
          {DRAWING_TOOLS.map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => setActiveTool(tool.id)}
                title={tool.label}
                className={`p-1.5 rounded-[2px] border transition-colors ${
                  active
                    ? 'bg-[#1A2433] border-[#FF9900] text-[#FF9900]'
                    : 'bg-transparent border-transparent text-[#6E7A8D] hover:text-[#DCE2EC] hover:bg-[#111722]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}

          <div className="w-5 h-px bg-[#1D2531] my-0.5" />

          <button
            type="button"
            onClick={() => setMagnetMode((v) => !v)}
            title={`Magnet snap to OHLC: ${magnetMode ? 'ON' : 'OFF'}`}
            className={`p-1.5 rounded-[2px] border transition-colors ${
              magnetMode
                ? 'bg-[#152030] border-[#4DA3FF]/60 text-[#4DA3FF]'
                : 'bg-transparent border-transparent text-[#6E7A8D] hover:text-[#DCE2EC]'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleUndoDrawing}
            disabled={drawings.length === 0}
            title="Undo last drawing"
            className="p-1.5 rounded-[2px] text-[#6E7A8D] hover:text-[#DCE2EC] disabled:opacity-30"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleClearDrawings}
            disabled={drawings.length === 0}
            title={`Clear all drawings (${drawings.length})`}
            className="p-1.5 rounded-[2px] text-[#6E7A8D] hover:text-[#FF4560] disabled:opacity-30"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          {drawings.some((d) => d.visible === false) && (
            <button
              type="button"
              onClick={() => setDrawings((prev) => prev.map((d) => ({ ...d, visible: true })))}
              title="Show all hidden drawings"
              className="px-1 py-0.5 rounded-[2px] border border-[#F59E0B]/60 text-[8.5px] font-mono text-[#F59E0B] hover:bg-[#1E170A]"
            >
              +{drawings.filter((d) => d.visible === false).length}
            </button>
          )}
        </div>

        {/* Chart Canvas + SVG Overlay + Jump-to-Live Pill */}
        <div className="flex-1 min-w-0 flex flex-col">
          {!hasChartData ? (
            <div
              className="flex items-center justify-center text-xs text-[#626E80] font-mono bg-[#070A0F]"
              style={{ height: effectiveHeight }}
            >
              No OHLCV bars loaded for this selection.
            </div>
          ) : (
            <div className="relative w-full" style={{ height: effectiveHeight }}>
              <div ref={containerRef} style={{ height: effectiveHeight }} className="w-full" />
              <ChartDrawingOverlay
                chartRef={chartRef}
                seriesRef={mainSeriesRef}
                bars={displayBars}
                precision={precision}
                activeTool={activeTool}
                magnetMode={magnetMode}
                drawings={drawings}
                selectedId={selectedDrawingId}
                onAddDrawing={(d) => setDrawings((prev) => [...prev, d])}
                onSelectDrawing={setSelectedDrawingId}
                onDeleteDrawing={(id) => setDrawings((prev) => prev.filter((item) => item.id !== id))}
                onToolComplete={() => setActiveTool('cursor')}
                width={paneSize.width}
                height={paneSize.height}
                renderTick={overlayTick}
              />

              {/* Active Drawing Mode Hint */}
              {activeTool !== 'cursor' && (
                <div className="absolute top-2 left-2 z-20 px-2 py-0.5 bg-[#0A0F18]/95 border border-[#FF9900]/60 text-[#FF9900] font-mono text-[10px] rounded-[2px] pointer-events-none">
                  TOOL: {activeTool.toUpperCase()} {magnetMode ? '· MAGNET' : ''} · Click chart (Esc to cancel)
                </div>
              )}

              {/* Selected Drawing Properties Toolbar */}
              {selectedDrawingId &&
                activeTool === 'cursor' &&
                (() => {
                  const selected = drawings.find((d) => d.id === selectedDrawingId);
                  if (!selected) return null;
                  return (
                    <DrawingPropertiesBar
                      drawing={selected}
                      precision={precision}
                      onUpdate={(patch) =>
                        setDrawings((prev) =>
                          prev.map((item) => (item.id === selected.id ? { ...item, ...patch } : item))
                        )
                      }
                      onDuplicate={() => {
                        const clone: ChartDrawing = {
                          ...selected,
                          id: `drw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                          locked: false,
                          p1: {
                            ...selected.p1,
                            price: selected.p1.price * 1.0005,
                          },
                          p2: selected.p2
                            ? {
                                ...selected.p2,
                                price: selected.p2.price * 1.0005,
                              }
                            : undefined,
                        };
                        setDrawings((prev) => [...prev, clone]);
                        setSelectedDrawingId(clone.id);
                      }}
                      onDelete={() => {
                        if (selected.locked) return;
                        setDrawings((prev) => prev.filter((d) => d.id !== selected.id));
                        setSelectedDrawingId(null);
                      }}
                      onClose={() => setSelectedDrawingId(null)}
                    />
                  );
                })()}

              {/* Jump to Live / Latest Button when panned into history */}
              {!followLive && (
                <button
                  type="button"
                  onClick={handleJumpLive}
                  title="Jump to latest bar and resume auto-follow"
                  className="absolute bottom-9 right-20 z-20 flex items-center gap-1 px-2 py-1 bg-[#111824]/95 border border-[#FF9900] text-[#FF9900] font-mono text-[10px] rounded-[2px] hover:bg-[#1B2536]"
                >
                  <ChevronsRight className="w-3.5 h-3.5" />
                  Latest
                </button>
              )}
            </div>
          )}

          {/* Lower Synchronized Oscillator Pane */}
          {oscillator !== 'off' && hasChartData && (
            <div className="border-t border-[#1D2531] bg-[#05080D]">
              <div className="flex items-center justify-between px-2.5 py-0.5 border-b border-[#111722] font-mono text-[9.5px] text-[#7F8B9E]">
                <span>
                  {oscillator === 'rsi'
                    ? `RSI (${chartSettings.indicators.rsiPeriod}) · ${chartSettings.indicators.rsiOb} OB / ${chartSettings.indicators.rsiOs} OS`
                    : `MACD (${chartSettings.indicators.macdFast}, ${chartSettings.indicators.macdSlow}, ${chartSettings.indicators.macdSignal})`}
                </span>
                <button
                  type="button"
                  onClick={() => setOscillator('off')}
                  className="text-[#626E80] hover:text-[#FF4560]"
                >
                  CLOSE
                </button>
              </div>
              <div ref={oscContainerRef} className="w-full h-[124px]" />
            </div>
          )}
        </div>
      </div>

      <ChartSettingsModal
        open={settingsOpen}
        settings={chartSettings}
        onChange={setChartSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
};
