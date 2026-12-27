import {
  buildStrategyHelpers,
  CompiledStrategyFn,
  StrategySignalIntent,
} from '../../core/strategies';
import {
  formatCurrency,
  fromCents,
  getEasternParts,
  roundToTick,
  toCents,
} from '../../core/math';
import { isInMacroBlackout, MacroBlackoutRule } from '../../core/macroCalendar';
import {
  Bar,
  DeploymentAuditEvent,
  DeploymentPackage,
  Instrument,
  RiskGatewayEvent,
} from '../../types/quant';
import { calcPositionGrossCents, PaperPosition } from './paperShared';

export interface GatewayCheckResult {
  allow: boolean;
  rule: string;
  observed: string;
  threshold: string;
}

export function evaluateRiskGatewayRule(params: {
  activePkg: DeploymentPackage;
  bar: Bar;
  idx: number;
  intent: StrategySignalIntent;
  isCfd: boolean;
  orderQty: number;
  killSwitchActive: boolean;
  staleFeedInjected: boolean;
  macroRules: MacroBlackoutRule[];
  idempotencySet: Set<string>;
  currentPos: PaperPosition | null;
  dayOrders: number;
  dayRealisedCents: number;
}): GatewayCheckResult {
  const {
    activePkg,
    bar,
    idx,
    intent,
    isCfd,
    orderQty,
    killSwitchActive,
    staleFeedInjected,
    macroRules,
    idempotencySet,
    currentPos,
    dayOrders,
    dayRealisedCents,
  } = params;

  const qty = isCfd
    ? Math.max(0.0001, Number(intent.quantity ?? orderQty))
    : Math.max(1, Math.floor(intent.quantity ?? orderQty));
  const isEntry = intent.action === 'buy' || intent.action === 'sell';
  const idempotencyKey = `${activePkg.packageId}:${idx}:${intent.action}:${qty}`;
  const r = activePkg.riskLimits;

  if (!isEntry) {
    return { allow: true, rule: 'EXIT_PASSTHROUGH', observed: intent.action, threshold: 'allowed' };
  }
  if (killSwitchActive) {
    return { allow: false, rule: 'KILL_SWITCH_LOCK', observed: 'ENGAGED', threshold: 'DISENGAGED' };
  }
  if (staleFeedInjected) {
    return {
      allow: false,
      rule: 'STALE_FEED_GUARD',
      observed: `>${r.staleFeedTimeoutSec}s lag`,
      threshold: `≤${r.staleFeedTimeoutSec}s`,
    };
  }
  const macroCheck = isInMacroBlackout(bar.timestampUtc, macroRules);
  if (macroCheck.blocked) {
    return {
      allow: false,
      rule: 'MACRO_BLACKOUT',
      observed: macroCheck.eventLabel,
      threshold: macroCheck.action === 'flatten' ? 'flatten window' : 'blackout',
    };
  }
  if (idempotencySet.has(idempotencyKey)) {
    return {
      allow: false,
      rule: 'DUPLICATE_ORDER_GUARD',
      observed: idempotencyKey,
      threshold: 'unique',
    };
  }
  if (!r.allowedSymbols.includes(activePkg.symbol)) {
    return {
      allow: false,
      rule: 'SYMBOL_ALLOW_LIST',
      observed: activePkg.symbol,
      threshold: r.allowedSymbols.join(','),
    };
  }
  if (qty > r.maxOrderQty) {
    return {
      allow: false,
      rule: 'MAX_ORDER_QTY',
      observed: `${qty} ct`,
      threshold: `≤${r.maxOrderQty} ct`,
    };
  }
  const projectedQty = (currentPos?.qty ?? 0) + qty;
  if (
    currentPos &&
    currentPos.side === (intent.action === 'buy' ? 'long' : 'short') &&
    projectedQty > r.maxPositionQty
  ) {
    return {
      allow: false,
      rule: 'MAX_POSITION_QTY',
      observed: `${projectedQty} ct`,
      threshold: `≤${r.maxPositionQty} ct`,
    };
  }
  if (dayOrders >= r.maxOrdersPerSession) {
    return {
      allow: false,
      rule: 'MAX_ORDERS_SESSION',
      observed: `${dayOrders}`,
      threshold: `<${r.maxOrdersPerSession}`,
    };
  }
  const unrealCents = currentPos ? calcPositionGrossCents(currentPos, bar.close) : 0;
  const dayPnl = fromCents(dayRealisedCents + unrealCents);
  if (r.maxDailyLoss > 0 && dayPnl <= -Math.abs(r.maxDailyLoss)) {
    return {
      allow: false,
      rule: 'MAX_DAILY_LOSS',
      observed: formatCurrency(dayPnl),
      threshold: `≥-${formatCurrency(r.maxDailyLoss)}`,
    };
  }
  idempotencySet.add(idempotencyKey);
  return {
    allow: true,
    rule: 'PRE_TRADE_OK',
    observed: `${qty} ${activePkg.symbol}`,
    threshold: 'within limits',
  };
}

export interface ReplayMutableState {
  stratState: Record<string, unknown>;
  pos: PaperPosition | null;
  cashCents: number;
  realisedCents: number;
  dayKey: string;
  dayOrders: number;
  dayRealisedCents: number;
  idempotencySet: Set<string>;
  pendingIntent: StrategySignalIntent | null;
}

export interface StepBarResult {
  tradesClosedDelta: number;
  allowedDelta: number;
  blockedDelta: number;
  sessionOrdersReset: boolean;
  sessionOrdersValue: number;
  haltReplay: boolean;
  equity: number;
  label: string;
  close: number;
}

export function executePaperReplayBar(args: {
  pkg: DeploymentPackage;
  compiled: CompiledStrategyFn;
  inst: Instrument;
  bars: Bar[];
  cursorIdx: number;
  orderQty: number;
  isCfd: boolean;
  killSwitchActive: boolean;
  staleFeedInjected: boolean;
  macroRules: MacroBlackoutRule[];
  refs: ReplayMutableState;
  appendAudit: (
    packageId: string,
    eventType: DeploymentAuditEvent['eventType'],
    detail: string,
    ts?: string
  ) => void;
  appendRisk: (evt: Omit<RiskGatewayEvent, 'id'>) => void;
}): StepBarResult {
  const {
    pkg,
    compiled,
    inst,
    bars,
    cursorIdx,
    orderQty,
    isCfd,
    killSwitchActive,
    staleFeedInjected,
    macroRules,
    refs,
    appendAudit,
    appendRisk,
  } = args;

  const bar = bars[cursorIdx];
  const instIsCfd = inst.assetClass === 'cfd';
  const barSpread =
    instIsCfd && typeof bar.spread === 'number' && Number.isFinite(bar.spread)
      ? Math.max(0, bar.spread)
      : 0;
  const feePerSideCents = instIsCfd
    ? toCents(inst.commissionPerLotPerSide ?? 0)
    : toCents(inst.defaultCommissionPerSide + inst.defaultExchangeFeePerSide);

  let tradesClosedDelta = 0;
  let allowedDelta = 0;
  let blockedDelta = 0;
  let sessionOrdersReset = false;
  let haltReplay = false;

  const { dateKey } = getEasternParts(bar.timestampUtc);
  if (refs.dayKey !== dateKey) {
    refs.dayKey = dateKey;
    refs.dayOrders = 0;
    refs.dayRealisedCents = 0;
    sessionOrdersReset = true;
  }

  const closeLeg = (exitPrice: number, reason: string) => {
    const p = refs.pos;
    if (!p) return;
    const grossCents = calcPositionGrossCents(p, exitPrice);
    const feeCents = Math.round(feePerSideCents * p.qty);
    refs.cashCents += grossCents - feeCents;
    refs.realisedCents += grossCents - feeCents;
    refs.dayRealisedCents += grossCents - feeCents;
    refs.pos = null;
    tradesClosedDelta += 1;
    appendAudit(
      pkg.packageId,
      'ORDER_FILLED',
      `Closed ${p.side.toUpperCase()} ${p.qty} ${pkg.symbol} @ ${exitPrice.toFixed(2)} (${reason})`,
      bar.timestampUtc
    );
  };

  if (refs.pendingIntent) {
    const intent = refs.pendingIntent;
    refs.pendingIntent = null;
    const qty = instIsCfd
      ? Math.max(0.0001, Number(intent.quantity ?? orderQty))
      : Math.max(1, Math.floor(intent.quantity ?? orderQty));
    if (intent.action === 'flat' || intent.action === 'partial_exit') {
      if (refs.pos) {
        const exitPx = instIsCfd && refs.pos.side === 'short' ? bar.open + barSpread : bar.open;
        closeLeg(exitPx, intent.reason || 'Signal flat');
      }
    } else {
      const desiredSide: 'long' | 'short' = intent.action === 'buy' ? 'long' : 'short';
      if (refs.pos && refs.pos.side !== desiredSide) {
        const revPx = instIsCfd && refs.pos.side === 'short' ? bar.open + barSpread : bar.open;
        closeLeg(revPx, 'Reversal exit');
      }
      if (!refs.pos) {
        const entryFee = Math.round(feePerSideCents * qty);
        refs.cashCents -= entryFee;
        refs.realisedCents -= entryFee;
        refs.dayRealisedCents -= entryFee;
        refs.dayOrders += 1;
        const rawEntryPx = instIsCfd && desiredSide === 'long' ? bar.open + barSpread : bar.open;
        const pt = instIsCfd ? inst.pointSize ?? inst.tickSize : inst.tickSize;
        refs.pos = {
          side: desiredSide,
          qty,
          entryPrice: roundToTick(rawEntryPx, pt),
          entryTimeUtc: bar.timestampUtc,
          assetClass: instIsCfd ? 'cfd' : 'futures',
          multiplier: inst.multiplier,
          contractSize: inst.contractSize ?? 0,
          tickSize: pt,
          stopLossPrice:
            intent.stopLossPrice !== undefined ? roundToTick(intent.stopLossPrice, pt) : undefined,
          takeProfitPrice:
            intent.takeProfitPrice !== undefined
              ? roundToTick(intent.takeProfitPrice, pt)
              : undefined,
        };
        appendAudit(
          pkg.packageId,
          'ORDER_FILLED',
          `Opened ${desiredSide.toUpperCase()} ${qty} ${pkg.symbol} @ ${refs.pos.entryPrice.toFixed(instIsCfd ? 5 : 2)} (${intent.tag || 'ENTRY'})`,
          bar.timestampUtc
        );
      }
    }
  }

  if (refs.pos) {
    const p = refs.pos;
    const hitStop =
      p.stopLossPrice !== undefined &&
      (p.side === 'long' ? bar.low <= p.stopLossPrice : bar.high >= p.stopLossPrice);
    const hitTarget =
      p.takeProfitPrice !== undefined &&
      (p.side === 'long' ? bar.high >= p.takeProfitPrice : bar.low <= p.takeProfitPrice);
    if (hitStop) {
      const px =
        p.side === 'long'
          ? Math.min(bar.open, p.stopLossPrice!)
          : Math.max(bar.open, p.stopLossPrice!);
      closeLeg(px, 'Protective stop-loss');
    } else if (hitTarget) {
      const px =
        p.side === 'long'
          ? Math.max(bar.open, p.takeProfitPrice!)
          : Math.min(bar.open, p.takeProfitPrice!);
      closeLeg(px, 'Protective take-profit');
    }
  }

  if (refs.pos) {
    const macroCheck = isInMacroBlackout(bar.timestampUtc, macroRules);
    if (macroCheck.blocked && macroCheck.action === 'flatten') {
      const p = refs.pos;
      appendRisk({
        packageId: pkg.packageId,
        timestampUtc: bar.timestampUtc,
        barIndex: cursorIdx,
        idempotencyKey: `${pkg.packageId}:${cursorIdx}:MACRO_FLAT`,
        action: 'BLOCK',
        rule: 'MACRO_BLACKOUT',
        observedValue: macroCheck.eventLabel,
        threshold: 'flatten window',
        intentSummary: `AUTO-FLATTEN ${p.side.toUpperCase()} ${p.qty} ${pkg.symbol}`,
      });
      blockedDelta += 1;
      closeLeg(bar.close, `Macro blackout flatten (${macroCheck.eventLabel})`);
    }
  }

  try {
    const p = refs.pos;
    const intent = compiled({
      bar,
      barIndex: cursorIdx,
      bars: Object.freeze(bars.slice(0, cursorIdx + 1)),
      positionQty: p ? (p.side === 'long' ? p.qty : -p.qty) : 0,
      avgEntryPrice: p ? p.entryPrice : 0,
      equity: fromCents(refs.cashCents),
      dayTradeCount: refs.dayOrders,
      params: Object.freeze({ ...pkg.params }),
      state: refs.stratState,
      helpers: buildStrategyHelpers(bars, cursorIdx),
    }) as StrategySignalIntent | null | void;

    if (intent && intent.action) {
      const check = evaluateRiskGatewayRule({
        activePkg: pkg,
        bar,
        idx: cursorIdx,
        intent,
        isCfd,
        orderQty,
        killSwitchActive,
        staleFeedInjected,
        macroRules,
        idempotencySet: refs.idempotencySet,
        currentPos: refs.pos,
        dayOrders: refs.dayOrders,
        dayRealisedCents: refs.dayRealisedCents,
      });
      const qty = instIsCfd
        ? Math.max(0.0001, Number(intent.quantity ?? orderQty))
        : Math.max(1, Math.floor(intent.quantity ?? orderQty));
      appendRisk({
        packageId: pkg.packageId,
        timestampUtc: bar.timestampUtc,
        barIndex: cursorIdx,
        idempotencyKey: `${pkg.packageId}:${cursorIdx}:${intent.action}`,
        action: check.allow ? 'ALLOW' : 'BLOCK',
        rule: check.rule,
        observedValue: check.observed,
        threshold: check.threshold,
        intentSummary: `${intent.action.toUpperCase()} ${qty} ${pkg.symbol} (${intent.tag || 'SIG'})`,
      });
      if (check.allow) {
        refs.pendingIntent = intent;
        allowedDelta += 1;
        appendAudit(
          pkg.packageId,
          'ORDER_SUBMITTED',
          `Gateway ALLOWED ${intent.action.toUpperCase()} ${qty} ${pkg.symbol}`,
          bar.timestampUtc
        );
      } else {
        blockedDelta += 1;
        appendAudit(
          pkg.packageId,
          'RISK_BLOCKED',
          `Gateway BLOCKED ${intent.action.toUpperCase()} — ${check.rule} (${check.observed})`,
          bar.timestampUtc
        );
      }
    }
  } catch (err) {
    haltReplay = true;
    appendAudit(
      pkg.packageId,
      'RISK_BLOCKED',
      `Runtime error: ${err instanceof Error ? err.message : String(err)}`,
      bar.timestampUtc
    );
  }

  const unrealCents = refs.pos ? calcPositionGrossCents(refs.pos, bar.close) : 0;
  return {
    tradesClosedDelta,
    allowedDelta,
    blockedDelta,
    sessionOrdersReset,
    sessionOrdersValue: refs.dayOrders,
    haltReplay,
    equity: fromCents(refs.cashCents + unrealCents),
    label: bar.timestampUtc.slice(5, 16).replace('T', ' '),
    close: bar.close,
  };
}
