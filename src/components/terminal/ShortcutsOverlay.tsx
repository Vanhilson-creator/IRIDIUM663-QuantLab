import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export interface ShortcutsOverlayProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: 'Command & Navigation',
    items: [
      ['Ctrl+K / /', 'Focus command bar'],
      ['↑ / ↓', 'Browse command history (in command bar)'],
      ['Enter', 'Execute command (e.g. BT ORB MES 5M)'],
      ['F1 – F8', 'Switch primary desk sections'],
      ['?', 'Toggle this shortcuts overlay'],
      ['Esc', 'Close overlay, popover, or maximized panel'],
    ],
  },
  {
    title: 'Sample Commands',
    items: [
      ['BT ORB MES 5M', 'Open backtest workspace with strategy/symbol/TF hint'],
      ['DATA XAUUSD 15M', 'Open market data manager'],
      ['ANL / OPT / PORT', 'Jump to Analytics, Optimize, or Portfolio'],
      ['RES / STRAT / RPT', 'Jump to Research, Strategies, or Reports'],
      ['CFD / FUT', 'Switch between CFD Desk and Futures Terminal'],
      ['THEME TERMINAL | SLATE | PAPER', 'Switch visual theme'],
      ['DENSITY COMPACT | COMFORTABLE', 'Toggle table and panel density'],
      ['PRINT', 'Print current screen with clean light report theme'],
      ['KILL', 'Open global kill switch & desk snapshot modal'],
      ['Drag divider / Dbl-click', 'Resize dense workspace panels or reset split'],
    ],
  },
];

export const ShortcutsOverlay: React.FC<ShortcutsOverlayProps> = ({ open, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-label="Keyboard shortcuts"
    >
      <div
        className="w-full max-w-2xl bg-[var(--t-panel)] border border-[var(--t-accent)] text-[var(--t-text)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-3 py-2 bg-[var(--t-titlebar)] border-b border-[var(--t-border)]">
          <span className="font-bold text-[11px] uppercase tracking-wider text-[var(--t-accent)]">
            [?] Keyboard Shortcuts &amp; Command Reference
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-[var(--t-muted)] hover:text-[var(--t-text)] cursor-pointer"
            aria-label="Close shortcuts"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-4">
          {SHORTCUT_GROUPS.map((grp) => (
            <div key={grp.title} className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--t-cyan)] border-b border-[var(--t-rule)] pb-1">
                {grp.title}
              </div>
              {grp.items.map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-start justify-between gap-2 py-1 border-b border-[var(--t-rule)] last:border-b-0 text-[10.5px]"
                >
                  <kbd className="term-kbd shrink-0 text-[9.5px] py-0.5 px-1.5">
                    {key}
                  </kbd>
                  <span className="text-right text-[var(--t-text)]">{desc}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="px-3 py-2 border-t border-[var(--t-border)] bg-[var(--t-panel-alt)] text-[10px] text-[var(--t-muted)] flex justify-between">
          <span>Passing checks is evidence, not proof.</span>
          <span>Press Esc or ? to close</span>
        </div>
      </div>
    </div>
  );
};
