import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildDatabentoCacheKey,
  buildDatabentoSymbol,
  DATABENTO_ALLOWED_ROOTS,
  DATABENTO_DATASET,
  DATABENTO_FUTURES_REGISTRY,
  DATABENTO_MAX_DEFAULT_USD,
  DATABENTO_SCHEMA,
  DatabentoCacheSummary,
  DatabentoDownloadResponse,
  DatabentoEstimateResponse,
  DatabentoFuturesSpec,
  DatabentoMonthlyChunk,
  DatabentoRequestInput,
  DatabentoRollRule,
  DatabentoStatusResponse,
  DatabentoStypeIn,
  evaluateSpendingGuard,
  extractRollEventsFromSymbology,
  parseDatabentoOhlcvJsonLines,
  planMonthlyChunks,
} from '../src/core/databentoEngine';
import { RollEvent } from '../src/types/quant';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATABENTO_HIST_BASE = 'https://hist.databento.com/v0';
const CACHE_DIR = path.resolve(__dirname, '..', '.databento-cache');
const MANIFEST_PATH = path.resolve(CACHE_DIR, 'manifest.json');
const REQUEST_TIMEOUT_MS = 45_000;
const MAX_CHUNKS_PER_REQUEST = 36;
const ALLOWED_ROLL_RULES = new Set<DatabentoRollRule>(['v', 'c', 'n']);
const ALLOWED_ROOTS = new Set<DatabentoFuturesSpec['root']>(DATABENTO_ALLOWED_ROOTS);
const SAFE_CACHE_FILE_RE = /^[a-zA-Z0-9._-]+\.ndjson$/;

interface CachedChunkMeta {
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
  startIso: string;
  endIso: string;
}

interface CacheManifest {
  version: 1;
  cumulativeSpendUsd: number;
  chunks: Record<string, CachedChunkMeta>;
}

export class DatabentoServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function getApiKey(): string | null {
  const key = process.env.DATABENTO_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

function getSpendingLimitUsd(): number {
  const raw = Number(process.env.DATABENTO_MAX_COST_USD);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return DATABENTO_MAX_DEFAULT_USD;
}

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function resolveCacheFile(fileName: string): string {
  if (!SAFE_CACHE_FILE_RE.test(fileName)) {
    throw new DatabentoServiceError(400, 'Invalid cache key.');
  }
  const resolved = path.resolve(CACHE_DIR, fileName);
  if (!resolved.startsWith(CACHE_DIR + path.sep)) {
    throw new DatabentoServiceError(400, 'Cache path rejected.');
  }
  return resolved;
}

function loadManifest(): CacheManifest {
  ensureCacheDir();
  if (!fs.existsSync(MANIFEST_PATH)) {
    return { version: 1, cumulativeSpendUsd: 0, chunks: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as Partial<CacheManifest>;
    return {
      version: 1,
      cumulativeSpendUsd: Number.isFinite(parsed.cumulativeSpendUsd) ? Number(parsed.cumulativeSpendUsd) : 0,
      chunks: parsed.chunks && typeof parsed.chunks === 'object' ? parsed.chunks : {},
    };
  } catch {
    return { version: 1, cumulativeSpendUsd: 0, chunks: {} };
  }
}

function saveManifest(manifest: CacheManifest): void {
  ensureCacheDir();
  const tmpPath = `${MANIFEST_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmpPath, MANIFEST_PATH);
}

function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function buildAuthHeader(apiKey: string): string {
  // Databento uses HTTP Basic Auth with API key as username and empty password.
  const encoded = Buffer.from(`${apiKey}:`, 'utf8').toString('base64');
  return `Basic ${encoded}`;
}

function redactErrorText(text: string, apiKey: string): string {
  const safe = apiKey ? text.split(apiKey).join('[REDACTED]') : text;
  return safe.length > 400 ? `${safe.slice(0, 400)}...` : safe;
}

async function databentoFetch(
  endpoint: string,
  params: Record<string, string>,
  apiKey: string,
  method: 'GET' | 'POST' = 'POST'
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const search = new URLSearchParams(params);
    const url = method === 'GET' ? `${DATABENTO_HIST_BASE}${endpoint}?${search.toString()}` : `${DATABENTO_HIST_BASE}${endpoint}`;
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: buildAuthHeader(apiKey),
        ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(method === 'POST' ? { body: search.toString() } : {}),
      signal: controller.signal,
    });
    if (!res.ok) {
      const bodyText = redactErrorText(await res.text().catch(() => ''), apiKey);
      throw new DatabentoServiceError(
        res.status >= 400 && res.status < 600 ? res.status : 502,
        `Databento API ${endpoint} returned HTTP ${res.status}${bodyText ? `: ${bodyText}` : ''}`
      );
    }
    return res;
  } catch (err) {
    if (err instanceof DatabentoServiceError) throw err;
    if ((err as Error)?.name === 'AbortError') {
      throw new DatabentoServiceError(504, `Databento API request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`);
    }
    throw new DatabentoServiceError(502, `Failed to reach Databento API: ${redactErrorText(err instanceof Error ? err.message : String(err), apiKey)}`);
  } finally {
    clearTimeout(timer);
  }
}

export function validateDatabentoRequest(raw: unknown): {
  req: DatabentoRequestInput;
  spec: DatabentoFuturesSpec;
  symbol: string;
  stypeIn: DatabentoStypeIn;
  rollRuleLabel: string;
  chunks: DatabentoMonthlyChunk[];
} {
  if (!raw || typeof raw !== 'object') {
    throw new DatabentoServiceError(400, 'Request body must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const root = String(obj.root || '').trim().toUpperCase() as DatabentoFuturesSpec['root'];
  if (!ALLOWED_ROOTS.has(root)) {
    throw new DatabentoServiceError(400, `Unsupported futures root "${root}". Allowed: ${DATABENTO_ALLOWED_ROOTS.join(', ')}.`);
  }
  const spec = DATABENTO_FUTURES_REGISTRY[root];

  const mode = obj.mode === 'individual' ? 'individual' : obj.mode === 'continuous' ? 'continuous' : null;
  if (!mode) {
    throw new DatabentoServiceError(400, 'Mode must be "continuous" or "individual".');
  }

  let rollRule: DatabentoRollRule = 'v';
  if (mode === 'continuous' && obj.rollRule !== undefined) {
    const rr = String(obj.rollRule).trim() as DatabentoRollRule;
    if (!ALLOWED_ROLL_RULES.has(rr)) {
      throw new DatabentoServiceError(400, 'Roll rule must be "v" (volume), "c" (calendar), or "n" (open interest).');
    }
    rollRule = rr;
  }

  const rank = obj.rank !== undefined ? Number(obj.rank) : 0;
  if (!Number.isInteger(rank) || rank < 0 || rank > 3) {
    throw new DatabentoServiceError(400, 'Continuous rank must be an integer between 0 and 3.');
  }

  const contractSymbol = typeof obj.contractSymbol === 'string' ? obj.contractSymbol.trim().toUpperCase() : undefined;
  const startDateUtc = typeof obj.startDateUtc === 'string' ? obj.startDateUtc.trim() : '';
  const endDateUtc = typeof obj.endDateUtc === 'string' ? obj.endDateUtc.trim() : '';

  let chunks: DatabentoMonthlyChunk[];
  let built: { symbol: string; stypeIn: DatabentoStypeIn; rollRuleLabel: string };
  try {
    built = buildDatabentoSymbol({ root, mode, contractSymbol, rollRule, rank });
    chunks = planMonthlyChunks(startDateUtc, endDateUtc);
  } catch (err) {
    throw new DatabentoServiceError(400, err instanceof Error ? err.message : String(err));
  }

  if (chunks.length > MAX_CHUNKS_PER_REQUEST) {
    throw new DatabentoServiceError(400, `Date range spans ${chunks.length} months (max ${MAX_CHUNKS_PER_REQUEST} per request).`);
  }

  return {
    req: { root, mode, contractSymbol, rollRule, rank, startDateUtc, endDateUtc },
    spec,
    symbol: built.symbol,
    stypeIn: built.stypeIn,
    rollRuleLabel: built.rollRuleLabel,
    chunks,
  };
}

function isChunkCached(manifest: CacheManifest, chunkKey: string, chunk: DatabentoMonthlyChunk): CachedChunkMeta | null {
  const entry = manifest.chunks[chunkKey];
  if (!entry) return null;
  // Require cached chunk to cover the requested sub-range.
  if (entry.startIso > chunk.startIso || entry.endIso < chunk.endIso) return null;
  const filePath = resolveCacheFile(`${chunkKey}.ndjson`);
  if (!fs.existsSync(filePath)) return null;
  return entry;
}

async function fetchChunkCostAndSize(params: {
  symbol: string;
  stypeIn: DatabentoStypeIn;
  startIso: string;
  endIso: string;
  apiKey: string;
}): Promise<{ costUsd: number; sizeBytes: number }> {
  const common = {
    dataset: DATABENTO_DATASET,
    schema: DATABENTO_SCHEMA,
    stype_in: params.stypeIn,
    symbols: params.symbol,
    start: params.startIso,
    end: params.endIso,
  };
  const [costRes, sizeRes] = await Promise.all([
    databentoFetch('/metadata.get_cost', common, params.apiKey, 'POST'),
    databentoFetch('/metadata.get_billable_size', common, params.apiKey, 'POST'),
  ]);
  const costText = (await costRes.text()).trim();
  const sizeText = (await sizeRes.text()).trim();
  const costUsd = Number(costText);
  const sizeBytes = Number(sizeText);
  if (!Number.isFinite(costUsd) || costUsd < 0) {
    throw new DatabentoServiceError(502, `Unexpected cost response from Databento: ${redactErrorText(costText, params.apiKey)}`);
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) {
    throw new DatabentoServiceError(502, `Unexpected billable size response from Databento: ${redactErrorText(sizeText, params.apiKey)}`);
  }
  return { costUsd, sizeBytes: Math.round(sizeBytes) };
}

async function fetchSymbologyRolls(params: {
  symbol: string;
  stypeIn: DatabentoStypeIn;
  startDateUtc: string;
  endDateUtc: string;
  rollRuleLabel: string;
  apiKey: string;
}): Promise<RollEvent[]> {
  if (params.stypeIn !== 'continuous') return [];
  try {
    const endDt = new Date(`${params.endDateUtc}T00:00:00Z`);
    endDt.setUTCDate(endDt.getUTCDate() + 1);
    const res = await databentoFetch(
      '/symbology.resolve',
      {
        dataset: DATABENTO_DATASET,
        stype_in: 'continuous',
        stype_out: 'raw_symbol',
        symbols: params.symbol,
        start_date: params.startDateUtc,
        end_date: endDt.toISOString().slice(0, 10),
      },
      params.apiKey,
      'POST'
    );
    const json = await res.json();
    return extractRollEventsFromSymbology(json, params.rollRuleLabel);
  } catch {
    return [];
  }
}

export function getDatabentoStatus(): DatabentoStatusResponse {
  const manifest = loadManifest();
  const entries = Object.values(manifest.chunks);
  const cachedBytes = entries.reduce((sum, c) => sum + (c.sizeBytes || 0), 0);
  return {
    configured: getApiKey() !== null,
    dataset: DATABENTO_DATASET,
    schema: DATABENTO_SCHEMA,
    spendingLimitUsd: getSpendingLimitUsd(),
    cumulativeSpendUsd: Number(manifest.cumulativeSpendUsd.toFixed(6)),
    cachedChunks: entries.length,
    cachedBytes,
    supportedRoots: DATABENTO_ALLOWED_ROOTS,
  };
}

export function getDatabentoCacheSummary(): DatabentoCacheSummary {
  const manifest = loadManifest();
  const chunks = Object.values(manifest.chunks)
    .sort((a, b) => b.downloadedAtUtc.localeCompare(a.downloadedAtUtc))
    .map((c) => ({
      key: c.key,
      monthKey: c.monthKey,
      symbol: c.symbol,
      stypeIn: c.stypeIn,
      schema: c.schema,
      rowCount: c.rowCount,
      sizeBytes: c.sizeBytes,
      fileHash: c.fileHash,
      downloadedAtUtc: c.downloadedAtUtc,
      costUsd: c.costUsd,
    }));
  const totalBytes = chunks.reduce((sum, c) => sum + (c.sizeBytes || 0), 0);
  return {
    cacheDirConfigured: true,
    cumulativeSpendUsd: Number(manifest.cumulativeSpendUsd.toFixed(6)),
    spendingLimitUsd: getSpendingLimitUsd(),
    totalBytes,
    chunks,
  };
}

export async function estimateDatabentoRequest(rawBody: unknown): Promise<DatabentoEstimateResponse> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new DatabentoServiceError(503, 'DATABENTO_API_KEY is not configured in the server .env file.');
  }

  const { req, symbol, stypeIn, rollRuleLabel, chunks } = validateDatabentoRequest(rawBody);
  const manifest = loadManifest();
  const spendingLimitUsd = getSpendingLimitUsd();

  const cachedChunks: string[] = [];
  const uncachedChunks: string[] = [];
  const chunkBreakdown: DatabentoEstimateResponse['chunkBreakdown'] = [];
  let totalCostUsd = 0;
  let totalSizeBytes = 0;

  for (const chunk of chunks) {
    const key = buildDatabentoCacheKey({
      dataset: DATABENTO_DATASET,
      schema: DATABENTO_SCHEMA,
      stypeIn,
      symbol,
      monthKey: chunk.monthKey,
    });
    const hit = isChunkCached(manifest, key, chunk);
    if (hit) {
      cachedChunks.push(chunk.monthKey);
      chunkBreakdown.push({
        monthKey: chunk.monthKey,
        cached: true,
        estimatedCostUsd: 0,
        billableSizeBytes: 0,
      });
    } else {
      const est = await fetchChunkCostAndSize({
        symbol,
        stypeIn,
        startIso: chunk.startIso,
        endIso: chunk.endIso,
        apiKey,
      });
      uncachedChunks.push(chunk.monthKey);
      totalCostUsd += est.costUsd;
      totalSizeBytes += est.sizeBytes;
      chunkBreakdown.push({
        monthKey: chunk.monthKey,
        cached: false,
        estimatedCostUsd: est.costUsd,
        billableSizeBytes: est.sizeBytes,
      });
    }
  }

  const rollEvents = await fetchSymbologyRolls({
    symbol,
    stypeIn,
    startDateUtc: req.startDateUtc,
    endDateUtc: req.endDateUtc,
    rollRuleLabel,
    apiKey,
  });

  const guard = evaluateSpendingGuard({
    estimatedCostUsd: totalCostUsd,
    spendingLimitUsd,
    confirmed: true,
  });

  return {
    symbol,
    stypeIn,
    dataset: DATABENTO_DATASET,
    schema: DATABENTO_SCHEMA,
    rollRuleLabel,
    startIso: chunks[0].startIso,
    endIso: chunks[chunks.length - 1].endIso,
    totalChunks: chunks.length,
    cachedChunks,
    uncachedChunks,
    estimatedCostUsd: Number(totalCostUsd.toFixed(6)),
    billableSizeBytes: totalSizeBytes,
    spendingLimitUsd,
    withinLimit: guard.allowed,
    limitReason: guard.allowed ? undefined : guard.reason,
    rollEvents,
    chunkBreakdown,
  };
}

export async function downloadDatabentoRequest(rawBody: unknown): Promise<DatabentoDownloadResponse> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new DatabentoServiceError(503, 'DATABENTO_API_KEY is not configured in the server .env file.');
  }

  const confirmed = Boolean((rawBody as { confirmed?: unknown } | null)?.confirmed === true);
  if (!confirmed) {
    throw new DatabentoServiceError(400, 'Explicit cost confirmation is required before downloading paid Databento data.');
  }

  const { spec, symbol, stypeIn, rollRuleLabel, chunks } = validateDatabentoRequest(rawBody);
  const manifest = loadManifest();
  const spendingLimitUsd = getSpendingLimitUsd();

  // Re-verify uncached cost server-side before spending a single cent.
  const plan: Array<{
    chunk: DatabentoMonthlyChunk;
    key: string;
    cached: CachedChunkMeta | null;
    estCostUsd: number;
    estSizeBytes: number;
  }> = [];
  let totalUncachedCostUsd = 0;

  for (const chunk of chunks) {
    const key = buildDatabentoCacheKey({
      dataset: DATABENTO_DATASET,
      schema: DATABENTO_SCHEMA,
      stypeIn,
      symbol,
      monthKey: chunk.monthKey,
    });
    const hit = isChunkCached(manifest, key, chunk);
    if (hit) {
      plan.push({ chunk, key, cached: hit, estCostUsd: 0, estSizeBytes: 0 });
    } else {
      const est = await fetchChunkCostAndSize({
        symbol,
        stypeIn,
        startIso: chunk.startIso,
        endIso: chunk.endIso,
        apiKey,
      });
      totalUncachedCostUsd += est.costUsd;
      plan.push({ chunk, key, cached: null, estCostUsd: est.costUsd, estSizeBytes: est.sizeBytes });
    }
  }

  const guard = evaluateSpendingGuard({
    estimatedCostUsd: totalUncachedCostUsd,
    spendingLimitUsd,
    confirmed,
  });
  if (!guard.allowed) {
    throw new DatabentoServiceError(403, guard.reason || 'Spending guard blocked download.');
  }

  const chunksDownloaded: string[] = [];
  const chunksReusedFromCache: string[] = [];
  let chargedCostUsd = 0;
  let totalBytes = 0;
  const ndjsonParts: string[] = [];
  const downloadedAtUtc = new Date().toISOString();

  for (const item of plan) {
    const filePath = resolveCacheFile(`${item.key}.ndjson`);
    if (item.cached) {
      const content = fs.readFileSync(filePath, 'utf8');
      ndjsonParts.push(content);
      chunksReusedFromCache.push(item.chunk.monthKey);
      totalBytes += item.cached.sizeBytes;
      continue;
    }

    const res = await databentoFetch(
      '/timeseries.get_range',
      {
        dataset: DATABENTO_DATASET,
        schema: DATABENTO_SCHEMA,
        stype_in: stypeIn,
        symbols: symbol,
        start: item.chunk.startIso,
        end: item.chunk.endIso,
        encoding: 'json',
        pretty_px: 'true',
        pretty_ts: 'true',
        map_symbols: 'true',
        compression: 'none',
      },
      apiKey,
      'POST'
    );
    const bodyText = await res.text();
    const byteLen = Buffer.byteLength(bodyText, 'utf8');
    const fileHash = sha256Hex(bodyText);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, bodyText, 'utf8');
    fs.renameSync(tmpPath, filePath);

    const rowCount = bodyText.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    manifest.chunks[item.key] = {
      key: item.key,
      monthKey: item.chunk.monthKey,
      symbol,
      stypeIn,
      schema: DATABENTO_SCHEMA,
      rowCount,
      sizeBytes: byteLen,
      fileHash,
      downloadedAtUtc,
      costUsd: Number(item.estCostUsd.toFixed(6)),
      startIso: item.chunk.startIso,
      endIso: item.chunk.endIso,
    };
    manifest.cumulativeSpendUsd = Number((manifest.cumulativeSpendUsd + item.estCostUsd).toFixed(6));
    // Persist manifest after each chunk so an interrupted multi-month pull resumes without double-paying.
    saveManifest(manifest);

    chargedCostUsd += item.estCostUsd;
    totalBytes += byteLen;
    chunksDownloaded.push(item.chunk.monthKey);
    ndjsonParts.push(bodyText);
  }

  const combinedText = ndjsonParts.join('\n');
  const startMs = Date.parse(chunks[0].startIso);
  const endMs = Date.parse(chunks[chunks.length - 1].endIso);

  const parsed = parseDatabentoOhlcvJsonLines(combinedText, {
    rthStartEt: spec.rthStartEt,
    rthEndEt: spec.rthEndEt,
    fallbackContractCode: stypeIn === 'raw_symbol' ? symbol : undefined,
    rollRuleLabel,
  });

  // Trim any edge bars outside requested UTC bounds (for partially cached month chunks).
  const trimmedBars = parsed.bars.filter((b) => {
    const t = Date.parse(b.timestampUtc);
    return t >= startMs && t < endMs;
  });

  const fileHash = sha256Hex(combinedText);

  return {
    symbol,
    stypeIn,
    dataset: DATABENTO_DATASET,
    schema: DATABENTO_SCHEMA,
    rollRuleLabel,
    startIso: chunks[0].startIso,
    endIso: chunks[chunks.length - 1].endIso,
    downloadedAtUtc,
    fileHash,
    chargedCostUsd: Number(chargedCostUsd.toFixed(6)),
    billableSizeBytes: totalBytes,
    chunksDownloaded,
    chunksReusedFromCache,
    quarantinedCount: parsed.quarantined.length,
    duplicateTimestamps: parsed.duplicateTimestamps,
    rollEvents: parsed.rollEvents,
    bars: trimmedBars,
  };
}
