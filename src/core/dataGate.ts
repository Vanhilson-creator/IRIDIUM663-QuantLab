import {
  BacktestConfig,
  Bar,
  DatasetManifest,
  HealthCheckItem,
  HealthCheckStatus,
  Instrument,
  ReconciliationReport,
  RollScheduleEntry,
  RunHealthReport,
} from '../types/quant';
import { classifyCmeSessionGap, getCmeHolidayInfo } from './cmeCalendar';
import { getCmeTradeDate } from './analytics/dailyReturns';
import { isRthEastern, timeframeToMs } from './math';

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface DataGateResult {
  blocked: boolean;
  errors: string[];
  warnings: string[];
  checks: HealthCheckItem[];
  counts: {
    duplicates: number;
    nonMonotonic: number;
    invalidOhlc: number;
    nonPositiveOrNaN: number;
    offTickBars: number;
    unexpectedGaps: number;
    unexplainedJumps: number;
    dstSessionMismatches: number;
    quietMinutes: number;
    scheduledBreaks: number;
    earlyCloseBars: number;
    rollPriceErrors: number;
  };
}

function isMultipleOfTick(price: number, tickSize: number): boolean {
  if (!Number.isFinite(price) || !Number.isFinite(tickSize) || tickSize <= 0) return true;
  const ratio = price / tickSize;
  const nearest = Math.round(ratio);
  return Math.abs(ratio - nearest) <= 1e-4;
}

/**
 * Pure pre-backtest Data & Roll Gate.
 * Never repairs, drops, fills, or modifies any bar.
 * Serious data corruption errors set blocked=true; minor issues emit warnings.
 */
export function runPreBacktestDataGate(params: {
  bars: Bar[];
  dataset: DatasetManifest;
  instrument: Instrument;
  config: BacktestConfig;
  rollSchedule?: RollScheduleEntry[];
  rollErrors?: string[];
  tickSize?: number;
}): DataGateResult {
  const { bars, dataset, instrument, rollSchedule = [], rollErrors = [] } = params;
  const isCfd = instrument.assetClass === 'cfd';
  const tickSize =
    params.tickSize ??
    (isCfd
      ? instrument.pointSize ?? instrument.tickSize
      : params.config.tickSizeOverride ?? instrument.tickSize);
  const expectedStepMs = timeframeToMs(dataset.timeframe);

  const rollIndices = new Set<number>();
  for (const r of rollSchedule) {
    rollIndices.add(r.barIndex);
  }

  let duplicates = 0;
  let nonMonotonic = 0;
  let invalidOhlc = 0;
  let nonPositiveOrNaN = 0;
  let offTickBars = 0;
  let unexpectedGaps = 0;
  let unexplainedJumps = 0;
  let dstSessionMismatches = 0;
  let quietMinutes = 0;
  let scheduledBreaks = 0;
  let earlyCloseBars = 0;

  const firstSamples: Record<string, string[]> = {
    dup: [],
    order: [],
    ohlc: [],
    badPx: [],
    tick: [],
    gap: [],
    jump: [],
    session: [],
  };
  const pushSample = (bucket: keyof typeof firstSamples, msg: string) => {
    if (firstSamples[bucket].length < 3) firstSamples[bucket].push(msg);
  };

  // Pre-compute median bar range for unexplained jump check (only when series has >= 5 bars)
  const ranges: number[] = [];
  for (const b of bars) {
    if (Number.isFinite(b.high) && Number.isFinite(b.low) && b.high >= b.low) {
      ranges.push(b.high - b.low);
    }
  }
  const medianRange = ranges.length >= 5 ? computeMedian(ranges) : 0;

  const seenTs = new Set<number>();
  let prevMs: number | null = null;
  let prevBar: Bar | null = null;
  let prevUtc = '';

  const checkTickEnabled =
    Number.isFinite(tickSize) &&
    tickSize > 0 &&
    !(isCfd && (instrument.pointSize === undefined || instrument.pointSize <= 0));

  // If a roll schedule changes tickSize mid-run, track the active tickSize per bar
  const rollTickMap = new Map<number, number>();
  for (const r of rollSchedule) {
    if (r.tickSize !== undefined && Number.isFinite(r.tickSize) && r.tickSize > 0) {
      rollTickMap.set(r.barIndex, r.tickSize);
    }
  }
  let activeTickSize = tickSize;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (rollTickMap.has(i)) activeTickSize = rollTickMap.get(i)!;

    const ms = Date.parse(b.timestampUtc);
    if (!Number.isFinite(ms)) {
      nonMonotonic++;
      pushSample('order', `bar[${i}] unparseable timestamp "${b.timestampUtc}"`);
      continue;
    }

    if (seenTs.has(ms)) {
      duplicates++;
      pushSample('dup', `bar[${i}] ${b.timestampUtc}`);
    }
    seenTs.add(ms);

    if (prevMs !== null && ms < prevMs) {
      nonMonotonic++;
      pushSample('order', `bar[${i}] ${b.timestampUtc} < ${prevUtc}`);
    }

    // Price sanity: finite & strictly positive
    const pxFields = [b.open, b.high, b.low, b.close];
    const hasBadPx = pxFields.some((v) => !Number.isFinite(v) || v <= 0);
    if (hasBadPx) {
      nonPositiveOrNaN++;
      pushSample('badPx', `bar[${i}] ${b.timestampUtc} (O:${b.open} H:${b.high} L:${b.low} C:${b.close})`);
    } else {
      // OHLC structural validity
      if (b.high < b.low || b.high < b.open || b.high < b.close || b.low > b.open || b.low > b.close) {
        invalidOhlc++;
        pushSample('ohlc', `bar[${i}] ${b.timestampUtc} (O:${b.open} H:${b.high} L:${b.low} C:${b.close})`);
      }

      // Off-tick check (never silently round)
      if (checkTickEnabled && activeTickSize > 0) {
        const offTick = pxFields.some((v) => !isMultipleOfTick(v, activeTickSize));
        if (offTick) {
          offTickBars++;
          pushSample(
            'tick',
            `bar[${i}] ${b.timestampUtc} not aligned to tick ${activeTickSize} (O:${b.open} H:${b.high} L:${b.low} C:${b.close})`
          );
        }
      }
    }

    // Gap, unexplained jump, and holiday early-close checks
    if (prevMs !== null && prevBar !== null) {
      const gapMs = ms - prevMs;
      if (gapMs > expectedStepMs * 1.5) {
        if (!isCfd) {
          const gap = classifyCmeSessionGap(prevUtc, b.timestampUtc, dataset.timeframe);
          if (
            gap.classification === 'cme_daily_halt' ||
            gap.classification === 'cme_weekend' ||
            gap.classification === 'cme_holiday' ||
            gap.classification === 'cme_early_close' ||
            gap.classification === 'midnight_vendor_quirk'
          ) {
            scheduledBreaks++;
          } else if (gap.classification === 'quiet_minute') {
            quietMinutes++;
          } else if (gap.classification === 'unexpected_gap') {
            unexpectedGaps++;
            pushSample('gap', `${prevUtc} -> ${b.timestampUtc} (${Math.round(gap.gapMinutes)}m)`);
          }
        } else {
          // For CFDs, flag multi-hour non-weekend gaps as warnings
          const gapMin = gapMs / 60_000;
          if (gapMin > (expectedStepMs / 60_000) * 3) {
            const dPrev = new Date(prevMs).getUTCDay();
            const dCur = new Date(ms).getUTCDay();
            const isWeekend = (dPrev === 5 && (dCur === 0 || dCur === 1)) || gapMin >= 24 * 60;
            if (isWeekend) scheduledBreaks++;
            else {
              unexpectedGaps++;
              pushSample('gap', `${prevUtc} -> ${b.timestampUtc} (${Math.round(gapMin)}m)`);
            }
          }
        }
      }

      // Unexplained jump check outside annotated contract roll boundaries
      const isRoll =
        rollIndices.has(i) ||
        Boolean(b.isRollBoundary) ||
        Boolean(prevBar.contractCode && b.contractCode && prevBar.contractCode !== b.contractCode);
      if (!isRoll && !hasBadPx && Number.isFinite(prevBar.close) && prevBar.close > 0 && bars.length >= 5) {
        const move = Math.abs(b.open - prevBar.close);
        const pctJump = move / prevBar.close;
        const absFloor = medianRange > 0 ? Math.max(medianRange * 10, prevBar.close * 0.05) : prevBar.close * 0.05;
        if (pctJump >= 0.05 && move > absFloor) {
          unexplainedJumps++;
          pushSample(
            'jump',
            `bar[${i}] ${b.timestampUtc} ${prevBar.close}->${b.open} (${(pctJump * 100).toFixed(2)}%)`
          );
        }
      }
    }

    // DST / session label check (futures only, using exact America/New_York timezone)
    if (!isCfd) {
      const tradeDate = getCmeTradeDate(b.timestampUtc);
      const holiday = getCmeHolidayInfo(tradeDate);
      if (holiday.isEarlyClose) earlyCloseBars++;
      if (b.sessionId === 'RTH' || b.sessionId === 'ETH') {
        const expectedRth = isRthEastern(b.timestampUtc);
        const expectedSession = expectedRth ? 'RTH' : 'ETH';
        if (b.sessionId !== expectedSession) {
          dstSessionMismatches++;
          pushSample(
            'session',
            `bar[${i}] ${b.timestampUtc} labeled ${b.sessionId}, expected ${expectedSession} (America/New_York)`
          );
        }
      }
    }

    prevMs = ms;
    prevBar = b;
    prevUtc = b.timestampUtc;
  }

  const checks: HealthCheckItem[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  if (bars.length === 0) {
    checks.push({
      id: 'dg_empty',
      category: 'data_gate',
      label: 'Bar Sequence Present',
      status: 'warn',
      summary: '0 bars in selected date/session window',
      detail: 'No bars available to simulate after date/session/holdout filtering.',
    });
  } else {
    checks.push({
      id: 'dg_duplicates',
      category: 'data_gate',
      label: 'Duplicate Timestamps',
      status: duplicates > 0 ? 'failed' : 'passed',
      summary: duplicates > 0 ? `${duplicates} duplicate timestamp(s)` : `0 duplicates across ${bars.length} bars`,
      detail: duplicates > 0 ? firstSamples.dup.join(' | ') : undefined,
    });
    if (duplicates > 0) errors.push(`Duplicate timestamps detected (${duplicates}): ${firstSamples.dup.join('; ')}`);

    checks.push({
      id: 'dg_order',
      category: 'data_gate',
      label: 'Chronological Order',
      status: nonMonotonic > 0 ? 'failed' : 'passed',
      summary: nonMonotonic > 0 ? `${nonMonotonic} out-of-order / invalid timestamp(s)` : 'Strictly monotonic UTC order',
      detail: nonMonotonic > 0 ? firstSamples.order.join(' | ') : undefined,
    });
    if (nonMonotonic > 0) errors.push(`Non-monotonic or invalid timestamps (${nonMonotonic}): ${firstSamples.order.join('; ')}`);

    checks.push({
      id: 'dg_prices',
      category: 'data_gate',
      label: 'Finite Positive Prices',
      status: nonPositiveOrNaN > 0 ? 'failed' : 'passed',
      summary: nonPositiveOrNaN > 0 ? `${nonPositiveOrNaN} bar(s) with NaN/zero/negative price` : 'All OHLC prices finite & > 0',
      detail: nonPositiveOrNaN > 0 ? firstSamples.badPx.join(' | ') : undefined,
    });
    if (nonPositiveOrNaN > 0) errors.push(`Non-positive or non-finite prices (${nonPositiveOrNaN}): ${firstSamples.badPx.join('; ')}`);

    checks.push({
      id: 'dg_ohlc',
      category: 'data_gate',
      label: 'OHLC Integrity',
      status: invalidOhlc > 0 ? 'failed' : 'passed',
      summary: invalidOhlc > 0 ? `${invalidOhlc} impossible OHLC bar(s)` : 'High ≥ O/C/L and Low ≤ O/C/H',
      detail: invalidOhlc > 0 ? firstSamples.ohlc.join(' | ') : undefined,
    });
    if (invalidOhlc > 0) errors.push(`Impossible OHLC bar(s) (${invalidOhlc}): ${firstSamples.ohlc.join('; ')}`);

    if (checkTickEnabled) {
      checks.push({
        id: 'dg_tick',
        category: 'data_gate',
        label: 'Tick Grid Alignment',
        status: offTickBars > 0 ? 'failed' : 'passed',
        summary: offTickBars > 0 ? `${offTickBars} off-tick bar(s) (tick=${tickSize})` : `Aligned to tick ${tickSize}`,
        detail: offTickBars > 0 ? firstSamples.tick.join(' | ') : undefined,
      });
      if (offTickBars > 0) errors.push(`Off-tick prices detected (${offTickBars}, tick=${tickSize}): ${firstSamples.tick.join('; ')}`);
    } else {
      checks.push({
        id: 'dg_tick',
        category: 'data_gate',
        label: 'Tick Grid Alignment',
        status: 'not_checked',
        summary: 'Not checked — instrument tick/point size not configured',
      });
    }

    checks.push({
      id: 'dg_gaps',
      category: 'data_gate',
      label: 'Session Gaps & Holidays',
      status: unexpectedGaps > 0 ? 'warn' : 'passed',
      summary:
        unexpectedGaps > 0
          ? `${unexpectedGaps} unexpected gap(s) (${scheduledBreaks} scheduled halt/holiday/early-close ignored)`
          : `No unexpected gaps (${scheduledBreaks} scheduled break(s), ${quietMinutes} quiet minute(s), ${earlyCloseBars} early-close bar(s))`,
      detail: unexpectedGaps > 0 ? firstSamples.gap.join(' | ') : undefined,
    });
    if (unexpectedGaps > 0) warnings.push(`Unexpected data gap(s) (${unexpectedGaps}): ${firstSamples.gap.join('; ')}`);

    if (bars.length < 5) {
      checks.push({
        id: 'dg_jumps',
        category: 'data_gate',
        label: 'Unexplained Price Jumps',
        status: 'not_checked',
        summary: 'Not checked — fewer than 5 bars for baseline range',
      });
    } else {
      checks.push({
        id: 'dg_jumps',
        category: 'data_gate',
        label: 'Unexplained Price Jumps',
        status: unexplainedJumps > 0 ? 'warn' : 'passed',
        summary:
          unexplainedJumps > 0
            ? `${unexplainedJumps} unexplained non-roll jump(s) ≥ 5%`
            : 'No unexplained non-roll jumps (threshold ≥ 5% & > 10× median range)',
        detail: unexplainedJumps > 0 ? firstSamples.jump.join(' | ') : undefined,
      });
      if (unexplainedJumps > 0) {
        warnings.push(`Unexplained non-roll price jump(s) (${unexplainedJumps}): ${firstSamples.jump.join('; ')}`);
      }
    }

    if (isCfd) {
      checks.push({
        id: 'dg_dst_session',
        category: 'data_gate',
        label: 'DST & Session Labels',
        status: 'not_checked',
        summary: 'Not checked — CFD OTC instrument uses broker server sessions',
      });
    } else {
      checks.push({
        id: 'dg_dst_session',
        category: 'data_gate',
        label: 'DST & Session Labels',
        status: dstSessionMismatches > 0 ? 'warn' : 'passed',
        summary:
          dstSessionMismatches > 0
            ? `${dstSessionMismatches} bar(s) disagree with America/New_York RTH/ETH`
            : 'All RTH/ETH labels match America/New_York DST rules',
        detail: dstSessionMismatches > 0 ? firstSamples.session.join(' | ') : undefined,
      });
      if (dstSessionMismatches > 0) {
        warnings.push(`DST/session label mismatch (${dstSessionMismatches}): ${firstSamples.session.join('; ')}`);
      }
    }
  }

  // Roll price integrity check
  if (rollErrors.length > 0) {
    checks.push({
      id: 'roll_prices',
      category: 'roll',
      label: 'Contract Roll Prices',
      status: 'failed',
      summary: `${rollErrors.length} roll boundary price error(s)`,
      detail: rollErrors.join(' | '),
    });
    for (const re of rollErrors) errors.push(re);
  } else if (rollSchedule.length > 0) {
    const sameTsCount = rollSchedule.filter((r) => r.priceBasis === 'same_timestamp').length;
    checks.push({
      id: 'roll_prices',
      category: 'roll',
      label: 'Contract Roll Prices',
      status: 'passed',
      summary:
        sameTsCount === rollSchedule.length
          ? `${rollSchedule.length} roll(s) verified with same-timestamp old/new contract prices`
          : `${rollSchedule.length} roll(s) verified with finite old/new prices (${sameTsCount} same-timestamp)`,
      detail: rollSchedule
        .slice(0, 5)
        .map((r) => `${r.fromContract}->${r.toContract} @ ${r.timestampUtc} (${r.oldPrice}->${r.newPrice}, diff ${r.priceDiff >= 0 ? '+' : ''}${r.priceDiff}${r.priceBasis === 'same_timestamp' ? ' [same-ts]' : ''})`)
        .join(' | '),
    });
  } else {
    checks.push({
      id: 'roll_prices',
      category: 'roll',
      label: 'Contract Roll Prices',
      status: 'not_checked',
      summary: 'No contract roll transitions present in this window',
    });
  }

  return {
    blocked: errors.length > 0,
    errors,
    warnings,
    checks,
    counts: {
      duplicates,
      nonMonotonic,
      invalidOhlc,
      nonPositiveOrNaN,
      offTickBars,
      unexpectedGaps,
      unexplainedJumps,
      dstSessionMismatches,
      quietMinutes,
      scheduledBreaks,
      earlyCloseBars,
      rollPriceErrors: rollErrors.length,
    },
  };
}

export function buildRunHealthReport(params: {
  dataGate: DataGateResult;
  reconciliation?: ReconciliationReport;
  blocked: boolean;
  dataset: DatasetManifest;
  holdoutEnforced: boolean;
  holdoutExcludedCount: number;
  generatedAtUtc?: string;
}): RunHealthReport {
  const { dataGate, reconciliation, blocked, dataset, holdoutEnforced, holdoutExcludedCount } = params;
  const items: HealthCheckItem[] = [...dataGate.checks];

  // Reconciliation & costs-charged-once checks
  if (!reconciliation) {
    items.push({
      id: 'recon_equity',
      category: 'reconciliation',
      label: 'Full-Equity Reconciliation',
      status: 'not_checked',
      summary: 'Not checked — run aborted before execution',
    });
    items.push({
      id: 'recon_costs',
      category: 'reconciliation',
      label: 'Costs Charged Exactly Once',
      status: 'not_checked',
      summary: 'Not checked — run aborted before execution',
    });
  } else {
    items.push({
      id: 'recon_equity',
      category: 'reconciliation',
      label: 'Full-Equity Reconciliation',
      status: reconciliation.passed ? 'passed' : 'failed',
      summary: reconciliation.passed
        ? `Exact match (diff ${reconciliation.diffCents}¢ · cash diff ${reconciliation.cashDiffCents}¢)`
        : `Discrepancy detected (equity diff ${reconciliation.diffCents}¢ · cash diff ${reconciliation.cashDiffCents}¢)`,
      detail: `Start $${reconciliation.startingCapital.toFixed(2)} + Closed $${reconciliation.closedNetPnl.toFixed(2)} + Open $${reconciliation.openUnrealisedPnl.toFixed(2)} + Other $${reconciliation.otherCashItems.toFixed(2)} = $${reconciliation.expectedFinalEquity.toFixed(2)} (Actual $${reconciliation.finalEquity.toFixed(2)})`,
    });

    items.push({
      id: 'recon_costs',
      category: 'reconciliation',
      label: 'Costs Charged Exactly Once',
      status: reconciliation.costsChargedOnce ? 'passed' : 'failed',
      summary: reconciliation.costsChargedOnce
        ? `Fills $${reconciliation.fillFeeSum.toFixed(2)} = Accounted $${reconciliation.accountedFeeSum.toFixed(2)}`
        : `Fee mismatch: fills $${reconciliation.fillFeeSum.toFixed(2)} vs accounted $${reconciliation.accountedFeeSum.toFixed(2)}`,
      detail: reconciliation.hasOpenPosition
        ? `Includes open-position entry fee $${Math.abs(reconciliation.openEntryFees).toFixed(2)} and open swap $${reconciliation.openSwap.toFixed(2)}.`
        : 'All positions closed; every fill fee matches closed trade fees.',
    });
  }

  // Holdout protection status
  items.push({
    id: 'holdout_lock',
    category: 'holdout',
    label: 'Holdout Lock',
    status: holdoutEnforced ? 'passed' : 'not_checked',
    summary: holdoutEnforced
      ? `Sealed holdout enforced (${holdoutExcludedCount} bar(s) excluded)`
      : 'Not checked — no sealed holdout lock active for this run',
  });

  // Provenance completeness
  const hasHash = Boolean(dataset.fileHash || dataset.fingerprint);
  const hasProvider = Boolean(dataset.provider || dataset.sourceType === 'synthetic');
  const isSynthetic = dataset.sourceType === 'synthetic';
  items.push({
    id: 'provenance',
    category: 'provenance',
    label: 'Dataset Provenance',
    status: isSynthetic ? 'warn' : hasHash && hasProvider ? 'passed' : 'warn',
    summary: isSynthetic
      ? 'Synthetic dataset — not live market data'
      : hasHash && hasProvider
        ? `Provider ${dataset.provider} · hash ${(dataset.fileHash || dataset.fingerprint).slice(0, 12)}`
        : 'Partial provenance metadata (missing provider or hash)',
  });

  // Look-ahead perturbation check is verified in the automated golden test suite, not re-run per UI click
  items.push({
    id: 'lookahead_suite',
    category: 'lookahead',
    label: 'Future-Bar Perturbation Test',
    status: 'not_checked',
    summary: 'Not re-run inline per backtest — verified by automated test suite (GT-REL-04)',
  });

  const counts = {
    passed: items.filter((i) => i.status === 'passed').length,
    warn: items.filter((i) => i.status === 'warn').length,
    failed: items.filter((i) => i.status === 'failed').length,
    notChecked: items.filter((i) => i.status === 'not_checked').length,
  };

  let overall: HealthCheckStatus = 'passed';
  if (blocked || counts.failed > 0) overall = 'failed';
  else if (counts.warn > 0) overall = 'warn';
  else if (counts.passed === 0) overall = 'not_checked';

  return {
    overall,
    counts,
    blocked,
    generatedAtUtc: params.generatedAtUtc || new Date().toISOString(),
    items,
  };
}
