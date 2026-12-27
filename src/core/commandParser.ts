export interface ParsedCommand {
  verb: string;
  args: string[];
  raw: string;
  strategyHint?: string;
  symbolHint?: string;
  timeframeHint?: string;
}

const HISTORY_KEY = 'iridium663_cmd_history_v1';
const MAX_HISTORY = 30;

const TIMEFRAME_REGEX = /^(1M|5M|15M|30M|45M|1H|4H|1D|M1|M5|M15|M30|M45|H1|H4|D1)$/i;

/**
 * Parses institutional command strings such as:
 *   "BT ORB MES 5M"
 *   "DATA XAUUSD 15M"
 *   "THEME PAPER"
 *   "DENSITY COMPACT"
 */
export function parseTerminalCommand(input: string): ParsedCommand {
  const raw = input.trim();
  const tokens = raw.split(/\s+/).filter(Boolean);
  const verb = (tokens[0] || '').toUpperCase();
  const args = tokens.slice(1).map((t) => t.toUpperCase());

  let timeframeHint: string | undefined;
  let symbolHint: string | undefined;
  let strategyHint: string | undefined;

  for (const tok of args) {
    if (!timeframeHint && TIMEFRAME_REGEX.test(tok)) {
      timeframeHint = normalizeTimeframeToken(tok);
    } else if (!symbolHint && /^(MES|MNQ|ES|NQ|GC|CL|SPY|QQQ|BTC|XAU|XAG|EUR|GBP|USD|JPY|AUD|NZD|CAD|CHF|US30|NAS100)/i.test(tok)) {
      symbolHint = tok;
    } else if (!strategyHint) {
      strategyHint = tok;
    }
  }

  return { verb, args, raw, strategyHint, symbolHint, timeframeHint };
}

export function normalizeTimeframeToken(tok: string): string {
  const up = tok.toUpperCase();
  const map: Record<string, string> = {
    M1: '1m',
    '1M': '1m',
    M5: '5m',
    '5M': '5m',
    M15: '15m',
    '15M': '15m',
    M30: '30m',
    '30M': '30m',
    M45: '45m',
    '45M': '45m',
    H1: '1h',
    '1H': '1h',
    H4: '4h',
    '4H': '4h',
    D1: '1d',
    '1D': '1d',
  };
  return map[up] || tok.toLowerCase();
}

export function loadCommandHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

export function pushCommandHistory(prev: string[], entry: string): string[] {
  const clean = entry.trim().toUpperCase();
  if (!clean) return prev;
  const next = [clean, ...prev.filter((x) => x !== clean)].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}
