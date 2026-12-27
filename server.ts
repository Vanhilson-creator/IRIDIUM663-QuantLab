import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { execFile, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import {
  DatabentoServiceError,
  downloadDatabentoRequest,
  estimateDatabentoRequest,
  getDatabentoCacheSummary,
  getDatabentoStatus,
} from './server/databentoService';
import {
  attachLiveSseClient,
  getLiveStatusSnapshot,
  LiveFeedError,
  startLiveSession,
  stopLiveSession,
} from './server/liveFeedService';
import {
  AlpacaServiceError,
  downloadAlpacaDataset,
  getAlpacaCacheSummary,
  getAlpacaStatus,
} from './server/alpacaService';
import {
  attachAlpacaLiveSse,
  fetchAlpacaReadOnlyFills,
  getAlpacaLiveStatus,
  startAlpacaLiveStream,
  stopAlpacaLiveStream,
} from './server/alpacaLiveAndFills';
import {
  StrategyTranslateError,
  translateStrategyEdit,
} from './server/strategyTranslateService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');

// Desktop launcher only (--autostop): exit once every app window has closed.
if (process.argv.includes('--autostop')) {
  let windows = 0;
  const shutdown = () => {
    // On Windows, also end child processes such as the Python live-feed bridge.
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(process.pid), '/T', '/F']);
    process.exit(0);
  };
  let timer = setTimeout(shutdown, 120_000); // no window ever connected
  app.get('/api/lifecycle', (req, res) => {
    windows += 1;
    clearTimeout(timer);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('retry: 2000\n\n');
    req.on('close', () => {
      windows -= 1;
      if (windows === 0) timer = setTimeout(shutdown, 10_000); // allows page reloads
    });
  });
}

app.use('/api/databento', express.json({ limit: '64kb' }));
app.use('/api/alpaca', express.json({ limit: '64kb' }));
app.use('/api/strategies', express.json({ limit: '64kb' }));

const ALLOWED_INTERVALS = new Set(['5m', '15m', '1h', '1d']);
const ALLOWED_RANGES = new Set(['5d', '1mo', '60d', '3mo', '6mo', '1y', '2y']);
const INTERVAL_SEC: Record<string, number> = { '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 };
const SYMBOL_REGEX = /^[A-Z0-9=.\-^]{1,16}$/;
const MT5_SYMBOL_REGEX = /^[A-Za-z0-9._#+\-]{1,32}$/;
const MT5_FILTER_REGEX = /^[A-Za-z0-9._#+\-\s]{0,32}$/;
const MT5_TIMEFRAMES = new Set(['M5', 'M15', 'M30', 'H1', 'H4', 'D1']);
const MT5_TIMEOUT_MS = 180_000;
const MT5_SCRIPT_PATH = path.resolve(__dirname, 'scripts', 'mt5_pull.py');

interface Mt5BridgeError {
  code: string;
  message: string;
}

function getPythonCandidates(): string[] {
  return process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python'];
}

function invokeMt5Bridge(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const jsonArg = JSON.stringify(payload);
  const candidates = getPythonCandidates();

  const tryCandidate = (idx: number): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      if (idx >= candidates.length) {
        reject({
          code: 'PYTHON_NOT_FOUND',
          message:
            'Python executable not found (tried ' +
            candidates.join(', ') +
            '). Install Python 3 and run: pip install MetaTrader5',
        } satisfies Mt5BridgeError);
        return;
      }

      const cmd = candidates[idx];
      execFile(
        cmd,
        [MT5_SCRIPT_PATH, jsonArg],
        {
          shell: false,
          timeout: MT5_TIMEOUT_MS,
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          if (err) {
            const errObj = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
            if (errObj.code === 'ENOENT') {
              tryCandidate(idx + 1).then(resolve, reject);
              return;
            }
            if (errObj.killed || errObj.signal === 'SIGTERM') {
              reject({
                code: 'TIMEOUT',
                message: `MT5 bridge timed out after ${MT5_TIMEOUT_MS / 1000}s.`,
              } satisfies Mt5BridgeError);
              return;
            }
            // Bridge script emits structured JSON error even on exit code 1
            const outText = String(stdout || '').trim();
            if (outText) {
              try {
                const parsed = JSON.parse(outText);
                if (parsed?.error?.code) {
                  reject(parsed.error as Mt5BridgeError);
                  return;
                }
              } catch {
                // fall through
              }
            }
            reject({
              code: 'BRIDGE_ERROR',
              message: String(stderr || outText || err.message || 'Unknown MT5 bridge failure.'),
            } satisfies Mt5BridgeError);
            return;
          }

          const outText = String(stdout || '').trim();
          try {
            const parsed = JSON.parse(outText);
            if (!parsed?.ok) {
              reject(
                (parsed?.error as Mt5BridgeError) || {
                  code: 'BRIDGE_ERROR',
                  message: 'MT5 bridge returned ok=false.',
                }
              );
              return;
            }
            resolve(parsed);
          } catch {
            reject({
              code: 'INVALID_RESPONSE',
              message: 'MT5 bridge did not return valid JSON.',
            } satisfies Mt5BridgeError);
          }
        }
      );
    });

  return tryCandidate(0);
}

function sendMt5Error(res: express.Response, err: unknown) {
  const e = err as Partial<Mt5BridgeError>;
  const code = e?.code || 'BRIDGE_ERROR';
  const message = e?.message || String(err);
  const status =
    code === 'BAD_REQUEST'
      ? 400
      : code === 'SYMBOL_NOT_FOUND' || code === 'NO_DATA'
      ? 404
      : code === 'TIMEOUT'
      ? 504
      : code === 'PYTHON_NOT_FOUND' || code === 'PACKAGE_MISSING' || code === 'TERMINAL_NOT_RUNNING'
      ? 503
      : 502;
  res.status(status).json({ ok: false, code, error: message });
}

app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'IRIDIUM663-MARKET-PROXY', timestampUtc: new Date().toISOString() });
});

app.get('/api/mt5/symbols', async (req, res) => {
  const filter = String(req.query.filter || '').trim();
  if (!MT5_FILTER_REGEX.test(filter)) {
    sendMt5Error(res, { code: 'BAD_REQUEST', message: 'Invalid symbol filter characters.' });
    return;
  }
  try {
    const out = await invokeMt5Bridge({ command: 'list_symbols', filter });
    res.json(out);
  } catch (err) {
    sendMt5Error(res, err);
  }
});

app.get('/api/mt5/symbol-info', async (req, res) => {
  const symbol = String(req.query.symbol || '').trim();
  if (!symbol || !MT5_SYMBOL_REGEX.test(symbol)) {
    sendMt5Error(res, { code: 'BAD_REQUEST', message: 'Invalid or missing MT5 symbol.' });
    return;
  }
  try {
    const out = await invokeMt5Bridge({ command: 'symbol_info', symbol });
    res.json(out);
  } catch (err) {
    sendMt5Error(res, err);
  }
});

app.get('/api/mt5/bars', async (req, res) => {
  const symbol = String(req.query.symbol || '').trim();
  const timeframe = String(req.query.timeframe || 'M15').trim().toUpperCase();
  const fromUtc = String(req.query.from || '').trim();
  const toUtc = String(req.query.to || '').trim();

  if (!symbol || !MT5_SYMBOL_REGEX.test(symbol)) {
    sendMt5Error(res, { code: 'BAD_REQUEST', message: 'Invalid or missing MT5 symbol.' });
    return;
  }
  if (!MT5_TIMEFRAMES.has(timeframe)) {
    sendMt5Error(res, {
      code: 'BAD_REQUEST',
      message: 'Unsupported MT5 timeframe. Use M5, M15, M30, H1, H4, or D1.',
    });
    return;
  }
  if (!fromUtc || !toUtc || Number.isNaN(Date.parse(fromUtc)) || Number.isNaN(Date.parse(toUtc))) {
    sendMt5Error(res, {
      code: 'BAD_REQUEST',
      message: 'Provide valid ISO UTC from and to query parameters.',
    });
    return;
  }
  try {
    const out = await invokeMt5Bridge({
      command: 'pull_bars',
      symbol,
      timeframe,
      date_from_utc: fromUtc,
      date_to_utc: toUtc,
    });
    res.json(out);
  } catch (err) {
    sendMt5Error(res, err);
  }
});

// ---------- Dukascopy public historical data feed (server-side only) ----------
const DUKASCOPY_TIMEFRAMES = new Set(['m5', 'm15', 'm30', 'h1', 'h4', 'd1']);
const DUKASCOPY_CACHE_DIR = path.resolve(__dirname, '.dukascopy-cache');
const DUKASCOPY_LIB_VERSION = '1.52.0';

app.get('/api/dukascopy/instruments', async (req, res) => {
  try {
    const dukascopy = await import('dukascopy-node');
    const q = String(req.query.q || '').trim().toLowerCase();
    const meta = dukascopy.instrumentMetaData as Record<
      string,
      {
        name?: string;
        code?: string;
        description?: string;
        startDayForMinuteCandles?: string;
        startMonthForHourlyCandles?: string;
        startYearForDailyCandles?: string;
      }
    >;
    const list = Object.entries(meta)
      .filter(([id, info]) => {
        if (!q) return true;
        return (
          id.toLowerCase().includes(q) ||
          (info.name || '').toLowerCase().includes(q) ||
          (info.code || '').toLowerCase().includes(q) ||
          (info.description || '').toLowerCase().includes(q)
        );
      })
      .map(([id, info]) => ({
        id,
        name: info.name || id.toUpperCase(),
        code: info.code || id.toUpperCase(),
        description: info.description || '',
        startDayForMinuteCandles: info.startDayForMinuteCandles,
        startMonthForHourlyCandles: info.startMonthForHourlyCandles,
        startYearForDailyCandles: info.startYearForDailyCandles,
      }));
    res.json({
      ok: true,
      version: DUKASCOPY_LIB_VERSION,
      count: list.length,
      instruments: list,
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: `Failed to list Dukascopy instruments: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.get('/api/dukascopy/bars', async (req, res) => {
  try {
    const dukascopy = await import('dukascopy-node');
    const instrument = String(req.query.instrument || '').trim().toLowerCase();
    const timeframe = String(req.query.timeframe || 'm15').trim().toLowerCase();
    const fromRaw = String(req.query.from || '').trim();
    const toRaw = String(req.query.to || '').trim();
    const batchSizeRaw = Number(req.query.batchSize ?? 10);
    const pauseRaw = Number(req.query.pauseBetweenBatchesMs ?? 1000);

    const meta = dukascopy.instrumentMetaData as Record<string, unknown>;
    if (!instrument || !(instrument in meta)) {
      res.status(400).json({ ok: false, error: `Unknown Dukascopy instrument id: '${instrument}'.` });
      return;
    }
    if (!DUKASCOPY_TIMEFRAMES.has(timeframe)) {
      res.status(400).json({
        ok: false,
        error: 'Unsupported Dukascopy timeframe. Use m5, m15, m30, h1, h4, or d1.',
      });
      return;
    }
    const fromDate = new Date(fromRaw.length === 10 ? `${fromRaw}T00:00:00.000Z` : fromRaw);
    const toDate = new Date(toRaw.length === 10 ? `${toRaw}T23:59:59.999Z` : toRaw);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || toDate < fromDate) {
      res.status(400).json({ ok: false, error: 'Invalid from/to UTC date range.' });
      return;
    }

    const batchSize = Math.min(50, Math.max(1, Number.isFinite(batchSizeRaw) ? Math.floor(batchSizeRaw) : 10));
    const pauseBetweenBatchesMs = Math.min(
      10_000,
      Math.max(0, Number.isFinite(pauseRaw) ? Math.floor(pauseRaw) : 1000)
    );

    const baseOpts = {
      instrument: instrument as any,
      dates: { from: fromDate, to: toDate },
      timeframe: timeframe as any,
      utcOffset: 0,
      volumes: true,
      ignoreFlats: false,
      format: 'json' as const,
      useCache: true,
      cacheFolderPath: DUKASCOPY_CACHE_DIR,
      batchSize,
      pauseBetweenBatchesMs,
      retryCount: 3,
      pauseBetweenRetriesMs: 1000,
    };

    // Two separate pulls: BID and ASK
    const bidBars = await dukascopy.getHistoricalRates({ ...baseOpts, priceType: 'bid' });
    const askBars = await dukascopy.getHistoricalRates({ ...baseOpts, priceType: 'ask' });

    res.json({
      ok: true,
      libraryVersion: DUKASCOPY_LIB_VERSION,
      instrument,
      timeframe,
      fromUtc: fromDate.toISOString(),
      toUtc: toDate.toISOString(),
      priceTypes: ['bid', 'ask'],
      pullSettings: {
        utcOffset: 0,
        volumes: true,
        ignoreFlats: false,
        format: 'json',
        useCache: true,
        batchSize,
        pauseBetweenBatchesMs,
      },
      fetchedAtUtc: new Date().toISOString(),
      bidBars: Array.isArray(bidBars) ? bidBars : [],
      askBars: Array.isArray(askBars) ? askBars : [],
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: `Dukascopy fetch failed: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

/**
 * Real historical/delayed OHLCV market data proxy (Yahoo Finance v8 chart API).
 * No API key required. Normalizes bars to canonical UTC ISO schema for IndexedDB import.
 */
app.get('/api/market-data', async (req, res) => {
  try {
    const rawSymbol = String(req.query.symbol || '').trim().toUpperCase();
    const interval = String(req.query.interval || '1d').trim();
    const range = String(req.query.range || '6mo').trim();

    if (!rawSymbol || !SYMBOL_REGEX.test(rawSymbol)) {
      res.status(400).json({ error: 'Invalid ticker symbol. Example: ES=F, NQ=F, SPY, QQQ, GC=F, BTC-USD.' });
      return;
    }
    if (!ALLOWED_INTERVALS.has(interval)) {
      res.status(400).json({ error: 'Unsupported interval. Use 5m, 15m, 1h, or 1d.' });
      return;
    }
    if (!ALLOWED_RANGES.has(range)) {
      res.status(400).json({ error: 'Unsupported range. Use 5d, 1mo, 60d, 3mo, 6mo, 1y, or 2y.' });
      return;
    }

    // Yahoo caps intraday history windows automatically (5m & 15m up to 60d, 1h up to 1y).
    let effectiveRange = range;
    if (interval === '5m' && !['5d', '1mo', '60d'].includes(range)) effectiveRange = '60d';
    if (interval === '15m' && !['5d', '1mo', '60d'].includes(range)) effectiveRange = '60d';
    if (interval === '1h' && ['2y'].includes(range)) effectiveRange = '1y';

    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      rawSymbol
    )}?interval=${encodeURIComponent(interval)}&range=${encodeURIComponent(effectiveRange)}&includePrePost=false`;

    const upstream = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; IRIDIUM663QuantLab/1.1)',
        Accept: 'application/json',
      },
    });

    if (!upstream.ok) {
      res.status(upstream.status === 404 ? 404 : 502).json({
        error: `Market feed returned HTTP ${upstream.status} for ${rawSymbol}. Verify symbol format.`,
      });
      return;
    }

    const payload = (await upstream.json()) as {
      chart?: {
        error?: { description?: string } | null;
        result?: Array<{
          meta?: {
            symbol?: string;
            exchangeName?: string;
            exchangeTimezoneName?: string;
            currency?: string;
            instrumentType?: string;
            regularMarketPrice?: number;
          };
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };

    const result = payload?.chart?.result?.[0];
    if (!result || !result.timestamp || !result.indicators?.quote?.[0]) {
      res.status(404).json({
        error: payload?.chart?.error?.description || `No historical bar data returned for ${rawSymbol}.`,
      });
      return;
    }

    const q = result.indicators.quote[0];
    const tsList = result.timestamp;
    const bars: Array<{
      timestampUtc: string;
      timeSec: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }> = [];

    for (let i = 0; i < tsList.length; i++) {
      const t = tsList[i];
      const o = q.open?.[i];
      const h = q.high?.[i];
      const l = q.low?.[i];
      const c = q.close?.[i];
      const v = q.volume?.[i] ?? 0;
      if (
        typeof t !== 'number' ||
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c) ||
        o <= 0 ||
        h <= 0 ||
        l <= 0 ||
        c <= 0
      ) {
        continue;
      }
      const tFloor = Math.floor(t);
      const stepSec = INTERVAL_SEC[interval] || 0;
      // Drop unaligned live-tick tail snapshots (e.g. 16:43:02 on a 5m bar grid) so closed-bar grids stay clean.
      if (interval !== '1d' && stepSec > 0 && tFloor % stepSec !== 0) {
        continue;
      }
      bars.push({
        timestampUtc: new Date(tFloor * 1000).toISOString(),
        timeSec: tFloor,
        open: Number(o.toFixed(6)),
        high: Number(Math.max(o, h, l, c).toFixed(6)),
        low: Number(Math.min(o, h, l, c).toFixed(6)),
        close: Number(c.toFixed(6)),
        volume: Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)),
      });
    }

    if (bars.length === 0) {
      res.status(404).json({ error: `All returned bars for ${rawSymbol} were empty or invalid.` });
      return;
    }

    res.json({
      symbol: result.meta?.symbol || rawSymbol,
      exchangeName: result.meta?.exchangeName || 'EXCHANGE',
      exchangeTimezone: result.meta?.exchangeTimezoneName || 'UTC',
      currency: result.meta?.currency || 'USD',
      instrumentType: result.meta?.instrumentType || 'UNKNOWN',
      interval,
      range: effectiveRange,
      source: 'Yahoo Finance v8 Delayed Historical Feed',
      fetchedAtUtc: new Date().toISOString(),
      bars,
    });
  } catch (err) {
    res.status(502).json({
      error: `Failed to reach upstream market feed: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

// ---------- Databento historical futures feed (GLBX.MDP3, server-side only) ----------
app.get('/api/databento/status', (_req, res) => {
  try {
    res.json(getDatabentoStatus());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect Databento status.' });
  }
});

app.get('/api/databento/cache', (_req, res) => {
  try {
    res.json(getDatabentoCacheSummary());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read Databento cache.' });
  }
});

app.post('/api/databento/estimate', async (req, res) => {
  try {
    const estimate = await estimateDatabentoRequest(req.body);
    res.json(estimate);
  } catch (err) {
    const status = err instanceof DatabentoServiceError ? err.status : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Databento estimate failed.' });
  }
});

app.post('/api/databento/download', async (req, res) => {
  try {
    const result = await downloadDatabentoRequest(req.body);
    res.json(result);
  } catch (err) {
    const status = err instanceof DatabentoServiceError ? err.status : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Databento download failed.' });
  }
});

// ---------- Stage 3 read-only live feeds (Paper Desk ONLY; no order placement) ----------
app.use('/api/live', express.json({ limit: '16kb' }));

app.get('/api/live/status', (_req, res) => {
  res.json(getLiveStatusSnapshot());
});

app.post('/api/live/start', (req, res) => {
  try {
    const snapshot = startLiveSession(req.body);
    res.json(snapshot);
  } catch (err) {
    const status = err instanceof LiveFeedError ? err.status : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to start live feed.' });
  }
});

app.post('/api/live/stop', (_req, res) => {
  res.json(stopLiveSession());
});

app.get('/api/live/stream', (req, res) => {
  attachLiveSseClient(req, res);
});

// ---------- Alpaca US Equities & ETFs (server-side keys only; read-only) ----------
app.get('/api/alpaca/status', (_req, res) => {
  try {
    res.json(getAlpacaStatus());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect Alpaca status.' });
  }
});

app.get('/api/alpaca/cache', (_req, res) => {
  try {
    res.json(getAlpacaCacheSummary());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read Alpaca cache.' });
  }
});

app.post('/api/alpaca/download', async (req, res) => {
  try {
    const result = await downloadAlpacaDataset(req.body);
    res.json(result);
  } catch (err) {
    const status = err instanceof AlpacaServiceError ? err.status : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Alpaca download failed.' });
  }
});

app.post('/api/alpaca/download-stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const result = await downloadAlpacaDataset(req.body, (ev) => {
      sendEvent('progress', ev);
    });
    sendEvent('complete', result);
    res.end();
  } catch (err) {
    const status = err instanceof AlpacaServiceError ? err.status : 500;
    sendEvent('error', {
      status,
      error: err instanceof Error ? err.message : 'Alpaca download failed.',
    });
    res.end();
  }
});

// Read-only Alpaca executed FILL activities (ZERO order placement routes)
app.get('/api/alpaca/fills', async (req, res) => {
  try {
    const out = await fetchAlpacaReadOnlyFills({
      after: typeof req.query.after === 'string' ? req.query.after : undefined,
      until: typeof req.query.until === 'string' ? req.query.until : undefined,
      pageSize: req.query.page_size ? Number(req.query.page_size) : undefined,
    });
    res.json(out);
  } catch (err) {
    const status = err instanceof AlpacaServiceError ? err.status : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to fetch Alpaca fills.' });
  }
});

// Read-only Alpaca live market data stream relay (Paper Desk ONLY; 1 shared socket per tier)
app.get('/api/alpaca/live/status', (_req, res) => {
  res.json(getAlpacaLiveStatus());
});

app.post('/api/alpaca/live/start', (req, res) => {
  try {
    const snap = startAlpacaLiveStream(req.body ?? {});
    res.json(snap);
  } catch (err) {
    const status = err instanceof AlpacaServiceError ? err.status : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to start Alpaca live feed.' });
  }
});

app.post('/api/alpaca/live/stop', (_req, res) => {
  res.json(stopAlpacaLiveStream());
});

app.get('/api/alpaca/live/stream', (req, res) => {
  attachAlpacaLiveSse(req, res);
});

app.post('/api/strategies/translate', async (req, res) => {
  try {
    const { text, spec } = req.body ?? {};
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      res.status(400).json({ error: 'Valid strategy spec object is required.' });
      return;
    }
    const proposal = await translateStrategyEdit(String(text ?? ''), spec);
    res.json(proposal);
  } catch (err) {
    if (err instanceof StrategyTranslateError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unexpected translation error.' });
  }
});

async function start() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output missing. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`[IRIDIUM663] Server listening on http://${HOST}:${PORT}`);
  });
}

start().catch((err) => {
  console.error('[IRIDIUM663] Fatal startup error:', err);
  process.exit(1);
});
