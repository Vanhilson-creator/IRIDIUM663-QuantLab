import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Maximize2, Minimize2 } from 'lucide-react';
import { InfoPopover, InfoPopoverContent } from './InfoPopover';

export interface PanelProps {
  code?: string;
  title: string;
  subtitle?: string;
  caption?: string;
  info?: InfoPopoverContent;
  headerRight?: React.ReactNode;
  collapsible?: boolean;
  maximizable?: boolean;
  defaultCollapsed?: boolean;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}

/** True for content inside a maximized panel, so canvas charts can size themselves. */
export const PanelMaximizedContext = React.createContext(false);

/**
 * Titled institutional panel with collapse and maximize controls.
 * Flat border, title bar in theme titleBar color with accent title.
 */
export const Panel: React.FC<PanelProps> = ({
  code,
  title,
  subtitle,
  caption,
  info,
  headerRight,
  collapsible = true,
  maximizable = true,
  defaultCollapsed = false,
  className = '',
  bodyClassName = '',
  children,
}) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!maximized) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMaximized(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [maximized]);

  const containerCls = maximized
    ? 'fixed inset-2 z-50 flex flex-col bg-[var(--t-panel)] border border-[var(--t-accent)] overflow-hidden'
    : `flex flex-col bg-[var(--t-panel)] border border-[var(--t-border)] min-w-0 overflow-hidden ${className}`;

  return (
    <>
      {maximized && (
        <div
          className="fixed inset-0 z-40 bg-black/80"
          onClick={() => setMaximized(false)}
          aria-hidden="true"
        />
      )}
      <section className={containerCls}>
        <header
          className="flex items-center justify-between gap-2 px-[var(--t-pad-x)] bg-[var(--t-titlebar)] border-b border-[var(--t-border)] shrink-0"
          style={{ minHeight: 'var(--t-head-h)' }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            {collapsible && !maximized && (
              <button
                type="button"
                onClick={() => setCollapsed((v) => !v)}
                aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
                className="text-[var(--t-accent)] hover:text-[var(--t-text)] cursor-pointer shrink-0"
              >
                {collapsed ? (
                  <ChevronRight className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            {code && (
              <span className="font-num text-[10px] font-bold text-[var(--t-accent)] shrink-0">
                [{code}]
              </span>
            )}
            <h2 className="text-[10.5px] font-bold uppercase tracking-[0.04em] text-[var(--t-accent)] truncate">
              {title}
            </h2>
            {subtitle && (
              <span className="hidden sm:inline text-[10px] text-[var(--t-cyan)] truncate">
                {subtitle}
              </span>
            )}
            {info && <InfoPopover info={info} />}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {headerRight}
            {maximizable && (
              <button
                type="button"
                onClick={() => {
                  if (collapsed) setCollapsed(false);
                  setMaximized((v) => !v);
                }}
                aria-label={maximized ? `Restore ${title}` : `Maximize ${title}`}
                title={maximized ? 'Restore (Esc)' : 'Maximize panel'}
                className="p-0.5 text-[var(--t-muted)] hover:text-[var(--t-accent)] cursor-pointer"
              >
                {maximized ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </header>

        {!collapsed && (
          <div
            data-maximized={maximized || undefined}
            className={`min-w-0 ${maximized ? 'flex-1 overflow-auto' : ''} ${bodyClassName}`}
            style={{ padding: bodyClassName.includes('p-0') ? undefined : 'var(--t-pad-y) var(--t-pad-x)' }}
          >
            <PanelMaximizedContext.Provider value={maximized}>{children}</PanelMaximizedContext.Provider>
          </div>
        )}

        {!collapsed && caption && (
          <footer className="px-[var(--t-pad-x)] py-1 border-t border-[var(--t-rule)] bg-[var(--t-panel-alt)] text-[10px] text-[var(--t-muted)] shrink-0">
            {caption}
          </footer>
        )}
      </section>
    </>
  );
};
