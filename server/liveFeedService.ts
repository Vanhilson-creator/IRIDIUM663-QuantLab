import { ChildProcess, execFile, spawn } from 'child_process';
import type express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  computeReconnectDelayMs,
  evaluateFeedStaleness,
  LiveBarBuilder,
  LiveConnectionState,
  LiveFeedConfig,
  LiveFeedEvent,
  LiveFeedSnapshot,
  LiveProviderId,
  planGapBackfill,
} from '../src/core/liveFeedEngine';
import { Bar, Timeframe } from '../src/types/quant';
import { timeframeToMs } from '../src/core/math';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATABENTO_LIVE_SCRIPT = path.resolve(__dirname, '..', 'scripts', 'databento_live_bridge.py');
const MT5_SCRIPT = path.resolve(__dirname, '..', 'scripts', 'mt5_pull.py');
const ALLOWED_PROVIDERS = new Set<LiveProviderId>(['databento-live', 'mt5-live']);
const ALLOWED_TFS = new Set<Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>>(['1m', '5m', '15m', '1h']);
const LIVE_SYMBOL_RE = /^[A-Za-z0-9._#+\-]{1,24}$/;
const MAX_CLOSED_BUFFER = 200;
const STALE_WATCHDOG_MS = 2000;
const MT5_POLL_MS = 5000;

const MT5_TF_BY_APP_TF: Record<string, string | null> = {
  '1m': null, // mt5_pull.py supports M5/M15/M30/H1/H4/D1
  '5m': 'M5',
  '15m': 'M15',
  '1h': 'H1',
};

function pythonCandidates(): string[] {
  return process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python'];
}

function redactSecret(text: string): string {
  const key = process.env.DATABENTO_API_KEY?.trim() || '';
  const safe = key ? text.split(key).join('[REDACTED]') : text;
  return safe.length > 400 ? `${safe.slice(0, 400)}...` : safe;
}

class LiveFeedError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export { LiveFeedError };

interface LiveSession {
  config: LiveFeedConfig;
  status: LiveConnectionState;
  connectedSinceUtc: string | null;
  lastUpdateUtc: string | null;
  lastError: string | null;
  reconnectAttempt: number;
  backfillCount: number;
  builder: LiveBarBuilder;
  closedBars: Bar[];
  stopped: boolean;
  child: ChildProcess | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  mt5PollTimer: ReturnType<typeof setInterval> | null;
  staleTimer: ReturnType<typeof setInterval> | null;
  lastBroadcastStale: boolean;
}

const sseClients = new Set<express.Response>();
let activeSession: LiveSession | null = null;

function buildSnapshot(session: LiveSession | null): LiveFeedSnapshot {
  if (!session) {
    return {
      provider: 'databento-live',
      symbol: '',
      timeframe: '5m',
      status: 'disconnected',
      connectedSinceUtc: null,
      lastUpdateUtc: null,
      staleAfterMs: 30_000,
      isStale: false,
      staleAgeMs: null,
      reconnectAttempt: 0,
      lastError: null,
      openBar: null,
      closedBarsCount: 0,
      backfillCount: 0,
      paperDeskOnly: true,
      orderPlacementEnabled: false,
    };
  }

  const staleEval = evaluateFeedStaleness({
    lastUpdateUtc: session.lastUpdateUtc,
    connectedSinceUtc: session.connectedSinceUtc,
    nowMs: Date.now(),
    staleAfterMs: session.config.staleAfterMs,
    status: session.status,
  });

  return {
    provider: session.config.provider,
    symbol: session.config.symbol,
    timeframe: session.config.timeframe,
    status: staleEval.effectiveStatus,
    connectedSinceUtc: session.connectedSinceUtc,
    lastUpdateUtc: session.lastUpdateUtc,
    staleAfterMs: session.config.staleAfterMs,
    isStale: staleEval.isStale,
    staleAgeMs: staleEval.staleAgeMs,
    reconnectAttempt: session.reconnectAttempt,
    lastError: session.lastError,
    openBar: session.builder.getOpenBar(),
    closedBarsCount: session.closedBars.length,
    backfillCount: session.backfillCount,
    paperDeskOnly: true,
    orderPlacementEnabled: false,
  };
}

function broadcast(ev: LiveFeedEvent): void {
  const payload = `event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function broadcastSnapshot(): void {
  broadcast({
    type: 'snapshot',
    snapshot: buildSnapshot(activeSession),
  });
}

function recordClosedBar(session: LiveSession, bar: Bar, source: 'stream' | 'backfill'): void {
  session.closedBars.push(bar);
  session.closedBars.sort((a, b) => a.timeSec - b.timeSec);
  if (session.closedBars.length > MAX_CLOSED_BUFFER) {
    session.closedBars.splice(0, session.closedBars.length - MAX_CLOSED_BUFFER);
  }
  broadcast({ type: 'bar:closed', bar, source });
}

function startStaleWatchdog(session: LiveSession): void {
  if (session.staleTimer) clearInterval(session.staleTimer);
  session.staleTimer = setInterval(() => {
    if (session.stopped) return;
    const staleEval = evaluateFeedStaleness({
      lastUpdateUtc: session.lastUpdateUtc,
      connectedSinceUtc: session.connectedSinceUtc,
      nowMs: Date.now(),
      staleAfterMs: session.config.staleAfterMs,
      status: session.status,
    });
    if (staleEval.isStale !== session.lastBroadcastStale) {
      session.lastBroadcastStale = staleEval.isStale;
      broadcast({
        type: 'stale',
        isStale: staleEval.isStale,
        staleAgeMs: staleEval.staleAgeMs,
        lastUpdateUtc: session.lastUpdateUtc,
      });
      broadcastSnapshot();
    }
  }, STALE_WATCHDOG_MS);
}

function scheduleReconnect(session: LiveSession, connectFn: (s: LiveSession) => void): void {
  if (session.stopped) return;
  if (session.reconnectTimer) clearTimeout(session.reconnectTimer);
  session.status = 'reconnecting';
  const delayMs = computeReconnectDelayMs(session.reconnectAttempt);
  session.reconnectAttempt += 1;
  broadcastSnapshot();
  session.reconnectTimer = setTimeout(() => {
    if (!session.stopped) {
      connectFn(session);
    }
  }, delayMs);
}

function startDatabentoAdapter(session: LiveSession): void {
  if (session.stopped) return;
  const apiKey = process.env.DATABENTO_API_KEY?.trim();
  if (!apiKey) {
    session.status = 'error';
    session.lastError = 'DATABENTO_API_KEY is not configured in the server .env file.';
    broadcast({ type: 'error', code: 'KEY_MISSING', message: session.lastError });
    broadcastSnapshot();
    return;
  }

  session.status = session.reconnectAttempt > 0 ? 'reconnecting' : 'connecting';
  broadcastSnapshot();

  const lastClosedUtc = session.builder.getLastClosedBarUtc();
  const cfgArg = JSON.stringify({
    dataset: 'GLBX.MDP3',
    schema: 'ohlcv-1m',
    symbol: session.config.symbol,
    ...(lastClosedUtc ? { start: lastClosedUtc } : {}),
  });

  const candidates = pythonCandidates();
  const trySpawn = (idx: number) => {
    if (session.stopped) return;
    if (idx >= candidates.length) {
      session.status = 'error';
      session.lastError = 'Python executable not found. Install Python 3 and run: pip install databento';
      broadcast({ type: 'error', code: 'PYTHON_NOT_FOUND', message: session.lastError });
      broadcastSnapshot();
      return;
    }

    const child = spawn(candidates[idx], [DATABENTO_LIVE_SCRIPT, cfgArg], {
      shell: false,
      windowsHide: true,
      env: { ...process.env, DATABENTO_API_KEY: apiKey },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    session.child = child;
    let buf = '';
    let spawnedOk = false;

    child.on('spawn', () => {
      spawnedOk = true;
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed) as Record<string, unknown>;
          if (msg.type === 'status' && msg.state === 'connected') {
            session.status = 'connected';
            session.connectedSinceUtc = new Date().toISOString();
            session.lastError = null;
            session.reconnectAttempt = 0;
            broadcastSnapshot();
          } else if (msg.type === 'bar') {
            const nowUtc = new Date().toISOString();
            session.lastUpdateUtc = nowUtc;
            session.lastBroadcastStale = false;
            const res = session.builder.ingest({
              provider: 'databento-live',
              symbol: String(msg.symbol || session.config.symbol),
              contractCode: typeof msg.contractCode === 'string' ? msg.contractCode : undefined,
              timestampUtc: String(msg.timestampUtc || ''),
              open: Number(msg.open),
              high: Number(msg.high),
              low: Number(msg.low),
              close: Number(msg.close),
              volume: Number(msg.volume || 0),
              isClosedBar: Boolean(msg.isClosedBar),
              source: msg.source === 'backfill' ? 'backfill' : 'stream',
            });
            if (res.rollEvent) {
              broadcast({ type: 'roll', rollEvent: res.rollEvent });
            }
            if (res.closedBar) {
              if (msg.source === 'backfill') session.backfillCount += 1;
              recordClosedBar(session, res.closedBar, msg.source === 'backfill' ? 'backfill' : 'stream');
            }
            if (res.openBar) {
              broadcast({ type: 'bar:open', bar: res.openBar });
            }
            broadcastSnapshot();
          } else if (msg.type === 'error') {
            const safeMsg = redactSecret(String(msg.message || 'Databento live bridge error.'));
            session.lastError = safeMsg;
            broadcast({ type: 'error', code: String(msg.code || 'STREAM_ERROR'), message: safeMsg });
            if (msg.code === 'PACKAGE_MISSING' || msg.code === 'KEY_MISSING' || msg.code === 'BAD_REQUEST') {
              session.status = 'error';
              session.stopped = true;
              broadcastSnapshot();
            }
          }
        } catch {
          // ignore malformed non-JSON line
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = redactSecret(chunk.toString('utf8').trim());
      if (text) {
        session.lastError = text;
      }
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (!spawnedOk && err.code === 'ENOENT') {
        trySpawn(idx + 1);
        return;
      }
      session.lastError = redactSecret(err.message);
      if (!session.stopped) {
        scheduleReconnect(session, startDatabentoAdapter);
      }
    });

    child.on('exit', () => {
      if (session.child === child) session.child = null;
      if (!session.stopped && session.status !== 'error') {
        scheduleReconnect(session, startDatabentoAdapter);
      }
    });
  };

  trySpawn(0);
}

function invokeMt5Pull(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const jsonArg = JSON.stringify(payload);
  const candidates = pythonCandidates();
  const tryIdx = (idx: number): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      if (idx >= candidates.length) {
        reject(new Error('Python executable not found. Install Python 3 and run: pip install MetaTrader5'));
        return;
      }
      execFile(
        candidates[idx],
        [MT5_SCRIPT, jsonArg],
        { shell: false, timeout: 15_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
        (err, stdout) => {
          if (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
              tryIdx(idx + 1).then(resolve, reject);
              return;
            }
            const outText = String(stdout || '').trim();
            if (outText) {
              try {
                const parsed = JSON.parse(outText);
                if (parsed?.error?.message) {
                  reject(new Error(String(parsed.error.message)));
                  return;
                }
              } catch {
                // fall through
              }
            }
            reject(new Error(err.message || 'MT5 live poll failed.'));
            return;
          }
          try {
            const parsed = JSON.parse(String(stdout || '').trim());
            if (!parsed?.ok) {
              reject(new Error(parsed?.error?.message || 'MT5 returned error response.'));
              return;
            }
            resolve(parsed);
          } catch {
            reject(new Error('MT5 bridge returned invalid JSON.'));
          }
        }
      );
    });
  return tryIdx(0);
}

function startMt5Adapter(session: LiveSession): void {
  const mt5Tf = MT5_TF_BY_APP_TF[session.config.timeframe];
  if (!mt5Tf) {
    session.status = 'error';
    session.lastError = 'MT5 bridge supports 5m, 15m, and 1h (not 1m). Select 5m or higher.';
    broadcast({ type: 'error', code: 'BAD_REQUEST', message: session.lastError });
    broadcastSnapshot();
    return;
  }

  let polling = false;
  const pollOnce = async () => {
    if (session.stopped || polling) return;
    polling = true;
    try {
      const nowMs = Date.now();
      const stepMs = timeframeToMs(session.config.timeframe);
      const lastClosedUtc = session.builder.getLastClosedBarUtc();
      const fromMs = lastClosedUtc ? Date.parse(lastClosedUtc) - stepMs : nowMs - stepMs * 25;
      const out = await invokeMt5Pull({
        command: 'pull_bars',
        symbol: session.config.symbol,
        timeframe: mt5Tf,
        date_from_utc: new Date(fromMs).toISOString(),
        date_to_utc: new Date(nowMs + 60_000).toISOString(),
      });

      const bars = Array.isArray(out.bars) ? (out.bars as Array<Record<string, unknown>>) : [];
      session.status = 'connected';
      if (!session.connectedSinceUtc) session.connectedSinceUtc = new Date().toISOString();
      session.lastUpdateUtc = new Date().toISOString();
      session.lastError = null;
      session.reconnectAttempt = 0;
      session.lastBroadcastStale = false;

      if (bars.length > 0) {
        const latestIso = String(bars[bars.length - 1].timestampUtc || bars[bars.length - 1].time || '');
        if (lastClosedUtc && latestIso) {
          const gap = planGapBackfill({
            lastClosedBarUtc: lastClosedUtc,
            currentBarUtc: latestIso,
            timeframe: session.config.timeframe,
          });
          if (gap.needed && gap.fromUtc && gap.toUtc) {
            broadcast({
              type: 'gap:backfill',
              fromUtc: gap.fromUtc,
              toUtc: gap.toUtc,
              barsAdded: Math.max(0, bars.length - 1),
            });
          }
        }
      }

      // All bars except the very latest are treated as closed; the newest active bar is forming (no signals!).
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        const isClosed = i < bars.length - 1;
        const tsUtc = String(b.timestampUtc || b.time || '');
        if (!tsUtc) continue;
        const res = session.builder.ingest({
          provider: 'mt5-live',
          symbol: session.config.symbol,
          timestampUtc: tsUtc,
          open: Number(b.open),
          high: Number(b.high),
          low: Number(b.low),
          close: Number(b.close),
          volume: Number(b.tick_volume ?? b.volume ?? 0),
          spread: typeof b.spread === 'number' ? b.spread : null,
          isClosedBar: isClosed,
          source: isClosed && lastClosedUtc ? 'backfill' : 'stream',
        });
        if (res.closedBar && !res.ignoredDuplicate) {
          if (lastClosedUtc) session.backfillCount += 1;
          recordClosedBar(session, res.closedBar, lastClosedUtc ? 'backfill' : 'stream');
        }
        if (res.openBar && i === bars.length - 1) {
          broadcast({ type: 'bar:open', bar: res.openBar });
        }
      }

      broadcastSnapshot();
    } catch (err) {
      session.lastError = err instanceof Error ? err.message : String(err);
      session.status = 'reconnecting';
      session.reconnectAttempt += 1;
      broadcast({ type: 'error', code: 'MT5_POLL_ERROR', message: session.lastError });
      broadcastSnapshot();
    } finally {
      polling = false;
    }
  };

  session.status = 'connecting';
  broadcastSnapshot();
  pollOnce();
  session.mt5PollTimer = setInterval(pollOnce, MT5_POLL_MS);
}

export function validateLiveStartConfig(raw: unknown): LiveFeedConfig {
  if (!raw || typeof raw !== 'object') {
    throw new LiveFeedError(400, 'Request body must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const provider = String(obj.provider || '').trim() as LiveProviderId;
  if (!ALLOWED_PROVIDERS.has(provider)) {
    throw new LiveFeedError(400, 'Provider must be "databento-live" or "mt5-live".');
  }
  const symbol = String(obj.symbol || '').trim();
  if (!LIVE_SYMBOL_RE.test(symbol)) {
    throw new LiveFeedError(400, 'Invalid symbol format for live market data.');
  }
  const timeframe = String(obj.timeframe || '5m').trim() as Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>;
  if (!ALLOWED_TFS.has(timeframe)) {
    throw new LiveFeedError(400, 'Timeframe must be 1m, 5m, 15m, or 1h.');
  }
  if (provider === 'mt5-live' && !MT5_TF_BY_APP_TF[timeframe]) {
    throw new LiveFeedError(400, 'MT5 live bridge supports 5m, 15m, and 1h (not 1m).');
  }
  const rawStale = Number(obj.staleAfterMs ?? 30_000);
  const staleAfterMs = Number.isFinite(rawStale) ? Math.max(5_000, Math.min(300_000, Math.round(rawStale))) : 30_000;

  return {
    provider,
    symbol,
    timeframe,
    staleAfterMs,
    rthStartEt: typeof obj.rthStartEt === 'string' ? obj.rthStartEt : '09:30',
    rthEndEt: typeof obj.rthEndEt === 'string' ? obj.rthEndEt : '16:00',
  };
}

export function stopLiveSession(): LiveFeedSnapshot {
  if (activeSession) {
    activeSession.stopped = true;
    if (activeSession.reconnectTimer) clearTimeout(activeSession.reconnectTimer);
    if (activeSession.mt5PollTimer) clearInterval(activeSession.mt5PollTimer);
    if (activeSession.staleTimer) clearInterval(activeSession.staleTimer);
    if (activeSession.child) {
      try {
        activeSession.child.kill('SIGTERM');
      } catch {
        // ignore
      }
      activeSession.child = null;
    }
    activeSession.status = 'disconnected';
    activeSession = null;
  }
  const snap = buildSnapshot(null);
  broadcast({ type: 'snapshot', snapshot: snap });
  return snap;
}

export function startLiveSession(rawBody: unknown): LiveFeedSnapshot {
  const config = validateLiveStartConfig(rawBody);
  stopLiveSession();

  const session: LiveSession = {
    config,
    status: 'connecting',
    connectedSinceUtc: null,
    lastUpdateUtc: null,
    lastError: null,
    reconnectAttempt: 0,
    backfillCount: 0,
    builder: new LiveBarBuilder({
      timeframe: config.timeframe,
      rthStartEt: config.rthStartEt,
      rthEndEt: config.rthEndEt,
    }),
    closedBars: [],
    stopped: false,
    child: null,
    reconnectTimer: null,
    mt5PollTimer: null,
    staleTimer: null,
    lastBroadcastStale: false,
  };
  activeSession = session;
  startStaleWatchdog(session);

  if (config.provider === 'databento-live') {
    startDatabentoAdapter(session);
  } else {
    startMt5Adapter(session);
  }

  return buildSnapshot(session);
}

export function getLiveStatusSnapshot(): LiveFeedSnapshot {
  return buildSnapshot(activeSession);
}

export function attachLiveSseClient(req: express.Request, res: express.Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  sseClients.add(res);
  const initPayload: LiveFeedEvent = {
    type: 'snapshot',
    snapshot: buildSnapshot(activeSession),
    closedBars: activeSession ? [...activeSession.closedBars] : [],
  };
  res.write(`event: snapshot\ndata: ${JSON.stringify(initPayload)}\n\n`);

  const keepAlive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 15_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
}
