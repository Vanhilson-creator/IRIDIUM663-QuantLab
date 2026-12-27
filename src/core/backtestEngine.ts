import {
  BacktestConfig,
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar,
  DatasetManifest,
  EquitySnapshot,
  Fill,
  Instrument,
  OrderEvent,
  OrderSide,
  OrderType,
  ReconciliationReport,
  RollScheduleEntry,
  RunStatus,
  Strategy,
  StrategyVersion,
  Trade,
} from '../types/quant';
import { computePerformanceMetrics } from './analyticsEngine';
import { computeDailyReturnStats, toDailyReturnStatsSummary } from './analytics/dailyReturns';
import { filterBarsExcludingHoldout, type HoldoutLockState } from './analytics/holdoutLock';
import { buildRunHealthReport, runPreBacktestDataGate } from './dataGate';
import { resolveEffectiveCfdSpread } from './dukascopyEngine';
import {
  ENGINE_VERSION,
  fromCents,
  futuresGrossPnlCents,
  getEasternParts,
  makeId,
  roundToTick,
  toCents,
} from './math';
import { isInMacroBlackout } from './macroCalendar';
import {
  buildStrategyHelpers,
  CompiledStrategyFn,
  compileStrategyCode,
  StrategySignalIntent,
} from './strategies';
import {
  compileUnifiedStrategySpec,
  getEffectiveSpecTickSize,
  getZonedClockParts,
} from './strategySpecCompiler';
import { parseClockToMinutes } from './strategySpec';

interface PendingOrder {
  orderId: string;
  createdAtUtc: string;
  action: StrategySignalIntent['action'];
  side: OrderSide;
  orderType: OrderType;
  qty: number;
  limitOrStopPrice?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  stopLossPoints?: number;
  takeProfitPoints?: number;
  breakevenTriggerPoints?: number;
  breakevenOffsetTicks?: number;
  trailingStopPoints?: number;
  trailingActivatePoints?: number;
  maxHoldingBars?: number;
  partialExitTargets?: Array<{ triggerPoints: number; fraction: number; tag?: string }>;
  allowScaleIn?: boolean;
  maxAddOns?: number;
  timeInForceBars?: number;
  expiresAtBarIndex?: number;
  tag: string;
  reason: string;
  maxFillFraction?: number; // for golden partial-fill scenario testing
}

interface ActivePosition {
  side: 'long' | 'short';
  qty: number;
  entryPrice: number;
  entryTimeUtc: string;
  entryBarIndex: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  breakevenTriggerPoints?: number;
  breakevenOffsetTicks?: number;
  breakevenArmed: boolean;
  stopIsBreakeven: boolean;
  trailingStopPoints?: number;
  trailingActivatePoints?: number;
  trailingArmed?: boolean;
  maxHoldingBars?: number;
  partialExitTargets?: Array<{ triggerPoints: number; fraction: number; tag?: string; hit?: boolean }>;
  initialQty?: number;
  addOnsUsed?: number;
  plannedRiskCurrency: number | null;
  entryCommissionCents: number;
  entryExchangeFeeCents: number;
  entrySlippageCents: number;
  maePoints: number;
  mfePoints: number;
  entryMultiplier: number;
  entryTickSize: number;
  entrySymbol: string;
  volatilityRegime: 'low' | 'normal' | 'high';
  ambiguousBar: boolean;
  accumulatedSwapCents: number;
  usedMargin: number;
}

/**
 * Required margin in account currency for a CFD position:
 *   contractSize * price * lots / leverage
 */
export function calcCfdRequiredMargin(
  contractSize: number,
  price: number,
  lots: number,
  leverage: number
): number {
  if (!Number.isFinite(leverage) || leverage <= 0) return 0;
  return (contractSize * price * lots) / leverage;
}

export interface RollScheduleBuildOptions {
  /** Require both contracts to have valid prices at the exact same roll timestamp. */
  requireSameTimestampRollPrices?: boolean;
  /** Optional per-contract bar series indexed by contractCode for same-timestamp roll pricing. */
  contractBarsByCode?: Record<string, Bar[]>;
}

export function validateAndBuildRollSchedule(
  filteredBars: Bar[],
  dataset: DatasetManifest,
  config: BacktestConfig,
  opts?: RollScheduleBuildOptions
): { schedule: RollScheduleEntry[]; errors: string[] } {
  const byBarIndex = new Map<number, RollScheduleEntry>();
  const errors: string[] = [];
  const rollEvents = dataset.rollEvents ?? [];
  const fullDatasetAligned = filteredBars.length === dataset.rowCount;
  const isValidPx = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const requireSameTsGlobal = Boolean(
    opts?.requireSameTimestampRollPrices ||
      config.requireSameTimestampRollPrices ||
      opts?.contractBarsByCode
  );

  // Build O(1) timestamp lookup index for paired contract bars when supplied
  const pairedIndex = new Map<string, Map<string, Bar>>();
  if (opts?.contractBarsByCode) {
    for (const [code, series] of Object.entries(opts.contractBarsByCode)) {
      const tsMap = new Map<string, Bar>();
      for (const b of series) {
        tsMap.set(b.timestampUtc, b);
      }
      pairedIndex.set(code, tsMap);
    }
  }
  const lookupPairedPrice = (code: string | undefined, tsUtc: string): number | undefined => {
    if (!code) return undefined;
    const found = pairedIndex.get(code)?.get(tsUtc);
    if (!found) return undefined;
    return isValidPx(found.open) ? found.open : isValidPx(found.close) ? found.close : undefined;
  };

  const findMatchingRollEvent = (barIdx: number, bar: Bar, fromCode?: string, toCode?: string) => {
    const exactTs = rollEvents.find((ev) => ev.dateUtc === bar.timestampUtc);
    if (exactTs) return exactTs;
    if (fullDatasetAligned) {
      const byIdx = rollEvents.find(
        (ev) => ev.barIndex === barIdx && (!bar.contractCode || ev.toContract === bar.contractCode)
      );
      if (byIdx) return byIdx;
    }
    if (fromCode && toCode) {
      const byPair = rollEvents.find(
        (ev) =>
          ev.fromContract === fromCode &&
          ev.toContract === toCode &&
          bar.timestampUtc.startsWith(ev.dateUtc.slice(0, 10))
      );
      if (byPair) return byPair;
    }
    return undefined;
  };

  // 1. Honor explicit schedule entries when provided (e.g. spec-change or custom roll metadata)
  if (config.rollSchedule && config.rollSchedule.length > 0) {
    for (const raw of config.rollSchedule) {
      if (raw.barIndex < 0 || raw.barIndex >= filteredBars.length) continue;
      const bar = filteredBars[raw.barIndex];
      const prevBar = raw.barIndex > 0 ? filteredBars[raw.barIndex - 1] : undefined;
      const ts = raw.timestampUtc || bar.timestampUtc;
      const strictEntry = requireSameTsGlobal || raw.priceBasis === 'same_timestamp';

      const oldProvided = raw.oldPrice !== undefined && raw.oldPrice !== null;
      const newProvided = raw.newPrice !== undefined && raw.newPrice !== null;
      const oldPrice = oldProvided
        ? raw.oldPrice
        : strictEntry
        ? lookupPairedPrice(raw.fromContract, ts)
        : prevBar
        ? prevBar.close
        : bar.open;
      const newPrice = newProvided
        ? raw.newPrice
        : strictEntry
        ? opts?.contractBarsByCode
          ? lookupPairedPrice(raw.toContract, ts)
          : lookupPairedPrice(raw.toContract, ts) ?? (bar.contractCode === raw.toContract ? bar.open : undefined)
        : bar.open;

      if (!isValidPx(oldPrice)) {
        errors.push(
          strictEntry
            ? `Roll ${raw.fromContract} -> ${raw.toContract} at ${ts} is missing a same-timestamp old contract price for ${raw.fromContract} (got ${String(oldPrice)}). Both contracts must be priced at the same timestamp.`
            : `Roll ${raw.fromContract} -> ${raw.toContract} at bar ${raw.barIndex} (${ts}) is missing a valid old contract price (got ${String(oldPrice)}).`
        );
        continue;
      }
      if (!isValidPx(newPrice)) {
        errors.push(
          strictEntry
            ? `Roll ${raw.fromContract} -> ${raw.toContract} at ${ts} is missing a same-timestamp new contract price for ${raw.toContract} (got ${String(newPrice)}). Both contracts must be priced at the same timestamp.`
            : `Roll ${raw.fromContract} -> ${raw.toContract} at bar ${raw.barIndex} (${ts}) is missing a valid new contract price (got ${String(newPrice)}).`
        );
        continue;
      }

      const priceDiff =
        raw.priceDiff !== undefined && Number.isFinite(raw.priceDiff) ? raw.priceDiff : newPrice - oldPrice;
      byBarIndex.set(raw.barIndex, {
        ...raw,
        timestampUtc: ts,
        oldPrice,
        newPrice,
        priceDiff,
        priceBasis: raw.priceBasis ?? (strictEntry ? 'same_timestamp' : 'adjacent_bar_legacy'),
      });
    }
  }

  // 2. Derive rolls automatically from bar contract transitions, roll flags, and dataset.rollEvents
  if (config.isolateContractRolls !== false) {
    for (let i = 1; i < filteredBars.length; i++) {
      if (byBarIndex.has(i)) continue;
      const prevBar = filteredBars[i - 1];
      const bar = filteredBars[i];
      const contractChanged = Boolean(
        prevBar.contractCode && bar.contractCode && prevBar.contractCode !== bar.contractCode
      );
      const flagged = Boolean(bar.isRollBoundary);
      const matchedEvent = findMatchingRollEvent(
        i,
        bar,
        bar.rollFromContract || prevBar.contractCode,
        bar.contractCode
      );

      if (!contractChanged && !flagged && !matchedEvent) continue;
      if (
        !contractChanged &&
        !flagged &&
        matchedEvent &&
        matchedEvent.dateUtc !== bar.timestampUtc &&
        !(fullDatasetAligned && matchedEvent.barIndex === i)
      ) {
        continue;
      }

      const fromContract = bar.rollFromContract || prevBar.contractCode || matchedEvent?.fromContract || 'PREV';
      const toContract = bar.contractCode || matchedEvent?.toContract || 'NEXT';

      const eventSignalsSameTs = Boolean(
        matchedEvent &&
          (matchedEvent.priceBasis === 'same_timestamp' ||
            'oldPriceAtRoll' in matchedEvent ||
            'newPriceAtRoll' in matchedEvent)
      );
      const useSameTs = requireSameTsGlobal || eventSignalsSameTs;

      let oldPrice: number | undefined;
      let newPrice: number | undefined;
      let priceBasis: 'same_timestamp' | 'adjacent_bar_legacy' = 'adjacent_bar_legacy';

      if (useSameTs) {
        priceBasis = 'same_timestamp';
        const hasOldAtRollKey = matchedEvent !== undefined && 'oldPriceAtRoll' in matchedEvent;
        const hasNewAtRollKey = matchedEvent !== undefined && 'newPriceAtRoll' in matchedEvent;

        oldPrice = hasOldAtRollKey
          ? matchedEvent!.oldPriceAtRoll
          : lookupPairedPrice(fromContract, bar.timestampUtc);
        newPrice = hasNewAtRollKey
          ? matchedEvent!.newPriceAtRoll
          : opts?.contractBarsByCode
          ? lookupPairedPrice(toContract, bar.timestampUtc)
          : lookupPairedPrice(toContract, bar.timestampUtc) ??
            (bar.contractCode === toContract ? bar.open : undefined);
      } else {
        // Legacy compatibility path only when no same-timestamp data or strict flag is present.
        // If a RollEvent explicitly carries an invalid/missing price, fail instead of silently guessing.
        const evHasOldKey = matchedEvent !== undefined && 'previousClose' in matchedEvent;
        const evHasNewKey = matchedEvent !== undefined && 'newOpen' in matchedEvent;
        oldPrice = evHasOldKey ? matchedEvent!.previousClose : prevBar.close;
        newPrice = evHasNewKey ? matchedEvent!.newOpen : bar.open;
      }

      if (!isValidPx(oldPrice)) {
        errors.push(
          useSameTs
            ? `Roll ${fromContract} -> ${toContract} at ${bar.timestampUtc} is missing a same-timestamp old contract price for ${fromContract} (got ${String(oldPrice)}). Both contracts must be priced at the same timestamp.`
            : `Roll ${fromContract} -> ${toContract} at bar ${i} (${bar.timestampUtc}) is missing a valid old contract price (got ${String(oldPrice)}).`
        );
        continue;
      }
      if (!isValidPx(newPrice)) {
        errors.push(
          useSameTs
            ? `Roll ${fromContract} -> ${toContract} at ${bar.timestampUtc} is missing a same-timestamp new contract price for ${toContract} (got ${String(newPrice)}). Both contracts must be priced at the same timestamp.`
            : `Roll ${fromContract} -> ${toContract} at bar ${i} (${bar.timestampUtc}) is missing a valid new contract price (got ${String(newPrice)}).`
        );
        continue;
      }

      const priceDiff = newPrice - oldPrice;
      byBarIndex.set(i, {
        barIndex: i,
        timestampUtc: bar.timestampUtc,
        fromContract,
        toContract,
        oldPrice,
        newPrice,
        priceDiff,
        priceBasis,
        rule: matchedEvent?.rule ?? dataset.rollRule ?? dataset.rollMethodology,
      });
    }
  }

  return {
    schedule: Array.from(byBarIndex.values()).sort((a, b) => a.barIndex - b.barIndex),
    errors,
  };
}

export function buildRollScheduleFromData(
  filteredBars: Bar[],
  dataset: DatasetManifest,
  config: BacktestConfig,
  opts?: RollScheduleBuildOptions
): RollScheduleEntry[] {
  return validateAndBuildRollSchedule(filteredBars, dataset, config, opts).schedule;
}

function getDecimalPlaces(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 2;
  const s = step.toString();
  if (s.includes('e-')) {
    const [base, exp] = s.split('e-');
    const frac = base.includes('.') ? base.split('.')[1].length : 0;
    return frac + parseInt(exp, 10);
  }
  return s.includes('.') ? s.split('.')[1].length : 0;
}

function roundToStep(price: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return price;
  const decimals = getDecimalPlaces(step);
  const rounded = Math.round(price / step) * step;
  return Number(rounded.toFixed(decimals));
}

function parseRolloverHm(value?: string): { hour: number; minute: number } {
  if (!value || !value.includes(':')) return { hour: 0, minute: 0 };
  const [hStr, mStr] = value.split(':');
  const hour = Number(hStr);
  const minute = Number(mStr);
  return {
    hour: Number.isFinite(hour) && hour >= 0 && hour <= 23 ? Math.floor(hour) : 0,
    minute: Number.isFinite(minute) && minute >= 0 && minute <= 59 ? Math.floor(minute) : 0,
  };
}

function parseWeekdayIndex(weekday?: string): number {
  const norm = (weekday || 'Wed').trim().toLowerCase().slice(0, 3);
  switch (norm) {
    case 'sun': return 0;
    case 'mon': return 1;
    case 'tue': return 2;
    case 'wed': return 3;
    case 'thu': return 4;
    case 'fri': return 5;
    case 'sat': return 6;
    default: return 3; // Wednesday default
  }
}

/**
 * Count swap rollover nights strictly within (fromMs, toMs] in UTC (server time).
 * On the rollover whose preceding UTC day matches tripleSwapDayIndex (e.g. Wed->Thu 00:00),
 * 3 nights are charged instead of 1.
 */
function countRolloverNights(
  fromMs: number,
  toMs: number,
  rolloverHour: number,
  rolloverMinute: number,
  tripleSwapDayIndex: number
): number {
  if (toMs <= fromMs) return 0;
  let nights = 0;
  const cursor = new Date(fromMs);
  cursor.setUTCHours(rolloverHour, rolloverMinute, 0, 0);
  if (cursor.getTime() <= fromMs) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  while (cursor.getTime() <= toMs) {
    const rolloverMs = cursor.getTime();
    const precedingDay = new Date(rolloverMs - 60_000).getUTCDay();
    nights += precedingDay === tripleSwapDayIndex ? 3 : 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return nights;
}

function validateCfdVolume(qty: number, instrument: Instrument): string | null {
  if (!Number.isFinite(qty) || qty <= 0) {
    return `Invalid CFD volume ${qty}: must be a positive number.`;
  }
  if (instrument.volumeMin !== undefined && instrument.volumeMin > 0 && qty < instrument.volumeMin - 1e-9) {
    return `CFD volume ${qty} is below volumeMin (${instrument.volumeMin}).`;
  }
  if (instrument.volumeMax !== undefined && instrument.volumeMax > 0 && qty > instrument.volumeMax + 1e-9) {
    return `CFD volume ${qty} exceeds volumeMax (${instrument.volumeMax}).`;
  }
  if (instrument.volumeStep !== undefined && instrument.volumeStep > 0) {
    const step = instrument.volumeStep;
    const nearest = Math.round(qty / step) * step;
    const tol = Math.max(1e-9, step * 1e-6);
    if (Math.abs(nearest - qty) > tol) {
      return `CFD volume ${qty} is not a multiple of volumeStep (${step}).`;
    }
  }
  return null;
}

export interface RunBacktestOptions {
  runId?: string;
  label?: string;
  strategy: Strategy;
  version: StrategyVersion;
  dataset: DatasetManifest;
  instrument: Instrument;
  bars: Bar[];
  config: BacktestConfig;
  compiledFnOverride?: CompiledStrategyFn;
  splitTag?: 'FULL' | 'IS' | 'VAL' | 'OOS';
  shouldCancel?: () => boolean;
  onProgress?: (processed: number, total: number) => void;
  /** Optional partial fill hook used in golden reconciliation verification. */
  partialFillAtBar?: { barIndex: number; fillQty: number };
  /** Sealed holdout lock to enforce — prevents reading reserved tail bars unless explicitly unsealed. */
  holdoutLock?: HoldoutLockState | null;
  /** Explicit override permitted only when viewing an unsealed, logged holdout evaluation. */
  allowHoldoutEvaluation?: boolean;
  /** Require both expiring and new contract prices at the exact roll timestamp. */
  requireSameTimestampRollPrices?: boolean;
  /** Optional per-contract bar series map used to resolve both roll legs at the exact same timestamp. */
  contractBarsByCode?: Record<string, Bar[]>;
}

export interface RunBacktestOutput {
  summary: BacktestRunSummary;
  artifacts: BacktestRunArtifacts;
}

function classifyVolatility(bars: Bar[], idx: number): 'low' | 'normal' | 'high' {
  if (idx < 25) return 'normal';
  const curTr = bars[idx].high - bars[idx].low;
  let sum = 0;
  for (let i = idx - 20; i < idx; i++) sum += bars[i].high - bars[i].low;
  const avg = sum / 20;
  if (avg <= 0) return 'normal';
  if (curTr > avg * 1.45) return 'high';
  if (curTr < avg * 0.65) return 'low';
  return 'normal';
}

export function runBacktest(opts: RunBacktestOptions): RunBacktestOutput {
  const {
    strategy,
    version,
    dataset,
    instrument,
    config,
    splitTag = 'FULL',
    shouldCancel,
    onProgress,
    partialFillAtBar,
  } = opts;

  const runId = opts.runId || makeId('RB');
  const startedAtUtc = new Date().toISOString();

  // Enforce sealed holdout BEFORE date filtering so strategy code never sees reserved tail bars.
  const holdoutSealedEnforced = Boolean(opts.holdoutLock?.sealed && !opts.allowHoldoutEvaluation);
  const availableBars = holdoutSealedEnforced
    ? filterBarsExcludingHoldout(opts.bars, opts.holdoutLock)
    : opts.bars;
  const holdoutExcludedCount = opts.bars.length - availableBars.length;

  // Filter bars by configured date range & session filter
  const startMs = config.startDateUtc ? Date.parse(config.startDateUtc) : -Infinity;
  const endMs = config.endDateUtc ? Date.parse(config.endDateUtc) : Infinity;
  const filteredBars = availableBars.filter((b) => {
    const ms = Date.parse(b.timestampUtc);
    if (Number.isFinite(startMs) && ms < startMs) return false;
    if (Number.isFinite(endMs) && ms > endMs) return false;
    if (config.sessionFilter === 'RTH' && b.sessionId !== 'RTH') return false;
    return true;
  });

  if (holdoutSealedEnforced && filteredBars.length === 0 && opts.bars.length > availableBars.length) {
    const emptyMetrics = computePerformanceMetrics(
      [],
      [],
      config,
      dataset.timeframe,
      0,
      0,
      0,
      dataset.sourceType === 'synthetic'
    );
    const errMsg = `Holdout Lock is sealed for ${dataset.name}: requested date range falls inside the reserved final ${opts.holdoutLock!.holdoutPct}%. Unseal explicitly (logged) in Analytics → CONFIDENCE to evaluate the holdout.`;
    emptyMetrics.warnings.push(errMsg);
    return {
      summary: {
        id: runId,
        label: opts.label || `${strategy.name} · ${instrument.symbol} (${dataset.timeframe})`,
        strategyId: strategy.id,
        strategyName: strategy.name,
        strategyVersionId: version.id,
        strategyVersion: version.version,
        strategyCodeHash: version.codeHash,
        datasetId: dataset.id,
        datasetName: dataset.name,
        datasetFingerprint: dataset.fingerprint,
        sourceType: dataset.sourceType,
        instrumentId: instrument.id,
        symbol: instrument.symbol,
        timeframe: dataset.timeframe,
        executionTiming: config.executionTiming,
        config: { ...config, params: { ...config.params } },
        engineVersion: ENGINE_VERSION,
        status: 'failed',
        startedAtUtc,
        completedAtUtc: new Date().toISOString(),
        barsProcessed: 0,
        totalBars: 0,
        metrics: emptyMetrics,
        splitTag,
        errorMessage: errMsg,
      },
      artifacts: {
        runId,
        orderEvents: [],
        fills: [],
        trades: [],
        equityCurve: [],
        signals: [],
        decisionLog: [{ timestampUtc: startedAtUtc, barIndex: 0, action: 'HOLDOUT_BLOCKED', reason: errMsg }],
      },
    };
  }

  // Compile strategy unless overridden (used by deterministic golden tests)
  let strategyFn: CompiledStrategyFn | null = opts.compiledFnOverride || null;
  let compileError: string | null = null;
  if (!strategyFn && version.spec) {
    try {
      strategyFn = compileUnifiedStrategySpec(version.spec, {
        tickSize: getEffectiveSpecTickSize(instrument),
        isCfd: instrument.assetClass === 'cfd',
      });
    } catch (specErr) {
      compileError = specErr instanceof Error ? specErr.message : String(specErr);
    }
  } else if (!strategyFn) {
    const compiled = compileStrategyCode(version.code);
    if (!compiled.fn || compiled.errors.length > 0) {
      compileError = compiled.errors.join(' | ');
    } else {
      strategyFn = compiled.fn;
    }
  }

  const orderEvents: OrderEvent[] = [];
  const fills: Fill[] = [];
  const trades: Trade[] = [];
  const equityCurve: EquitySnapshot[] = [];
  const signals: BacktestRunArtifacts['signals'] = [];
  const decisionLog: BacktestRunArtifacts['decisionLog'] = [];

  const emitOrderEvent = (
    orderId: string,
    eventTimeUtc: string,
    eventType: OrderEvent['eventType'],
    side: OrderSide,
    orderType: OrderType,
    quantity: number,
    price: number,
    tag: string,
    reason: string
  ) => {
    orderEvents.push({
      id: `${runId}-OE-${orderEvents.length + 1}`,
      runId,
      orderId,
      eventTimeUtc,
      eventType,
      side,
      orderType,
      quantity,
      price,
      tag,
      reason,
    });
  };

  if (compileError || !strategyFn || filteredBars.length === 0) {
    const emptyMetrics = computePerformanceMetrics(
      [],
      [],
      config,
      dataset.timeframe,
      0,
      0,
      0,
      dataset.sourceType === 'synthetic'
    );
    return {
      summary: {
        id: runId,
        label: opts.label || `${strategy.name} · ${dataset.symbol}`,
        strategyId: strategy.id,
        strategyName: strategy.name,
        strategyVersionId: version.id,
        strategyVersion: version.version,
        strategyCodeHash: version.codeHash,
        datasetId: dataset.id,
        datasetName: dataset.name,
        datasetFingerprint: dataset.fingerprint,
        sourceType: dataset.sourceType,
        provider: dataset.provider ?? (dataset.sourceType === 'synthetic' ? 'synthetic' : undefined),
        datasetCode: dataset.datasetCode,
        contractSymbol: dataset.contractSymbol,
        rollRule: dataset.rollRule ?? dataset.rollMethodology,
        rollEventsCount: dataset.rollEvents?.length ?? 0,
        downloadedAtUtc: dataset.downloadedAtUtc ?? dataset.importedAtUtc,
        fileHash: dataset.fileHash ?? dataset.fingerprint,
        instrumentId: instrument.id,
        symbol: instrument.symbol,
        timeframe: dataset.timeframe,
        executionTiming: config.executionTiming,
        spreadSource: instrument.assetClass === 'cfd' ? (config.spreadSource ?? 'bar') : undefined,
        spreadMultiplier: instrument.assetClass === 'cfd' ? (config.spreadMultiplier ?? 1.0) : undefined,
        config: { ...config, params: { ...config.params } },
        engineVersion: ENGINE_VERSION,
        status: 'failed',
        startedAtUtc,
        completedAtUtc: new Date().toISOString(),
        barsProcessed: 0,
        totalBars: filteredBars.length,
        metrics: emptyMetrics,
        splitTag,
        errorMessage: compileError || 'No bars matched the selected date range and session filter.',
      },
      artifacts: { runId, orderEvents, fills, trades, equityCurve, signals, decisionLog },
    };
  }

  // Scaled-integer ledger state (exact cents)
  let cashCents = toCents(config.initialCapital);
  let realisedPnlGrossCents = 0;
  let totalCostsCents = 0;
  let totalSwapCents = 0;
  let peakEquityCents = cashCents;

  const isCfd = instrument.assetClass === 'cfd';
  const cfdContractSize = instrument.contractSize ?? 0;
  const cfdPointSize = config.tickSizeOverride ?? instrument.pointSize ?? instrument.tickSize;
  const cfdCommPerLotPerSide = instrument.commissionPerLotPerSide ?? 0;
  const cfdSwapLong = instrument.swapLongPerLotPerNight ?? 0;
  const cfdSwapShort = instrument.swapShortPerLotPerNight ?? 0;
  const cfdLeverage = instrument.leverage ?? 0;
  const cfdStopOutLevelPct = instrument.stopOutLevelPercent;
  const spreadSource = config.spreadSource ?? 'bar';
  const spreadMultiplier = config.spreadMultiplier ?? 1.0;
  const rolloverHm = parseRolloverHm(instrument.rolloverTimeServer);
  const tripleSwapDayIndex = parseWeekdayIndex(instrument.tripleSwapWeekday);
  let prevBarTimeMs: number | null = null;
  let stopOutPending = false;

  const posBox: { current: ActivePosition | null } = { current: null };
  let pendingOrders: PendingOrder[] = [];
  let workingOrders: PendingOrder[] = [];
  const strategyState: Record<string, any> = {};
  const adjustedBars: Bar[] = [];

  let currentDayKey = '';
  let dayRealisedNetCents = 0;
  let dayTradesCount = 0;
  let dayHalted = false;
  let consecutiveLossesDay = 0;
  let consecutiveLossesRun = 0;
  let dailyLossHaltCount = 0;
  let ambiguousBarsCount = 0;
  let orderCounter = 0;
  let status: RunStatus = 'completed';
  let errorMessage: string | undefined;
  let barsProcessed = 0;

  const baseMultiplier = isCfd ? cfdContractSize : (config.multiplierOverride ?? instrument.multiplier);
  const baseTickSize = isCfd ? cfdPointSize : (config.tickSizeOverride ?? instrument.tickSize);
  let activeMultiplier = baseMultiplier;
  let activeTickSize = baseTickSize;
  const commPerSideCents = toCents(config.commissionPerSide);
  const exchFeePerSideCents = toCents(config.exchangeFeePerSide);

  const rollBuild = isCfd
    ? { schedule: [] as RollScheduleEntry[], errors: [] as string[] }
    : validateAndBuildRollSchedule(filteredBars, dataset, config, {
        requireSameTimestampRollPrices: opts.requireSameTimestampRollPrices,
        contractBarsByCode: opts.contractBarsByCode,
      });
  const rollScheduleList = rollBuild.schedule;
  const rollScheduleMap = new Map<number, RollScheduleEntry>(
    rollScheduleList.map((entry) => [entry.barIndex, entry])
  );

  // Pre-backtest Data & Roll Gate: block serious errors loudly, warn on minor ones, never repair silently.
  const dataGate = runPreBacktestDataGate({
    bars: filteredBars,
    dataset,
    instrument,
    config,
    rollSchedule: rollScheduleList,
    rollErrors: rollBuild.errors,
    tickSize: baseTickSize,
  });

  if (dataGate.blocked) {
    const emptyMetrics = computePerformanceMetrics(
      [],
      [],
      config,
      dataset.timeframe,
      0,
      0,
      0,
      dataset.sourceType === 'synthetic'
    );
    const errMsg = dataGate.errors.join(' | ');
    emptyMetrics.reconciled = false;
    emptyMetrics.warnings.push(...dataGate.errors, ...dataGate.warnings);
    emptyMetrics.healthReport = buildRunHealthReport({
      dataGate,
      blocked: true,
      dataset,
      holdoutEnforced: holdoutSealedEnforced && holdoutExcludedCount > 0,
      holdoutExcludedCount,
    });
    return {
      summary: {
        id: runId,
        label: opts.label || `${strategy.name} · ${instrument.symbol} (${dataset.timeframe})`,
        strategyId: strategy.id,
        strategyName: strategy.name,
        strategyVersionId: version.id,
        strategyVersion: version.version,
        strategyCodeHash: version.codeHash,
        datasetId: dataset.id,
        datasetName: dataset.name,
        datasetFingerprint: dataset.fingerprint,
        sourceType: dataset.sourceType,
        provider: dataset.provider ?? (dataset.sourceType === 'synthetic' ? 'synthetic' : undefined),
        datasetCode: dataset.datasetCode,
        contractSymbol: dataset.contractSymbol,
        rollRule: dataset.rollRule ?? dataset.rollMethodology,
        rollEventsCount: rollScheduleList.length > 0 ? rollScheduleList.length : (dataset.rollEvents?.length ?? 0),
        rollSchedule: rollScheduleList.length > 0 ? rollScheduleList : undefined,
        downloadedAtUtc: dataset.downloadedAtUtc ?? dataset.importedAtUtc,
        fileHash: dataset.fileHash ?? dataset.fingerprint,
        instrumentId: instrument.id,
        symbol: instrument.symbol,
        timeframe: dataset.timeframe,
        executionTiming: config.executionTiming,
        spreadSource: isCfd ? spreadSource : undefined,
        spreadMultiplier: isCfd ? spreadMultiplier : undefined,
        config: { ...config, params: { ...config.params } },
        engineVersion: ENGINE_VERSION,
        status: 'failed',
        startedAtUtc,
        completedAtUtc: new Date().toISOString(),
        barsProcessed: 0,
        totalBars: filteredBars.length,
        metrics: emptyMetrics,
        splitTag,
        errorMessage: errMsg,
      },
      artifacts: {
        runId,
        orderEvents: [],
        fills: [],
        trades: [],
        equityCurve: [],
        signals: [],
        decisionLog: [
          ...rollBuild.errors.map((reason) => ({
            timestampUtc: startedAtUtc,
            barIndex: 0,
            action: 'ROLL_PRICE_MISSING',
            reason,
          })),
          ...dataGate.errors
            .filter((e) => !rollBuild.errors.includes(e))
            .map((reason) => ({
              timestampUtc: startedAtUtc,
              barIndex: 0,
              action: 'DATA_GATE_BLOCKED',
              reason,
            })),
        ],
      },
    };
  }

  const getActiveContractSpec = (_barIdx: number) => {
    if (isCfd) {
      return { multiplier: cfdContractSize, tickSize: cfdPointSize };
    }
    return { multiplier: activeMultiplier, tickSize: activeTickSize };
  };

  const getBarSpread = (bar: Bar): number => {
    if (!isCfd) return 0;
    const recorded: number | null =
      bar.spread !== undefined
        ? bar.spread
        : bar.spreadPoints !== undefined
        ? bar.spreadPoints * cfdPointSize
        : bar.ask !== undefined && bar.bid !== undefined
        ? Math.max(0, bar.ask - bar.bid)
        : 0;
    return resolveEffectiveCfdSpread(recorded, {
      spreadSource,
      fixedSpread: config.fixedSpread,
      spreadFloor: config.spreadFloor,
      spreadMultiplier,
    });
  };

  const applySlippage = (rawPrice: number, side: OrderSide, tickSize: number): { fillPrice: number; slipTicks: number } => {
    const slips = Math.max(0, config.slippageTicks);
    const delta = side === 'buy' ? slips * tickSize : -slips * tickSize;
    return {
      fillPrice: isCfd ? roundToStep(rawPrice + delta, tickSize) : roundToTick(rawPrice + delta, tickSize),
      slipTicks: slips,
    };
  };

  const calcUnrealisedCents = (markPrice: number): number => {
    const pos = posBox.current;
    if (!pos) return 0;
    if (isCfd) {
      const diff = pos.side === 'long' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
      return Math.round(diff * pos.entryMultiplier * pos.qty * 100);
    }
    return futuresGrossPnlCents(
      pos.entryPrice,
      markPrice,
      pos.qty,
      pos.side,
      pos.entryTickSize,
      pos.entryMultiplier
    );
  };

  const checkStopOutAtPrice = (liqPrice: number, bar: Bar, barIdx: number, forceCloseNow: boolean) => {
    if (!isCfd || cfdStopOutLevelPct === undefined || !posBox.current) return;
    const pos = posBox.current;
    if (pos.usedMargin <= 0) return;
    const equityNow = fromCents(cashCents + calcUnrealisedCents(liqPrice));
    const marginLevelPct = (equityNow / pos.usedMargin) * 100;
    if (marginLevelPct <= cfdStopOutLevelPct + 1e-9) {
      decisionLog.push({
        timestampUtc: bar.timestampUtc,
        barIndex: barIdx,
        action: 'STOP_OUT',
        reason: `Margin level ${marginLevelPct.toFixed(2)}% <= stop-out level ${cfdStopOutLevelPct}% (equity $${equityNow.toFixed(2)}, margin $${pos.usedMargin.toFixed(2)}).`,
      });
      if (forceCloseNow) {
        const oid = `${runId}-ORD-${++orderCounter}`;
        closePositionLeg(pos.qty, bar.close, bar, barIdx, 'STOP_OUT', false, oid, 'STOP_OUT', false);
        stopOutPending = false;
      } else {
        stopOutPending = true;
      }
    }
  };

  const closePositionLeg = (
    closeQty: number,
    rawExitPrice: number,
    bar: Bar,
    barIdx: number,
    exitReason: string,
    isAmbiguous: boolean,
    orderId: string,
    tag: string,
    priceIsAlreadySideAdjusted = false
  ) => {
    const position = posBox.current;
    if (!position || closeQty <= 0) return;
    const qtyToClose = Math.min(closeQty, position.qty);
    const exitSide: OrderSide = position.side === 'long' ? 'sell' : 'buy';
    const spread = getBarSpread(bar);
    const sideAdjustedExit =
      isCfd && !priceIsAlreadySideAdjusted && exitSide === 'buy'
        ? rawExitPrice + spread
        : rawExitPrice;
    const { fillPrice, slipTicks } = applySlippage(sideAdjustedExit, exitSide, position.entryTickSize);
    const tickValCents = Math.round(position.entryTickSize * position.entryMultiplier * 100);
    const exitCommCents = isCfd
      ? Math.round(cfdCommPerLotPerSide * qtyToClose * 100)
      : commPerSideCents * qtyToClose;
    const exitExchCents = isCfd ? 0 : exchFeePerSideCents * qtyToClose;
    const exitSlipCents = slipTicks * tickValCents * qtyToClose;
    const exitTotalFeeCents = exitCommCents + exitExchCents;

    // Pro-rata entry costs for partial exits
    const fraction = qtyToClose / position.qty;
    const entryCommAlloc = Math.round(position.entryCommissionCents * fraction);
    const entryExchAlloc = Math.round(position.entryExchangeFeeCents * fraction);
    const entrySlipAlloc = Math.round(position.entrySlippageCents * fraction);
    const swapAllocCents = isCfd ? Math.round(position.accumulatedSwapCents * fraction) : 0;

    const grossCents = isCfd
      ? Math.round(
          (position.side === 'long' ? fillPrice - position.entryPrice : position.entryPrice - fillPrice) *
            position.entryMultiplier *
            qtyToClose *
            100
        )
      : futuresGrossPnlCents(
          position.entryPrice,
          fillPrice,
          qtyToClose,
          position.side,
          position.entryTickSize,
          position.entryMultiplier
        );
    const totalFeeCents = entryCommAlloc + entryExchAlloc + exitCommCents + exitExchCents;
    const totalSlipCents = entrySlipAlloc + exitSlipCents;
    const netCents = grossCents - totalFeeCents + swapAllocCents;

    // Note: fillPrice already includes slippage, so cash updates by gross (at fillPrice) minus explicit fees.
    // Swap was already posted to cashCents at each rollover boundary.
    cashCents += grossCents - exitTotalFeeCents;
    realisedPnlGrossCents += grossCents;
    totalCostsCents += exitTotalFeeCents;
    dayRealisedNetCents += grossCents - totalFeeCents;
    if (netCents < 0) {
      consecutiveLossesDay += 1;
      consecutiveLossesRun += 1;
    } else if (netCents > 0) {
      consecutiveLossesDay = 0;
      consecutiveLossesRun = 0;
    }

    fills.push({
      id: `${runId}-F-${fills.length + 1}`,
      runId,
      orderId,
      timestampUtc: bar.timestampUtc,
      side: exitSide,
      quantity: qtyToClose,
      price: fillPrice,
      commission: fromCents(exitCommCents),
      exchangeFee: fromCents(exitExchCents),
      slippageCurrency: fromCents(exitSlipCents),
      totalFee: fromCents(exitTotalFeeCents),
      tag,
    });

    emitOrderEvent(
      orderId,
      bar.timestampUtc,
      qtyToClose < position.qty ? 'partially_filled' : 'filled',
      exitSide,
      'market',
      qtyToClose,
      fillPrice,
      tag,
      exitReason
    );

    const pts = position.side === 'long' ? fillPrice - position.entryPrice : position.entryPrice - fillPrice;
    const holdingBars = Math.max(0, barIdx - position.entryBarIndex);
    const holdingMinutes = Math.max(
      0,
      Math.round((Date.parse(bar.timestampUtc) - Date.parse(position.entryTimeUtc)) / 60_000)
    );
    const et = getEasternParts(position.entryTimeUtc);
    const maeCurr = position.maePoints * position.entryMultiplier * qtyToClose;
    const mfeCurr = position.mfePoints * position.entryMultiplier * qtyToClose;
    const rMult =
      position.plannedRiskCurrency && position.plannedRiskCurrency > 0
        ? fromCents(netCents) / (position.plannedRiskCurrency * (qtyToClose / position.qty))
        : null;

    trades.push({
      id: `${runId}-T-${trades.length + 1}`,
      runId,
      instrumentId: instrument.id,
      symbol: position.entrySymbol,
      side: position.side,
      entryTimeUtc: position.entryTimeUtc,
      exitTimeUtc: bar.timestampUtc,
      entryPrice: position.entryPrice,
      exitPrice: fillPrice,
      quantity: qtyToClose,
      grossPnl: fromCents(grossCents),
      commission: fromCents(entryCommAlloc + exitCommCents),
      exchangeFee: fromCents(entryExchAlloc + exitExchCents),
      slippageCost: fromCents(totalSlipCents),
      ...(isCfd ? { swap: fromCents(swapAllocCents) } : {}),
      totalFees: fromCents(totalFeeCents),
      netPnl: fromCents(netCents),
      points: Number(pts.toFixed(isCfd ? Math.max(4, getDecimalPlaces(position.entryTickSize)) : 4)),
      maePoints: Number(position.maePoints.toFixed(isCfd ? Math.max(4, getDecimalPlaces(position.entryTickSize)) : 4)),
      mfePoints: Number(position.mfePoints.toFixed(isCfd ? Math.max(4, getDecimalPlaces(position.entryTickSize)) : 4)),
      maeCurrency: Number(maeCurr.toFixed(2)),
      mfeCurrency: Number(mfeCurr.toFixed(2)),
      rMultiple: rMult !== null ? Number(rMult.toFixed(3)) : null,
      holdingBars,
      holdingMinutes,
      exitReason,
      ambiguousBar: position.ambiguousBar || isAmbiguous,
      entryHourEt: et.hour,
      weekday: et.weekday,
      sessionId: bar.sessionId,
      volatilityRegime: position.volatilityRegime,
    });

    signals.push({
      timeSec: bar.timeSec,
      timestampUtc: bar.timestampUtc,
      type: 'exit',
      price: fillPrice,
      label: `${exitReason} (${fromCents(netCents) >= 0 ? '+' : ''}$${fromCents(netCents).toFixed(0)})`,
    });

    if (qtyToClose >= position.qty) {
      posBox.current = null;
    } else {
      posBox.current = {
        ...position,
        qty: position.qty - qtyToClose,
        entryCommissionCents: position.entryCommissionCents - entryCommAlloc,
        entryExchangeFeeCents: position.entryExchangeFeeCents - entryExchAlloc,
        entrySlippageCents: position.entrySlippageCents - entrySlipAlloc,
        accumulatedSwapCents: position.accumulatedSwapCents - swapAllocCents,
        usedMargin: position.usedMargin * (1 - fraction),
      };
    }
  };

  const openPositionLeg = (
    side: 'long' | 'short',
    qty: number,
    rawEntryPrice: number,
    bar: Bar,
    barIdx: number,
    stopLossPrice: number | undefined,
    takeProfitPrice: number | undefined,
    orderId: string,
    tag: string,
    reason: string,
    orderType: OrderType = 'market',
    stopLossPoints?: number,
    takeProfitPoints?: number,
    breakevenTriggerPoints?: number,
    priceIsAlreadySideAdjusted = false,
    mgmtExtras?: {
      breakevenOffsetTicks?: number;
      trailingStopPoints?: number;
      trailingActivatePoints?: number;
      maxHoldingBars?: number;
      partialExitTargets?: Array<{ triggerPoints: number; fraction: number; tag?: string }>;
    }
  ) => {
    const { multiplier, tickSize } = getActiveContractSpec(barIdx);
    const entrySide: OrderSide = side === 'long' ? 'buy' : 'sell';
    const spread = getBarSpread(bar);
    const sideAdjustedEntry =
      isCfd && !priceIsAlreadySideAdjusted && entrySide === 'buy'
        ? rawEntryPrice + spread
        : rawEntryPrice;
    const { fillPrice, slipTicks } = applySlippage(sideAdjustedEntry, entrySide, tickSize);
    const tickValCents = Math.round(tickSize * multiplier * 100);
    const commCents = isCfd
      ? Math.round(cfdCommPerLotPerSide * qty * 100)
      : commPerSideCents * qty;
    const exchCents = isCfd ? 0 : exchFeePerSideCents * qty;
    const slipCents = slipTicks * tickValCents * qty;
    const entryFeeCents = commCents + exchCents;

    cashCents -= entryFeeCents;
    totalCostsCents += entryFeeCents;
    dayTradesCount += 1;

    fills.push({
      id: `${runId}-F-${fills.length + 1}`,
      runId,
      orderId,
      timestampUtc: bar.timestampUtc,
      side: entrySide,
      quantity: qty,
      price: fillPrice,
      commission: fromCents(commCents),
      exchangeFee: fromCents(exchCents),
      slippageCurrency: fromCents(slipCents),
      totalFee: fromCents(entryFeeCents),
      tag,
    });

    emitOrderEvent(orderId, bar.timestampUtc, 'filled', entrySide, orderType, qty, fillPrice, tag, reason);

    // Point-based brackets resolve from ACTUAL post-slippage entry fillPrice
    const rawStop =
      stopLossPoints !== undefined && Number.isFinite(stopLossPoints) && stopLossPoints > 0
        ? side === 'long'
          ? fillPrice - stopLossPoints
          : fillPrice + stopLossPoints
        : stopLossPrice;
    const rawTarget =
      takeProfitPoints !== undefined && Number.isFinite(takeProfitPoints) && takeProfitPoints > 0
        ? side === 'long'
          ? fillPrice + takeProfitPoints
          : fillPrice - takeProfitPoints
        : takeProfitPrice;
    const roundedStop =
      rawStop !== undefined ? (isCfd ? roundToStep(rawStop, tickSize) : roundToTick(rawStop, tickSize)) : undefined;
    const roundedTarget =
      rawTarget !== undefined ? (isCfd ? roundToStep(rawTarget, tickSize) : roundToTick(rawTarget, tickSize)) : undefined;
    const validBeTrigger =
      breakevenTriggerPoints !== undefined && Number.isFinite(breakevenTriggerPoints) && breakevenTriggerPoints > 0
        ? breakevenTriggerPoints
        : undefined;
    const plannedRisk =
      roundedStop !== undefined ? Math.abs(fillPrice - roundedStop) * multiplier * qty : null;
    const usedMargin = isCfd ? calcCfdRequiredMargin(cfdContractSize, fillPrice, qty, cfdLeverage) : 0;

    posBox.current = {
      side,
      qty,
      entryPrice: fillPrice,
      entryTimeUtc: bar.timestampUtc,
      entryBarIndex: barIdx,
      stopLossPrice: roundedStop,
      takeProfitPrice: roundedTarget,
      breakevenTriggerPoints: validBeTrigger,
      breakevenOffsetTicks: mgmtExtras?.breakevenOffsetTicks,
      breakevenArmed: false,
      stopIsBreakeven: false,
      trailingStopPoints:
        mgmtExtras?.trailingStopPoints && mgmtExtras.trailingStopPoints > 0
          ? mgmtExtras.trailingStopPoints
          : undefined,
      trailingActivatePoints: mgmtExtras?.trailingActivatePoints,
      trailingArmed:
        mgmtExtras?.trailingStopPoints && mgmtExtras.trailingStopPoints > 0
          ? !(mgmtExtras.trailingActivatePoints && mgmtExtras.trailingActivatePoints > 0)
          : false,
      maxHoldingBars:
        mgmtExtras?.maxHoldingBars && mgmtExtras.maxHoldingBars > 0
          ? Math.floor(mgmtExtras.maxHoldingBars)
          : undefined,
      partialExitTargets: mgmtExtras?.partialExitTargets?.map((t) => ({ ...t, hit: false })),
      initialQty: qty,
      addOnsUsed: 0,
      plannedRiskCurrency: plannedRisk,
      entryCommissionCents: commCents,
      entryExchangeFeeCents: exchCents,
      entrySlippageCents: slipCents,
      maePoints: 0,
      mfePoints: 0,
      entryMultiplier: multiplier,
      entryTickSize: tickSize,
      entrySymbol: bar.contractCode || instrument.symbol,
      volatilityRegime: classifyVolatility(filteredBars, barIdx),
      ambiguousBar: false,
      accumulatedSwapCents: 0,
      usedMargin,
    };

    signals.push({
      timeSec: bar.timeSec,
      timestampUtc: bar.timestampUtc,
      type: side === 'long' ? 'long_entry' : 'short_entry',
      price: fillPrice,
      label: tag,
    });
  };

  const executeOrder = (order: PendingOrder, bar: Bar, barIdx: number, rawBasePrice: number) => {
    const qtyToFill =
      partialFillAtBar && partialFillAtBar.barIndex === barIdx
        ? Math.min(order.qty, partialFillAtBar.fillQty)
        : order.qty;

    if (order.action === 'flat') {
      if (posBox.current) {
        closePositionLeg(posBox.current.qty, rawBasePrice, bar, barIdx, order.reason || 'Flat exit', false, order.orderId, order.tag);
      }
      return;
    }

    if (order.action === 'partial_exit') {
      if (posBox.current) {
        closePositionLeg(qtyToFill, rawBasePrice, bar, barIdx, order.reason || 'Partial exit', false, order.orderId, order.tag);
      }
      return;
    }

    const desiredSide: 'long' | 'short' = order.side === 'buy' ? 'long' : 'short';
    if (posBox.current && posBox.current.side === desiredSide) {
      // Optional deterministic scale-in ONLY when explicitly enabled on order
      if (order.allowScaleIn && (posBox.current.addOnsUsed ?? 0) < (order.maxAddOns ?? 1)) {
        const cur = posBox.current;
        const { multiplier, tickSize } = getActiveContractSpec(barIdx);
        const sideAdj = isCfd && order.side === 'buy' ? rawBasePrice + getBarSpread(bar) : rawBasePrice;
        const { fillPrice, slipTicks } = applySlippage(sideAdj, order.side, tickSize);
        const tickValCents = Math.round(tickSize * multiplier * 100);
        const commCents = isCfd ? Math.round(cfdCommPerLotPerSide * qtyToFill * 100) : commPerSideCents * qtyToFill;
        const exchCents = isCfd ? 0 : exchFeePerSideCents * qtyToFill;
        const slipCents = slipTicks * tickValCents * qtyToFill;
        cashCents -= commCents + exchCents;
        totalCostsCents += commCents + exchCents;
        const newQty = cur.qty + qtyToFill;
        const avgPx = (cur.entryPrice * cur.qty + fillPrice * qtyToFill) / newQty;
        cur.qty = newQty;
        cur.entryPrice = avgPx;
        cur.entryCommissionCents += commCents;
        cur.entryExchangeFeeCents += exchCents;
        cur.entrySlippageCents += slipCents;
        cur.addOnsUsed = (cur.addOnsUsed ?? 0) + 1;
        cur.usedMargin += isCfd ? calcCfdRequiredMargin(cfdContractSize, fillPrice, qtyToFill, cfdLeverage) : 0;
        fills.push({
          id: `${runId}-F-${fills.length + 1}`,
          runId,
          orderId: order.orderId,
          timestampUtc: bar.timestampUtc,
          side: order.side,
          quantity: qtyToFill,
          price: fillPrice,
          commission: fromCents(commCents),
          exchangeFee: fromCents(exchCents),
          slippageCurrency: fromCents(slipCents),
          totalFee: fromCents(commCents + exchCents),
          tag: `${order.tag}_ADDON`,
        });
        emitOrderEvent(order.orderId, bar.timestampUtc, 'filled', order.side, order.orderType, qtyToFill, fillPrice, `${order.tag}_ADDON`, `Scale-in #${cur.addOnsUsed}`);
        return;
      }
      // Scale-in ignored for single-leg deterministic MVP unless reversed
      emitOrderEvent(order.orderId, bar.timestampUtc, 'cancelled', order.side, order.orderType, order.qty, rawBasePrice, order.tag, 'Already positioned in same direction.');
      return;
    }

    if (posBox.current && posBox.current.side !== desiredSide) {
      closePositionLeg(posBox.current.qty, rawBasePrice, bar, barIdx, 'Reversal exit', false, order.orderId, 'REVERSAL');
    }

    // Re-check risk limit before opening
    if (dayHalted) {
      emitOrderEvent(order.orderId, bar.timestampUtc, 'rejected', order.side, order.orderType, order.qty, rawBasePrice, order.tag, 'Daily loss limit triggered.');
      return;
    }
    if (config.maxTradesPerDay > 0 && dayTradesCount >= config.maxTradesPerDay) {
      emitOrderEvent(order.orderId, bar.timestampUtc, 'rejected', order.side, order.orderType, order.qty, rawBasePrice, order.tag, `Max trades/day (${config.maxTradesPerDay}) reached.`);
      return;
    }
    const maxCons = config.maxConsecutiveLosses ?? 0;
    if (maxCons > 0) {
      const consCount = (config.consecutiveLossScope ?? 'day') === 'run' ? consecutiveLossesRun : consecutiveLossesDay;
      if (consCount >= maxCons) {
        emitOrderEvent(order.orderId, bar.timestampUtc, 'rejected', order.side, order.orderType, order.qty, rawBasePrice, order.tag, `Max consecutive losses (${maxCons}) reached.`);
        return;
      }
    }
    if ((config.allowedWeekdays && config.allowedWeekdays.length > 0) || config.entryWindowStart || config.entryWindowEnd) {
      const zc = getZonedClockParts(bar.timestampUtc, config.windowTimezone ?? 'America/New_York');
      if (config.allowedWeekdays && config.allowedWeekdays.length > 0 && !config.allowedWeekdays.includes(zc.weekday)) {
        emitOrderEvent(order.orderId, bar.timestampUtc, 'rejected', order.side, order.orderType, order.qty, rawBasePrice, order.tag, `Blocked by weekday filter (${zc.weekday}).`);
        return;
      }
      const wsMin = config.entryWindowStart ? parseClockToMinutes(config.entryWindowStart) : null;
      const weMin = config.entryWindowEnd ? parseClockToMinutes(config.entryWindowEnd) : null;
      if ((wsMin !== null && zc.minutesOfDay < wsMin) || (weMin !== null && zc.minutesOfDay > weMin)) {
        emitOrderEvent(order.orderId, bar.timestampUtc, 'rejected', order.side, order.orderType, order.qty, rawBasePrice, order.tag, `Blocked by entry window (${config.entryWindowStart ?? '00:00'}–${config.entryWindowEnd ?? '23:59'}).`);
        return;
      }
    }
    if (config.macroBlackoutRules && config.macroBlackoutRules.length > 0) {
      const macroCheck = isInMacroBlackout(bar.timestampUtc, config.macroBlackoutRules);
      if (macroCheck.blocked) {
        emitOrderEvent(order.orderId, bar.timestampUtc, 'rejected', order.side, order.orderType, order.qty, rawBasePrice, order.tag, `Macro blackout (${macroCheck.eventLabel} · ${macroCheck.action}).`);
        return;
      }
    }

    openPositionLeg(
      desiredSide,
      qtyToFill,
      rawBasePrice,
      bar,
      barIdx,
      order.stopLossPrice,
      order.takeProfitPrice,
      order.orderId,
      order.tag,
      order.reason,
      order.orderType,
      order.stopLossPoints,
      order.takeProfitPoints,
      order.breakevenTriggerPoints,
      false,
      {
        breakevenOffsetTicks: order.breakevenOffsetTicks,
        trailingStopPoints: order.trailingStopPoints,
        trailingActivatePoints: order.trailingActivatePoints,
        maxHoldingBars: order.maxHoldingBars,
        partialExitTargets: order.partialExitTargets,
      }
    );
  };

  const benchBasePrice = filteredBars[0].close;

  // Main chronological event loop
  for (let i = 0; i < filteredBars.length; i++) {
    if (shouldCancel && shouldCancel()) {
      status = 'cancelled';
      errorMessage = `Run cancelled by user at bar ${i} of ${filteredBars.length}. Partial artifacts preserved.`;
      break;
    }

    const bar = filteredBars[i];
    const barMs = Date.parse(bar.timestampUtc);
    let barSpread = 0;
    try {
      barSpread = getBarSpread(bar);
    } catch (spreadErr) {
      status = 'failed';
      errorMessage = spreadErr instanceof Error ? spreadErr.message : String(spreadErr);
      decisionLog.push({
        timestampUtc: bar.timestampUtc,
        barIndex: i,
        action: 'SPREAD_ERROR',
        reason: errorMessage,
      });
      break;
    }
    barsProcessed = i + 1;
    const { dateKey } = getEasternParts(bar.timestampUtc);
    if (dateKey !== currentDayKey) {
      currentDayKey = dateKey;
      dayRealisedNetCents = 0;
      dayTradesCount = 0;
      dayHalted = false;
      consecutiveLossesDay = 0;
    }

    // Step 0 (CFD): accrue overnight swap at each crossed rolloverTimeServer (UTC)
    if (isCfd && posBox.current && prevBarTimeMs !== null) {
      const sp = posBox.current;
      const fromMs = Math.max(prevBarTimeMs, Date.parse(sp.entryTimeUtc));
      const nights = countRolloverNights(
        fromMs,
        barMs,
        rolloverHm.hour,
        rolloverHm.minute,
        tripleSwapDayIndex
      );
      if (nights > 0) {
        const rate = sp.side === 'long' ? cfdSwapLong : cfdSwapShort;
        const swapCents = Math.round(rate * sp.qty * nights * 100);
        sp.accumulatedSwapCents += swapCents;
        cashCents += swapCents;
        totalSwapCents += swapCents;
        dayRealisedNetCents += swapCents;
        decisionLog.push({
          timestampUtc: bar.timestampUtc,
          barIndex: i,
          action: 'SWAP_CHARGED',
          reason: `Rollover swap: ${nights} night(s) x ${rate.toFixed(2)} x ${sp.qty} lot(s) = $${fromCents(swapCents).toFixed(2)}.`,
        });
      }
    }

    // Step 0b (CFD): execute pending STOP_OUT liquidation at the next available open price
    if (isCfd && stopOutPending && posBox.current) {
      stopOutPending = false;
      const oid = `${runId}-ORD-${++orderCounter}`;
      closePositionLeg(posBox.current.qty, bar.open, bar, i, 'STOP_OUT', false, oid, 'STOP_OUT', false);
    }

    // Contract roll schedule handling for futures (derived from data + optional explicit schedule):
    // - At each roll timestamp: close old contract at oldPrice, reopen new contract at newPrice at the SAME timestamp,
    //   charging costs (commission, exchange fee, slippage) on BOTH legs.
    // - Shift active stop-loss and take-profit prices by priceDiff (newPrice - oldPrice).
    // - Back-adjust prior indicator history by +priceDiff (difference-adjusted, zero look-ahead) while all fills stay unadjusted.
    const rollEntry = !isCfd ? rollScheduleMap.get(i) : undefined;
    if (rollEntry) {
      const fromCode = rollEntry.fromContract;
      const toCode = rollEntry.toContract;
      const oldPrice = rollEntry.oldPrice;
      const newPrice = rollEntry.newPrice;
      const priceDiff = rollEntry.priceDiff;

      // Cancel stale pending/working orders placed on the expiring contract's price scale
      for (const stale of [...pendingOrders, ...workingOrders]) {
        emitOrderEvent(
          stale.orderId,
          bar.timestampUtc,
          'cancelled',
          stale.side,
          stale.orderType,
          stale.qty,
          stale.limitOrStopPrice ?? oldPrice,
          stale.tag,
          `Cancelled on contract roll (${fromCode} -> ${toCode}).`
        );
      }
      pendingOrders = [];
      workingOrders = [];

      // Difference-adjust all historical bars strictly prior to this roll bar (zero look-ahead)
      if (priceDiff !== 0 && adjustedBars.length > 0) {
        const adj = (px: number) => Number((px + priceDiff).toFixed(10));
        for (let j = 0; j < adjustedBars.length; j++) {
          const b = adjustedBars[j];
          adjustedBars[j] = {
            ...b,
            open: adj(b.open),
            high: adj(b.high),
            low: adj(b.low),
            close: adj(b.close),
          };
        }
      }

      if (posBox.current) {
        const rp = posBox.current;
        const prevQty = rp.qty;
        const prevSide = rp.side;
        const prevBeTrigger = rp.breakevenTriggerPoints;
        const prevBeArmed = rp.breakevenArmed;
        const prevStopIsBe = rp.stopIsBreakeven;
        const shiftedStop = rp.stopLossPrice !== undefined ? rp.stopLossPrice + priceDiff : undefined;
        const shiftedTarget = rp.takeProfitPrice !== undefined ? rp.takeProfitPrice + priceDiff : undefined;

        const oidClose = `${runId}-ORD-${++orderCounter}`;
        closePositionLeg(
          prevQty,
          oldPrice,
          bar,
          i,
          `Contract roll close (${fromCode} -> ${toCode}; gap excluded)`,
          false,
          oidClose,
          'ROLL_CLOSE'
        );

        // Apply contract specification change (if any) before opening the new contract leg
        if (rollEntry.multiplier !== undefined) activeMultiplier = rollEntry.multiplier;
        if (rollEntry.tickSize !== undefined) activeTickSize = rollEntry.tickSize;

        const oidOpen = `${runId}-ORD-${++orderCounter}`;
        openPositionLeg(
          prevSide,
          prevQty,
          newPrice,
          bar,
          i,
          shiftedStop,
          shiftedTarget,
          oidOpen,
          'ROLL_OPEN',
          `Contract roll reopen (${fromCode} -> ${toCode}; brackets shifted by ${priceDiff >= 0 ? '+' : ''}${priceDiff.toFixed(4)})`
        );

        if (posBox.current) {
          posBox.current.breakevenTriggerPoints = prevBeTrigger;
          posBox.current.breakevenArmed = prevBeArmed;
          posBox.current.stopIsBreakeven = prevStopIsBe;
          if (toCode && toCode !== 'NEXT') {
            posBox.current.entrySymbol = toCode;
          }
        }
      } else {
        if (rollEntry.multiplier !== undefined) activeMultiplier = rollEntry.multiplier;
        if (rollEntry.tickSize !== undefined) activeTickSize = rollEntry.tickSize;
      }

      decisionLog.push({
        timestampUtc: bar.timestampUtc,
        barIndex: i,
        action: 'ROLL_EVENT',
        reason: `Contract rolled ${fromCode} -> ${toCode} (oldPrice=${oldPrice.toFixed(4)}, newPrice=${newPrice.toFixed(4)}, priceDiff=${priceDiff >= 0 ? '+' : ''}${priceDiff.toFixed(4)}). Closed & reopened at same timestamp with costs on both legs; prior bars difference-adjusted.`,
      });
    }

    // Append current active-contract bar unadjusted so ctx.bar and adjustedBars[i] match live fill scale
    adjustedBars.push(bar);

    // Step 1: Execute pending next-bar-open market orders before checking intrabar levels
    if (pendingOrders.length > 0 && config.executionTiming === 'next_bar_open') {
      const toProcess = pendingOrders;
      pendingOrders = [];
      for (const ord of toProcess) {
        executeOrder(ord, bar, i, bar.open);
        if (isCfd && posBox.current) {
          const liqOpen = posBox.current.side === 'long' ? bar.open : bar.open + barSpread;
          checkStopOutAtPrice(liqOpen, bar, i, i === filteredBars.length - 1);
        }
      }
    }

    // Step 1b: Evaluate resting limit & stop entry orders with conservative fill/gap rules
    if (workingOrders.length > 0) {
      const stillWorking: PendingOrder[] = [];
      const { tickSize } = getActiveContractSpec(i);
      for (const ord of workingOrders) {
        if (ord.expiresAtBarIndex !== undefined && i > ord.expiresAtBarIndex) {
          emitOrderEvent(
            ord.orderId,
            bar.timestampUtc,
            'expired',
            ord.side,
            ord.orderType,
            ord.qty,
            ord.limitOrStopPrice ?? bar.open,
            ord.tag,
            `Unfilled after ${ord.timeInForceBars ?? 5} bars (TIF expired).`
          );
          continue;
        }
        const level = ord.limitOrStopPrice !== undefined ? roundToTick(ord.limitOrStopPrice, tickSize) : undefined;
        if (level === undefined) {
          emitOrderEvent(ord.orderId, bar.timestampUtc, 'rejected', ord.side, ord.orderType, ord.qty, bar.open, ord.tag, 'Missing limitOrStopPrice on working order.');
          continue;
        }
        let triggered = false;
        let fillBase = level;
        if (ord.orderType === 'limit') {
          if (ord.side === 'buy') {
            if (bar.open <= level) {
              triggered = true;
              fillBase = bar.open; // Price improvement on gap down past buy limit
            } else if (bar.low <= level) {
              triggered = true;
              fillBase = level;
            }
          } else {
            if (bar.open >= level) {
              triggered = true;
              fillBase = bar.open; // Price improvement on gap up past sell limit
            } else if (bar.high >= level) {
              triggered = true;
              fillBase = level;
            }
          }
        } else if (ord.orderType === 'stop') {
          if (ord.side === 'buy') {
            if (bar.open >= level) {
              triggered = true;
              fillBase = bar.open; // Gap-through buy stop fills at worse open
            } else if (bar.high >= level) {
              triggered = true;
              fillBase = level;
            }
          } else {
            if (bar.open <= level) {
              triggered = true;
              fillBase = bar.open; // Gap-through sell stop fills at worse open
            } else if (bar.low <= level) {
              triggered = true;
              fillBase = level;
            }
          }
        }
        if (triggered) {
          executeOrder(ord, bar, i, fillBase);
        } else {
          stillWorking.push(ord);
        }
      }
      workingOrders = stillWorking;
    }

    // Step 2: Update MAE/MFE & check protective stop / target intrabar (including gap-through-stop!)
    const activePos = posBox.current;
    if (activePos) {
      const fav =
        activePos.side === 'long' ? bar.high - activePos.entryPrice : activePos.entryPrice - bar.low;
      const adv =
        activePos.side === 'long' ? activePos.entryPrice - bar.low : bar.high - activePos.entryPrice;
      if (fav > activePos.mfePoints) activePos.mfePoints = fav;
      if (adv > activePos.maePoints) activePos.maePoints = adv;

      let hitStop = false;
      let hitTarget = false;
      let stopFillPrice = activePos.stopLossPrice ?? bar.close;
      let targetFillPrice = activePos.takeProfitPrice ?? bar.close;

      if (activePos.stopLossPrice !== undefined) {
        if (activePos.side === 'long') {
          if (bar.open <= activePos.stopLossPrice) {
            hitStop = true;
            stopFillPrice = bar.open; // Gap-through stop fills at worse open price!
          } else if (bar.low <= activePos.stopLossPrice) {
            hitStop = true;
            stopFillPrice = activePos.stopLossPrice;
          }
        } else {
          const sOpen = isCfd ? bar.open + barSpread : bar.open;
          const sHigh = isCfd ? bar.high + barSpread : bar.high;
          if (sOpen >= activePos.stopLossPrice) {
            hitStop = true;
            stopFillPrice = sOpen;
          } else if (sHigh >= activePos.stopLossPrice) {
            hitStop = true;
            stopFillPrice = activePos.stopLossPrice;
          }
        }
      }

      if (activePos.takeProfitPrice !== undefined) {
        if (activePos.side === 'long') {
          if (bar.open >= activePos.takeProfitPrice) {
            hitTarget = true;
            targetFillPrice = bar.open;
          } else if (bar.high >= activePos.takeProfitPrice) {
            hitTarget = true;
            targetFillPrice = activePos.takeProfitPrice;
          }
        } else {
          const tOpen = isCfd ? bar.open + barSpread : bar.open;
          const tLow = isCfd ? bar.low + barSpread : bar.low;
          if (tOpen <= activePos.takeProfitPrice) {
            hitTarget = true;
            targetFillPrice = tOpen;
          } else if (tLow <= activePos.takeProfitPrice) {
            hitTarget = true;
            targetFillPrice = activePos.takeProfitPrice;
          }
        }
      }

      let closedThisBar = false;
      if (hitStop && hitTarget) {
        closedThisBar = true;
        ambiguousBarsCount++;
        activePos.ambiguousBar = true;
        const oid = `${runId}-ORD-${++orderCounter}`;
        if (config.ambiguousBarRule === 'target_first') {
          closePositionLeg(activePos.qty, targetFillPrice, bar, i, 'Target (ambiguous bar: target_first)', true, oid, 'TARGET_AMB', isCfd);
        } else if (activePos.stopIsBreakeven) {
          closePositionLeg(activePos.qty, stopFillPrice, bar, i, 'BE_STOP', true, oid, 'BE_STOP', isCfd);
        } else {
          const reason =
            config.ambiguousBarRule === 'mark_ambiguous'
              ? 'Stop (ambiguous bar flagged conservative)'
              : 'Stop (ambiguous same-bar: stop_first)';
          closePositionLeg(activePos.qty, stopFillPrice, bar, i, reason, true, oid, 'STOP_AMB', isCfd);
        }
      } else if (hitStop) {
        closedThisBar = true;
        const isGap = stopFillPrice !== activePos.stopLossPrice;
        const oid = `${runId}-ORD-${++orderCounter}`;
        if (activePos.stopIsBreakeven) {
          closePositionLeg(
            activePos.qty,
            stopFillPrice,
            bar,
            i,
            'BE_STOP',
            false,
            oid,
            'BE_STOP',
            isCfd
          );
          if (isGap) {
            decisionLog.push({
              timestampUtc: bar.timestampUtc,
              barIndex: i,
              action: 'BE_STOP',
              reason: `Gap-through breakeven stop filled at open ${stopFillPrice.toFixed(2)} (moved stop ${activePos.stopLossPrice?.toFixed(2)}).`,
            });
          }
        } else {
          closePositionLeg(
            activePos.qty,
            stopFillPrice,
            bar,
            i,
            isGap ? 'Gap-through stop fill' : 'Protective stop-loss',
            false,
            oid,
            'STOP_LOSS',
            isCfd
          );
        }
      } else if (hitTarget) {
        closedThisBar = true;
        const oid = `${runId}-ORD-${++orderCounter}`;
        closePositionLeg(activePos.qty, targetFillPrice, bar, i, 'Protective take-profit', false, oid, 'TAKE_PROFIT', isCfd);
      }

      // Breakeven arming check: runs ONLY if position remains open after bar's original stop/target check.
      // Effective from the NEXT bar only; never moves stop in a worse direction.
      if (
        !closedThisBar &&
        posBox.current &&
        !posBox.current.breakevenArmed &&
        posBox.current.breakevenTriggerPoints !== undefined
      ) {
        const curP = posBox.current;
        const beTrigger = curP.breakevenTriggerPoints!;
        const triggerPx =
          curP.side === 'long'
            ? curP.entryPrice + beTrigger
            : curP.entryPrice - beTrigger;
        const reached =
          curP.side === 'long' ? bar.high + 1e-9 >= triggerPx : bar.low - 1e-9 <= triggerPx;
        if (reached) {
          curP.breakevenArmed = true;
          const canMoveToBe =
            curP.stopLossPrice === undefined ||
            (curP.side === 'long'
              ? curP.entryPrice > curP.stopLossPrice
              : curP.entryPrice < curP.stopLossPrice);
          if (canMoveToBe) {
            const beOffPts = (curP.breakevenOffsetTicks ?? 0) * curP.entryTickSize;
            const rawBePx = curP.side === 'long' ? curP.entryPrice + beOffPts : curP.entryPrice - beOffPts;
            curP.stopLossPrice = isCfd ? roundToStep(rawBePx, curP.entryTickSize) : roundToTick(rawBePx, curP.entryTickSize);
            curP.stopIsBreakeven = true;
          }
          decisionLog.push({
            timestampUtc: bar.timestampUtc,
            barIndex: i,
            action: 'BE_ARMED',
            reason: `Breakeven armed at ${bar.timestampUtc} (trigger ${triggerPx.toFixed(2)}); stop ${canMoveToBe ? `moved to ${curP.stopLossPrice?.toFixed(2)}` : 'kept (already tighter)'} effective next bar.`,
          });
        }
      }

      // Optional deterministic partial exit targets (only runs when configured; zero look-ahead)
      if (!closedThisBar && posBox.current && posBox.current.partialExitTargets) {
        const targets = posBox.current.partialExitTargets;
        for (const pt of targets) {
          const livePos = posBox.current;
          if (pt.hit || !livePos) continue;
          const ptPx = livePos.side === 'long' ? livePos.entryPrice + pt.triggerPoints : livePos.entryPrice - pt.triggerPoints;
          const ptHit = livePos.side === 'long' ? bar.high + 1e-9 >= ptPx : bar.low - 1e-9 <= ptPx;
          if (ptHit) {
            pt.hit = true;
            const baseQty = livePos.initialQty ?? livePos.qty;
            const closeQty = isCfd
              ? Math.min(livePos.qty, Math.max(0.01, Number((baseQty * pt.fraction).toFixed(2))))
              : Math.min(livePos.qty, Math.max(1, Math.floor(baseQty * pt.fraction)));
            if (closeQty > 0 && closeQty < livePos.qty) {
              const oid = `${runId}-ORD-${++orderCounter}`;
              closePositionLeg(closeQty, ptPx, bar, i, pt.tag || 'PARTIAL_TP', false, oid, pt.tag || 'PARTIAL_TP', isCfd);
            } else if (closeQty >= livePos.qty) {
              closedThisBar = true;
              const oid = `${runId}-ORD-${++orderCounter}`;
              closePositionLeg(livePos.qty, ptPx, bar, i, pt.tag || 'PARTIAL_TP', false, oid, pt.tag || 'PARTIAL_TP', isCfd);
            }
          }
        }
      }

      // Optional deterministic trailing stop (updates stop effective NEXT bar only; never loosens stop)
      if (!closedThisBar && posBox.current && posBox.current.trailingStopPoints !== undefined && posBox.current.trailingStopPoints > 0) {
        const curP = posBox.current;
        const tDist = curP.trailingStopPoints!;
        if (!curP.trailingArmed && curP.trailingActivatePoints !== undefined) {
          const actPx = curP.side === 'long' ? curP.entryPrice + curP.trailingActivatePoints : curP.entryPrice - curP.trailingActivatePoints;
          if (curP.side === 'long' ? bar.high + 1e-9 >= actPx : bar.low - 1e-9 <= actPx) {
            curP.trailingArmed = true;
          }
        }
        if (curP.trailingArmed) {
          const candidateRaw = curP.side === 'long' ? bar.high - tDist : bar.low + tDist;
          const candidate = isCfd ? roundToStep(candidateRaw, curP.entryTickSize) : roundToTick(candidateRaw, curP.entryTickSize);
          const improves =
            curP.stopLossPrice === undefined ||
            (curP.side === 'long' ? candidate > curP.stopLossPrice : candidate < curP.stopLossPrice);
          if (improves) {
            curP.stopLossPrice = candidate;
          }
        }
      }

      // Optional deterministic max holding bars exit
      if (!closedThisBar && posBox.current && posBox.current.maxHoldingBars !== undefined) {
        const held = i - posBox.current.entryBarIndex;
        if (held >= posBox.current.maxHoldingBars) {
          closedThisBar = true;
          const oid = `${runId}-ORD-${++orderCounter}`;
          closePositionLeg(posBox.current.qty, bar.close, bar, i, 'Time exit (max bars held)', false, oid, 'TIME_EXIT', isCfd);
        }
      }
    }

    // Step 3: Evaluate daily loss risk gate
    const barCloseMark =
      isCfd && posBox.current && posBox.current.side === 'short' ? bar.close + barSpread : bar.close;
    const unrealNowCents = calcUnrealisedCents(barCloseMark);
    if (
      config.maxDailyLoss > 0 &&
      !dayHalted &&
      fromCents(dayRealisedNetCents + unrealNowCents) <= -Math.abs(config.maxDailyLoss)
    ) {
      dayHalted = true;
      dailyLossHaltCount++;
      decisionLog.push({
        timestampUtc: bar.timestampUtc,
        barIndex: i,
        action: 'RISK_HALT',
        reason: `Daily loss limit ($${config.maxDailyLoss}) breached — halting new entries for ${dateKey}.`,
      });
      if (posBox.current) {
        const oid = `${runId}-ORD-${++orderCounter}`;
        closePositionLeg(posBox.current.qty, bar.close, bar, i, 'Daily loss limit liquidation', false, oid, 'RISK_FLAT');
      }
    }

    // Step 3b: Enforce macro blackout flatten windows (e.g., FOMC release)
    if (posBox.current && config.macroBlackoutRules && config.macroBlackoutRules.length > 0) {
      const macroCheck = isInMacroBlackout(bar.timestampUtc, config.macroBlackoutRules);
      if (macroCheck.blocked && macroCheck.action === 'flatten') {
        const oid = `${runId}-ORD-${++orderCounter}`;
        decisionLog.push({
          timestampUtc: bar.timestampUtc,
          barIndex: i,
          action: 'RISK_HALT',
          reason: `Macro blackout flatten (${macroCheck.eventLabel}) — closing open position.`,
        });
        closePositionLeg(posBox.current.qty, bar.close, bar, i, `Macro blackout flatten (${macroCheck.eventLabel})`, false, oid, 'MACRO_FLAT');
      }
    }

    // Step 3c (CFD): check margin level at close; force-close next bar open (or immediately on last bar)
    if (isCfd && posBox.current && !stopOutPending) {
      const liqClose = posBox.current.side === 'long' ? bar.close : bar.close + barSpread;
      checkStopOutAtPrice(liqClose, bar, i, i === filteredBars.length - 1);
    }

    // Step 4: Call strategy with strictly frozen difference-adjusted historical bars;
    // ctx.bar and all order/fill checks remain on the unadjusted active contract price scale.
    if (i >= version.warmupBars) {
      try {
        const curPos = posBox.current;
        const intent = strategyFn({
          bar,
          barIndex: i,
          bars: Object.freeze(adjustedBars.slice(0, i + 1)),
          positionQty: curPos ? (curPos.side === 'long' ? curPos.qty : -curPos.qty) : 0,
          avgEntryPrice: curPos ? curPos.entryPrice : 0,
          equity: fromCents(cashCents + calcUnrealisedCents(bar.close)),
          dayTradeCount: dayTradesCount,
          pointValue: activeMultiplier,
          symbol: instrument.symbol,
          params: Object.freeze({ ...config.params }),
          state: strategyState,
          helpers: buildStrategyHelpers(adjustedBars, i),
        }) as StrategySignalIntent | null | void;

        if (intent && intent.action) {
          const oid = `${runId}-ORD-${++orderCounter}`;
          const rawQty = intent.quantity ?? config.positionSize;
          const isEntry = intent.action === 'buy' || intent.action === 'sell';
          const orderSide: OrderSide =
            intent.action === 'buy'
              ? 'buy'
              : intent.action === 'sell'
              ? 'sell'
              : curPos?.side === 'long'
              ? 'sell'
              : 'buy';
          const tag =
            intent.action === 'flat'
              ? intent.tag || 'FLAT'
              : intent.action === 'partial_exit'
              ? 'PARTIAL_EXIT'
              : intent.tag || intent.action.toUpperCase();

          // CFD volume validation (do NOT round silently)
          if (isCfd && isEntry) {
            const volErr = validateCfdVolume(rawQty, instrument);
            if (volErr) {
              decisionLog.push({
                timestampUtc: bar.timestampUtc,
                barIndex: i,
                action: 'ORDER_REJECTED',
                reason: volErr,
              });
              emitOrderEvent(oid, bar.timestampUtc, 'rejected', orderSide, intent.orderType || 'market', rawQty, bar.close, tag, volErr);
              throw new Error('__CFD_VOL_REJECTED__');
            }
          }

          const qty = isCfd ? rawQty : Math.max(1, Math.floor(rawQty));

          decisionLog.push({
            timestampUtc: bar.timestampUtc,
            barIndex: i,
            action: `${intent.action.toUpperCase()} (${tag})`,
            reason: intent.reason || 'Strategy signal emitted',
          });

          if (isEntry && dayHalted) {
            emitOrderEvent(oid, bar.timestampUtc, 'rejected', orderSide, 'market', qty, bar.close, tag, 'Blocked by active daily loss limit.');
          } else {
            const orderType = intent.orderType || 'market';
            const isWorkingEntry =
              isEntry &&
              (orderType === 'limit' || orderType === 'stop') &&
              config.executionTiming === 'next_bar_open';
            const tifBars = Math.max(1, Math.floor(intent.timeInForceBars ?? 5));
            const refPrice =
              isWorkingEntry && intent.limitOrStopPrice !== undefined
                ? intent.limitOrStopPrice
                : bar.close;

            emitOrderEvent(oid, bar.timestampUtc, 'created', orderSide, orderType, qty, refPrice, tag, intent.reason || '');
            emitOrderEvent(oid, bar.timestampUtc, 'submitted', orderSide, orderType, qty, refPrice, tag, 'Queued for execution simulator.');
            const ord: PendingOrder = {
              orderId: oid,
              createdAtUtc: bar.timestampUtc,
              action: intent.action,
              side: orderSide,
              orderType,
              qty,
              limitOrStopPrice: intent.limitOrStopPrice,
              stopLossPrice: intent.stopLossPrice,
              takeProfitPrice: intent.takeProfitPrice,
              stopLossPoints: intent.stopLossPoints,
              takeProfitPoints: intent.takeProfitPoints,
              breakevenTriggerPoints: intent.breakevenTriggerPoints,
              breakevenOffsetTicks: intent.breakevenOffsetTicks,
              trailingStopPoints: intent.trailingStopPoints,
              trailingActivatePoints: intent.trailingActivatePoints,
              maxHoldingBars: intent.maxHoldingBars,
              partialExitTargets: intent.partialExitTargets,
              allowScaleIn: intent.allowScaleIn,
              maxAddOns: intent.maxAddOns,
              timeInForceBars: isWorkingEntry ? tifBars : undefined,
              expiresAtBarIndex: isWorkingEntry ? i + tifBars : undefined,
              tag,
              reason: intent.reason || '',
            };
            if (isWorkingEntry) {
              emitOrderEvent(
                oid,
                bar.timestampUtc,
                'working',
                orderSide,
                orderType,
                qty,
                refPrice,
                tag,
                `Resting ${orderType} order active for ${tifBars} bar(s).`
              );
              workingOrders.push(ord);
            } else if (config.executionTiming === 'close_of_bar_fill') {
              executeOrder(ord, bar, i, bar.close);
              if (isCfd && posBox.current) {
                const liqClose = posBox.current.side === 'long' ? bar.close : bar.close + barSpread;
                checkStopOutAtPrice(liqClose, bar, i, i === filteredBars.length - 1);
              }
            } else {
              pendingOrders.push(ord);
            }
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message === '__CFD_VOL_REJECTED__') {
          // Handled cleanly as a logged order rejection; continue simulation.
        } else {
          status = 'failed';
          errorMessage = `Strategy runtime error at bar ${i}: ${err instanceof Error ? err.message : String(err)}`;
          break;
        }
      }
    }

    // Step 5: Record equity & drawdown snapshot
    const eqMark =
      isCfd && posBox.current && posBox.current.side === 'short' ? bar.close + barSpread : bar.close;
    const unrealCents = calcUnrealisedCents(eqMark);
    const equityCents = cashCents + unrealCents;
    if (equityCents > peakEquityCents) peakEquityCents = equityCents;
    const ddCents = Math.max(0, peakEquityCents - equityCents);
    const ddPct = peakEquityCents > 0 ? (ddCents / peakEquityCents) * 100 : 0;
    const benchEq = config.initialCapital * (bar.close / benchBasePrice);
    const endPos = posBox.current;

    equityCurve.push({
      runId,
      timestampUtc: bar.timestampUtc,
      timeSec: bar.timeSec,
      cash: fromCents(cashCents),
      realisedPnl: fromCents(realisedPnlGrossCents - totalCostsCents + totalSwapCents),
      unrealisedPnl: fromCents(unrealCents),
      equity: fromCents(equityCents),
      drawdownAbs: fromCents(ddCents),
      drawdownPct: Number(ddPct.toFixed(4)),
      positionQty: endPos ? (endPos.side === 'long' ? endPos.qty : -endPos.qty) : 0,
      benchmarkEquity: Number(benchEq.toFixed(2)),
    });

    prevBarTimeMs = barMs;

    if (onProgress && i % 100 === 0) {
      onProgress(i + 1, filteredBars.length);
    }
  }

  // Reconcile ledger:
  //   1) Cash check: cash == initialCapital + grossRealisedPnl - totalFees + totalSwap
  //   2) Full-equity check: startingCapital + closedNetPnl + openUnrealisedPnl + otherCashItems == finalEquity
  //      where otherCashItems = openEntryFees (negative) + openSwap
  //   3) Costs-charged-once check: sum(fill.totalFee) == sum(closed trade fees) + abs(openEntryFees)
  const expectedCashCents =
    toCents(config.initialCapital) + realisedPnlGrossCents - totalCostsCents + totalSwapCents;
  const cashDiffCents = cashCents - expectedCashCents;

  const closedGrossCents = trades.reduce((s, t) => s + toCents(t.grossPnl), 0);
  const closedFeesCents = trades.reduce((s, t) => s + toCents(t.commission + t.exchangeFee), 0);
  const closedSlippageCents = trades.reduce((s, t) => s + toCents(t.slippageCost), 0);
  const closedSwapCents = isCfd ? trades.reduce((s, t) => s + toCents(t.swap ?? 0), 0) : 0;
  const closedNetCents = trades.reduce((s, t) => s + toCents(t.netPnl), 0);

  const endOpenPos = posBox.current;
  const lastSnap = equityCurve.length > 0 ? equityCurve[equityCurve.length - 1] : null;
  const openUnrealisedCents = lastSnap ? toCents(lastSnap.unrealisedPnl) : 0;
  const openEntryFeesAbsCents = endOpenPos
    ? endOpenPos.entryCommissionCents + endOpenPos.entryExchangeFeeCents
    : 0;
  const openEntryFeesCents = -openEntryFeesAbsCents;
  const openSwapCents = isCfd && endOpenPos ? endOpenPos.accumulatedSwapCents : 0;
  const otherCashItemsCents = openEntryFeesCents + openSwapCents;

  const finalEquityCents = lastSnap ? toCents(lastSnap.equity) : toCents(config.initialCapital);
  const expectedFinalEquityCents =
    toCents(config.initialCapital) + closedNetCents + openUnrealisedCents + otherCashItemsCents;
  const equityDiffCents = finalEquityCents - expectedFinalEquityCents;

  const fillFeeSumCents = fills.reduce((s, f) => s + toCents(f.totalFee), 0);
  const accountedFeeSumCents = closedFeesCents + openEntryFeesAbsCents;
  const costsChargedOnce = Math.abs(fillFeeSumCents - accountedFeeSumCents) <= 1;

  const reconciliationPassed =
    Math.abs(equityDiffCents) <= 1 && Math.abs(cashDiffCents) <= 1 && costsChargedOnce;
  const reconciliationDiffCents =
    Math.abs(equityDiffCents) >= Math.abs(cashDiffCents) ? equityDiffCents : cashDiffCents;

  const reconciliation: ReconciliationReport = {
    startingCapital: config.initialCapital,
    closedGrossPnl: fromCents(closedGrossCents),
    closedFees: fromCents(closedFeesCents),
    closedSlippage: fromCents(closedSlippageCents),
    closedSwap: fromCents(closedSwapCents),
    closedNetPnl: fromCents(closedNetCents),
    openUnrealisedPnl: fromCents(openUnrealisedCents),
    openEntryFees: fromCents(openEntryFeesCents),
    openSwap: fromCents(openSwapCents),
    otherCashItems: fromCents(otherCashItemsCents),
    finalEquity: fromCents(finalEquityCents),
    expectedFinalEquity: fromCents(expectedFinalEquityCents),
    diffCents: equityDiffCents,
    cashDiffCents,
    fillFeeSum: fromCents(fillFeeSumCents),
    accountedFeeSum: fromCents(accountedFeeSumCents),
    costsChargedOnce,
    hasOpenPosition: Boolean(endOpenPos),
    openPositionQty: endOpenPos ? (endOpenPos.side === 'long' ? endOpenPos.qty : -endOpenPos.qty) : 0,
    passed: reconciliationPassed,
  };

  // Also close any still-open position summary note without silently fabricating exits
  if (posBox.current && status === 'completed') {
    const finalPos = posBox.current;
    decisionLog.push({
      timestampUtc: filteredBars[filteredBars.length - 1].timestampUtc,
      barIndex: filteredBars.length - 1,
      action: 'OPEN_MARK',
      reason: `Position (${finalPos.side} ${finalPos.qty} @ ${finalPos.entryPrice}) remains open at end of test window and is marked to market in final equity.`,
    });
  }

  const metrics = computePerformanceMetrics(
    trades,
    equityCurve,
    config,
    dataset.timeframe,
    ambiguousBarsCount,
    dailyLossHaltCount,
    reconciliationDiffCents,
    dataset.sourceType === 'synthetic'
  );
  metrics.reconciliation = reconciliation;
  metrics.reconciled = reconciliationPassed;
  if (!costsChargedOnce) {
    metrics.warnings.push(
      `Cost accounting discrepancy: fills summed to $${reconciliation.fillFeeSum.toFixed(2)} vs accounted $${reconciliation.accountedFeeSum.toFixed(2)}.`
    );
  }
  if (dataGate.warnings.length > 0) {
    metrics.warnings.push(...dataGate.warnings);
  }
  metrics.healthReport = buildRunHealthReport({
    dataGate,
    reconciliation,
    blocked: false,
    dataset,
    holdoutEnforced: holdoutSealedEnforced && holdoutExcludedCount > 0,
    holdoutExcludedCount,
  });

  // Store canonical daily return statistics (CME trade date for futures, UTC date otherwise)
  // so PSR, DSR, and every logged variant share one identical return series.
  const dailyStats = computeDailyReturnStats(equityCurve, {
    assetClass: instrument.assetClass,
    periodsPerYear: instrument.assetClass === 'cfd' ? null : 250,
  });
  metrics.dailyReturnStats = toDailyReturnStatsSummary(dailyStats);

  if (holdoutSealedEnforced && holdoutExcludedCount > 0) {
    metrics.warnings.push(
      `Holdout Lock enforced: excluded final ${opts.holdoutLock!.holdoutPct}% (${holdoutExcludedCount} bar(s)) from this backtest.`
    );
  }

  if (
    isCfd &&
    dataset.provider === 'dukascopy-node' &&
    spreadSource !== 'fixed' &&
    (config.spreadFloor === undefined || !Number.isFinite(config.spreadFloor))
  ) {
    metrics.warnings.push(
      'Dukascopy feed spread may understate retail spreads. Set a spreadFloor or fixedSpread before trusting live expectations.'
    );
  }

  if (onProgress) onProgress(barsProcessed, filteredBars.length);

  return {
    summary: {
      id: runId,
      label: opts.label || `${strategy.name} · ${instrument.symbol} (${dataset.timeframe})`,
      strategyId: strategy.id,
      strategyName: strategy.name,
      strategyVersionId: version.id,
      strategyVersion: version.version,
      strategyCodeHash: version.codeHash,
      datasetId: dataset.id,
      datasetName: dataset.name,
      datasetFingerprint: dataset.fingerprint,
      sourceType: dataset.sourceType,
      provider: dataset.provider ?? (dataset.sourceType === 'synthetic' ? 'synthetic' : undefined),
      datasetCode: dataset.datasetCode,
      contractSymbol: dataset.contractSymbol,
      rollRule: dataset.rollRule ?? dataset.rollMethodology,
      rollEventsCount: rollScheduleList.length > 0 ? rollScheduleList.length : (dataset.rollEvents?.length ?? 0),
      rollSchedule: rollScheduleList.length > 0 ? rollScheduleList : undefined,
      downloadedAtUtc: dataset.downloadedAtUtc ?? dataset.importedAtUtc,
      fileHash: dataset.fileHash ?? dataset.fingerprint,
      instrumentId: instrument.id,
      symbol: instrument.symbol,
      timeframe: dataset.timeframe,
      executionTiming: config.executionTiming,
      spreadSource: isCfd ? spreadSource : undefined,
      spreadMultiplier: isCfd ? spreadMultiplier : undefined,
      config: { ...config, params: { ...config.params } },
      engineVersion: ENGINE_VERSION,
      status,
      startedAtUtc,
      completedAtUtc: new Date().toISOString(),
      barsProcessed,
      totalBars: filteredBars.length,
      metrics,
      splitTag,
      errorMessage,
    },
    artifacts: {
      runId,
      orderEvents,
      fills,
      trades,
      equityCurve,
      signals,
      decisionLog: decisionLog.slice(0, 500),
    },
  };
}
