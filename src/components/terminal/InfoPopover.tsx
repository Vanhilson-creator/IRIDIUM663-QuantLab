import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

export interface InfoPopoverContent {
  title: string;
  whatItIs: string;
  formula: string;
  howToRead: string;
  commonTrap: string;
}

export interface InfoPopoverProps {
  info: InfoPopoverContent;
  align?: 'left' | 'right';
}

/**
 * Institutional metric/chart help popover with four required parts:
 * What it is, Formula, How to read it, and Common trap.
 * Flat border, instant toggle, Escape to dismiss.
 */
export const InfoPopover: React.FC<InfoPopoverProps> = ({ info, align = 'left' }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  return (
    <span ref={wrapRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`Explain ${info.title}`}
        aria-expanded={open}
        className="inline-flex items-center justify-center text-[var(--t-cyan)] hover:text-[var(--t-accent)] cursor-pointer p-0.5"
      >
        <HelpCircle className="w-3 h-3" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={info.title}
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-full mt-1 z-50 w-72 sm:w-80 bg-[var(--t-panel)] border border-[var(--t-accent)] text-[var(--t-text)] p-2.5 space-y-2 text-[10.5px] leading-snug ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-center justify-between border-b border-[var(--t-border)] pb-1">
            <span className="font-bold uppercase tracking-wider text-[var(--t-accent)]">
              {info.title}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[var(--t-muted)] hover:text-[var(--t-text)] cursor-pointer"
              aria-label="Close help"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          <div>
            <div className="text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">What it is</div>
            <p className="text-[var(--t-text)] mt-0.5">{info.whatItIs}</p>
          </div>
          <div>
            <div className="text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">Formula</div>
            <code className="block mt-0.5 px-1.5 py-1 bg-[var(--t-bg)] border border-[var(--t-rule)] font-num text-[10px] text-[var(--t-accent)] whitespace-pre-wrap break-words">
              {info.formula}
            </code>
          </div>
          <div>
            <div className="text-[9.5px] uppercase font-bold text-[var(--t-cyan)]">How to read it</div>
            <p className="text-[var(--t-text)] mt-0.5">{info.howToRead}</p>
          </div>
          <div>
            <div className="text-[9.5px] uppercase font-bold text-[var(--t-loss)]">Common trap</div>
            <p className="text-[var(--t-text)] mt-0.5">{info.commonTrap}</p>
          </div>
        </div>
      )}
    </span>
  );
};
