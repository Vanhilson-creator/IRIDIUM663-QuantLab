import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Panel } from '../../components/terminal';
import { MacroAction, MacroBlackoutRule } from '../../core/macroCalendar';

interface PaperMacroGuardPanelProps {
  macroRules: MacroBlackoutRule[];
  customMacroLabel: string;
  customMacroStart: string;
  customMacroEnd: string;
  customMacroAction: MacroAction;
  onToggleRule: (id: string) => void;
  onRemoveRule: (id: string) => void;
  onLabelChange: (v: string) => void;
  onStartChange: (v: string) => void;
  onEndChange: (v: string) => void;
  onActionChange: (v: MacroAction) => void;
  onAddRule: () => void;
}

export const PaperMacroGuardPanel: React.FC<PaperMacroGuardPanelProps> = ({
  macroRules,
  customMacroLabel,
  customMacroStart,
  customMacroEnd,
  customMacroAction,
  onToggleRule,
  onRemoveRule,
  onLabelChange,
  onStartChange,
  onEndChange,
  onActionChange,
  onAddRule,
}) => {
  const armedCount = macroRules.filter((r) => r.enabled).length;

  return (
    <Panel
      code="MACRO"
      title="Event Blackout Guard"
      headerRight={
        <span className="font-num text-[10px] text-[var(--t-muted)] tabular-nums">
          {armedCount}/{macroRules.length} RULES ARMED · ACTIVE ON REPLAY / SHADOW / SCAN
        </span>
      }
      bodyClassName="space-y-2.5"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {macroRules.map((r) => {
          const isFlatten = r.action === 'flatten';
          const cls = r.enabled
            ? isFlatten
              ? 'border-[var(--t-loss)] text-[var(--t-loss)] font-bold bg-[var(--t-panel-alt)]'
              : 'border-[var(--t-accent)] text-[var(--t-accent)] font-bold bg-[var(--t-panel-alt)]'
            : 'border-[var(--t-border)] text-[var(--t-muted)] bg-[var(--t-bg)] hover:text-[var(--t-text)]';
          return (
            <div key={r.id} className="inline-flex items-stretch">
              <button
                type="button"
                title={r.description}
                onClick={() => onToggleRule(r.id)}
                className={`px-2.5 py-1 text-[10px] font-num border cursor-pointer ${cls}`}
              >
                {r.kind === 'custom_utc' ? r.label.toUpperCase() : r.id} ·{' '}
                {isFlatten ? 'FLATTEN' : 'BLOCK'}
              </button>
              {r.kind === 'custom_utc' && (
                <button
                  type="button"
                  title="Remove custom UTC window"
                  onClick={() => onRemoveRule(r.id)}
                  className="px-1.5 border border-l-0 border-[var(--t-border)] bg-[var(--t-bg)] text-[var(--t-muted)] hover:text-[var(--t-loss)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--t-rule)] text-[10px] font-num">
        <span className="text-[var(--t-cyan)] font-bold shrink-0">CUSTOM UTC:</span>
        <input
          type="text"
          placeholder="Event label (e.g. POWELL)"
          value={customMacroLabel}
          onChange={(e) => onLabelChange(e.target.value)}
          className="term-input text-[10px] py-1 px-2 w-40"
        />
        <input
          type="datetime-local"
          value={customMacroStart}
          onChange={(e) => onStartChange(e.target.value)}
          className="term-input text-[10px] py-1 px-2"
          title="Window start (UTC)"
        />
        <span className="text-[var(--t-dim)]">→</span>
        <input
          type="datetime-local"
          value={customMacroEnd}
          onChange={(e) => onEndChange(e.target.value)}
          className="term-input text-[10px] py-1 px-2"
          title="Window end (UTC)"
        />
        <select
          value={customMacroAction}
          onChange={(e) => onActionChange(e.target.value as MacroAction)}
          className="term-input text-[10px] py-1 px-2"
        >
          <option value="block_entry">block_entry</option>
          <option value="flatten">flatten</option>
        </select>
        <button
          type="button"
          onClick={onAddRule}
          className="term-btn-secondary py-1 px-2.5 text-[10px] font-num flex items-center gap-1 border-[var(--t-accent)] text-[var(--t-accent)]"
        >
          <Plus className="w-3 h-3" /> ADD UTC
        </button>
      </div>
    </Panel>
  );
};
