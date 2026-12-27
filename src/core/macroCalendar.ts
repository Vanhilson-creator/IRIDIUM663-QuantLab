import { getEasternParts } from './math';

export type MacroAction = 'block_entry' | 'flatten';

export interface MacroBlackoutRule {
  id: string;
  label: string;
  enabled: boolean;
  kind: 'daily_et' | 'monthly_et' | 'custom_utc';
  /** For daily_et / monthly_et: HH:MM ET window */
  startEt?: string;
  endEt?: string;
  /** Optional weekday filter (0=Sun..6=Sat) for monthly_et */
  weekday?: number;
  /** Optional day-of-month range [min, max] for recurring macro prints */
  domMin?: number;
  domMax?: number;
  /** For custom_utc: ISO UTC bounds */
  startUtc?: string;
  endUtc?: string;
  action: MacroAction;
  description: string;
}

export function getDefaultMacroRules(): MacroBlackoutRule[] {
  return [
    {
      id: 'OPEN_WHIP',
      label: 'NYSE Open Whip',
      enabled: false,
      kind: 'daily_et',
      startEt: '09:30',
      endEt: '09:45',
      action: 'block_entry',
      description: 'Daily opening 15-minute volatility & spread-widening blackout (09:30–09:45 ET).',
    },
    {
      id: 'NFP_JOBS',
      label: 'US NFP Payrolls',
      enabled: false,
      kind: 'monthly_et',
      weekday: 5, // Friday
      domMin: 1,
      domMax: 7,
      startEt: '08:25',
      endEt: '08:45',
      action: 'block_entry',
      description: 'First Friday of month Non-Farm Payrolls release window (08:25–08:45 ET).',
    },
    {
      id: 'US_CPI',
      label: 'US CPI Release',
      enabled: false,
      kind: 'monthly_et',
      domMin: 10,
      domMax: 15,
      startEt: '08:25',
      endEt: '08:45',
      action: 'block_entry',
      description: 'Mid-month CPI inflation print guard window (10th–15th, 08:25–08:45 ET).',
    },
    {
      id: 'FOMC_RATE',
      label: 'FOMC Rate Window',
      enabled: false,
      kind: 'monthly_et',
      weekday: 3, // Wednesday
      startEt: '13:55',
      endEt: '14:40',
      action: 'flatten',
      description: 'Wednesday FOMC announcement & presser window (13:55–14:40 ET, flatten).',
    },
  ];
}

function parseHhMm(str: string | undefined, fallback: number): number {
  if (!str) return fallback;
  const m = /^(\d{1,2}):(\d{2})$/.exec(str.trim());
  if (!m) return fallback;
  return Math.min(23, Math.max(0, Number(m[1]))) * 60 + Math.min(59, Math.max(0, Number(m[2])));
}

/**
 * Pure deterministic macro blackout check.
 * Safe for historical replay, live shadow polling, and multi-symbol signal scanning.
 */
export function isInMacroBlackout(
  timestampUtc: string,
  rules: MacroBlackoutRule[]
): { blocked: boolean; eventLabel: string; ruleId: string; action: MacroAction } {
  const activeRules = rules.filter((r) => r.enabled);
  if (activeRules.length === 0) {
    return { blocked: false, eventLabel: '', ruleId: '', action: 'block_entry' };
  }

  const tsMs = Date.parse(timestampUtc);
  if (!Number.isFinite(tsMs)) {
    return { blocked: false, eventLabel: '', ruleId: '', action: 'block_entry' };
  }

  const et = getEasternParts(timestampUtc);
  const mins = et.hour * 60 + et.minute;
  const dObj = new Date(timestampUtc);
  const utcDay = dObj.getUTCDay();
  const utcDom = dObj.getUTCDate();

  for (const r of activeRules) {
    if (r.kind === 'custom_utc') {
      const sMs = r.startUtc ? Date.parse(r.startUtc) : NaN;
      const eMs = r.endUtc ? Date.parse(r.endUtc) : NaN;
      if (Number.isFinite(sMs) && Number.isFinite(eMs) && tsMs >= sMs && tsMs <= eMs) {
        return { blocked: true, eventLabel: r.label, ruleId: r.id, action: r.action };
      }
      continue;
    }

    const startMin = parseHhMm(r.startEt, 0);
    const endMin = parseHhMm(r.endEt, 1439);
    const inTime = startMin <= endMin ? mins >= startMin && mins <= endMin : mins >= startMin || mins <= endMin;
    if (!inTime) continue;

    if (r.kind === 'daily_et') {
      return { blocked: true, eventLabel: r.label, ruleId: r.id, action: r.action };
    }

    if (r.kind === 'monthly_et') {
      if (r.weekday !== undefined && utcDay !== r.weekday) continue;
      if (r.domMin !== undefined && utcDom < r.domMin) continue;
      if (r.domMax !== undefined && utcDom > r.domMax) continue;
      return { blocked: true, eventLabel: r.label, ruleId: r.id, action: r.action };
    }
  }

  return { blocked: false, eventLabel: '', ruleId: '', action: 'block_entry' };
}
