import React, { useState } from 'react';
import { Copy, Eye, EyeOff, Lock, SlidersHorizontal, Trash2, Unlock, X } from 'lucide-react';
import { ChartDrawing, DEFAULT_FIB_LEVELS } from './ChartDrawingOverlay';
import { ChartLineStyleKey } from './chartSettings';

interface DrawingPropertiesBarProps {
  drawing: ChartDrawing;
  precision: number;
  onUpdate: (patch: Partial<ChartDrawing>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClose: () => void;
}

const COLOR_SWATCHES = ['#FF9900', '#4DA3FF', '#00D066', '#FF4560', '#A78BFA', '#FACC15', '#E6EBF2'];

export const DrawingPropertiesBar: React.FC<DrawingPropertiesBarProps> = ({
  drawing,
  precision,
  onUpdate,
  onDuplicate,
  onDelete,
  onClose,
}) => {
  const [expanded, setExpanded] = useState(false);

  const lineWidth = drawing.lineWidth ?? 1.5;
  const lineStyle: ChartLineStyleKey = drawing.lineStyle ?? (drawing.tool === 'hline' ? 'dashed' : 'solid');
  const fillOpacity = drawing.fillOpacity ?? 0.14;
  const visible = drawing.visible !== false;
  const locked = Boolean(drawing.locked);
  const fibLevels = drawing.fibLevels ?? DEFAULT_FIB_LEVELS;

  const isPosition = drawing.tool === 'long_pos' || drawing.tool === 'short_pos';
  const hasFill = drawing.tool === 'rect' || drawing.tool === 'measure' || isPosition;
  const canExtend = drawing.tool === 'trendline' || drawing.tool === 'fib';
  const hasPriceLabel = drawing.tool === 'hline' || drawing.tool === 'hray' || drawing.tool === 'fib';

  const step = Math.pow(10, -Math.min(5, Math.max(2, precision)));

  // Derived risk-reward for position tool
  const posEntry = drawing.p1.price;
  const posTarget = drawing.p2?.price ?? posEntry;
  const defaultStop =
    drawing.tool === 'long_pos'
      ? posEntry - Math.abs(posTarget - posEntry) * 0.5
      : posEntry + Math.abs(posTarget - posEntry) * 0.5;
  const posStop = drawing.stopPrice ?? defaultStop;
  const reward = Math.abs(posTarget - posEntry);
  const risk = Math.abs(posEntry - posStop);
  const rrText = risk > 0 ? `1:${(reward / risk).toFixed(2)}` : '—';

  const toggleFibLevel = (lvl: number) => {
    const exists = fibLevels.includes(lvl);
    const next = exists ? fibLevels.filter((v) => v !== lvl) : [...fibLevels, lvl].sort((a, b) => a - b);
    if (next.length > 0) onUpdate({ fibLevels: next });
  };

  return (
    <div className="absolute top-2 left-2 z-30 bg-[#0A0F18]/95 border border-[#2B3545] rounded-[3px] shadow-xl font-mono text-[10px] text-[#DCE2EC] backdrop-blur-sm">
      {/* Compact TradingView-style inline properties bar */}
      <div className="flex flex-wrap items-center gap-1.5 px-2 py-1">
        <span className="px-1.5 py-0.5 bg-[#141D2B] text-[#FF9900] font-semibold uppercase rounded-[2px] tracking-wide">
          {drawing.tool.replace('_', ' ')}
        </span>

        {/* Color swatches + picker */}
        <div className="flex items-center gap-1 pl-1 border-l border-[#1E2735]">
          {COLOR_SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onUpdate({ color: c })}
              className={`w-3.5 h-3.5 rounded-[2px] border ${
                drawing.color.toLowerCase() === c.toLowerCase() ? 'border-white scale-110' : 'border-[#252D39]'
              }`}
              style={{ backgroundColor: c }}
              title={`Color ${c}`}
            />
          ))}
          <input
            type="color"
            value={drawing.color}
            onChange={(e) => onUpdate({ color: e.target.value })}
            className="w-4 h-4 bg-transparent border border-[#252D39] rounded-[2px] cursor-pointer"
            title="Custom color"
          />
        </div>

        {/* Line Width */}
        <div className="flex items-center gap-0.5 pl-1 border-l border-[#1E2735]">
          {[1, 2, 3, 4].map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => onUpdate({ lineWidth: w })}
              className={`px-1 py-0.5 rounded-[2px] border ${
                Math.round(lineWidth) === w
                  ? 'bg-[#1A2433] border-[#FF9900] text-[#FF9900]'
                  : 'border-transparent text-[#7F8B9E] hover:text-[#E6EBF2]'
              }`}
              title={`${w}px stroke`}
            >
              {w}px
            </button>
          ))}
        </div>

        {/* Line Style */}
        <div className="flex items-center gap-0.5 pl-1 border-l border-[#1E2735]">
          {(['solid', 'dashed', 'dotted'] as ChartLineStyleKey[]).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => onUpdate({ lineStyle: st })}
              className={`px-1.5 py-0.5 rounded-[2px] border ${
                lineStyle === st
                  ? 'bg-[#1A2433] border-[#FF9900] text-[#FF9900]'
                  : 'border-transparent text-[#7F8B9E] hover:text-[#E6EBF2]'
              }`}
              title={`Line style: ${st}`}
            >
              {st === 'solid' ? '—' : st === 'dashed' ? '--' : '···'}
            </button>
          ))}
        </div>

        {/* Quick actions */}
        <div className="flex items-center gap-0.5 pl-1 border-l border-[#1E2735]">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={`p-1 rounded-[2px] border ${
              expanded
                ? 'bg-[#1A2433] border-[#FF9900] text-[#FF9900]'
                : 'border-transparent text-[#98A4B5] hover:text-[#E6EBF2]'
            }`}
            title="More tool properties"
          >
            <SlidersHorizontal className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => onUpdate({ visible: !visible })}
            className="p-1 rounded-[2px] text-[#98A4B5] hover:text-[#E6EBF2]"
            title={visible ? 'Hide drawing' : 'Show drawing'}
          >
            {visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-[#F59E0B]" />}
          </button>
          <button
            type="button"
            onClick={() => onUpdate({ locked: !locked })}
            className={`p-1 rounded-[2px] ${locked ? 'text-[#FF9900]' : 'text-[#98A4B5] hover:text-[#E6EBF2]'}`}
            title={locked ? 'Unlock drawing' : 'Lock drawing (prevent delete)'}
          >
            {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            className="p-1 rounded-[2px] text-[#98A4B5] hover:text-[#4DA3FF]"
            title="Duplicate drawing"
          >
            <Copy className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={locked}
            className="p-1 rounded-[2px] text-[#98A4B5] hover:text-[#FF4560] disabled:opacity-30"
            title={locked ? 'Unlock before deleting' : 'Delete drawing (Del)'}
          >
            <Trash2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[2px] text-[#626E80] hover:text-[#E6EBF2]"
            title="Deselect"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Expandable detailed properties panel */}
      {expanded && (
        <div className="border-t border-[#1D2531] px-2.5 py-2 space-y-2 min-w-[290px] bg-[#070B12]">
          {/* Label / Note */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#7F8B9E]">Label</span>
            <input
              type="text"
              maxLength={40}
              value={drawing.label || ''}
              onChange={(e) => onUpdate({ label: e.target.value })}
              placeholder="Optional note..."
              className="w-44 bg-[#0B1018] border border-[#252D39] px-1.5 py-0.5 rounded-[2px] text-[#E6EBF2] outline-none focus:border-[#FF9900]"
            />
          </div>

          {/* Exact Coordinates / Prices */}
          {(drawing.tool === 'hline' || drawing.tool === 'hray') && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7F8B9E]">Price</span>
              <input
                type="number"
                step={step}
                value={Number(drawing.p1.price.toFixed(precision))}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) onUpdate({ p1: { ...drawing.p1, price: val } });
                }}
                className="w-28 bg-[#0B1018] border border-[#252D39] px-1.5 py-0.5 rounded-[2px] text-[#E6EBF2] outline-none focus:border-[#FF9900]"
              />
            </div>
          )}

          {drawing.p2 && !isPosition && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7F8B9E]">Prices (P1 / P2)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  step={step}
                  value={Number(drawing.p1.price.toFixed(precision))}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) onUpdate({ p1: { ...drawing.p1, price: val } });
                  }}
                  className="w-20 bg-[#0B1018] border border-[#252D39] px-1.5 py-0.5 rounded-[2px] text-[#E6EBF2] outline-none focus:border-[#FF9900]"
                />
                <input
                  type="number"
                  step={step}
                  value={Number(drawing.p2.price.toFixed(precision))}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val) && drawing.p2) onUpdate({ p2: { ...drawing.p2, price: val } });
                  }}
                  className="w-20 bg-[#0B1018] border border-[#252D39] px-1.5 py-0.5 rounded-[2px] text-[#E6EBF2] outline-none focus:border-[#FF9900]"
                />
              </div>
            </div>
          )}

          {/* Position Tool Exact Entry / TP / SL */}
          {isPosition && drawing.p2 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#7F8B9E]">Entry</span>
                <input
                  type="number"
                  step={step}
                  value={Number(posEntry.toFixed(precision))}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) onUpdate({ p1: { ...drawing.p1, price: val } });
                  }}
                  className="w-28 bg-[#0B1018] border border-[#252D39] px-1.5 py-0.5 rounded-[2px] text-[#E6EBF2] outline-none focus:border-[#FF9900]"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#00D066]">Take Profit</span>
                <input
                  type="number"
                  step={step}
                  value={Number(posTarget.toFixed(precision))}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val) && drawing.p2) onUpdate({ p2: { ...drawing.p2, price: val } });
                  }}
                  className="w-28 bg-[#0B1018] border border-[#252D39] px-1.5 py-0.5 rounded-[2px] text-[#00D066] outline-none focus:border-[#00D066]"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#FF4560]">Stop Loss</span>
                <input
                  type="number"
                  step={step}
                  value={Number(posStop.toFixed(precision))}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) onUpdate({ stopPrice: val });
                  }}
                  className="w-28 bg-[#0B1018] border border-[#252D39] px-1.5 py-0.5 rounded-[2px] text-[#FF4560] outline-none focus:border-[#FF4560]"
                />
              </div>
              <div className="flex items-center justify-between text-[9.5px] text-[#98A4B5]">
                <span>Calculated R:R</span>
                <span className="text-[#E6EBF2] font-semibold">{rrText}</span>
              </div>
            </div>
          )}

          {/* Fill opacity */}
          {hasFill && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7F8B9E]">Fill Opacity ({Math.round(fillOpacity * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={60}
                value={Math.round(fillOpacity * 100)}
                onChange={(e) => onUpdate({ fillOpacity: Number(e.target.value) / 100 })}
                className="w-32 accent-[#FF9900]"
              />
            </div>
          )}

          {/* Toggles */}
          <div className="flex flex-wrap items-center gap-3 pt-0.5">
            {canExtend && (
              <label className="flex items-center gap-1.5 cursor-pointer text-[#98A4B5]">
                <input
                  type="checkbox"
                  checked={Boolean(drawing.extendRight)}
                  onChange={(e) => onUpdate({ extendRight: e.target.checked })}
                  className="accent-[#FF9900]"
                />
                Extend right
              </label>
            )}
            {hasPriceLabel && (
              <label className="flex items-center gap-1.5 cursor-pointer text-[#98A4B5]">
                <input
                  type="checkbox"
                  checked={drawing.showPriceLabel !== false}
                  onChange={(e) => onUpdate({ showPriceLabel: e.target.checked })}
                  className="accent-[#FF9900]"
                />
                Show price label
              </label>
            )}
          </div>

          {/* Fib Level checkboxes */}
          {drawing.tool === 'fib' && (
            <div className="space-y-1">
              <span className="text-[#7F8B9E] block">Fibonacci Levels</span>
              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_FIB_LEVELS.map((lvl) => {
                  const active = fibLevels.includes(lvl);
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => toggleFibLevel(lvl)}
                      className={`px-1.5 py-0.5 rounded-[2px] border text-[9.5px] ${
                        active
                          ? 'bg-[#1A2433] border-[#FF9900] text-[#FF9900]'
                          : 'border-[#252D39] text-[#626E80] hover:text-[#98A4B5]'
                      }`}
                    >
                      {(lvl * 100).toFixed(1)}%
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
