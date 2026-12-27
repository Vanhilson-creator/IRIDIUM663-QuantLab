import { Bar, RollEvent, SessionType, Timeframe } from '../types/quant';

export const DATABENTO_DATASET = 'GLBX.MDP3';
export const DATABENTO_SCHEMA = 'ohlcv-1m';
export const DATABENTO_MAX_DEFAULT_USD = 5.0;

export type DatabentoRollRule = 'v' | 'c' | 'n';
export type DatabentoStypeIn = 'continuous' | 'raw_symbol';
export type DatabentoDerivedTimeframe = '1m' | '5m' | '15m' | '1h';

export interface DatabentoFuturesSpec {
  root: 'MES' | 'ES' | 'NQ' | 'MNQ' | 'GC' | 'CL';
  name: string;
  exchange: string;
  tickSize: number;
  multiplier: number;
  rthStartEt: string;
  rthEndEt: string;
  stage1Primary: boolean;
  defaultCommissionPerSide: number;
  defaultExchangeFeePerSide: number;
}

export const DATABENTO_FUTURES_REGISTRY: Record<DatabentoFuturesSpec['root'], DatabentoFuturesSpec> = {
  MES: {
    root: 'MES',
    name: 'Micro E-mini S&P 500 Futures',
    exchange: 'CME',
    tickSize: 0.25,
    multiplier: 5,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    stage1Primary: true,
    defaultCommissionPerSide: 0.62,
    defaultExchangeFeePerSide: 0.35,
  },
  ES: {
    root: 'ES',
    name: 'E-mini S&P 500 Futures',
    exchange: 'CME',
    tickSize: 0.25,
    multiplier: 50,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    stage1Primary: true,
    defaultCommissionPerSide: 0.85,
    defaultExchangeFeePerSide: 1.38,
  },
  NQ: {
    root: 'NQ',
    name: 'E-mini Nasdaq-100 Futures',
    exchange: 'CME',
    tickSize: 0.25,
    multiplier: 20,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    stage1Primary: false,
    defaultCommissionPerSide: 0.85,
    defaultExchangeFeePerSide: 1.38,
  },
  MNQ: {
    root: 'MNQ',
    name: 'Micro E-mini Nasdaq-100 Futures',
    exchange: 'CME',
    tickSize: 0.25,
    multiplier: 2,
    rthStartEt: '09:30',
    rthEndEt: '16:00',
    stage1Primary: false,
    defaultCommissionPerSide: 0.62,
    defaultExchangeFeePerSide: 0.35,
  },
  GC: {
    root: 'GC',
    name: 'Gold Futures (COMEX)',
    exchange: 'COMEX',
    tickSize: 0.1,
    multiplier: 100,
    rthStartEt: '08:20',
    rthEndEt: '13:30',
    stage1Primary: false,
    defaultCommissionPerSide: 0.85,
    defaultExchangeFeePerSide: 1.6,
  },
  CL: {
    root: 'CL',
    name: 'WTI Crude Oil Futures (NYMEX)',
    exchange: 'NYMEX',
    tickSize: 0.01,
    multiplier: 1000,
    rthStartEt: '09:00',
    rthEndEt: '14:30',
    stage1Primary: false,
    defaultCommissionPerSide: 0.85,
    defaultExchangeFeePerSide: 1.6,
  },
};

export const ROLL_RULE_LABELS: Record<DatabentoRollRule, string> = {
  v: 'Unadjusted Continuous · Volume Roll (.v.0)',
  c: 'Unadjusted Continuous · Calendar Roll (.c.0)',
  n: 'Unadjusted Continuous · Open Interest Roll (.n.0)',
};

export const DATABENTO_ALLOWED_ROOTS = Object.keys(DATABENTO_FUTURES_REGISTRY) as Array<DatabentoFuturesSpec['root']>;

export interface DatabentoRequestInput {
  root: DatabentoFuturesSpec['root'];
  mode: 'continuous' | 'individual';
  contractSymbol?: string;
  rollRule?: DatabentoRollRule;
  rank?: number;
  startDateUtc: string; // YYYY-MM-DD
  endDateUtc: string; // YYYY-MM-DD (inclusive calendar day in UI, exclusive next midnight in API)
}

export interface DatabentoMonthlyChunk {
  monthKey: string; // YYYY-MM
  startIso: string; // inclusive YYYY-MM-DDT00:00:00Z
  endIso: string; // exclusive YYYY-MM-DDT00:00:00Z
}

export interface DatabentoQuarantinedRow {
  lineNumber: number;
  reason: string;
  rawTimestamp?: string;
}

export interface DatabentoParseResult {
  bars: Bar[];
  quarantined: DatabentoQuarantinedRow[];
  rollEvents: RollEvent[];
  duplicateTimestamps: number;
}

export interface SpendingGuardResult {
  allowed: boolean;
  reason?: string;
}

export interface DatabentoStatusResponse {
  configured: boolean;
  dataset: string;
  schema: string;
  spendingLimitUsd: number;
  cumulativeSpendUsd: number;
  cachedChunks: number;
  cachedBytes: number;
  supportedRoots: DatabentoFuturesSpec['root'][];
}

export interface DatabentoEstimateResponse {
  symbol: string;
  stypeIn: DatabentoStypeIn;
  dataset: string;
  schema: string;
  rollRuleLabel: string;
  startIso: string;
  endIso: string;
  totalChunks: number;
  cachedChunks: string[];
  uncachedChunks: string[];
  estimatedCostUsd: number;
  billableSizeBytes: number;
  spendingLimitUsd: number;
  withinLimit: boolean;
  limitReason?: string;
  rollEvents: RollEvent[];
  chunkBreakdown: Array<{
    monthKey: string;
    cached: boolean;
    estimatedCostUsd: number;
    billableSizeBytes: number;
  }>;
}

export interface DatabentoDownloadResponse {
  symbol: string;
  stypeIn: DatabentoStypeIn;
  dataset: string;
  schema: string;
  rollRuleLabel: string;
  startIso: string;
  endIso: string;
  downloadedAtUtc: string;
  fileHash: string;
  chargedCostUsd: number;
  billableSizeBytes: number;
  chunksDownloaded: string[];
  chunksReusedFromCache: string[];
  quarantinedCount: number;
  duplicateTimestamps: number;
  rollEvents: RollEvent[];
  bars: Bar[];
}

export interface DatabentoCacheSummary {
  cacheDirConfigured: boolean;
  cumulativeSpendUsd: number;
  spendingLimitUsd: number;
  totalBytes: number;
  chunks: Array<{
    key: string;
    monthKey: string;
    symbol: string;
    stypeIn: DatabentoStypeIn;
    schema: string;
    rowCount: number;
    sizeBytes: number;
    fileHash: string;
    downloadedAtUtc: string;
    costUsd: number;
  }>;
}

const RAW_CONTRACT_RE = /^[A-Z0-9]{3,12}$/;
const SAFE_KEY_RE = /[^a-zA-Z0-9._-]/g;

export function buildDatabentoSymbol(req: Pick<DatabentoRequestInput, 'root' | 'mode' | 'contractSymbol' | 'rollRule' | 'rank'>): {
  symbol: string;
  stypeIn: DatabentoStypeIn;
  rollRuleLabel: string;
} {
  if (req.mode === 'individual') {
    const clean = (req.contractSymbol || '').trim().toUpperCase();
    if (!RAW_CONTRACT_RE.test(clean)) {
      throw new Error(`Invalid individual contract symbol "${req.contractSymbol || ''}". Use raw CME symbol e.g. MESZ26 or ESH26.`);
    }
    if (!clean.startsWith(req.root)) {
      throw new Error(`Contract symbol "${clean}" does not match selected root "${req.root}".`);
    }
    return {
      symbol: clean,
      stypeIn: 'raw_symbol',
      rollRuleLabel: `Single Contract (${clean}, no roll)`,
    };
  }

  const rule: DatabentoRollRule = req.rollRule || 'v';
  const rank = Number.isInteger(req.rank) && (req.rank as number) >= 0 && (req.rank as number) <= 3 ? (req.rank as number) : 0;
  return {
    symbol: `${req.root}.${rule}.${rank}`,
    stypeIn: 'continuous',
    rollRuleLabel: `${ROLL_RULE_LABELS[rule].replace('.0)', `.${rank})`)}`,
  };
}

export function buildDatabentoCacheKey(params: {
  dataset: string;
  schema: string;
  stypeIn: DatabentoStypeIn;
  symbol: string;
  monthKey: string;
}): string {
  const raw = `${params.dataset}_${params.schema}_${params.stypeIn}_${params.symbol}_${params.monthKey}`;
  return raw.replace(SAFE_KEY_RE, '_');
}

export function planMonthlyChunks(startDateUtc: string, endDateUtc: string): DatabentoMonthlyChunk[] {
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDateUtc.trim());
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endDateUtc.trim());
  if (!startMatch || !endMatch) {
    throw new Error('Dates must use YYYY-MM-DD format (UTC).');
  }

  const startMs = Date.UTC(Number(startMatch[1]), Number(startMatch[2]) - 1, Number(startMatch[3]));
  // End date is inclusive calendar day -> exclusive next UTC midnight
  const endExclusiveMs = Date.UTC(Number(endMatch[1]), Number(endMatch[2]) - 1, Number(endMatch[3]) + 1);
  if (!Number.isFinite(startMs) || !Number.isFinite(endExclusiveMs) || endExclusiveMs <= startMs) {
    throw new Error('End date must be on or after start date (UTC).');
  }

  const chunks: DatabentoMonthlyChunk[] = [];
  let cursorMs = startMs;

  while (cursorMs < endExclusiveMs) {
    const d = new Date(cursorMs);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const nextMonthStartMs = Date.UTC(y, m + 1, 1);
    const chunkEndMs = Math.min(nextMonthStartMs, endExclusiveMs);
    const monthKey = `${y}-${String(m + 1).padStart(2, '0')}`;
    chunks.push({
      monthKey,
      startIso: new Date(cursorMs).toISOString().replace('.000Z', 'Z'),
      endIso: new Date(chunkEndMs).toISOString().replace('.000Z', 'Z'),
    });
    cursorMs = chunkEndMs;
  }

  return chunks;
}

export function evaluateSpendingGuard(params: {
  estimatedCostUsd: number;
  spendingLimitUsd: number;
  confirmed: boolean;
}): SpendingGuardResult {
  const { estimatedCostUsd, spendingLimitUsd, confirmed } = params;
  if (!Number.isFinite(estimatedCostUsd) || estimatedCostUsd < 0) {
    return { allowed: false, reason: 'Estimated cost is invalid or unavailable.' };
  }
  if (!Number.isFinite(spendingLimitUsd) || spendingLimitUsd <= 0) {
    return { allowed: false, reason: 'Server spending limit must be a positive USD amount.' };
  }
  if (estimatedCostUsd > spendingLimitUsd) {
    return {
      allowed: false,
      reason: `Estimated cost $${estimatedCostUsd.toFixed(4)} exceeds spending limit $${spendingLimitUsd.toFixed(2)}. Narrow the date range or raise DATABENTO_MAX_COST_USD in server .env.`,
    };
  }
  if (!confirmed) {
    return {
      allowed: false,
      reason: 'Explicit cost confirmation is required before downloading paid Databento data.',
    };
  }
  return { allowed: true };
}

function classifyUsEasternSession(isoUtc: string, rthStartEt: string, rthEndEt: string): SessionType {
  try {
    const dt = new Date(isoUtc);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour12: false,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(dt);
    const wd = parts.find((p) => p.type === 'weekday')?.value || '';
    const hr = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    const mn = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
    if (wd === 'Sat' || wd === 'Sun') return 'ETH';
    const [sh, sm] = rthStartEt.split(':').map(Number);
    const [eh, em] = rthEndEt.split(':').map(Number);
    const curMin = (hr === 24 ? 0 : hr) * 60 + mn;
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    return curMin >= startMin && curMin < endMin ? 'RTH' : 'ETH';
  } catch {
    return 'ETH';
  }
}

function parseDatabentoTimestampMs(rawTs: unknown): { ms: number; isoUtc: string } | null {
  if (typeof rawTs === 'string') {
    const trimmed = rawTs.trim();
    if (/^\d{15,20}$/.test(trimmed)) {
      // Nanosecond epoch string
      const ns = BigInt(trimmed);
      const ms = Number(ns / 1_000_000n);
      if (!Number.isFinite(ms)) return null;
      return { ms, isoUtc: new Date(ms).toISOString() };
    }
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) {
      return { ms, isoUtc: new Date(ms).toISOString() };
    }
    return null;
  }
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    // Handle ns epochs (>1e15) or ms epochs (>1e12) or s epochs
    const ms = rawTs > 1e15 ? Math.floor(rawTs / 1e6) : rawTs > 1e12 ? Math.floor(rawTs) : Math.floor(rawTs * 1000);
    return { ms, isoUtc: new Date(ms).toISOString() };
  }
  return null;
}

function parseDatabentoPrice(rawPrice: unknown, forceFixedPoint = false): number | null {
  if (rawPrice === null || rawPrice === undefined) return null;
  const num = typeof rawPrice === 'string' ? Number(rawPrice.trim()) : typeof rawPrice === 'number' ? rawPrice : NaN;
  if (!Number.isFinite(num)) return null;
  // Databento OHLCV raw fixed-point prices are scaled by 1e-9 (e.g. 5825250000000 = 5825.25).
  // When pretty_px=true, prices are decimal strings like "5825.250000000".
  if (forceFixedPoint) {
    return num / 1e9;
  }
  if (typeof rawPrice === 'number' && Number.isInteger(num) && Math.abs(num) >= 1e7) {
    return num / 1e9;
  }
  if (typeof rawPrice === 'string' && /^-?\d+$/.test(rawPrice.trim()) && Math.abs(num) >= 1e7) {
    return num / 1e9;
  }
  return num;
}

export function extractRollEventsFromSymbology(
  symbologyJson: unknown,
  rollRuleLabel: string
): RollEvent[] {
  const resultObj = (symbologyJson as { result?: Record<string, Array<{ d0?: string; d1?: string; s?: string }>> } | null)?.result;
  if (!resultObj || typeof resultObj !== 'object') return [];

  const events: RollEvent[] = [];
  for (const intervals of Object.values(resultObj)) {
    if (!Array.isArray(intervals) || intervals.length < 2) continue;
    const sorted = [...intervals]
      .filter((it) => it && typeof it.d0 === 'string' && typeof it.s === 'string' && it.s.trim().length > 0)
      .sort((a, b) => String(a.d0).localeCompare(String(b.d0)));

    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (prev.s && cur.s && prev.s !== cur.s) {
        events.push({
          dateUtc: String(cur.d0),
          fromContract: String(prev.s),
          toContract: String(cur.s),
          rule: rollRuleLabel,
        });
      }
    }
  }

  return events.sort((a, b) => a.dateUtc.localeCompare(b.dateUtc));
}

export function annotateContractRolls(
  bars: Bar[],
  rollRuleLabel: string,
  pairedBarsByContract?: Record<string, Bar[]>
): { bars: Bar[]; rollEvents: RollEvent[] } {
  const rollEvents: RollEvent[] = [];
  const annotated: Bar[] = bars.map((b) => ({ ...b }));
  const pairedIndex = new Map<string, Map<string, Bar>>();
  if (pairedBarsByContract) {
    for (const [code, series] of Object.entries(pairedBarsByContract)) {
      const m = new Map<string, Bar>();
      for (const sb of series) m.set(sb.timestampUtc, sb);
      pairedIndex.set(code, m);
    }
  }

  for (let i = 1; i < annotated.length; i++) {
    const prev = annotated[i - 1];
    const cur = annotated[i];
    if (prev.contractCode && cur.contractCode && prev.contractCode !== cur.contractCode) {
      cur.isRollBoundary = true;
      cur.rollFromContract = prev.contractCode;

      if (pairedBarsByContract) {
        const oldBarAtTs = pairedIndex.get(prev.contractCode)?.get(cur.timestampUtc);
        const newBarAtTs = pairedIndex.get(cur.contractCode)?.get(cur.timestampUtc) ?? cur;
        const oldPriceAtRoll = oldBarAtTs?.open ?? oldBarAtTs?.close;
        const newPriceAtRoll = newBarAtTs?.open ?? newBarAtTs?.close;
        const bothValid =
          typeof oldPriceAtRoll === 'number' &&
          Number.isFinite(oldPriceAtRoll) &&
          oldPriceAtRoll > 0 &&
          typeof newPriceAtRoll === 'number' &&
          Number.isFinite(newPriceAtRoll) &&
          newPriceAtRoll > 0;
        const rollGap = bothValid ? Number((newPriceAtRoll - oldPriceAtRoll).toFixed(6)) : undefined;
        rollEvents.push({
          dateUtc: cur.timestampUtc,
          barIndex: i,
          fromContract: prev.contractCode,
          toContract: cur.contractCode,
          oldPriceAtRoll,
          newPriceAtRoll,
          priceBasis: 'same_timestamp',
          previousClose: prev.close,
          newOpen: cur.open,
          rollGap,
          rule: rollRuleLabel,
        });
      } else {
        const rollGap = Number((cur.open - prev.close).toFixed(6));
        rollEvents.push({
          dateUtc: cur.timestampUtc,
          barIndex: i,
          fromContract: prev.contractCode,
          toContract: cur.contractCode,
          previousClose: prev.close,
          newOpen: cur.open,
          rollGap,
          rule: rollRuleLabel,
        });
      }
    }
  }

  return { bars: annotated, rollEvents };
}

export function parseDatabentoOhlcvJsonLines(
  ndjsonText: string,
  opts: {
    rthStartEt: string;
    rthEndEt: string;
    fallbackContractCode?: string;
    rollRuleLabel?: string;
    fixedPointPrices?: boolean;
  }
): DatabentoParseResult {
  const quarantined: DatabentoQuarantinedRow[] = [];
  const parsed: Bar[] = [];
  const lines = ndjsonText.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx].trim();
    if (!line) continue;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(line) as Record<string, unknown>;
    } catch {
      quarantined.push({ lineNumber: idx + 1, reason: 'Invalid JSON line' });
      continue;
    }

    const hd = (rec.hd ?? {}) as Record<string, unknown>;
    const rawTs = hd.ts_event ?? rec.ts_event;
    const ts = parseDatabentoTimestampMs(rawTs);
    if (!ts) {
      quarantined.push({ lineNumber: idx + 1, reason: 'Unparseable ts_event timestamp', rawTimestamp: String(rawTs ?? '') });
      continue;
    }

    const open = parseDatabentoPrice(rec.open, opts.fixedPointPrices);
    const high = parseDatabentoPrice(rec.high, opts.fixedPointPrices);
    const low = parseDatabentoPrice(rec.low, opts.fixedPointPrices);
    const close = parseDatabentoPrice(rec.close, opts.fixedPointPrices);
    const volRaw = Number(rec.volume ?? 0);

    // Strict quarantine: never clamp or silently repair bad OHLC bars.
    if (open === null || high === null || low === null || close === null) {
      quarantined.push({ lineNumber: idx + 1, reason: 'Missing or non-numeric OHLC price', rawTimestamp: ts.isoUtc });
      continue;
    }
    if (open <= 0 || high <= 0 || low <= 0 || close <= 0) {
      quarantined.push({ lineNumber: idx + 1, reason: 'Non-positive OHLC price', rawTimestamp: ts.isoUtc });
      continue;
    }
    if (high < low || high < open || high < close || low > open || low > close) {
      quarantined.push({ lineNumber: idx + 1, reason: 'Inverted OHLC relationship (H/L violation)', rawTimestamp: ts.isoUtc });
      continue;
    }

    const contractCode =
      typeof rec.symbol === 'string' && rec.symbol.trim().length > 0
        ? rec.symbol.trim()
        : opts.fallbackContractCode;

    parsed.push({
      timestampUtc: ts.isoUtc,
      timeSec: Math.floor(ts.ms / 1000),
      open: Number(open.toFixed(6)),
      high: Number(high.toFixed(6)),
      low: Number(low.toFixed(6)),
      close: Number(close.toFixed(6)),
      volume: Number.isFinite(volRaw) && volRaw >= 0 ? Math.round(volRaw) : 0,
      sessionId: classifyUsEasternSession(ts.isoUtc, opts.rthStartEt, opts.rthEndEt),
      contractCode,
    });
  }

  // Chronological sort + dedupe identical timestamps (keep last record for determinism).
  parsed.sort((a, b) => a.timeSec - b.timeSec);
  let duplicateTimestamps = 0;
  const deduped: Bar[] = [];
  for (const bar of parsed) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.timeSec === bar.timeSec) {
      duplicateTimestamps++;
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }

  const { bars, rollEvents } = annotateContractRolls(deduped, opts.rollRuleLabel || 'Databento GLBX.MDP3');
  return { bars, quarantined, rollEvents, duplicateTimestamps };
}

function tfToBucketSeconds(tf: Timeframe): number {
  switch (tf) {
    case '1m': return 60;
    case '5m': return 300;
    case '15m': return 900;
    case '30m': return 1800;
    case '45m': return 2700;
    case '1h': return 3600;
    case '4h': return 14400;
    case '1d': return 86400;
  }
}

/**
 * Deterministic UTC-aligned 1m -> 5m / 15m / 1h resampler.
 * Never merges bars from two different raw contracts into the same bucket,
 * and preserves roll boundary metadata on the first bar of the new contract.
 */
export function resampleFutures1mBars(
  bars1m: Bar[],
  targetTf: DatabentoDerivedTimeframe,
  spec: Pick<DatabentoFuturesSpec, 'rthStartEt' | 'rthEndEt'>
): Bar[] {
  if (bars1m.length === 0) return [];
  if (targetTf === '1m') return bars1m.map((b) => ({ ...b }));

  const bucketSec = tfToBucketSeconds(targetTf);
  const out: Bar[] = [];

  let curBucketStart = -1;
  let curContract = '';
  let agg: Bar | null = null;
  let prevContractForRoll: string | undefined;

  const flush = () => {
    if (agg) {
      out.push(agg);
      prevContractForRoll = agg.contractCode;
      agg = null;
    }
  };

  for (const b of bars1m) {
    const bStart = Math.floor(b.timeSec / bucketSec) * bucketSec;
    const contract = b.contractCode || '';

    const mustSplit =
      agg === null ||
      bStart !== curBucketStart ||
      (contract !== '' && curContract !== '' && contract !== curContract) ||
      Boolean(b.isRollBoundary);

    if (mustSplit || agg === null) {
      flush();
      curBucketStart = bStart;
      curContract = contract;
      const iso = new Date(bStart * 1000).toISOString();
      const isRoll =
        Boolean(b.isRollBoundary) ||
        Boolean(prevContractForRoll && contract && prevContractForRoll !== contract);
      agg = {
        timestampUtc: iso,
        timeSec: bStart,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        sessionId: classifyUsEasternSession(iso, spec.rthStartEt, spec.rthEndEt),
        contractCode: b.contractCode,
        ...(isRoll
          ? {
              isRollBoundary: true,
              rollFromContract: b.rollFromContract || prevContractForRoll,
            }
          : {}),
      };
    } else {
      agg.high = Math.max(agg.high, b.high);
      agg.low = Math.min(agg.low, b.low);
      agg.close = b.close;
      agg.volume += b.volume;
    }
  }
  flush();

  return out;
}

export async function fetchDatabentoStatus(): Promise<DatabentoStatusResponse> {
  const res = await fetch('/api/databento/status');
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error || 'Failed to read Databento status.');
  return body as DatabentoStatusResponse;
}

export async function fetchDatabentoCacheSummary(): Promise<DatabentoCacheSummary> {
  const res = await fetch('/api/databento/cache');
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error || 'Failed to read Databento cache.');
  return body as DatabentoCacheSummary;
}

export async function fetchDatabentoEstimate(req: DatabentoRequestInput): Promise<DatabentoEstimateResponse> {
  const res = await fetch('/api/databento/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error || 'Databento cost estimate failed.');
  return body as DatabentoEstimateResponse;
}

export async function downloadDatabentoBars(
  req: DatabentoRequestInput & { confirmed: boolean }
): Promise<DatabentoDownloadResponse> {
  const res = await fetch('/api/databento/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error || 'Databento download failed.');
  return body as DatabentoDownloadResponse;
}
