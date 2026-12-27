import type {
  AlpacaAdjustment,
  AlpacaFeed,
  Bar,
  CorporateActionEvent,
  CorporateActionType,
  DatasetManifest,
  EquityAssetFlags,
  HealthCheckItem,
  SessionType,
  Timeframe,
} from '../types/quant';
import {
  classifyUsEquityGap,
  getEtParts,
  getUsEquityDayInfo,
  getUsEquitySession,
  isWithinUsEquityWindow,
} from './usEquityCalendar';

export interface AlpacaRawBar {
  t: string; // RFC-3339 timestamp
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  n?: number; // trade_count
  vw?: number; // vwap
}

export interface AlpacaRateLimitInfo {
  limit: number | null;
  remaining: number | null;
  resetEpochSec: number | null;
}

export interface AlpacaStatusResponse {
  configured: boolean;
  dataBaseUrl: string;
  tradingBaseUrl: string;
  isPaperTradingUrl: boolean;
  cacheDir: string;
  note: string;
}

export interface AlpacaCacheEntry {
  key: string;
  symbol: string;
  timeframe: Timeframe;
  startDate: string;
  endDate: string;
  feed: AlpacaFeed;
  adjustment: AlpacaAdjustment;
  barCount: number;
  actionCount: number;
  sizeBytes: number;
  fileHash: string;
  downloadedAtUtc: string;
}

export interface AlpacaCacheSummary {
  entryCount: number;
  totalSizeBytes: number;
  entries: AlpacaCacheEntry[];
}

export interface AlpacaDownloadRequest {
  symbol: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  timeframe: Extract<Timeframe, '1m' | '5m' | '15m' | '1h' | '1d'>;
  feed?: AlpacaFeed; // defaults to 'sip' for backtests
  adjustment?: AlpacaAdjustment; // defaults to 'raw' stored alongside corporate actions
  session?: SessionType; // 'RTH' (09:30-16:00 ET) or 'ETH' (04:00-20:00 ET)
  forceRefresh?: boolean;
}

export interface AlpacaDownloadProgressEvent {
  phase:
    | 'cache_check'
    | 'bars_page'
    | 'rate_limit_wait'
    | 'corporate_actions'
    | 'asset_flags'
    | 'calendar'
    | 'validating'
    | 'done';
  message: string;
  page?: number;
  barsFetched?: number;
  waitMs?: number;
  rateLimit?: AlpacaRateLimitInfo;
}

export interface AlpacaDownloadResponse {
  symbol: string;
  timeframe: Extract<Timeframe, '1m' | '5m' | '15m' | '1h' | '1d'>;
  startDate: string;
  endDate: string;
  feed: AlpacaFeed;
  adjustment: AlpacaAdjustment;
  session: SessionType;
  fromCache: boolean;
  cacheKey: string;
  fileHash: string;
  downloadedAtUtc: string;
  bars: Bar[];
  corporateActions: CorporateActionEvent[];
  assetFlags: EquityAssetFlags | null;
  calendarDays: number;
  rateLimit: AlpacaRateLimitInfo | null;
  checks: HealthCheckItem[];
  warnings: string[];
  errors: string[];
}

export const ALPACA_SUPPORTED_TIMEFRAMES = ['1m', '5m', '15m', '1h', '1d'] as const;
export const ALPACA_SUPPORTED_FEEDS: readonly AlpacaFeed[] = ['sip', 'delayed_sip', 'iex'];
export const ALPACA_SUPPORTED_ADJUSTMENTS: readonly AlpacaAdjustment[] = [
  'raw',
  'split',
  'dividend',
  'spin-off',
  'all',
];

export const ALPACA_TF_TO_API: Record<
  Extract<Timeframe, '1m' | '5m' | '15m' | '1h' | '1d'>,
  string
> = {
  '1m': '1Min',
  '5m': '5Min',
  '15m': '15Min',
  '1h': '1Hour',
  '1d': '1Day',
};

export function normalizeAlpacaTimeframe(
  tf: string
): Extract<Timeframe, '1m' | '5m' | '15m' | '1h' | '1d'> | null {
  if (tf === '1m' || tf === '5m' || tf === '15m' || tf === '1h' || tf === '1d') {
    return tf;
  }
  return null;
}

/**
 * Deterministic cache key explicitly separating feed and adjustment so
 * SIP never collides with IEX and raw never collides with adjusted bars.
 */
export function buildAlpacaCacheKey(params: {
  symbol: string;
  timeframe: string;
  startDate: string;
  endDate: string;
  feed: AlpacaFeed;
  adjustment: AlpacaAdjustment;
}): string {
  const cleanSym = params.symbol.trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
  return `${cleanSym}__${params.timeframe}__${params.startDate}__${params.endDate}__${params.feed}__${params.adjustment}`;
}

/**
 * Converts raw Alpaca Stock Bars API objects into IRIDIUM663 Bar records.
 * Applies explicit RTH (09:30–16:00 ET) or ETH (04:00–20:00 ET) filtering for intraday timeframes.
 * Never mutates prices, fills missing bars, or repairs bad OHLC silently.
 */
export function parseAlpacaBars(
  rawBars: AlpacaRawBar[],
  timeframe: Timeframe,
  sessionFilter: SessionType = 'RTH'
): Bar[] {
  const out: Bar[] = [];
  const isDaily = timeframe === '1d';

  for (const r of rawBars) {
    if (!r || typeof r.t !== 'string') continue;
    const ms = Date.parse(r.t);
    if (!Number.isFinite(ms)) continue;

    if (!isDaily && !isWithinUsEquityWindow(ms, sessionFilter)) {
      continue;
    }

    const sessionId: SessionType = isDaily ? 'RTH' : getUsEquitySession(ms);
    const bar: Bar = {
      timestampUtc: new Date(ms).toISOString(),
      timeSec: Math.floor(ms / 1000),
      open: Number(r.o),
      high: Number(r.h),
      low: Number(r.l),
      close: Number(r.c),
      volume: Number(r.v ?? 0),
      sessionId,
      ...(typeof r.vw === 'number' && Number.isFinite(r.vw) ? { vwap: r.vw } : {}),
      ...(typeof r.n === 'number' && Number.isFinite(r.n) ? { tradeCount: r.n } : {}),
    };
    out.push(bar);
  }
  return out;
}

const CA_BUCKET_TO_TYPE: Record<string, CorporateActionType> = {
  forward_splits: 'forward_split',
  reverse_splits: 'reverse_split',
  unit_splits: 'unit_split',
  cash_dividends: 'cash_dividend',
  stock_dividends: 'stock_dividend',
  capital_gains_distributions: 'capital_gains_distribution',
  spin_offs: 'spin_off',
};

/**
 * Parses Alpaca GET /v1/corporate-actions response payload into sorted CorporateActionEvent[].
 */
export function parseAlpacaCorporateActions(
  payload: Record<string, unknown> | null | undefined,
  symbolFilter?: string
): CorporateActionEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const caRoot =
    payload.corporate_actions && typeof payload.corporate_actions === 'object'
      ? (payload.corporate_actions as Record<string, unknown>)
      : payload;

  const targetSym = symbolFilter?.trim().toUpperCase();
  const events: CorporateActionEvent[] = [];

  for (const [bucket, type] of Object.entries(CA_BUCKET_TO_TYPE)) {
    const arr = caRoot[bucket];
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const sym = String(rec.symbol ?? rec.initiating_symbol ?? '').trim().toUpperCase();
      if (targetSym && sym && sym !== targetSym) continue;
      const exDate = String(rec.ex_date ?? rec.effective_date ?? rec.process_date ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(exDate)) continue;
      const oldRate = typeof rec.old_rate === 'number' ? rec.old_rate : Number.isFinite(Number(rec.old_rate)) && rec.old_rate !== undefined ? Number(rec.old_rate) : undefined;
      const newRate = typeof rec.new_rate === 'number' ? rec.new_rate : Number.isFinite(Number(rec.new_rate)) && rec.new_rate !== undefined ? Number(rec.new_rate) : undefined;
      const rawRate = typeof rec.rate === 'number' ? rec.rate : Number.isFinite(Number(rec.rate)) && rec.rate !== undefined ? Number(rec.rate) : undefined;
      const splitRatio =
        oldRate && newRate && oldRate > 0 && (type === 'forward_split' || type === 'reverse_split' || type === 'unit_split')
          ? newRate / oldRate
          : rawRate;

      events.push({
        id: String(rec.id ?? `${sym}-${type}-${exDate}`),
        symbol: sym || targetSym || '',
        type,
        exDate,
        payableDate: typeof rec.payable_date === 'string' ? rec.payable_date.slice(0, 10) : undefined,
        recordDate: typeof rec.record_date === 'string' ? rec.record_date.slice(0, 10) : undefined,
        processDate: typeof rec.process_date === 'string' ? rec.process_date.slice(0, 10) : undefined,
        oldRate: Number.isFinite(oldRate) ? oldRate : undefined,
        newRate: Number.isFinite(newRate) ? newRate : undefined,
        rate: Number.isFinite(splitRatio) ? splitRatio : undefined,
        currency: typeof rec.currency === 'string' ? rec.currency : 'USD',
        special: Boolean(rec.special),
        source: 'alpaca',
      });
    }
  }

  events.sort((a, b) => a.exDate.localeCompare(b.exDate) || a.type.localeCompare(b.type));
  return events;
}

/**
 * Computes backward adjustment price multipliers per bar for look-back indicators ONLY.
 * Sizing, price filters, stops, targets, and fills MUST continue to use raw traded prices.
 *
 * - Split ratio (newRate / oldRate, e.g. 4 for 4:1 forward split):
 *   pre-split prices are multiplied by (1 / ratio) so they align continuously with post-split prices.
 * - Cash dividend ($d per share on ex-date, with prior close P):
 *   pre-ex-date prices are multiplied by ((P - d) / P) (standard total-return proportional adjustment).
 */
export function computeCorporateActionAdjustmentFactors(
  bars: Bar[],
  actions: CorporateActionEvent[],
  mode: 'none' | 'split' | 'all' = 'all'
): number[] {
  const n = bars.length;
  const factors = new Array<number>(n).fill(1);
  if (n === 0 || mode === 'none' || actions.length === 0) return factors;

  const sortedActions = [...actions].sort((a, b) => b.exDate.localeCompare(a.exDate)); // newest first
  const barDates = bars.map((b) => getEtParts(b.timestampUtc).dateStr);

  for (const act of sortedActions) {
    const firstOnOrAfter = barDates.findIndex((d) => d >= act.exDate);
    if (firstOnOrAfter <= 0) continue; // before dataset start or no prior bar to adjust

    if (
      act.type === 'forward_split' ||
      act.type === 'reverse_split' ||
      act.type === 'unit_split'
    ) {
      const ratio =
        act.oldRate && act.newRate && act.oldRate > 0
          ? act.newRate / act.oldRate
          : act.rate && act.rate > 0
          ? act.rate
          : null;
      if (!ratio || ratio <= 0 || Math.abs(ratio - 1) < 1e-9) continue;
      const mult = 1 / ratio;
      for (let i = 0; i < firstOnOrAfter; i++) {
        factors[i] *= mult;
      }
    } else if (mode === 'all' && act.type === 'cash_dividend' && act.rate && act.rate > 0) {
      const priorClose = bars[firstOnOrAfter - 1].close;
      if (priorClose > act.rate) {
        const divFactor = (priorClose - act.rate) / priorClose;
        for (let i = 0; i < firstOnOrAfter; i++) {
          factors[i] *= divFactor;
        }
      }
    }
  }

  return factors;
}

/**
 * Equity-specific data quality gate. Flags issues without modifying or repairing bars.
 * Reconciles price jumps on corporate action ex-dates so splits are not misreported as crashes.
 */
export function runEquityDataChecks(
  bars: Bar[],
  timeframe: Timeframe,
  session: SessionType,
  actions: CorporateActionEvent[]
): { checks: HealthCheckItem[]; warnings: string[]; errors: string[] } {
  const warnings: string[] = [];
  const errors: string[] = [];
  const checks: HealthCheckItem[] = [];

  if (bars.length === 0) {
    errors.push('No equity bars returned for the selected symbol, date range, and session.');
    checks.push({
      id: 'eq_non_empty',
      category: 'data_gate',
      label: 'Non-empty equity dataset',
      status: 'failed',
      summary: '0 bars returned',
      detail: '0 bars returned.',
    });
    return { checks, warnings, errors };
  }

  let dupes = 0;
  let nonMono = 0;
  let badOhlc = 0;
  let nonPos = 0;
  let quietOrHaltGaps = 0;
  let earlyCloseDays = 0;
  let splitExplainedJumps = 0;
  let unexplainedJumps = 0;

  const seenEarly = new Set<string>();
  const splitDates = new Set(
    actions
      .filter((a) => a.type === 'forward_split' || a.type === 'reverse_split' || a.type === 'unit_split')
      .map((a) => a.exDate)
  );

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close) ||
      b.open <= 0 ||
      b.high <= 0 ||
      b.low <= 0 ||
      b.close <= 0
    ) {
      nonPos++;
    } else if (
      b.high < Math.max(b.open, b.close) - 1e-9 ||
      b.low > Math.min(b.open, b.close) + 1e-9 ||
      b.high < b.low - 1e-9
    ) {
      badOhlc++;
    }

    const et = getEtParts(b.timestampUtc);
    const dayInfo = getUsEquityDayInfo(et.dateStr);
    if (dayInfo.isEarlyClose) seenEarly.add(et.dateStr);

    if (i > 0) {
      const prev = bars[i - 1];
      if (b.timeSec === prev.timeSec) dupes++;
      else if (b.timeSec < prev.timeSec) nonMono++;

      if (timeframe !== '1d') {
        const gap = classifyUsEquityGap(prev.timestampUtc, b.timestampUtc, timeframe, session);
        if (gap === 'quiet_or_halt') quietOrHaltGaps++;
      }

      if (prev.close > 0 && b.open > 0) {
        const pctJump = Math.abs(b.open - prev.close) / prev.close;
        if (pctJump >= 0.2) {
          if (splitDates.has(et.dateStr)) {
            splitExplainedJumps++;
          } else {
            unexplainedJumps++;
          }
        }
      }
    }
  }
  earlyCloseDays = seenEarly.size;

  if (nonPos > 0) errors.push(`${nonPos} bar(s) have non-positive or NaN prices.`);
  if (badOhlc > 0) errors.push(`${badOhlc} bar(s) violate OHLC bounds (high < open/close/low or low > open/close).`);
  if (dupes > 0) errors.push(`${dupes} duplicate bar timestamp(s) detected.`);
  if (nonMono > 0) errors.push(`${nonMono} out-of-order timestamp(s) detected.`);

  if (quietOrHaltGaps > 0) {
    warnings.push(
      `${quietOrHaltGaps} intraday gap(s) inside active ${session} hours (illiquid minute, missing bar, or possible LULD/regulatory halt — historical OHLCV cannot distinguish exact halt reason).`
    );
  }
  if (unexplainedJumps > 0) {
    warnings.push(
      `${unexplainedJumps} price jump(s) >= 20% without a matching split event in corporate actions (could be earnings gap, news halt, or missing corporate action record).`
    );
  }

  checks.push(
    {
      id: 'eq_order_dupes',
      category: 'data_gate',
      label: 'Timestamp ordering & uniqueness',
      status: dupes === 0 && nonMono === 0 ? 'passed' : 'failed',
      summary: `${dupes} dupes, ${nonMono} out-of-order`,
      detail: `${dupes} duplicates, ${nonMono} out-of-order across ${bars.length.toLocaleString()} bars.`,
    },
    {
      id: 'eq_ohlc',
      category: 'data_gate',
      label: 'OHLC bounds & positive prices',
      status: badOhlc === 0 && nonPos === 0 ? 'passed' : 'failed',
      summary: `${badOhlc} bad OHLC, ${nonPos} non-positive`,
      detail: `${badOhlc} invalid OHLC, ${nonPos} non-positive/NaN.`,
    },
    {
      id: 'eq_gaps_halts',
      category: 'data_gate',
      label: `Session gaps / possible halts (${session})`,
      status: quietOrHaltGaps === 0 ? 'passed' : 'warn',
      summary: quietOrHaltGaps === 0 ? 'Clean session continuity' : `${quietOrHaltGaps} intraday gap(s)`,
      detail:
        quietOrHaltGaps === 0
          ? `Clean continuity across ${earlyCloseDays} NYSE/Nasdaq early-close day(s).`
          : `${quietOrHaltGaps} intraday gap(s); ${earlyCloseDays} early-close day(s) recognized.`,
    },
    {
      id: 'eq_corp_actions',
      category: 'data_gate',
      label: 'Corporate actions & >=20% jumps',
      status: unexplainedJumps === 0 ? 'passed' : 'warn',
      summary: `${actions.length} action(s), ${unexplainedJumps} unexplained jump(s)`,
      detail: `${actions.length} corporate action(s); ${splitExplainedJumps} split-explained jump(s), ${unexplainedJumps} unexplained jump(s).`,
    }
  );

  return { checks, warnings, errors };
}

export function buildAlpacaDatasetManifestNote(manifest: Pick<DatasetManifest, 'alpacaFeed' | 'alpacaAdjustment' | 'equitySession'>): string {
  const parts: string[] = [];
  if (manifest.alpacaFeed) parts.push(`feed=${manifest.alpacaFeed.toUpperCase()}`);
  if (manifest.alpacaAdjustment) parts.push(`adj=${manifest.alpacaAdjustment}`);
  if (manifest.equitySession) parts.push(`session=${manifest.equitySession}`);
  return parts.join(' · ');
}
