import { Bar, RollEvent, SessionType, Timeframe } from '../types/quant';
import { isRthEastern, timeframeToMs } from './math';

export type LiveProviderId = 'databento-live' | 'mt5-live';

export type LiveConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'stale'
  | 'error';

export interface LiveFeedConfig {
  provider: LiveProviderId;
  symbol: string;
  timeframe: Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>;
  staleAfterMs: number;
  rthStartEt?: string;
  rthEndEt?: string;
}

export interface LiveBarInput {
  provider: LiveProviderId;
  symbol: string;
  contractCode?: string;
  timestampUtc: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  bid?: number;
  ask?: number;
  spread?: number | null;
  isClosedBar?: boolean;
  source?: 'stream' | 'backfill';
}

export interface LiveFeedSnapshot {
  provider: LiveProviderId;
  symbol: string;
  timeframe: Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>;
  status: LiveConnectionState;
  connectedSinceUtc: string | null;
  lastUpdateUtc: string | null;
  staleAfterMs: number;
  isStale: boolean;
  staleAgeMs: number | null;
  reconnectAttempt: number;
  lastError: string | null;
  openBar: Bar | null;
  closedBarsCount: number;
  backfillCount: number;
  paperDeskOnly: true;
  orderPlacementEnabled: false;
}

export type LiveFeedEvent =
  | { type: 'snapshot'; snapshot: LiveFeedSnapshot; closedBars?: Bar[] }
  | { type: 'bar:open'; bar: Bar }
  | { type: 'bar:closed'; bar: Bar; source: 'stream' | 'backfill' }
  | { type: 'roll'; rollEvent: RollEvent }
  | { type: 'gap:backfill'; fromUtc: string; toUtc: string; barsAdded: number }
  | { type: 'stale'; isStale: boolean; staleAgeMs: number | null; lastUpdateUtc: string | null }
  | { type: 'error'; message: string; code?: string };

/**
 * Common read-only interface implemented by both Databento Live (futures)
 * and MT5 Live (CFDs) adapters. No order placement methods exist.
 */
export interface LiveFeedAdapter {
  readonly id: LiveProviderId;
  readonly label: string;
  readonly assetClass: 'futures' | 'cfd';
  getStatus(): LiveFeedSnapshot;
  connect(config: LiveFeedConfig): Promise<void>;
  disconnect(): Promise<void>;
  onEvent(cb: (ev: LiveFeedEvent) => void): () => void;
}

export function computeReconnectDelayMs(
  attempt: number,
  baseMs = 1500,
  maxMs = 30_000
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * Math.pow(2, Math.min(safeAttempt, 6)));
}

export interface StalenessEvaluation {
  isStale: boolean;
  staleAgeMs: number | null;
  effectiveStatus: LiveConnectionState;
  warning: string | null;
}

export function evaluateFeedStaleness(params: {
  lastUpdateUtc: string | null;
  nowMs: number;
  staleAfterMs: number;
  status: LiveConnectionState;
  connectedSinceUtc?: string | null;
}): StalenessEvaluation {
  const { lastUpdateUtc, nowMs, staleAfterMs, status, connectedSinceUtc } = params;
  if (status === 'disconnected' || status === 'error') {
    return { isStale: false, staleAgeMs: null, effectiveStatus: status, warning: null };
  }

  const refIso = lastUpdateUtc || connectedSinceUtc || null;
  if (!refIso) {
    return { isStale: false, staleAgeMs: null, effectiveStatus: status, warning: null };
  }

  const refMs = Date.parse(refIso);
  if (!Number.isFinite(refMs)) {
    return { isStale: true, staleAgeMs: null, effectiveStatus: 'stale', warning: 'STALE: unparseable last-update timestamp.' };
  }

  const ageMs = Math.max(0, nowMs - refMs);
  const isStale = ageMs > Math.max(1000, staleAfterMs);
  const effectiveStatus: LiveConnectionState = isStale ? 'stale' : status;
  const warning = isStale
    ? `STALE FEED: No update received for ${Math.round(ageMs / 1000)}s (limit ${Math.round(staleAfterMs / 1000)}s). Signals halted fail-closed.`
    : null;

  return { isStale, staleAgeMs: ageMs, effectiveStatus, warning };
}

export interface GapBackfillPlan {
  needed: boolean;
  fromUtc: string | null;
  toUtc: string | null;
  missingBars: number;
}

export function planGapBackfill(params: {
  lastClosedBarUtc: string | null;
  currentBarUtc: string;
  timeframe: Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>;
}): GapBackfillPlan {
  const { lastClosedBarUtc, currentBarUtc, timeframe } = params;
  if (!lastClosedBarUtc) {
    return { needed: false, fromUtc: null, toUtc: null, missingBars: 0 };
  }
  const stepMs = timeframeToMs(timeframe);
  const lastMs = Date.parse(lastClosedBarUtc);
  const curMs = Date.parse(currentBarUtc);
  if (!Number.isFinite(lastMs) || !Number.isFinite(curMs) || curMs - lastMs <= stepMs * 1.5) {
    return { needed: false, fromUtc: null, toUtc: null, missingBars: 0 };
  }
  const fromMs = lastMs + stepMs;
  const toMs = curMs;
  const missingBars = Math.max(0, Math.floor((curMs - lastMs) / stepMs) - 1);
  return {
    needed: missingBars > 0,
    fromUtc: new Date(fromMs).toISOString(),
    toUtc: new Date(toMs).toISOString(),
    missingBars,
  };
}

/**
 * Deterministic UTC-aligned live bar builder that mirrors historical bar construction rules:
 * - UTC bucket open timestamps
 * - DST-aware America/New_York RTH/ETH session classification
 * - Roll-safe: never merges two different contracts in one bucket
 * - Idempotent: ignores duplicate closed-bar timestamps (safe for reconnect backfill overlaps)
 * - Strictly separates forming (open) bar from closed bars
 */
export class LiveBarBuilder {
  private readonly timeframe: Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>;
  private readonly stepSec: number;
  private readonly rthStartEt: string;
  private readonly rthEndEt: string;
  private openBar: Bar | null = null;
  private lastClosedTimeSec = -1;
  private closedTimeSecs = new Set<number>();
  private lastClosedContract: string | undefined;

  constructor(opts: {
    timeframe: Extract<Timeframe, '1m' | '5m' | '15m' | '1h'>;
    rthStartEt?: string;
    rthEndEt?: string;
  }) {
    this.timeframe = opts.timeframe;
    this.stepSec = Math.round(timeframeToMs(opts.timeframe) / 1000);
    this.rthStartEt = opts.rthStartEt || '09:30';
    this.rthEndEt = opts.rthEndEt || '16:00';
  }

  getOpenBar(): Bar | null {
    return this.openBar ? { ...this.openBar } : null;
  }

  getLastClosedBarUtc(): string | null {
    return this.lastClosedTimeSec > 0 ? new Date(this.lastClosedTimeSec * 1000).toISOString() : null;
  }

  reset(): void {
    this.openBar = null;
    this.lastClosedTimeSec = -1;
    this.closedTimeSecs.clear();
    this.lastClosedContract = undefined;
  }

  private classifySession(isoUtc: string): SessionType {
    return isRthEastern(isoUtc, this.rthStartEt, this.rthEndEt) ? 'RTH' : 'ETH';
  }

  ingest(input: LiveBarInput): {
    closedBar: Bar | null;
    openBar: Bar | null;
    rollEvent: RollEvent | null;
    ignoredDuplicate: boolean;
  } {
    const ms = Date.parse(input.timestampUtc);
    if (!Number.isFinite(ms)) {
      return { closedBar: null, openBar: this.getOpenBar(), rollEvent: null, ignoredDuplicate: false };
    }
    if (
      !Number.isFinite(input.open) ||
      !Number.isFinite(input.high) ||
      !Number.isFinite(input.low) ||
      !Number.isFinite(input.close) ||
      input.open <= 0 ||
      input.high <= 0 ||
      input.low <= 0 ||
      input.close <= 0 ||
      input.high < input.low
    ) {
      return { closedBar: null, openBar: this.getOpenBar(), rollEvent: null, ignoredDuplicate: false };
    }

    const bucketSec = Math.floor(Math.floor(ms / 1000) / this.stepSec) * this.stepSec;
    const bucketIso = new Date(bucketSec * 1000).toISOString();

    // Backfill closed bars are accepted idempotently only if bucket was not already emitted.
    if (input.source === 'backfill' && input.isClosedBar) {
      if (this.closedTimeSecs.has(bucketSec)) {
        return { closedBar: null, openBar: this.getOpenBar(), rollEvent: null, ignoredDuplicate: true };
      }
      const b: Bar = {
        timestampUtc: bucketIso,
        timeSec: bucketSec,
        open: input.open,
        high: input.high,
        low: input.low,
        close: input.close,
        volume: Math.max(0, Math.round(input.volume || 0)),
        bid: input.bid,
        ask: input.ask,
        spread: input.spread,
        sessionId: this.classifySession(bucketIso),
        contractCode: input.contractCode,
      };
      this.closedTimeSecs.add(bucketSec);
      if (bucketSec > this.lastClosedTimeSec) {
        this.lastClosedTimeSec = bucketSec;
        this.lastClosedContract = input.contractCode;
      }
      return { closedBar: b, openBar: this.getOpenBar(), rollEvent: null, ignoredDuplicate: false };
    }

    // Ignore stale/duplicate stream events for an already-closed bucket
    if (this.closedTimeSecs.has(bucketSec)) {
      return { closedBar: null, openBar: this.getOpenBar(), rollEvent: null, ignoredDuplicate: true };
    }

    let closedBar: Bar | null = null;
    let rollEvent: RollEvent | null = null;

    if (this.openBar) {
      const sameBucket = this.openBar.timeSec === bucketSec;
      const contractChanged = Boolean(
        this.openBar.contractCode && input.contractCode && this.openBar.contractCode !== input.contractCode
      );

      if (!sameBucket || contractChanged) {
        // Close the previous forming bar cleanly without mixing contracts or buckets.
        closedBar = { ...this.openBar };
        this.closedTimeSecs.add(closedBar.timeSec);
        this.lastClosedTimeSec = Math.max(this.lastClosedTimeSec, closedBar.timeSec);
        this.lastClosedContract = closedBar.contractCode;

        if (contractChanged) {
          rollEvent = {
            dateUtc: bucketIso,
            fromContract: this.openBar.contractCode!,
            toContract: input.contractCode!,
            previousClose: this.openBar.close,
            newOpen: input.open,
            rollGap: Number((input.open - this.openBar.close).toFixed(6)),
            rule: 'live_contract_transition',
          };
        }

        this.openBar = null;
      }
    }

    const isRollFromClosed = Boolean(
      this.lastClosedContract && input.contractCode && this.lastClosedContract !== input.contractCode
    );

    if (!this.openBar) {
      const nextBar: Bar = {
        timestampUtc: bucketIso,
        timeSec: bucketSec,
        open: input.open,
        high: input.high,
        low: input.low,
        close: input.close,
        volume: Math.max(0, Math.round(input.volume || 0)),
        bid: input.bid,
        ask: input.ask,
        spread: input.spread,
        sessionId: this.classifySession(bucketIso),
        contractCode: input.contractCode,
        ...(rollEvent || isRollFromClosed
          ? {
              isRollBoundary: true,
              rollFromContract: rollEvent?.fromContract || this.lastClosedContract,
            }
          : {}),
      };
      if (isRollFromClosed && !rollEvent) {
        rollEvent = {
          dateUtc: bucketIso,
          fromContract: this.lastClosedContract!,
          toContract: input.contractCode!,
          newOpen: input.open,
          rule: 'live_contract_transition',
        };
      }
      if (input.isClosedBar) {
        this.closedTimeSecs.add(nextBar.timeSec);
        this.lastClosedTimeSec = Math.max(this.lastClosedTimeSec, nextBar.timeSec);
        this.lastClosedContract = nextBar.contractCode;
        return { closedBar: nextBar, openBar: null, rollEvent, ignoredDuplicate: false };
      }
      this.openBar = nextBar;
    } else {
      // Aggregate inside the same open bucket & same contract
      this.openBar = {
        ...this.openBar,
        high: Math.max(this.openBar.high, input.high),
        low: Math.min(this.openBar.low, input.low),
        close: input.close,
        volume: this.openBar.volume + Math.max(0, Math.round(input.volume || 0)),
        bid: input.bid ?? this.openBar.bid,
        ask: input.ask ?? this.openBar.ask,
        spread: input.spread !== undefined ? input.spread : this.openBar.spread,
      };
      if (input.isClosedBar) {
        const finalized = { ...this.openBar };
        this.closedTimeSecs.add(finalized.timeSec);
        this.lastClosedTimeSec = Math.max(this.lastClosedTimeSec, finalized.timeSec);
        this.lastClosedContract = finalized.contractCode;
        this.openBar = null;
        return { closedBar: finalized, openBar: null, rollEvent, ignoredDuplicate: false };
      }
    }

    return { closedBar, openBar: this.getOpenBar(), rollEvent, ignoredDuplicate: false };
  }
}

/**
 * Guarantees Paper Desk strategies only evaluate signals on closed bars,
 * never on forming bars, stale feeds, or duplicate replayed timestamps.
 */
export class ClosedBarSignalGate {
  private lastSignaledTimeSec = -1;

  evaluate(params: { bar: Bar; isClosed: boolean; isStale: boolean }): {
    shouldSignal: boolean;
    reason: string;
  } {
    if (params.isStale) {
      return { shouldSignal: false, reason: 'Blocked: feed is STALE (fail-closed).' };
    }
    if (!params.isClosed) {
      return { shouldSignal: false, reason: 'Blocked: bar is still forming (signals require closed bar).' };
    }
    if (params.bar.timeSec <= this.lastSignaledTimeSec) {
      return { shouldSignal: false, reason: 'Ignored: bar timestamp already evaluated (idempotent guard).' };
    }
    this.lastSignaledTimeSec = params.bar.timeSec;
    return { shouldSignal: true, reason: 'Closed bar accepted for Paper Desk signal evaluation.' };
  }

  reset(): void {
    this.lastSignaledTimeSec = -1;
  }
}

export async function startLiveFeed(config: LiveFeedConfig): Promise<LiveFeedSnapshot> {
  const res = await fetch('/api/live/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error || 'Failed to start live feed.');
  return body as LiveFeedSnapshot;
}

export async function stopLiveFeed(): Promise<LiveFeedSnapshot> {
  const res = await fetch('/api/live/stop', { method: 'POST' });
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error || 'Failed to stop live feed.');
  return body as LiveFeedSnapshot;
}

export async function fetchLiveFeedStatus(): Promise<LiveFeedSnapshot> {
  const res = await fetch('/api/live/status');
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error || 'Failed to fetch live feed status.');
  return body as LiveFeedSnapshot;
}
