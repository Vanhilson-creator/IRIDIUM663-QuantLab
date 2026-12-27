// Deterministic Plain-English Execution Rule Parser & Code Compiler
// Converts natural-language trading instructions into leak-free strategy code snippets.
// Zero LLM dependency · 100% deterministic, reproducible, and auditable.

export type PlainRuleCategory =
  | 'delay'
  | 'confirm'
  | 'filter'
  | 'time'
  | 'risk'
  | 'money'
  | 'exit'
  | 'unparsed';

export interface PlainExecutionRule {
  id: string;
  text: string;
  enabled: boolean;
}

export interface ParsedPlainRule {
  id: string;
  text: string;
  enabled: boolean;
  parsed: boolean;
  category: PlainRuleCategory;
  summary: string;
  /** Optional delayed entry behavior (e.g., open on 3rd candle after breakout) */
  entryDelay?: {
    candles: number; // 1..20 (1 = next candle, 3 = 3rd candle after breakout)
    phase: 'open' | 'close';
    cancelIfReenter?: boolean;
  };
  /** Optional overrides compiled directly into strategy code */
  usdTargetOverride?: number;
  usdStopOverride?: number;
  usdBeTriggerOverride?: number;
  dailyProfitUsd?: number;
  dailyLossUsd?: number;
  maxLossesPerDay?: number;
  maxTradesPerDay?: number;
  maxHoldCandles?: number;
  skipFirstMinutes?: number;
  noNewEntriesAfterMin?: number;
  noNewEntriesBeforeMin?: number;
  eodFlatAtMin?: number;
  /** Raw JS filter guard expression (return null if false) */
  entryGuardJs?: string;
  longGuardJs?: string;
  shortGuardJs?: string;
  /** Raw JS exit snippet executed when position is open */
  exitSnippetJs?: string;
  /** Hint on how to rephrase when unparsed */
  hint?: string;
}

export const PLAIN_RULE_EXAMPLES: string[] = [
  'Open trade at the 3rd candle open after the breakout',
  'Close trade on the 2nd candle close after entry',
  'Only long above VWAP and short below VWAP',
  'Require bullish candle for long and bearish candle for short',
  'Require volume above average',
  'Take profit at $400 and stop loss at $200',
  'Move stop to breakeven at $150',
  'Stop trading for the day after 1 loss',
  'Daily profit target $600',
  'Daily max loss $300',
  'Skip the first 15 minutes after open',
  'No new trades after 2:30pm',
  'Exit if price closes below EMA 20',
  'Cancel pending entry if price closes back inside range',
];

const ORDINAL_MAP: Record<string, number> = {
  first: 1,
  one: 1,
  second: 2,
  two: 2,
  third: 3,
  three: 3,
  fourth: 4,
  four: 4,
  fifth: 5,
  five: 5,
  sixth: 6,
  six: 6,
  seventh: 7,
  seven: 7,
  eighth: 8,
  eight: 8,
  ninth: 9,
  nine: 9,
  tenth: 10,
  ten: 10,
  next: 1,
};

function parseCountToken(raw: string): number | null {
  const low = raw.toLowerCase().trim();
  if (ORDINAL_MAP[low] !== undefined) return ORDINAL_MAP[low];
  const digits = low.replace(/(st|nd|rd|th)$/i, '').trim();
  if (!/^\d+$/.test(digits)) return null;
  const n = Number(digits);
  if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  return null;
}

function parseClockToMinutes(raw: string): number | null {
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(raw.trim());
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = m[2] ? Number(m[2]) : 0;
  const ap = m[3]?.toLowerCase();
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || mm > 59) return null;
  if (ap === 'pm' && hh < 12) hh += 12;
  if (ap === 'am' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23) return null;
  return hh * 60 + mm;
}

function fmtMins(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ET`;
}

function parseUsdAmount(text: string): number | null {
  const m = /\$\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:usd|dollars?|bucks?)/i.exec(text);
  if (!m) return null;
  const numStr = (m[1] || m[2] || '').replace(/,/g, '');
  const n = Number(numStr);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const COUNT_PAT = '(next|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|one|two|three|four|five|six|seven|eight|nine|ten|\\d+(?:st|nd|rd|th)?)';

export function parsePlainEnglishRule(rule: PlainExecutionRule): ParsedPlainRule {
  const text = rule.text.trim();
  const low = text.toLowerCase();
  const base: ParsedPlainRule = {
    id: rule.id,
    text,
    enabled: rule.enabled,
    parsed: false,
    category: 'unparsed',
    summary: 'Instruction not recognized yet',
    hint: 'Try: "Open trade at the 3rd candle open after breakout", "Take profit at $400", "Close after 5 candles", or "Only long above VWAP".',
  };

  if (!text) return base;

  // 1. Cancel pending entry if price falls/closes back inside range
  if (/cancel|invalidate|abort|discard/.test(low) && /(pending|delayed|entry|order|setup|breakout)/.test(low) && /(inside|back|below|above|range|orb)/.test(low)) {
    return {
      ...base,
      parsed: true,
      category: 'delay',
      summary: 'Cancel queued delayed entry if price closes back inside Opening Range / fails confirmation.',
      entryDelay: { candles: 0, phase: 'open', cancelIfReenter: true },
    };
  }

  // 2. Exit / Close trade after N candles (must check before entry delay)
  {
    const mExit = new RegExp(`(?:close|exit|flatten|liquidate)(?:\\s+(?:the\\s+)?(?:trade|position))?\\s+(?:after|at|on)\\s+(?:the\\s+)?${COUNT_PAT}\\s*(?:candle|bar)s?(?:\\s+(open|close))?`, 'i').exec(low);
    if (mExit && !/after\s+(?:the\s+)?breakout|after\s+(?:the\s+)?signal/i.test(low)) {
      const n = parseCountToken(mExit[1]);
      if (n !== null && n >= 1) {
        const phase = (mExit[2]?.toLowerCase() === 'open' ? 'open' : 'close') as 'open' | 'close';
        return {
          ...base,
          parsed: true,
          category: 'exit',
          maxHoldCandles: n,
          summary: `Close open trade automatically after ${n} candle${n === 1 ? '' : 's'} (${phase}).`,
        };
      }
    }
  }

  // 3. Delayed entry: "open/enter trade at the third candle open/close after the breakout/signal"
  // or "wait 2 candles after breakout then enter"
  {
    const mOrd = new RegExp(`(?:open|enter|take|execute|place|buy|sell)(?:\\s+(?:the\\s+)?(?:trade|position|order|entry|signal))?\\s+(?:at|on|after)\\s+(?:the\\s+)?${COUNT_PAT}\\s*(?:candle|bar)s?\\s*(open|close)?`, 'i').exec(low);
    const mWait = new RegExp(`wait\\s+${COUNT_PAT}\\s*(?:candle|bar)s?(?:\\s+(?:after|following)\\s+(?:the\\s+)?(?:breakout|signal|trigger|cross))?`, 'i').exec(low);
    const mAfter = new RegExp(`${COUNT_PAT}\\s*(?:candle|bar)s?\\s*(open|close)?\\s*(?:after|following)\\s+(?:the\\s+)?(?:breakout|signal|trigger|cross)`, 'i').exec(low);

    if (mOrd || mWait || mAfter) {
      const rawCount = (mOrd?.[1] || mWait?.[1] || mAfter?.[1] || '').trim();
      const rawPhase = (mOrd?.[2] || mAfter?.[2] || '').toLowerCase();
      const count = parseCountToken(rawCount);
      if (count !== null && count >= 1) {
        const phase: 'open' | 'close' = rawPhase === 'close' ? 'close' : 'open';
        const candles = mWait && !mOrd ? count + 1 : count;
        const cancelHint = /cancel|unless/.test(low) && /inside|back|range/.test(low);
        return {
          ...base,
          parsed: true,
          category: 'delay',
          entryDelay: { candles, phase, cancelIfReenter: cancelHint },
          summary: `Queue signal on breakout → enter on the ${candles}${candles === 1 ? 'st' : candles === 2 ? 'nd' : candles === 3 ? 'rd' : 'th'} candle ${phase.toUpperCase()} after signal${cancelHint ? ' (cancel if back inside range)' : ''}.`,
        };
      }
    }
  }

  // 4. Combined or standalone USD Take-Profit / Stop-Loss / Break-Even / Daily Limits
  {
    const hasTp = /(take[\s-]?profit|target|\btp\b|profit\s+goal)/i.test(low);
    const hasSl = /(stop[\s-]?loss|max\s+risk|\bsl\b|risk\s+per\s+trade)/i.test(low);
    const hasBe = /(break[\s-]?even|\bbe\b)/i.test(low);
    const hasDailyProfit = /daily\s+(?:profit\s+)?(?:target|goal|cap)|profit\s+(?:target|limit)\s+(?:per\s+day|for\s+the\s+day)/i.test(low);
    const hasDailyLoss = /daily\s+(?:max\s+)?loss|max\s+daily\s+loss|loss\s+limit\s+(?:per\s+day|for\s+the\s+day)/i.test(low);

    if (hasDailyProfit || hasDailyLoss) {
      let dailyProfitUsd: number | undefined;
      let dailyLossUsd: number | undefined;
      const parts: string[] = [];
      if (hasDailyProfit) {
        const pm = /daily\s+(?:profit\s+)?(?:target|goal|cap)[^$0-9]*\$?\s*([\d,]+(?:\.\d+)?)/i.exec(low) || /([\d,]+(?:\.\d+)?)\s*(?:usd|dollars?)/i.exec(low);
        if (pm) {
          dailyProfitUsd = Number(pm[1].replace(/,/g, ''));
          parts.push(`Daily profit target +$${dailyProfitUsd.toFixed(0)}`);
        }
      }
      if (hasDailyLoss) {
        const lm = /daily\s+(?:max\s+)?loss[^$0-9]*\$?\s*([\d,]+(?:\.\d+)?)/i.exec(low) || /max\s+daily\s+loss[^$0-9]*\$?\s*([\d,]+(?:\.\d+)?)/i.exec(low);
        if (lm) {
          dailyLossUsd = Number(lm[1].replace(/,/g, ''));
          parts.push(`Daily max loss -$${dailyLossUsd.toFixed(0)}`);
        }
      }
      if (parts.length > 0) {
        return {
          ...base,
          parsed: true,
          category: 'money',
          dailyProfitUsd,
          dailyLossUsd,
          summary: `${parts.join(' · ')} (halts new entries for the rest of the ET session).`,
        };
      }
    }

    if (hasBe) {
      const amt = parseUsdAmount(text);
      if (amt !== null) {
        return {
          ...base,
          parsed: true,
          category: 'money',
          usdBeTriggerOverride: amt,
          summary: `Move stop to break-even once open profit reaches +$${amt.toFixed(0)}.`,
        };
      }
    }

    if (hasTp || hasSl) {
      let usdTargetOverride: number | undefined;
      let usdStopOverride: number | undefined;
      const parts: string[] = [];

      // Try paired extraction first: "take profit at $400 and stop loss at $200"
      const tpM = /(?:take[\s-]?profit|target|\btp\b)[^$0-9]{0,20}(?:\$\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:usd|dollars?))/i.exec(low);
      const slM = /(?:stop[\s-]?loss|\bsl\b|max\s+risk)[^$0-9]{0,20}(?:\$\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:usd|dollars?))/i.exec(low);
      if (tpM) {
        usdTargetOverride = Number((tpM[1] || tpM[2]).replace(/,/g, ''));
        parts.push(`Take-Profit $${usdTargetOverride.toFixed(0)}`);
      }
      if (slM) {
        usdStopOverride = Number((slM[1] || slM[2]).replace(/,/g, ''));
        parts.push(`Stop-Loss $${usdStopOverride.toFixed(0)}`);
      }
      if (parts.length === 0) {
        const amt = parseUsdAmount(text);
        if (amt !== null) {
          if (hasTp) {
            usdTargetOverride = amt;
            parts.push(`Take-Profit $${amt.toFixed(0)}`);
          } else {
            usdStopOverride = amt;
            parts.push(`Stop-Loss $${amt.toFixed(0)}`);
          }
        }
      }
      if (parts.length > 0) {
        return {
          ...base,
          parsed: true,
          category: 'money',
          usdTargetOverride,
          usdStopOverride,
          summary: `${parts.join(' · ')} (auto-converted to points using instrument pointValue × qty).`,
        };
      }
    }
  }

  // 5. Max losses per day / consecutive losses / max trades per day
  {
    const mLoss = /(?:stop|halt|quit|no\s+more)\s*(?:trading)?[^0-9]{0,30}(\d+|one|two|three|four|five)\s*(?:losing\s+trade|loss(?:es)?)/i.exec(low);
    if (mLoss) {
      const n = parseCountToken(mLoss[1]);
      if (n !== null && n >= 1) {
        return {
          ...base,
          parsed: true,
          category: 'risk',
          maxLossesPerDay: n,
          summary: `Stop taking new trades for the ET day after ${n} losing trade${n === 1 ? '' : 's'}.`,
        };
      }
    }
    const mTrades = /(?:max(?:imum)?|only|limit)\s*(?:to\s*)?(\d+|one|two|three|four|five)\s*trades?\s*(?:per|a)\s*day/i.exec(low);
    if (mTrades) {
      const n = parseCountToken(mTrades[1]);
      if (n !== null && n >= 1) {
        return {
          ...base,
          parsed: true,
          category: 'risk',
          maxTradesPerDay: n,
          summary: `Allow at most ${n} trade${n === 1 ? '' : 's'} per ET trading day.`,
        };
      }
    }
  }

  // 6. Time / Session rules
  {
    const mSkip = /(?:skip|avoid|wait|ignore)\s+(?:the\s+)?first\s+(\d+)\s*(?:min(?:ute)?s?)/i.exec(low);
    if (mSkip) {
      const n = Number(mSkip[1]);
      if (Number.isFinite(n) && n > 0 && n <= 180) {
        return {
          ...base,
          parsed: true,
          category: 'time',
          skipFirstMinutes: n,
          summary: `Skip entries during first ${n}m after 09:30 ET (starts ${fmtMins(570 + n)}).`,
        };
      }
    }
    const mAfterTime = /(?:no\s+new\s+trades?|don'?t\s+trade|stop\s+(?:taking\s+)?(?:new\s+)?trades?|no\s+entries?)\s+after\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(low);
    if (mAfterTime) {
      const mins = parseClockToMinutes(mAfterTime[1]);
      if (mins !== null) {
        return {
          ...base,
          parsed: true,
          category: 'time',
          noNewEntriesAfterMin: mins,
          summary: `Block new entries after ${fmtMins(mins)}.`,
        };
      }
    }
    const mBeforeTime = /(?:no\s+new\s+trades?|don'?t\s+trade|no\s+entries?)\s+before\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(low);
    if (mBeforeTime) {
      const mins = parseClockToMinutes(mBeforeTime[1]);
      if (mins !== null) {
        return {
          ...base,
          parsed: true,
          category: 'time',
          noNewEntriesBeforeMin: mins,
          summary: `Block new entries before ${fmtMins(mins)}.`,
        };
      }
    }
    const mEod = /(?:close|flatten|exit)\s+(?:all|everything|positions?)\s+(?:at|by)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(low);
    if (mEod) {
      const mins = parseClockToMinutes(mEod[1]);
      if (mins !== null) {
        return {
          ...base,
          parsed: true,
          category: 'time',
          eodFlatAtMin: mins,
          summary: `Flatten any open position at ${fmtMins(mins)}.`,
        };
      }
    }
    if (/(?:skip|avoid|don'?t\s+trade|no\s+trades?)\s+(?:on\s+)?(monday|tuesday|wednesday|thursday|friday)s?/i.test(low)) {
      const wdMatch = /(monday|tuesday|wednesday|thursday|friday)/i.exec(low);
      if (wdMatch) {
        const dayName = wdMatch[1].slice(0, 3);
        const cap = dayName[0].toUpperCase() + dayName.slice(1).toLowerCase();
        return {
          ...base,
          parsed: true,
          category: 'time',
          entryGuardJs: `ctx.helpers.etHourMinute(bar.timestampUtc).weekday !== '${cap}'`,
          summary: `Skip all new entries on ${wdMatch[1].toUpperCase()}s (ET).`,
        };
      }
    }
  }

  // 7. Exit on indicator cross (e.g., "exit if price closes below EMA 20" or "exit below VWAP")
  {
    const mEmaExit = /(?:exit|close)\s+(?:if|when)?\s*(?:price|close|candle)?\s*(?:closes?|drops?|falls?)\s+below\s+(?:the\s+)?(ema|sma)\s*(\d+)/i.exec(low);
    if (mEmaExit) {
      const kind = mEmaExit[1].toLowerCase();
      const len = Math.max(2, Math.floor(Number(mEmaExit[2])));
      return {
        ...base,
        parsed: true,
        category: 'exit',
        exitSnippetJs: `if (isLong) { const _ex = ctx.helpers.${kind}(${len}); if (_ex !== null && bar.close < _ex) return { action: 'flat', tag: 'PLAIN_EXIT', reason: 'Plain rule: close < ${kind.toUpperCase()}(${len})' }; }`,
        summary: `Exit LONG if bar closes below ${kind.toUpperCase()}(${len}).`,
      };
    }
    if (/(?:exit|close)\s+(?:if|when)?\s*(?:price|close|candle)?\s*(?:closes?|drops?|falls?)\s+below\s+(?:the\s+)?vwap/i.test(low)) {
      return {
        ...base,
        parsed: true,
        category: 'exit',
        exitSnippetJs: `if (isLong) { const _vw = ctx.helpers.vwapSession(); if (_vw !== null && bar.close < _vw) return { action: 'flat', tag: 'PLAIN_EXIT', reason: 'Plain rule: close < VWAP' }; }`,
        summary: 'Exit LONG if bar closes below session VWAP.',
      };
    }
    if (/(?:exit|close)\s+(?:if|when)?\s*(?:price|close|candle)?\s*(?:closes?|breaks?|rises?)\s+above\s+(?:the\s+)?vwap/i.test(low)) {
      return {
        ...base,
        parsed: true,
        category: 'exit',
        exitSnippetJs: `if (!isLong) { const _vw = ctx.helpers.vwapSession(); if (_vw !== null && bar.close > _vw) return { action: 'flat', tag: 'PLAIN_EXIT', reason: 'Plain rule: close > VWAP' }; }`,
        summary: 'Exit SHORT if bar closes above session VWAP.',
      };
    }
  }

  // 8. Candle confirmation (bullish/bearish/green/red/strong close)
  if (/(bullish|green)\s+candle|close\s*>\s*open/i.test(low) && /(bearish|red)\s+candle|close\s*<\s*open/i.test(low)) {
    return {
      ...base,
      parsed: true,
      category: 'confirm',
      longGuardJs: 'bar.close > bar.open',
      shortGuardJs: 'bar.close < bar.open',
      summary: 'Require bullish (green) candle for LONG and bearish (red) candle for SHORT.',
    };
  }
  if (/(require|only|confirm).*(bullish|green)\s+candle/i.test(low)) {
    return {
      ...base,
      parsed: true,
      category: 'confirm',
      longGuardJs: 'bar.close > bar.open',
      summary: 'Require bullish (green) confirmation candle for LONG entries.',
    };
  }
  if (/(require|only|confirm).*(bearish|red)\s+candle/i.test(low)) {
    return {
      ...base,
      parsed: true,
      category: 'confirm',
      shortGuardJs: 'bar.close < bar.open',
      summary: 'Require bearish (red) confirmation candle for SHORT entries.',
    };
  }

  // 9. VWAP / EMA / SMA / Volume directional filters
  if (/vwap/i.test(low) && /above/i.test(low) && /below/i.test(low)) {
    return {
      ...base,
      parsed: true,
      category: 'filter',
      longGuardJs: '(ctx.helpers.vwapSession() === null || bar.close > ctx.helpers.vwapSession())',
      shortGuardJs: '(ctx.helpers.vwapSession() === null || bar.close < ctx.helpers.vwapSession())',
      summary: 'Only take LONG above session VWAP and SHORT below session VWAP.',
    };
  }
  {
    const mEmaF = /(?:only|require|filter).*(?:above|below)\s+(?:the\s+)?(ema|sma)\s*(\d+)/i.exec(low);
    if (mEmaF) {
      const kind = mEmaF[1].toLowerCase();
      const len = Math.max(2, Math.floor(Number(mEmaF[2])));
      const isAbove = /above/i.test(low);
      const cmp = isAbove ? '>' : '<';
      return {
        ...base,
        parsed: true,
        category: 'filter',
        entryGuardJs: `(ctx.helpers.${kind}(${len}) === null || bar.close ${cmp} ctx.helpers.${kind}(${len}))`,
        summary: `Only enter when price is ${isAbove ? 'above' : 'below'} ${kind.toUpperCase()}(${len}).`,
      };
    }
  }
  if (/volume/i.test(low) && /(above|greater|higher|strong).*(average|avg|mean|sma)/i.test(low)) {
    return {
      ...base,
      parsed: true,
      category: 'filter',
      entryGuardJs: `(() => { const _b = ctx.bars; if (_b.length < 21) return true; let _s = 0; for (let _k = _b.length - 21; _k < _b.length - 1; _k++) _s += (_b[_k].volume || 0); return (bar.volume || 0) >= (_s / 20); })()`,
      summary: 'Require current bar volume ≥ 20-bar average volume.',
    };
  }
  {
    const mOrbMax = /orb\s*range\s*(?:is\s*)?(?:less\s+than|under|below|<|<=)\s*(\d+(?:\.\d+)?)/i.exec(low);
    if (mOrbMax) {
      const pts = Number(mOrbMax[1]);
      return {
        ...base,
        parsed: true,
        category: 'filter',
        entryGuardJs: `(ctx.state._orbRange !== null && ctx.state._orbRange <= ${pts})`,
        summary: `Only enter when Opening Range width ≤ ${pts} pts.`,
      };
    }
  }
  {
    const mRsi = /rsi\s*(above|>|greater\s+than|below|<|less\s+than)\s*(\d+)/i.exec(low);
    if (mRsi) {
      const isAbove = /above|>|greater/i.test(mRsi[1]);
      const lvl = Number(mRsi[2]);
      return {
        ...base,
        parsed: true,
        category: 'filter',
        entryGuardJs: `(ctx.helpers.rsi(14) === null || ctx.helpers.rsi(14) ${isAbove ? '>' : '<'} ${lvl})`,
        summary: `Require RSI(14) ${isAbove ? '>' : '<'} ${lvl} before entering.`,
      };
    }
  }

  return base;
}

export function parsePlainEnglishRules(rules: PlainExecutionRule[]): ParsedPlainRule[] {
  return rules.map(parsePlainEnglishRule);
}
