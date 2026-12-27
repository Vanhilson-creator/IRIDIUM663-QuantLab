import { useState } from 'react';
import { getDefaultMacroRules, MacroAction, MacroBlackoutRule } from '../../core/macroCalendar';

export function useMacroRules(
  pushToast: (msg: string, tone?: 'info' | 'success' | 'error') => void
) {
  const [macroRules, setMacroRules] = useState<MacroBlackoutRule[]>(() => getDefaultMacroRules());
  const [customMacroLabel, setCustomMacroLabel] = useState('');
  const [customMacroStart, setCustomMacroStart] = useState('');
  const [customMacroEnd, setCustomMacroEnd] = useState('');
  const [customMacroAction, setCustomMacroAction] = useState<MacroAction>('block_entry');

  const toggleMacroRule = (id: string) => {
    setMacroRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)));
  };

  const addCustomMacroRule = () => {
    const label = customMacroLabel.trim();
    if (!label || !customMacroStart || !customMacroEnd) {
      pushToast('Enter a label, UTC start time, and UTC end time.', 'error');
      return;
    }
    const startIso = customMacroStart.endsWith('Z') ? customMacroStart : `${customMacroStart}:00.000Z`;
    const endIso = customMacroEnd.endsWith('Z') ? customMacroEnd : `${customMacroEnd}:00.000Z`;
    if (
      !Number.isFinite(Date.parse(startIso)) ||
      !Number.isFinite(Date.parse(endIso)) ||
      Date.parse(endIso) <= Date.parse(startIso)
    ) {
      pushToast('Custom UTC end time must be after start time.', 'error');
      return;
    }
    const id = `CUST_${label.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 10)}_${Math.floor(
      Math.random() * 90 + 10
    )}`;
    setMacroRules((prev) => [
      ...prev,
      {
        id,
        label,
        enabled: true,
        kind: 'custom_utc',
        startUtc: startIso,
        endUtc: endIso,
        action: customMacroAction,
        description: `Custom UTC window ${startIso.slice(0, 16).replace('T', ' ')} → ${endIso.slice(0, 16).replace('T', ' ')} UTC`,
      },
    ]);
    setCustomMacroLabel('');
    setCustomMacroStart('');
    setCustomMacroEnd('');
    pushToast(`Added active macro blackout window: ${label}.`, 'success');
  };

  const removeMacroRule = (id: string) => {
    setMacroRules((prev) => prev.filter((r) => r.id !== id));
  };

  return {
    macroRules,
    customMacroLabel,
    setCustomMacroLabel,
    customMacroStart,
    setCustomMacroStart,
    customMacroEnd,
    setCustomMacroEnd,
    customMacroAction,
    setCustomMacroAction,
    toggleMacroRule,
    addCustomMacroRule,
    removeMacroRule,
  };
}
