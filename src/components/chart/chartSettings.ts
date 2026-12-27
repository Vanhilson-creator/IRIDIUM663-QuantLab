import { LineStyle } from 'lightweight-charts';

export type ChartLineStyleKey = 'solid' | 'dashed' | 'dotted';
export type WatermarkHorzAlign = 'left' | 'center' | 'right';
export type WatermarkVertAlign = 'top' | 'center' | 'bottom';
export type WatermarkFontStyle = 'normal' | 'bold' | 'italic';

export interface ChartSettings {
  symbol: {
    upColor: string;
    downColor: string;
    showBorders: boolean;
    borderUpColor: string;
    borderDownColor: string;
    showWicks: boolean;
    wickUpColor: string;
    wickDownColor: string;
    lineColor: string;
    priceLineVisible: boolean;
    priceLineColor: string;
    priceLineStyle: ChartLineStyleKey;
  };
  canvas: {
    backgroundColor: string;
    textColor: string;
    borderColor: string;
    fontSize: number;
    vertGridVisible: boolean;
    horzGridVisible: boolean;
    gridColor: string;
    gridStyle: ChartLineStyleKey;
    crosshairColor: string;
    crosshairWidth: number;
    crosshairStyle: ChartLineStyleKey;
    crosshairMode: 'normal' | 'magnet';
    rightOffset: number;
    barSpacing: number;
  };
  watermark: {
    visible: boolean;
    text: string;
    showSymbolLine: boolean;
    color: string;
    opacity: number;
    fontSize: number;
    fontStyle: WatermarkFontStyle;
    horzAlign: WatermarkHorzAlign;
    vertAlign: WatermarkVertAlign;
  };
  indicators: {
    emaFast: number;
    emaFastColor: string;
    emaSlow: number;
    emaSlowColor: string;
    sma1: number;
    sma1Color: string;
    sma2: number;
    sma2Color: string;
    sma3: number;
    sma3Color: string;
    vwapColor: string;
    bbPeriod: number;
    bbStdDev: number;
    bbColor: string;
    rsiPeriod: number;
    rsiColor: string;
    rsiOb: number;
    rsiOs: number;
    macdFast: number;
    macdSlow: number;
    macdSignal: number;
    macdColor: string;
    macdSignalColor: string;
  };
}

export const CHART_SETTINGS_STORAGE_KEY = 'iridium663_chart_settings_v1';

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  symbol: {
    upColor: '#00D066',
    downColor: '#FF4560',
    showBorders: true,
    borderUpColor: '#00D066',
    borderDownColor: '#FF4560',
    showWicks: true,
    wickUpColor: '#00D066',
    wickDownColor: '#FF4560',
    lineColor: '#4DA3FF',
    priceLineVisible: true,
    priceLineColor: '#FF9900',
    priceLineStyle: 'dotted',
  },
  canvas: {
    backgroundColor: '#000000',
    textColor: '#98A4B5',
    borderColor: '#252D39',
    fontSize: 10.5,
    vertGridVisible: true,
    horzGridVisible: true,
    gridColor: '#111722',
    gridStyle: 'solid',
    crosshairColor: '#FF9900',
    crosshairWidth: 1,
    crosshairStyle: 'dashed',
    crosshairMode: 'normal',
    rightOffset: 10,
    barSpacing: 8,
  },
  watermark: {
    visible: true,
    text: 'IRIDIUM663',
    showSymbolLine: true,
    color: '#D6E0F0',
    opacity: 0.11,
    fontSize: 44,
    fontStyle: 'bold',
    horzAlign: 'center',
    vertAlign: 'center',
  },
  indicators: {
    emaFast: 12,
    emaFastColor: '#FF9900',
    emaSlow: 34,
    emaSlowColor: '#4DA3FF',
    sma1: 20,
    sma1Color: '#22D3EE',
    sma2: 50,
    sma2Color: '#FACC15',
    sma3: 200,
    sma3Color: '#F472B6',
    vwapColor: '#A78BFA',
    bbPeriod: 20,
    bbStdDev: 2,
    bbColor: '#6EAAFF',
    rsiPeriod: 14,
    rsiColor: '#A78BFA',
    rsiOb: 70,
    rsiOs: 30,
    macdFast: 12,
    macdSlow: 26,
    macdSignal: 9,
    macdColor: '#4DA3FF',
    macdSignalColor: '#FF9900',
  },
};

export function toLightweightLineStyle(style: ChartLineStyleKey): LineStyle {
  if (style === 'dashed') return LineStyle.Dashed;
  if (style === 'dotted') return LineStyle.Dotted;
  return LineStyle.Solid;
}

export function toSvgDashArray(style: ChartLineStyleKey | undefined): string {
  if (style === 'dashed') return '6 4';
  if (style === 'dotted') return '2 3';
  return 'none';
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace('#', '');
  const a = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${a})`;
    }
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${a})`;
    }
  }
  return `rgba(214, 224, 240, ${a})`;
}

export function loadChartSettings(): ChartSettings {
  try {
    const raw = window.localStorage.getItem(CHART_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_CHART_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ChartSettings>;
    return {
      symbol: { ...DEFAULT_CHART_SETTINGS.symbol, ...(parsed.symbol || {}) },
      canvas: { ...DEFAULT_CHART_SETTINGS.canvas, ...(parsed.canvas || {}) },
      watermark: { ...DEFAULT_CHART_SETTINGS.watermark, ...(parsed.watermark || {}) },
      indicators: { ...DEFAULT_CHART_SETTINGS.indicators, ...(parsed.indicators || {}) },
    };
  } catch {
    return DEFAULT_CHART_SETTINGS;
  }
}

export function saveChartSettings(settings: ChartSettings): void {
  try {
    window.localStorage.setItem(CHART_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}
