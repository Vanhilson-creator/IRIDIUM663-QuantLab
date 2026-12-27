import type { Request, Response } from 'express';
import {
  ALPACA_SUPPORTED_FEEDS,
} from '../src/core/alpacaEngine';
import {
  AlpacaFillActivity,
  buildAlpacaStreamUrl,
  getAlpacaFeedBadge,
  parseAlpacaFillActivities,
} from '../src/core/equityPortfolioAndJournal';
import type { AlpacaFeed } from '../src/types/quant';
import { AlpacaServiceError } from './alpacaService';

const ALLOWED_TRADING_HOSTS = new Set([
  'paper-api.alpaca.markets',
  'api.alpaca.markets',
]);
const SYMBOL_RE = /^[A-Z][A-Z0-9.\-]{0,11}$/;
const DATE_OR_ISO_RE = /^\d{4}-\d{2}-\d{2}(T[0-9:.]+Z)?$/;
const STALE_AFTER_MS = 30_000;
const REQUEST_TIMEOUT_MS = 20_000;

function readServerCreds(): { keyId: string; secretKey: string; tradingBase: string } {
  const keyId = process.env.APCA_API_KEY_ID?.trim() || '';
  const secretKey = process.env.APCA_API_SECRET_KEY?.trim() || '';
  const rawBase = process.env.APCA_TRADING_BASE_URL?.trim() || 'https://paper-api.alpaca.markets';
  let parsed: URL;
  try {
    parsed = new URL(rawBase);
  } catch {
    throw new AlpacaServiceError('Invalid APCA_TRADING_BASE_URL configuration.', 500);
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_TRADING_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new AlpacaServiceError(`Disallowed Alpaca trading host: ${parsed.hostname}`, 500);
  }
  return { keyId, secretKey, tradingBase: parsed.origin };
}

/**
 * Strictly READ-ONLY fetch of Alpaca executed FILL activities.
 * Never exposes order placement, cancel, or account-mutation endpoints.
 */
export async function fetchAlpacaReadOnlyFills(params: {
  after?: string;
  until?: string;
  pageSize?: number;
}): Promise<{ fills: AlpacaFillActivity[]; tradingBase: string; fetchedAtUtc: string; readOnly: true }> {
  const { keyId, secretKey, tradingBase } = readServerCreds();
  if (!keyId || !secretKey) {
    throw new AlpacaServiceError(
      'Alpaca API keys are not configured on the server. Set APCA_API_KEY_ID and APCA_API_SECRET_KEY in .env.',
      503
    );
  }

  const url = new URL('/v2/account/activities', tradingBase);
  url.searchParams.set('activity_types', 'FILL');
  url.searchParams.set('direction', 'asc');
  const pageSize = Math.min(100, Math.max(1, Math.floor(params.pageSize ?? 100)));
  url.searchParams.set('page_size', String(pageSize));
  if (params.after && DATE_OR_ISO_RE.test(params.after.trim())) {
    url.searchParams.set('after', params.after.trim());
  }
  if (params.until && DATE_OR_ISO_RE.test(params.until.trim())) {
    url.searchParams.set('until', params.until.trim());
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
  try {
    const resp = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'APCA-API-KEY-ID': keyId,
        'APCA-API-SECRET-KEY': secretKey,
        Accept: 'application/json',
      },
      signal: ac.signal,
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new AlpacaServiceError(
        `Alpaca fills request failed (HTTP ${resp.status}): ${text.slice(0, 240) || resp.statusText}`,
        resp.status
      );
    }
    const payload = await resp.json();
    return {
      fills: parseAlpacaFillActivities(payload),
      tradingBase,
      fetchedAtUtc: new Date().toISOString(),
      readOnly: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Single-Connection Read-Only Alpaca WebSocket Relay (Paper Desk ONLY) ----------

export interface AlpacaLiveStatus {
  status: 'idle' | 'connecting' | 'connected' | 'stale' | 'error';
  feed: AlpacaFeed;
  feedBadge: string;
  symbols: string[];
  lastMessageUtc: string | null;
  lastError: string | null;
  messageCount: number;
  readOnly: true;
  noOrders: true;
}

export interface AlpacaLiveEventPayload {
  kind: 'bar' | 'trade' | 'status' | 'error';
  symbol?: string;
  timestampUtc: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  price?: number;
  volume?: number;
  size?: number;
  feed: AlpacaFeed;
  feedBadge: string;
  message?: string;
}

let activeWs: WebSocket | null = null;
let activeFeed: AlpacaFeed = 'iex';
let activeSymbols: string[] = [];
let activeStatus: AlpacaLiveStatus['status'] = 'idle';
let lastMessageMs: number | null = null;
let lastError: string | null = null;
let messageCount = 0;
let staleTimer: ReturnType<typeof setInterval> | null = null;
const sseClients = new Set<Response>();

function buildStatusSnapshot(): AlpacaLiveStatus {
  const isStale =
    activeStatus === 'connected' &&
    lastMessageMs !== null &&
    Date.now() - lastMessageMs > STALE_AFTER_MS;
  return {
    status: isStale ? 'stale' : activeStatus,
    feed: activeFeed,
    feedBadge: getAlpacaFeedBadge(activeFeed),
    symbols: [...activeSymbols],
    lastMessageUtc: lastMessageMs ? new Date(lastMessageMs).toISOString() : null,
    lastError,
    messageCount,
    readOnly: true,
    noOrders: true,
  };
}

function broadcast(event: string, data: unknown): void {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function clearStaleMonitor(): void {
  if (staleTimer) {
    clearInterval(staleTimer);
    staleTimer = null;
  }
}

export function getAlpacaLiveStatus(): AlpacaLiveStatus {
  return buildStatusSnapshot();
}

export function stopAlpacaLiveStream(): AlpacaLiveStatus {
  clearStaleMonitor();
  if (activeWs) {
    try {
      activeWs.close();
    } catch {
      // ignore close errors
    }
    activeWs = null;
  }
  activeStatus = 'idle';
  activeSymbols = [];
  lastError = null;
  const snap = buildStatusSnapshot();
  broadcast('status', snap);
  return snap;
}

export function startAlpacaLiveStream(input: {
  symbols?: string[];
  feed?: string;
}): AlpacaLiveStatus {
  const { keyId, secretKey } = readServerCreds();
  if (!keyId || !secretKey) {
    throw new AlpacaServiceError(
      'Alpaca API keys are not configured on the server. Set APCA_API_KEY_ID and APCA_API_SECRET_KEY in .env.',
      503
    );
  }

  const rawFeed = String(input.feed ?? 'iex').toLowerCase() as AlpacaFeed;
  if (!ALPACA_SUPPORTED_FEEDS.includes(rawFeed)) {
    throw new AlpacaServiceError(`Unsupported Alpaca live feed '${rawFeed}'. Use sip, delayed_sip, or iex.`, 400);
  }
  const cleanSymbols = Array.from(
    new Set(
      (Array.isArray(input.symbols) ? input.symbols : [])
        .map((s) => String(s).trim().toUpperCase())
        .filter((s) => SYMBOL_RE.test(s))
    )
  ).slice(0, 15);
  if (cleanSymbols.length === 0) {
    throw new AlpacaServiceError('Provide at least one valid US equity/ETF symbol (e.g. SPY, AAPL).', 400);
  }

  // Respect Alpaca's 1-concurrent-connection limit per tier: cleanly tear down any previous socket first.
  stopAlpacaLiveStream();

  activeFeed = rawFeed;
  activeSymbols = cleanSymbols;
  activeStatus = 'connecting';
  lastError = null;
  lastMessageMs = null;
  messageCount = 0;

  const streamUrl = buildAlpacaStreamUrl(activeFeed);
  const badge = getAlpacaFeedBadge(activeFeed);
  broadcast('status', buildStatusSnapshot());

  const ws = new WebSocket(streamUrl);
  activeWs = ws;

  ws.addEventListener('open', () => {
    // Authenticate server-side — keys never leave this process
    ws.send(JSON.stringify({ action: 'auth', key: keyId, secret: secretKey }));
  });

  ws.addEventListener('message', (ev) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const msg of items) {
      if (!msg || typeof msg !== 'object') continue;
      const m = msg as Record<string, unknown>;
      const t = String(m.T ?? '');

      if (t === 'success' && m.msg === 'authenticated') {
        activeStatus = 'connected';
        lastMessageMs = Date.now();
        ws.send(JSON.stringify({ action: 'subscribe', bars: activeSymbols, trades: activeSymbols }));
        broadcast('status', buildStatusSnapshot());
      } else if (t === 'error') {
        const code = m.code;
        const text = String(m.msg ?? 'Stream error');
        // Surface exact entitlement (403/409) or connection-limit (406) errors — NEVER silently fall back to IEX!
        lastError =
          code === 406
            ? 'Alpaca connection limit reached (HTTP 406: 1 concurrent stream per tier). Close other streams first.'
            : code === 403 || code === 401
            ? `Alpaca ${activeFeed.toUpperCase()} auth/entitlement rejected (code ${code}): ${text}. Switch feed explicitly to IEX or DELAYED SIP if your plan lacks SIP entitlement.`
            : `Alpaca stream error (${code ?? 'err'}): ${text}`;
        activeStatus = 'error';
        broadcast('status', buildStatusSnapshot());
        broadcast('feed_error', {
          kind: 'error',
          timestampUtc: new Date().toISOString(),
          feed: activeFeed,
          feedBadge: badge,
          message: lastError,
        } satisfies AlpacaLiveEventPayload);
      } else if (t === 'b') {
        // Minute bar event
        lastMessageMs = Date.now();
        messageCount++;
        if (activeStatus === 'stale') activeStatus = 'connected';
        broadcast('tick', {
          kind: 'bar',
          symbol: String(m.S ?? ''),
          timestampUtc: typeof m.t === 'string' ? m.t : new Date().toISOString(),
          open: Number(m.o),
          high: Number(m.h),
          low: Number(m.l),
          close: Number(m.c),
          volume: Number(m.v ?? 0),
          feed: activeFeed,
          feedBadge: badge,
        } satisfies AlpacaLiveEventPayload);
      } else if (t === 't') {
        lastMessageMs = Date.now();
        messageCount++;
        if (activeStatus === 'stale') activeStatus = 'connected';
        broadcast('tick', {
          kind: 'trade',
          symbol: String(m.S ?? ''),
          timestampUtc: typeof m.t === 'string' ? m.t : new Date().toISOString(),
          price: Number(m.p),
          size: Number(m.s ?? 0),
          feed: activeFeed,
          feedBadge: badge,
        } satisfies AlpacaLiveEventPayload);
      }
    }
  });

  ws.addEventListener('close', () => {
    if (activeWs === ws) {
      activeWs = null;
      clearStaleMonitor();
      if (activeStatus !== 'error') {
        activeStatus = 'idle';
      }
      broadcast('status', buildStatusSnapshot());
    }
  });

  ws.addEventListener('error', () => {
    if (activeWs === ws) {
      lastError = `WebSocket error on ${activeFeed.toUpperCase()} stream.`;
      activeStatus = 'error';
      broadcast('status', buildStatusSnapshot());
    }
  });

  staleTimer = setInterval(() => {
    broadcast('status', buildStatusSnapshot());
  }, 5000);

  return buildStatusSnapshot();
}

export function attachAlpacaLiveSse(req: Request, res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  sseClients.add(res);
  res.write(`event: status\ndata: ${JSON.stringify(buildStatusSnapshot())}\n\n`);
  req.on('close', () => {
    sseClients.delete(res);
  });
}
