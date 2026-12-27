import { Bar, GoldenTestResult } from '../types/quant';
import {
  ClosedBarSignalGate,
  computeReconnectDelayMs,
  evaluateFeedStaleness,
  LiveBarBuilder,
  planGapBackfill,
} from './liveFeedEngine';

function makeResult(params: {
  id: string;
  name: string;
  description: string;
  expectedSummary: string;
  actualSummary: string;
  passed: boolean;
}): GoldenTestResult {
  return {
    id: params.id,
    name: params.name,
    blueprintRef: 'STAGE-3-LIVE-FEEDS',
    description: params.description,
    expectedSummary: params.expectedSummary,
    actualSummary: params.actualSummary,
    expectedNetPnl: null,
    actualNetPnl: null,
    diffCents: 0,
    passed: params.passed,
    details: [params.actualSummary],
  };
}

function testLiveBarBuilderAndIdempotency(): GoldenTestResult {
  const builder = new LiveBarBuilder({ timeframe: '5m', rthStartEt: '09:30', rthEndEt: '16:00' });

  // Forming bar updates inside 13:30..13:34 UTC (must NOT emit closedBar yet!)
  const r1 = builder.ingest({
    provider: 'databento-live',
    symbol: 'MES.v.0',
    contractCode: 'MESZ26',
    timestampUtc: '2026-09-14T13:30:00Z',
    open: 5800,
    high: 5801,
    low: 5799.5,
    close: 5800.75,
    volume: 100,
  });
  const r2 = builder.ingest({
    provider: 'databento-live',
    symbol: 'MES.v.0',
    contractCode: 'MESZ26',
    timestampUtc: '2026-09-14T13:33:00Z',
    open: 5800.75,
    high: 5804,
    low: 5800,
    close: 5803.25,
    volume: 250,
  });
  // Next bucket 13:35 closes the 13:30 5m bar!
  const r3 = builder.ingest({
    provider: 'databento-live',
    symbol: 'MES.v.0',
    contractCode: 'MESZ26',
    timestampUtc: '2026-09-14T13:35:00Z',
    open: 5803.25,
    high: 5805,
    low: 5802.5,
    close: 5804,
    volume: 180,
  });
  // Duplicate backfill replay for already-closed 13:30 bucket MUST be ignored idempotently!
  const dup = builder.ingest({
    provider: 'databento-live',
    symbol: 'MES.v.0',
    contractCode: 'MESZ26',
    timestampUtc: '2026-09-14T13:30:00Z',
    open: 5800,
    high: 5804,
    low: 5799.5,
    close: 5803.25,
    volume: 350,
    isClosedBar: true,
    source: 'backfill',
  });

  const c = r3.closedBar;
  const ok =
    r1.closedBar === null &&
    r2.closedBar === null &&
    c !== null &&
    c.timestampUtc === '2026-09-14T13:30:00.000Z' &&
    c.open === 5800 &&
    c.high === 5804 &&
    c.low === 5799.5 &&
    c.close === 5803.25 &&
    c.volume === 350 &&
    c.sessionId === 'RTH' &&
    r3.openBar?.timestampUtc === '2026-09-14T13:35:00.000Z' &&
    dup.ignoredDuplicate === true &&
    dup.closedBar === null;

  return makeResult({
    id: 'GT-LF-01',
    name: 'LiveBarBuilder UTC bucketing, forming vs closed & idempotent backfill',
    description: 'Aggregates live 5m bars identically to historical rules, keeps forming bar open until next bucket, and ignores duplicate backfills.',
    passed: ok,
    expectedSummary: '13:30 5m bar closes on 13:35 tick with OHLCV 5800/5804/5799.5/5803.25/350; dup ignored',
    actualSummary: `closed=${c ? `${c.open}/${c.high}/${c.low}/${c.close}/${c.volume}` : 'none'} dupIgnored=${dup.ignoredDuplicate}`,
  });
}

function testLiveBarRollIsolation(): GoldenTestResult {
  const builder = new LiveBarBuilder({ timeframe: '5m' });
  builder.ingest({
    provider: 'databento-live',
    symbol: 'MES.v.0',
    contractCode: 'MESU26',
    timestampUtc: '2026-09-14T13:30:00Z',
    open: 5800,
    high: 5802,
    low: 5799,
    close: 5801,
    volume: 100,
  });
  // Contract rolls mid-bucket at 13:32 -> MUST close MESU26 bar & start MESZ26 bar with isRollBoundary!
  const rolled = builder.ingest({
    provider: 'databento-live',
    symbol: 'MES.v.0',
    contractCode: 'MESZ26',
    timestampUtc: '2026-09-14T13:32:00Z',
    open: 5850,
    high: 5852,
    low: 5849,
    close: 5851,
    volume: 200,
  });

  const ok =
    rolled.closedBar?.contractCode === 'MESU26' &&
    rolled.closedBar?.close === 5801 &&
    rolled.openBar?.contractCode === 'MESZ26' &&
    rolled.openBar?.isRollBoundary === true &&
    rolled.openBar?.rollFromContract === 'MESU26' &&
    rolled.rollEvent?.fromContract === 'MESU26' &&
    rolled.rollEvent?.toContract === 'MESZ26' &&
    rolled.rollEvent?.rollGap === 49;

  return makeResult({
    id: 'GT-LF-02',
    name: 'LiveBarBuilder isolates mid-bucket contract rolls',
    description: 'Never merges two futures contracts into one live bar; emits RollEvent and marks isRollBoundary.',
    passed: ok,
    expectedSummary: 'Closes MESU26@5801, opens MESZ26 isRollBoundary=true, rollGap=+49',
    actualSummary: `closed=${rolled.closedBar?.contractCode}@${rolled.closedBar?.close} open=${rolled.openBar?.contractCode} flag=${rolled.openBar?.isRollBoundary} gap=${rolled.rollEvent?.rollGap}`,
  });
}

function testClosedBarSignalGate(): GoldenTestResult {
  const gate = new ClosedBarSignalGate();
  const bar: Bar = {
    timestampUtc: '2026-09-14T13:30:00.000Z',
    timeSec: Math.floor(Date.parse('2026-09-14T13:30:00.000Z') / 1000),
    open: 5800,
    high: 5802,
    low: 5799,
    close: 5801,
    volume: 100,
    sessionId: 'RTH',
  };

  const openRes = gate.evaluate({ bar, isClosed: false, isStale: false });
  const staleRes = gate.evaluate({ bar, isClosed: true, isStale: true });
  const firstClosed = gate.evaluate({ bar, isClosed: true, isStale: false });
  const dupClosed = gate.evaluate({ bar, isClosed: true, isStale: false });
  const nextClosed = gate.evaluate({ bar: { ...bar, timeSec: bar.timeSec + 300 }, isClosed: true, isStale: false });

  const ok =
    !openRes.shouldSignal &&
    !staleRes.shouldSignal &&
    firstClosed.shouldSignal &&
    !dupClosed.shouldSignal &&
    nextClosed.shouldSignal;

  return makeResult({
    id: 'GT-LF-03',
    name: 'ClosedBarSignalGate blocks forming, stale & duplicate bars',
    description: 'Paper Desk strategies only evaluate once per fresh, closed bar on a healthy feed.',
    passed: ok,
    expectedSummary: 'open=false, stale=false, closed1=true, dup=false, closed2=true',
    actualSummary: `open=${openRes.shouldSignal} stale=${staleRes.shouldSignal} c1=${firstClosed.shouldSignal} dup=${dupClosed.shouldSignal} c2=${nextClosed.shouldSignal}`,
  });
}

function testStalenessAndBackoff(): GoldenTestResult {
  const baseMs = Date.parse('2026-09-14T13:30:00.000Z');
  const fresh = evaluateFeedStaleness({
    lastUpdateUtc: '2026-09-14T13:30:00.000Z',
    nowMs: baseMs + 10_000,
    staleAfterMs: 30_000,
    status: 'connected',
  });
  const stale = evaluateFeedStaleness({
    lastUpdateUtc: '2026-09-14T13:30:00.000Z',
    nowMs: baseMs + 45_000,
    staleAfterMs: 30_000,
    status: 'connected',
  });
  const disconnected = evaluateFeedStaleness({
    lastUpdateUtc: '2026-09-14T13:30:00.000Z',
    nowMs: baseMs + 999_000,
    staleAfterMs: 30_000,
    status: 'disconnected',
  });

  const d0 = computeReconnectDelayMs(0, 1500, 30_000);
  const d1 = computeReconnectDelayMs(1, 1500, 30_000);
  const d2 = computeReconnectDelayMs(2, 1500, 30_000);
  const dCap = computeReconnectDelayMs(10, 1500, 30_000);

  const ok =
    !fresh.isStale &&
    fresh.effectiveStatus === 'connected' &&
    stale.isStale &&
    stale.effectiveStatus === 'stale' &&
    Boolean(stale.warning?.includes('STALE FEED')) &&
    !disconnected.isStale &&
    d0 === 1500 &&
    d1 === 3000 &&
    d2 === 6000 &&
    dCap === 30_000;

  return makeResult({
    id: 'GT-LF-04',
    name: 'Stale feed detection & bounded exponential reconnect backoff',
    description: 'Triggers clear STALE warning when update age exceeds threshold and scales reconnect delays deterministically.',
    passed: ok,
    expectedSummary: 'fresh=connected, stale=stale(+warning), backoff=1500/3000/6000/30000',
    actualSummary: `fresh=${fresh.effectiveStatus} stale=${stale.effectiveStatus} backoff=${d0}/${d1}/${d2}/${dCap}`,
  });
}

function testGapBackfillPlanner(): GoldenTestResult {
  const noGap = planGapBackfill({
    lastClosedBarUtc: '2026-09-14T13:30:00.000Z',
    currentBarUtc: '2026-09-14T13:35:00.000Z',
    timeframe: '5m',
  });
  const gap = planGapBackfill({
    lastClosedBarUtc: '2026-09-14T13:30:00.000Z',
    currentBarUtc: '2026-09-14T13:50:00.000Z',
    timeframe: '5m',
  });

  const ok =
    !noGap.needed &&
    noGap.missingBars === 0 &&
    gap.needed &&
    gap.missingBars === 3 &&
    gap.fromUtc === '2026-09-14T13:35:00.000Z' &&
    gap.toUtc === '2026-09-14T13:50:00.000Z';

  return makeResult({
    id: 'GT-LF-05',
    name: 'Gap backfill planner detects exact missed closed-bar window',
    description: 'Computes exact missing interval [fromUtc, toUtc) on reconnect without duplicating existing bars.',
    passed: ok,
    expectedSummary: 'contiguous=0 missing; 13:30->13:50 (5m) plans 3 bars from 13:35Z to 13:50Z',
    actualSummary: `noGap=${noGap.missingBars} gap=${gap.missingBars} [${gap.fromUtc} -> ${gap.toUtc}]`,
  });
}

export function runLiveFeedGoldenTests(): GoldenTestResult[] {
  return [
    testLiveBarBuilderAndIdempotency(),
    testLiveBarRollIsolation(),
    testClosedBarSignalGate(),
    testStalenessAndBackoff(),
    testGapBackfillPlanner(),
  ];
}
