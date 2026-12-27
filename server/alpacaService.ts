import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ALPACA_SUPPORTED_ADJUSTMENTS,
  ALPACA_SUPPORTED_FEEDS,
  ALPACA_TF_TO_API,
  AlpacaCacheEntry,
  AlpacaCacheSummary,
  AlpacaDownloadProgressEvent,
  AlpacaDownloadRequest,
  AlpacaDownloadResponse,
  AlpacaRateLimitInfo,
  AlpacaRawBar,
  AlpacaStatusResponse,
  buildAlpacaCacheKey,
  normalizeAlpacaTimeframe,
  parseAlpacaBars,
  parseAlpacaCorporateActions,
  runEquityDataChecks,
} from '../src/core/alpacaEngine';
import type {
  AlpacaAdjustment,
  AlpacaFeed,
  CorporateActionEvent,
  EquityAssetFlags,
  SessionType,
} from '../src/types/quant';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_DATA_BASE = 'https://data.alpaca.markets';
const DEFAULT_TRADING_BASE = 'https://paper-api.alpaca.markets';
const ALLOWED_ALPACA_HOSTS = new Set([
  'data.alpaca.markets',
  'data.sandbox.alpaca.markets',
  'paper-api.alpaca.markets',
  'api.alpaca.markets',
]);

const CACHE_DIR = path.resolve(__dirname, '..', '.alpaca-cache');
const MANIFEST_PATH = path.resolve(CACHE_DIR, 'manifest.json');
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PAGES = 200;
const MAX_RETRIES_429 = 5;
const SYMBOL_RE = /^[A-Z][A-Z0-9.\-]{0,11}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_FILE_RE = /^[A-Za-z0-9._-]+\.json$/;

export class AlpacaServiceError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

interface CacheFilePayload {
  cacheKey: string;
  symbol: string;
  timeframe: string;
  startDate: string;
  endDate: string;
  feed: AlpacaFeed;
  adjustment: AlpacaAdjustment;
  downloadedAtUtc: string;
  rawBars: AlpacaRawBar[];
  corporateActions: CorporateActionEvent[];
  assetFlags: EquityAssetFlags | null;
  calendarDays: number;
}

interface CacheManifest {
  version: 1;
  entries: Record<string, AlpacaCacheEntry>;
}

function getSafeBaseUrl(envVal: string | undefined, fallback: string): string {
  const raw = envVal?.trim() || fallback;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AlpacaServiceError(`Invalid Alpaca base URL configuration: ${raw}`, 500);
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_ALPACA_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new AlpacaServiceError(`Disallowed Alpaca host configured: ${parsed.hostname}`, 500);
  }
  return parsed.origin;
}

function getCredentials(): { keyId: string; secretKey: string; dataBase: string; tradingBase: string } {
  const keyId = process.env.APCA_API_KEY_ID?.trim() || '';
  const secretKey = process.env.APCA_API_SECRET_KEY?.trim() || '';
  const dataBase = getSafeBaseUrl(process.env.APCA_DATA_BASE_URL, DEFAULT_DATA_BASE);
  const tradingBase = getSafeBaseUrl(process.env.APCA_TRADING_BASE_URL, DEFAULT_TRADING_BASE);
  return { keyId, secretKey, dataBase, tradingBase };
}

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function resolveSafeCacheFile(fileName: string): string {
  if (!SAFE_FILE_RE.test(fileName)) {
    throw new AlpacaServiceError('Invalid cache filename.', 400);
  }
  const resolved = path.resolve(CACHE_DIR, fileName);
  if (!resolved.startsWith(CACHE_DIR + path.sep)) {
    throw new AlpacaServiceError('Cache path escapes cache directory.', 400);
  }
  return resolved;
}

function loadManifest(): CacheManifest {
  ensureCacheDir();
  if (!fs.existsSync(MANIFEST_PATH)) {
    return { version: 1, entries: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as CacheManifest;
    if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
      return parsed;
    }
  } catch {
    // treat corrupt manifest as empty
  }
  return { version: 1, entries: {} };
}

function saveManifest(manifest: CacheManifest): void {
  ensureCacheDir();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
}

function parseRateLimitHeaders(headers: Headers): AlpacaRateLimitInfo {
  const limitRaw = headers.get('x-ratelimit-limit');
  const remRaw = headers.get('x-ratelimit-remaining');
  const resetRaw = headers.get('x-ratelimit-reset');
  const limit = limitRaw !== null && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : null;
  const remaining = remRaw !== null && Number.isFinite(Number(remRaw)) ? Number(remRaw) : null;
  const resetEpochSec =
    resetRaw !== null && Number.isFinite(Number(resetRaw)) ? Number(resetRaw) : null;
  return { limit, remaining, resetEpochSec };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchAlpacaJson(
  url: URL,
  keyId: string,
  secretKey: string,
  onProgress?: (ev: AlpacaDownloadProgressEvent) => void
): Promise<{ data: Record<string, unknown>; rateLimit: AlpacaRateLimitInfo }> {
  if (url.protocol !== 'https:' || !ALLOWED_ALPACA_HOSTS.has(url.hostname.toLowerCase())) {
    throw new AlpacaServiceError(`Blocked non-allowlisted upstream host: ${url.hostname}`, 400);
  }

  let attempt = 0;
  while (true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const resp = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          'APCA-API-KEY-ID': keyId,
          'APCA-API-SECRET-KEY': secretKey,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      const rateLimit = parseRateLimitHeaders(resp.headers);

      if (resp.status === 429 && attempt < MAX_RETRIES_429) {
        attempt++;
        const nowSec = Math.floor(Date.now() / 1000);
        const resetWaitMs =
          rateLimit.resetEpochSec && rateLimit.resetEpochSec > nowSec
            ? (rateLimit.resetEpochSec - nowSec) * 1000 + 250
            : Math.pow(2, attempt) * 1000;
        const jitter = Math.floor(Math.random() * 400);
        const waitMs = Math.min(60_000, Math.max(500, resetWaitMs + jitter));
        onProgress?.({
          phase: 'rate_limit_wait',
          message: `Alpaca HTTP 429 rate limit reached — retrying in ${(waitMs / 1000).toFixed(1)}s (attempt ${attempt}/${MAX_RETRIES_429})`,
          waitMs,
          rateLimit,
        });
        await sleep(waitMs);
        continue;
      }

      if (resp.status === 401) {
        throw new AlpacaServiceError(
          'Alpaca authentication failed (HTTP 401). Check APCA_API_KEY_ID and APCA_API_SECRET_KEY in your server .env file.',
          401
        );
      }

      if (resp.status === 403) {
        const body = await resp.text().catch(() => '');
        const sipHint = url.searchParams.get('feed') === 'sip'
          ? ' Your Alpaca plan may not include SIP access for this date range — choose delayed_sip or iex explicitly if desired.'
          : '';
        throw new AlpacaServiceError(
          `Alpaca refused this request (HTTP 403): ${body.slice(0, 200) || 'Forbidden'}.${sipHint}`,
          403
        );
      }

      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new AlpacaServiceError(
          `Alpaca API error (HTTP ${resp.status}): ${body.slice(0, 240) || resp.statusText}`,
          resp.status >= 400 && resp.status < 600 ? resp.status : 502
        );
      }

      const data = (await resp.json()) as Record<string, unknown>;
      return { data, rateLimit };
    } catch (err) {
      if (err instanceof AlpacaServiceError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AlpacaServiceError('Alpaca request timed out after 30s.', 504);
      }
      throw new AlpacaServiceError(
        `Failed to reach Alpaca API: ${err instanceof Error ? err.message : String(err)}`,
        502
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

export function getAlpacaStatus(): AlpacaStatusResponse {
  const { keyId, secretKey, dataBase, tradingBase } = getCredentials();
  const configured = Boolean(keyId && secretKey);
  return {
    configured,
    dataBaseUrl: dataBase,
    tradingBaseUrl: tradingBase,
    isPaperTradingUrl: tradingBase.includes('paper-api'),
    cacheDir: '.alpaca-cache',
    note: configured
      ? 'Server-side Alpaca credentials detected. Keys stay exclusively on the server.'
      : 'Set APCA_API_KEY_ID and APCA_API_SECRET_KEY in .env (server-side only) and restart the server to download bars.',
  };
}

export function getAlpacaCacheSummary(): AlpacaCacheSummary {
  const manifest = loadManifest();
  const entries = Object.values(manifest.entries).sort((a, b) =>
    b.downloadedAtUtc.localeCompare(a.downloadedAtUtc)
  );
  const totalSizeBytes = entries.reduce((sum, e) => sum + (e.sizeBytes || 0), 0);
  return { entryCount: entries.length, totalSizeBytes, entries };
}

function validateRequest(body: unknown): Required<Omit<AlpacaDownloadRequest, 'forceRefresh'>> & {
  forceRefresh: boolean;
} {
  if (!body || typeof body !== 'object') {
    throw new AlpacaServiceError('Invalid request payload.');
  }
  const b = body as Record<string, unknown>;
  const symbol = String(b.symbol ?? '').trim().toUpperCase();
  if (!SYMBOL_RE.test(symbol)) {
    throw new AlpacaServiceError('Symbol must be 1–12 uppercase ticker characters (e.g. AAPL, SPY, BRK.B).');
  }
  const startDate = String(b.startDate ?? '').trim();
  const endDate = String(b.endDate ?? '').trim();
  if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate)) {
    throw new AlpacaServiceError('startDate and endDate must be YYYY-MM-DD.');
  }
  if (endDate < startDate) {
    throw new AlpacaServiceError('endDate must be on or after startDate.');
  }
  const timeframe = normalizeAlpacaTimeframe(String(b.timeframe ?? ''));
  if (!timeframe) {
    throw new AlpacaServiceError('Unsupported timeframe. Choose 1m, 5m, 15m, 1h, or 1d.');
  }
  const feed = (String(b.feed ?? 'sip').trim().toLowerCase() || 'sip') as AlpacaFeed;
  if (!ALPACA_SUPPORTED_FEEDS.includes(feed)) {
    throw new AlpacaServiceError(`Unsupported feed "${feed}". Choose sip, delayed_sip, or iex.`);
  }
  const adjustment = (String(b.adjustment ?? 'raw').trim().toLowerCase() || 'raw') as AlpacaAdjustment;
  if (!ALPACA_SUPPORTED_ADJUSTMENTS.includes(adjustment)) {
    throw new AlpacaServiceError(
      `Unsupported adjustment "${adjustment}". Choose raw, split, dividend, spin-off, or all.`
    );
  }
  const session: SessionType = String(b.session ?? 'RTH').toUpperCase() === 'ETH' ? 'ETH' : 'RTH';
  return {
    symbol,
    startDate,
    endDate,
    timeframe,
    feed,
    adjustment,
    session,
    forceRefresh: Boolean(b.forceRefresh),
  };
}

export async function downloadAlpacaDataset(
  body: unknown,
  onProgress?: (ev: AlpacaDownloadProgressEvent) => void
): Promise<AlpacaDownloadResponse> {
  const req = validateRequest(body);
  const { keyId, secretKey, dataBase, tradingBase } = getCredentials();
  const cacheKey = buildAlpacaCacheKey({
    symbol: req.symbol,
    timeframe: req.timeframe,
    startDate: req.startDate,
    endDate: req.endDate,
    feed: req.feed,
    adjustment: req.adjustment,
  });
  const cacheFileName = `${cacheKey}.json`;
  const cacheFilePath = resolveSafeCacheFile(cacheFileName);

  onProgress?.({ phase: 'cache_check', message: `Checking local cache (${cacheKey})...` });

  let fromCache = false;
  let cached: CacheFilePayload | null = null;
  let fileHash = '';
  let lastRateLimit: AlpacaRateLimitInfo | null = null;

  if (!req.forceRefresh && fs.existsSync(cacheFilePath)) {
    try {
      const rawText = fs.readFileSync(cacheFilePath, 'utf8');
      fileHash = crypto.createHash('sha256').update(rawText).digest('hex');
      cached = JSON.parse(rawText) as CacheFilePayload;
      fromCache = true;
    } catch {
      cached = null;
    }
  }

  let rawBars: AlpacaRawBar[] = [];
  let corporateActions: CorporateActionEvent[] = [];
  let assetFlags: EquityAssetFlags | null = null;
  let calendarDays = 0;
  let downloadedAtUtc = new Date().toISOString();

  if (cached && fromCache) {
    rawBars = cached.rawBars ?? [];
    corporateActions = cached.corporateActions ?? [];
    assetFlags = cached.assetFlags ?? null;
    calendarDays = cached.calendarDays ?? 0;
    downloadedAtUtc = cached.downloadedAtUtc || downloadedAtUtc;
    onProgress?.({
      phase: 'bars_page',
      message: `Loaded ${rawBars.length.toLocaleString()} cached raw bars (${req.feed.toUpperCase()} · adj=${req.adjustment}).`,
      barsFetched: rawBars.length,
    });
  } else {
    if (!keyId || !secretKey) {
      throw new AlpacaServiceError(
        'Alpaca API keys are not configured on the server. Set APCA_API_KEY_ID and APCA_API_SECRET_KEY in .env and restart the server.',
        503
      );
    }

    // 1. Paginated historical bars fetch (GET /v2/stocks/bars)
    const apiTf = ALPACA_TF_TO_API[req.timeframe];
    let pageToken: string | null = null;
    let page = 0;

    do {
      page++;
      if (page > MAX_PAGES) {
        throw new AlpacaServiceError(`Pagination safety cap reached (${MAX_PAGES} pages). Narrow date range.`, 400);
      }
      const url = new URL('/v2/stocks/bars', dataBase);
      url.searchParams.set('symbols', req.symbol);
      url.searchParams.set('timeframe', apiTf);
      url.searchParams.set('start', `${req.startDate}T00:00:00Z`);
      url.searchParams.set('end', `${req.endDate}T23:59:59Z`);
      url.searchParams.set('feed', req.feed);
      url.searchParams.set('adjustment', req.adjustment);
      url.searchParams.set('limit', '10000');
      url.searchParams.set('sort', 'asc');
      if (pageToken) url.searchParams.set('page_token', pageToken);

      const { data, rateLimit } = await fetchAlpacaJson(url, keyId, secretKey, onProgress);
      lastRateLimit = rateLimit;

      const barsObj = (data.bars && typeof data.bars === 'object' ? data.bars : {}) as Record<string, unknown>;
      const symBars = Array.isArray(barsObj[req.symbol]) ? (barsObj[req.symbol] as AlpacaRawBar[]) : [];
      rawBars.push(...symBars);

      pageToken = typeof data.next_page_token === 'string' && data.next_page_token ? data.next_page_token : null;
      onProgress?.({
        phase: 'bars_page',
        message: `Fetched page ${page}: +${symBars.length.toLocaleString()} bars (total ${rawBars.length.toLocaleString()})`,
        page,
        barsFetched: rawBars.length,
        rateLimit,
      });
    } while (pageToken);

    // 2. Corporate actions (GET /v1/corporate-actions)
    onProgress?.({ phase: 'corporate_actions', message: `Fetching corporate actions for ${req.symbol}...` });
    try {
      let caToken: string | null = null;
      let caPages = 0;
      const allCa: CorporateActionEvent[] = [];
      do {
        caPages++;
        const caUrl = new URL('/v1/corporate-actions', dataBase);
        caUrl.searchParams.set('symbols', req.symbol);
        caUrl.searchParams.set(
          'types',
          'forward_split,reverse_split,unit_split,cash_dividend,stock_dividend,capital_gains_distribution,spin_off'
        );
        caUrl.searchParams.set('start', req.startDate);
        caUrl.searchParams.set('end', req.endDate);
        caUrl.searchParams.set('limit', '1000');
        if (caToken) caUrl.searchParams.set('page_token', caToken);
        const { data, rateLimit } = await fetchAlpacaJson(caUrl, keyId, secretKey, onProgress);
        lastRateLimit = rateLimit;
        allCa.push(...parseAlpacaCorporateActions(data, req.symbol));
        caToken = typeof data.next_page_token === 'string' && data.next_page_token ? data.next_page_token : null;
      } while (caToken && caPages < 20);
      corporateActions = allCa;
    } catch {
      // Surface warning later via empty corporateActions without discarding bars if CA endpoint unavailable
      corporateActions = [];
    }

    // 3. Current-day asset flags (GET /v2/assets/{symbol}) — explicitly labeled snapshot, not point-in-time
    onProgress?.({ phase: 'asset_flags', message: `Fetching current-day asset flags for ${req.symbol}...` });
    try {
      const assetUrl = new URL(`/v2/assets/${encodeURIComponent(req.symbol)}`, tradingBase);
      const { data } = await fetchAlpacaJson(assetUrl, keyId, secretKey, onProgress);
      assetFlags = {
        symbol: String(data.symbol ?? req.symbol),
        name: String(data.name ?? req.symbol),
        exchange: String(data.exchange ?? 'US'),
        tradable: Boolean(data.tradable),
        marginable: Boolean(data.marginable),
        shortable: Boolean(data.shortable),
        easyToBorrow: Boolean(data.easy_to_borrow),
        fractionable: Boolean(data.fractionable),
        snapshotAtUtc: new Date().toISOString(),
      };
    } catch {
      assetFlags = null;
    }

    // 4. Market calendar count (GET /v2/calendar)
    onProgress?.({ phase: 'calendar', message: 'Fetching exchange calendar...' });
    try {
      const calUrl = new URL('/v2/calendar', tradingBase);
      calUrl.searchParams.set('start', req.startDate);
      calUrl.searchParams.set('end', req.endDate);
      const { data } = await fetchAlpacaJson(calUrl, keyId, secretKey, onProgress);
      calendarDays = Array.isArray(data) ? data.length : 0;
    } catch {
      calendarDays = 0;
    }

    downloadedAtUtc = new Date().toISOString();
    const payload: CacheFilePayload = {
      cacheKey,
      symbol: req.symbol,
      timeframe: req.timeframe,
      startDate: req.startDate,
      endDate: req.endDate,
      feed: req.feed,
      adjustment: req.adjustment,
      downloadedAtUtc,
      rawBars,
      corporateActions,
      assetFlags,
      calendarDays,
    };
    const serialized = JSON.stringify(payload);
    fileHash = crypto.createHash('sha256').update(serialized).digest('hex');
    ensureCacheDir();
    fs.writeFileSync(cacheFilePath, serialized, 'utf8');

    const manifest = loadManifest();
    manifest.entries[cacheKey] = {
      key: cacheKey,
      symbol: req.symbol,
      timeframe: req.timeframe,
      startDate: req.startDate,
      endDate: req.endDate,
      feed: req.feed,
      adjustment: req.adjustment,
      barCount: rawBars.length,
      actionCount: corporateActions.length,
      sizeBytes: Buffer.byteLength(serialized, 'utf8'),
      fileHash,
      downloadedAtUtc,
    };
    saveManifest(manifest);
  }

  onProgress?.({ phase: 'validating', message: `Filtering ${req.session} session and running equity data checks...` });
  const bars = parseAlpacaBars(rawBars, req.timeframe, req.session);
  const { checks, warnings, errors } = runEquityDataChecks(
    bars,
    req.timeframe,
    req.session,
    corporateActions
  );

  if (req.feed === 'iex') {
    warnings.unshift(
      'IEX feed reflects only IEX exchange volume (~2–3% of US equity tape). Use SIP for historical backtests.'
    );
  } else if (req.feed === 'delayed_sip') {
    warnings.unshift('Delayed SIP feed (15-minute delay). Suitable for research, not real-time execution.');
  }
  if (assetFlags) {
    warnings.push(
      `Asset shortable/ETB flags (${assetFlags.shortable ? 'shortable' : 'not shortable'}, ${assetFlags.easyToBorrow ? 'ETB' : 'HTB'}) are a current-day snapshot (${assetFlags.snapshotAtUtc.slice(0, 10)}), not historical point-in-time borrow availability.`
    );
  }

  onProgress?.({
    phase: 'done',
    message: `Ready: ${bars.length.toLocaleString()} ${req.session} bars, ${corporateActions.length} corporate action(s).`,
    barsFetched: bars.length,
    rateLimit: lastRateLimit ?? undefined,
  });

  return {
    symbol: req.symbol,
    timeframe: req.timeframe,
    startDate: req.startDate,
    endDate: req.endDate,
    feed: req.feed,
    adjustment: req.adjustment,
    session: req.session,
    fromCache,
    cacheKey,
    fileHash,
    downloadedAtUtc,
    bars,
    corporateActions,
    assetFlags,
    calendarDays,
    rateLimit: lastRateLimit,
    checks,
    warnings,
    errors,
  };
}
