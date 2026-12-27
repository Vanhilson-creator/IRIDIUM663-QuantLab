import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface ResizableSplitProps {
  storageKey: string;
  direction?: 'horizontal' | 'vertical';
  defaultRatio?: number;
  minRatio?: number;
  maxRatio?: number;
  className?: string;
  first: React.ReactNode;
  second: React.ReactNode;
  handleLabel?: string;
}

/**
 * Dense institutional resizable split pane.
 * - Pointer drag and keyboard arrows adjust ratio
 * - Double-click handle resets to defaultRatio
 * - Persists ratio in localStorage
 * - Stacks cleanly below xl breakpoint when horizontal
 */
export const ResizableSplit: React.FC<ResizableSplitProps> = ({
  storageKey,
  direction = 'horizontal',
  defaultRatio = 0.66,
  minRatio = 0.35,
  maxRatio = 0.82,
  className = '',
  first,
  second,
  handleLabel = 'Resize panels',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isWide, setIsWide] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1280
  );
  const [ratio, setRatio] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (Number.isFinite(saved) && saved >= minRatio && saved <= maxRatio) return saved;
    } catch {
      // ignore storage errors
    }
    return defaultRatio;
  });
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const onResize = () => setIsWide(window.innerWidth >= 1280);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const persist = useCallback(
    (next: number) => {
      const clamped = Math.max(minRatio, Math.min(maxRatio, next));
      setRatio(clamped);
      try {
        localStorage.setItem(storageKey, clamped.toFixed(4));
      } catch {
        // ignore storage errors
      }
    },
    [minRatio, maxRatio, storageKey]
  );

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (direction === 'horizontal') {
        if (rect.width <= 0) return;
        persist((e.clientX - rect.left) / rect.width);
      } else {
        if (rect.height <= 0) return;
        persist((e.clientY - rect.top) / rect.height);
      }
    };
    const onUp = () => setDragging(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = direction === 'horizontal' ? 'col-resize' : 'row-resize';
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [dragging, direction, persist]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.05 : 0.02;
    if (direction === 'horizontal') {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        persist(ratio - step);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        persist(ratio + step);
      }
    } else {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        persist(ratio - step);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        persist(ratio + step);
      }
    }
    if (e.key === 'Home') {
      e.preventDefault();
      persist(defaultRatio);
    }
  };

  const activeSplit = direction === 'vertical' || isWide;
  const pctFirst = `${(ratio * 100).toFixed(2)}%`;

  if (!activeSplit) {
    return (
      <div ref={containerRef} className={`flex flex-col gap-1.5 min-w-0 ${className}`}>
        <div className="min-w-0">{first}</div>
        <div className="min-w-0">{second}</div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`flex min-w-0 ${direction === 'horizontal' ? 'flex-row items-stretch' : 'flex-col'} ${className}`}
    >
      <div
        className="min-w-0 min-h-0 flex flex-col"
        style={
          direction === 'horizontal'
            ? { width: `calc(${pctFirst} - 3px)`, flexShrink: 0 }
            : { height: `calc(${pctFirst} - 3px)`, flexShrink: 0 }
        }
      >
        {first}
      </div>

      <div
        role="separator"
        tabIndex={0}
        aria-orientation={direction === 'horizontal' ? 'vertical' : 'horizontal'}
        aria-label={handleLabel}
        aria-valuemin={Math.round(minRatio * 100)}
        aria-valuemax={Math.round(maxRatio * 100)}
        aria-valuenow={Math.round(ratio * 100)}
        title={`${handleLabel} (drag or double-click to reset)`}
        onPointerDown={() => setDragging(true)}
        onDoubleClick={() => persist(defaultRatio)}
        onKeyDown={onKeyDown}
        className={`no-print shrink-0 flex items-center justify-center select-none ${
          direction === 'horizontal'
            ? 'w-[6px] cursor-col-resize hover:bg-[var(--t-accent)]/30'
            : 'h-[6px] cursor-row-resize hover:bg-[var(--t-accent)]/30'
        } ${dragging ? 'bg-[var(--t-accent)]/50' : 'bg-transparent'}`}
      >
        <div
          className={
            direction === 'horizontal'
              ? 'w-px h-8 bg-[var(--t-border)]'
              : 'h-px w-8 bg-[var(--t-border)]'
          }
        />
      </div>

      <div className="flex-1 min-w-0 min-h-0 flex flex-col">{second}</div>
    </div>
  );
};
