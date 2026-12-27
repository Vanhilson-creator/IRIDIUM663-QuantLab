import React, { useEffect, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import {
  ChartLineStyleKey,
  ChartSettings,
  DEFAULT_CHART_SETTINGS,
  WatermarkFontStyle,
  WatermarkHorzAlign,
  WatermarkVertAlign,
} from './chartSettings';

type SettingsTab = 'symbol' | 'canvas' | 'watermark' | 'indicators';

interface ChartSettingsModalProps {
  open: boolean;
  settings: ChartSettings;
  onChange: (next: ChartSettings) => void;
  onClose: () => void;
  initialTab?: SettingsTab;
}

const BG_PRESETS = [
  { label: 'Obsidian', color: '#000000' },
  { label: 'Terminal', color: '#070A0F' },
  { label: 'Midnight', color: '#0B1220' },
  { label: 'Charcoal', color: '#131722' },
];

const WATERMARK_SWATCHES = ['#D6E0F0', '#FF9900', '#4DA3FF', '#00D066', '#A78BFA', '#FFFFFF'];

export const ChartSettingsModal: React.FC<ChartSettingsModalProps> = ({
  open,
  settings,
  onChange,
  onClose,
  initialTab = 'canvas',
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const updateSymbol = (patch: Partial<ChartSettings['symbol']>) =>
    onChange({ ...settings, symbol: { ...settings.symbol, ...patch } });
  const updateCanvas = (patch: Partial<ChartSettings['canvas']>) =>
    onChange({ ...settings, canvas: { ...settings.canvas, ...patch } });
  const updateWatermark = (patch: Partial<ChartSettings['watermark']>) =>
    onChange({ ...settings, watermark: { ...settings.watermark, ...patch } });
  const updateIndicators = (patch: Partial<ChartSettings['indicators']>) =>
    onChange({ ...settings, indicators: { ...settings.indicators, ...patch } });

  const inputCls =
    'bg-[#070A0F] border border-[#252D39] text-[#E6EBF2] font-mono text-[11px] px-2 py-1 rounded-[2px] outline-none focus:border-[#FF9900]';
  const labelCls = 'text-[10.5px] font-mono text-[#98A4B5]';
  const rowCls = 'flex items-center justify-between gap-3 py-1.5 border-b border-[#141C27] last:border-b-0';

  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'symbol', label: 'Symbol' },
    { id: 'canvas', label: 'Canvas & Grid' },
    { id: 'watermark', label: 'Watermark' },
    { id: 'indicators', label: 'Indicators' },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#0B1018] border border-[#2B3545] rounded-[3px] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 bg-[#070A0F] border-b border-[#1D2531]">
          <div className="flex items-center gap-2 font-mono text-[12px] font-semibold text-[#E6EBF2]">
            <span className="text-[#FF9900]">CHART SETTINGS</span>
            <span className="text-[#415064]">·</span>
            <span className="text-[10px] font-normal text-[#7F8B9E]">Applies live & saves automatically</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#7F8B9E] hover:text-[#E6EBF2] rounded-[2px]"
            title="Close settings (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-0.5 px-3 pt-2 bg-[#080C12] border-b border-[#1D2531]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 font-mono text-[10.5px] border-b-2 transition-colors ${
                tab === t.id
                  ? 'border-[#FF9900] text-[#FF9900] bg-[#0F1622]'
                  : 'border-transparent text-[#7F8B9E] hover:text-[#E6EBF2]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-1 flex-1">
          {tab === 'symbol' && (
            <>
              <div className={rowCls}>
                <span className={labelCls}>Bullish / Bearish Candle Body</span>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-[10px] font-mono text-[#7F8B9E]">
                    Up
                    <input
                      type="color"
                      value={settings.symbol.upColor}
                      onChange={(e) => updateSymbol({ upColor: e.target.value })}
                      className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[10px] font-mono text-[#7F8B9E]">
                    Down
                    <input
                      type="color"
                      value={settings.symbol.downColor}
                      onChange={(e) => updateSymbol({ downColor: e.target.value })}
                      className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              <div className={rowCls}>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.symbol.showBorders}
                    onChange={(e) => updateSymbol({ showBorders: e.target.checked })}
                    className="accent-[#FF9900]"
                  />
                  <span className={labelCls}>Candle Borders</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    disabled={!settings.symbol.showBorders}
                    value={settings.symbol.borderUpColor}
                    onChange={(e) => updateSymbol({ borderUpColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer disabled:opacity-40"
                  />
                  <input
                    type="color"
                    disabled={!settings.symbol.showBorders}
                    value={settings.symbol.borderDownColor}
                    onChange={(e) => updateSymbol({ borderDownColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer disabled:opacity-40"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.symbol.showWicks}
                    onChange={(e) => updateSymbol({ showWicks: e.target.checked })}
                    className="accent-[#FF9900]"
                  />
                  <span className={labelCls}>Candle Wicks</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    disabled={!settings.symbol.showWicks}
                    value={settings.symbol.wickUpColor}
                    onChange={(e) => updateSymbol({ wickUpColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer disabled:opacity-40"
                  />
                  <input
                    type="color"
                    disabled={!settings.symbol.showWicks}
                    value={settings.symbol.wickDownColor}
                    onChange={(e) => updateSymbol({ wickDownColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer disabled:opacity-40"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Line / Area Series Color</span>
                <input
                  type="color"
                  value={settings.symbol.lineColor}
                  onChange={(e) => updateSymbol({ lineColor: e.target.value })}
                  className="w-7 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                />
              </div>

              <div className={rowCls}>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.symbol.priceLineVisible}
                    onChange={(e) => updateSymbol({ priceLineVisible: e.target.checked })}
                    className="accent-[#FF9900]"
                  />
                  <span className={labelCls}>Last Price Line</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={settings.symbol.priceLineColor}
                    onChange={(e) => updateSymbol({ priceLineColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                  <select
                    value={settings.symbol.priceLineStyle}
                    onChange={(e) => updateSymbol({ priceLineStyle: e.target.value as ChartLineStyleKey })}
                    className={inputCls}
                  >
                    <option value="solid">Solid</option>
                    <option value="dashed">Dashed</option>
                    <option value="dotted">Dotted</option>
                  </select>
                </div>
              </div>
            </>
          )}

          {tab === 'canvas' && (
            <>
              <div className={rowCls}>
                <span className={labelCls}>Background</span>
                <div className="flex items-center gap-1.5">
                  {BG_PRESETS.map((p) => (
                    <button
                      key={p.color}
                      type="button"
                      onClick={() => updateCanvas({ backgroundColor: p.color })}
                      className={`px-2 py-0.5 text-[10px] font-mono rounded-[2px] border ${
                        settings.canvas.backgroundColor.toLowerCase() === p.color.toLowerCase()
                          ? 'border-[#FF9900] text-[#FF9900]'
                          : 'border-[#252D39] text-[#98A4B5] hover:text-[#E6EBF2]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                  <input
                    type="color"
                    value={settings.canvas.backgroundColor}
                    onChange={(e) => updateCanvas({ backgroundColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Scale Text & Borders</span>
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1 text-[10px] font-mono text-[#7F8B9E]">
                    Text
                    <input
                      type="color"
                      value={settings.canvas.textColor}
                      onChange={(e) => updateCanvas({ textColor: e.target.value })}
                      className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[10px] font-mono text-[#7F8B9E]">
                    Axis
                    <input
                      type="color"
                      value={settings.canvas.borderColor}
                      onChange={(e) => updateCanvas({ borderColor: e.target.value })}
                      className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                    />
                  </label>
                  <input
                    type="number"
                    min={8}
                    max={15}
                    step={0.5}
                    value={settings.canvas.fontSize}
                    onChange={(e) =>
                      updateCanvas({ fontSize: Math.max(8, Math.min(15, Number(e.target.value) || 10.5)) })
                    }
                    className={`${inputCls} w-16`}
                    title="Axis font size"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.canvas.vertGridVisible}
                      onChange={(e) => updateCanvas({ vertGridVisible: e.target.checked })}
                      className="accent-[#FF9900]"
                    />
                    <span className={labelCls}>Vert Grid</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.canvas.horzGridVisible}
                      onChange={(e) => updateCanvas({ horzGridVisible: e.target.checked })}
                      className="accent-[#FF9900]"
                    />
                    <span className={labelCls}>Horz Grid</span>
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={settings.canvas.gridColor}
                    onChange={(e) => updateCanvas({ gridColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                  <select
                    value={settings.canvas.gridStyle}
                    onChange={(e) => updateCanvas({ gridStyle: e.target.value as ChartLineStyleKey })}
                    className={inputCls}
                  >
                    <option value="solid">Solid</option>
                    <option value="dashed">Dashed</option>
                    <option value="dotted">Dotted</option>
                  </select>
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Crosshair</span>
                <div className="flex items-center gap-2">
                  <select
                    value={settings.canvas.crosshairMode}
                    onChange={(e) => updateCanvas({ crosshairMode: e.target.value as 'normal' | 'magnet' })}
                    className={inputCls}
                  >
                    <option value="normal">Normal</option>
                    <option value="magnet">Magnet</option>
                  </select>
                  <input
                    type="color"
                    value={settings.canvas.crosshairColor}
                    onChange={(e) => updateCanvas({ crosshairColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                  <select
                    value={settings.canvas.crosshairStyle}
                    onChange={(e) => updateCanvas({ crosshairStyle: e.target.value as ChartLineStyleKey })}
                    className={inputCls}
                  >
                    <option value="solid">Solid</option>
                    <option value="dashed">Dashed</option>
                    <option value="dotted">Dotted</option>
                  </select>
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Right Margin Offset (bars)</span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={settings.canvas.rightOffset}
                  onChange={(e) =>
                    updateCanvas({ rightOffset: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })
                  }
                  className={`${inputCls} w-20`}
                />
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Default Bar Spacing (px)</span>
                <input
                  type="number"
                  min={2}
                  max={32}
                  value={settings.canvas.barSpacing}
                  onChange={(e) =>
                    updateCanvas({ barSpacing: Math.max(2, Math.min(32, Number(e.target.value) || 8)) })
                  }
                  className={`${inputCls} w-20`}
                />
              </div>
            </>
          )}

          {tab === 'watermark' && (
            <>
              <div className={rowCls}>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.watermark.visible}
                    onChange={(e) => updateWatermark({ visible: e.target.checked })}
                    className="accent-[#FF9900]"
                  />
                  <span className={labelCls}>Show Background Watermark</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.watermark.showSymbolLine}
                    onChange={(e) => updateWatermark({ showSymbolLine: e.target.checked })}
                    className="accent-[#FF9900]"
                  />
                  <span className={labelCls}>Show Symbol &amp; TF</span>
                </label>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Watermark Text</span>
                <input
                  type="text"
                  maxLength={32}
                  value={settings.watermark.text}
                  onChange={(e) => updateWatermark({ text: e.target.value })}
                  placeholder="IRIDIUM663"
                  className={`${inputCls} w-48`}
                />
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Color</span>
                <div className="flex items-center gap-1.5">
                  {WATERMARK_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateWatermark({ color: c })}
                      className={`w-5 h-5 rounded-[2px] border ${
                        settings.watermark.color.toLowerCase() === c.toLowerCase()
                          ? 'border-[#FF9900] scale-110'
                          : 'border-[#2B3545]'
                      }`}
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
                  <input
                    type="color"
                    value={settings.watermark.color}
                    onChange={(e) => updateWatermark({ color: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Opacity ({Math.round(settings.watermark.opacity * 100)}%)</span>
                <input
                  type="range"
                  min={2}
                  max={45}
                  value={Math.round(settings.watermark.opacity * 100)}
                  onChange={(e) => updateWatermark({ opacity: Number(e.target.value) / 100 })}
                  className="w-48 accent-[#FF9900]"
                />
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Font Size ({settings.watermark.fontSize}px)</span>
                <input
                  type="range"
                  min={18}
                  max={92}
                  value={settings.watermark.fontSize}
                  onChange={(e) => updateWatermark({ fontSize: Number(e.target.value) })}
                  className="w-48 accent-[#FF9900]"
                />
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Font Style</span>
                <select
                  value={settings.watermark.fontStyle}
                  onChange={(e) => updateWatermark({ fontStyle: e.target.value as WatermarkFontStyle })}
                  className={inputCls}
                >
                  <option value="bold">Bold</option>
                  <option value="normal">Regular</option>
                  <option value="italic">Italic</option>
                </select>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Position</span>
                <div className="flex items-center gap-2">
                  <select
                    value={settings.watermark.horzAlign}
                    onChange={(e) => updateWatermark({ horzAlign: e.target.value as WatermarkHorzAlign })}
                    className={inputCls}
                  >
                    <option value="left">Left</option>
                    <option value="center">Center</option>
                    <option value="right">Right</option>
                  </select>
                  <select
                    value={settings.watermark.vertAlign}
                    onChange={(e) => updateWatermark({ vertAlign: e.target.value as WatermarkVertAlign })}
                    className={inputCls}
                  >
                    <option value="top">Top</option>
                    <option value="center">Middle</option>
                    <option value="bottom">Bottom</option>
                  </select>
                </div>
              </div>
            </>
          )}

          {tab === 'indicators' && (
            <>
              <div className={rowCls}>
                <span className={labelCls}>EMA Fast / Slow</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={2}
                    max={200}
                    value={settings.indicators.emaFast}
                    onChange={(e) => updateIndicators({ emaFast: Math.max(2, Math.min(200, Number(e.target.value) || 12)) })}
                    className={`${inputCls} w-14`}
                  />
                  <input
                    type="color"
                    value={settings.indicators.emaFastColor}
                    onChange={(e) => updateIndicators({ emaFastColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                  <input
                    type="number"
                    min={2}
                    max={400}
                    value={settings.indicators.emaSlow}
                    onChange={(e) => updateIndicators({ emaSlow: Math.max(2, Math.min(400, Number(e.target.value) || 34)) })}
                    className={`${inputCls} w-14`}
                  />
                  <input
                    type="color"
                    value={settings.indicators.emaSlowColor}
                    onChange={(e) => updateIndicators({ emaSlowColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>SMA (1 / 2 / 3)</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={2}
                    max={400}
                    value={settings.indicators.sma1}
                    onChange={(e) => updateIndicators({ sma1: Math.max(2, Math.min(400, Number(e.target.value) || 20)) })}
                    className={`${inputCls} w-12`}
                  />
                  <input
                    type="color"
                    value={settings.indicators.sma1Color}
                    onChange={(e) => updateIndicators({ sma1Color: e.target.value })}
                    className="w-5 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                  <input
                    type="number"
                    min={2}
                    max={400}
                    value={settings.indicators.sma2}
                    onChange={(e) => updateIndicators({ sma2: Math.max(2, Math.min(400, Number(e.target.value) || 50)) })}
                    className={`${inputCls} w-12`}
                  />
                  <input
                    type="color"
                    value={settings.indicators.sma2Color}
                    onChange={(e) => updateIndicators({ sma2Color: e.target.value })}
                    className="w-5 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                  <input
                    type="number"
                    min={2}
                    max={500}
                    value={settings.indicators.sma3}
                    onChange={(e) => updateIndicators({ sma3: Math.max(2, Math.min(500, Number(e.target.value) || 200)) })}
                    className={`${inputCls} w-14`}
                  />
                  <input
                    type="color"
                    value={settings.indicators.sma3Color}
                    onChange={(e) => updateIndicators({ sma3Color: e.target.value })}
                    className="w-5 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>VWAP Color</span>
                <input
                  type="color"
                  value={settings.indicators.vwapColor}
                  onChange={(e) => updateIndicators({ vwapColor: e.target.value })}
                  className="w-7 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                />
              </div>

              <div className={rowCls}>
                <span className={labelCls}>Bollinger Bands (Len / σ)</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={5}
                    max={200}
                    value={settings.indicators.bbPeriod}
                    onChange={(e) => updateIndicators({ bbPeriod: Math.max(5, Math.min(200, Number(e.target.value) || 20)) })}
                    className={`${inputCls} w-14`}
                  />
                  <input
                    type="number"
                    min={0.5}
                    max={5}
                    step={0.1}
                    value={settings.indicators.bbStdDev}
                    onChange={(e) => updateIndicators({ bbStdDev: Math.max(0.5, Math.min(5, Number(e.target.value) || 2)) })}
                    className={`${inputCls} w-14`}
                  />
                  <input
                    type="color"
                    value={settings.indicators.bbColor}
                    onChange={(e) => updateIndicators({ bbColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>RSI (Len / OB / OS)</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={2}
                    max={100}
                    value={settings.indicators.rsiPeriod}
                    onChange={(e) => updateIndicators({ rsiPeriod: Math.max(2, Math.min(100, Number(e.target.value) || 14)) })}
                    className={`${inputCls} w-12`}
                  />
                  <input
                    type="number"
                    min={55}
                    max={95}
                    value={settings.indicators.rsiOb}
                    onChange={(e) => updateIndicators({ rsiOb: Math.max(55, Math.min(95, Number(e.target.value) || 70)) })}
                    className={`${inputCls} w-12`}
                    title="Overbought level"
                  />
                  <input
                    type="number"
                    min={5}
                    max={45}
                    value={settings.indicators.rsiOs}
                    onChange={(e) => updateIndicators({ rsiOs: Math.max(5, Math.min(45, Number(e.target.value) || 30)) })}
                    className={`${inputCls} w-12`}
                    title="Oversold level"
                  />
                  <input
                    type="color"
                    value={settings.indicators.rsiColor}
                    onChange={(e) => updateIndicators({ rsiColor: e.target.value })}
                    className="w-6 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                </div>
              </div>

              <div className={rowCls}>
                <span className={labelCls}>MACD (Fast / Slow / Signal)</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={2}
                    max={100}
                    value={settings.indicators.macdFast}
                    onChange={(e) => updateIndicators({ macdFast: Math.max(2, Math.min(100, Number(e.target.value) || 12)) })}
                    className={`${inputCls} w-12`}
                  />
                  <input
                    type="number"
                    min={5}
                    max={200}
                    value={settings.indicators.macdSlow}
                    onChange={(e) => updateIndicators({ macdSlow: Math.max(5, Math.min(200, Number(e.target.value) || 26)) })}
                    className={`${inputCls} w-12`}
                  />
                  <input
                    type="number"
                    min={2}
                    max={50}
                    value={settings.indicators.macdSignal}
                    onChange={(e) => updateIndicators({ macdSignal: Math.max(2, Math.min(50, Number(e.target.value) || 9)) })}
                    className={`${inputCls} w-12`}
                  />
                  <input
                    type="color"
                    value={settings.indicators.macdColor}
                    onChange={(e) => updateIndicators({ macdColor: e.target.value })}
                    className="w-5 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                  <input
                    type="color"
                    value={settings.indicators.macdSignalColor}
                    onChange={(e) => updateIndicators({ macdSignalColor: e.target.value })}
                    className="w-5 h-5 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
                  />
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-2.5 bg-[#070A0F] border-t border-[#1D2531]">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_CHART_SETTINGS)}
            className="flex items-center gap-1.5 px-2.5 py-1 font-mono text-[10.5px] text-[#98A4B5] hover:text-[#FF9900] border border-[#252D39] rounded-[2px]"
          >
            <RotateCcw className="w-3 h-3" /> Reset Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1 font-mono text-[10.5px] font-semibold bg-[#FF9900] text-[#000000] rounded-[2px] hover:bg-[#FFB038]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
