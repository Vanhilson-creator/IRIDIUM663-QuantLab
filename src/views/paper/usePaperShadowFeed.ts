import { useCallback, useEffect, useState } from 'react';
import {
  buildStrategyHelpers,
  compileStrategyCode,
  StrategySignalIntent,
} from '../../core/strategies';
import { makeId } from '../../core/math';
import { isInMacroBlackout, MacroBlackoutRule } from '../../core/macroCalendar';
import { Bar, RiskGatewayLimits, Strategy, StrategyVersion } from '../../types/quant';
import { ShadowDriftStats, ShadowPollEvent } from './paperShared';

interface UsePaperShadowFeedArgs {
  deskMode: 'replay' | 'shadow' | 'scan' | 'live';
  selectedStrategy: Strategy | undefined;
  selectedVersion: StrategyVersion | undefined;
  initialCapital: number;
  orderQty: number;
  limits: RiskGatewayLimits;
  killSwitchActive: boolean;
  staleFeedInjected: boolean;
  macroRules: MacroBlackoutRule[];
  setHeartbeatUtc: React.Dispatch<React.SetStateAction<string>>;
  pushToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function usePaperShadowFeed(args: UsePaperShadowFeedArgs) {
  const {
    deskMode,
    selectedStrategy,
    selectedVersion,
    initialCapital,
    orderQty,
    limits,
    killSwitchActive,
    staleFeedInjected,
    macroRules,
    setHeartbeatUtc,
    pushToast,
  } = args;

  const [shadowSymbol, setShadowSymbol] = useState('SPY');
  const [shadowInterval, setShadowInterval] = useState<'5m' | '15m' | '1h'>('15m');
  const [shadowAutoPoll, setShadowAutoPoll] = useState(false);
  const [shadowPolling, setShadowPolling] = useState(false);
  const [shadowError, setShadowError] = useState<string | null>(null);
  const [shadowStats, setShadowStats] = useState<ShadowDriftStats | null>(null);
  const [shadowLog, setShadowLog] = useState<ShadowPollEvent[]>([]);

  const pollShadowLiveFeed = useCallback(async () => {
    if (!selectedStrategy || !selectedVersion) {
      setShadowError('Select a valid strategy before polling the live market feed.');
      return;
    }
    const { fn, errors } = compileStrategyCode(selectedVersion.code);
    if (!fn || errors.length > 0) {
      setShadowError(`Strategy compile failed: ${errors.join(' | ')}`);
      return;
    }

    setShadowPolling(true);
    setShadowError(null);
    try {
      const range = shadowInterval === '1h' ? '1mo' : '5d';
      const resp = await fetch(
        `/api/market-data?symbol=${encodeURIComponent(shadowSymbol)}&interval=${encodeURIComponent(
          shadowInterval
        )}&range=${encodeURIComponent(range)}`
      );
      const data = await resp.json();
      if (!resp.ok || !Array.isArray(data.bars) || data.bars.length < 30) {
        throw new Error(data.error || `Insufficient live bars returned for ${shadowSymbol}.`);
      }

      const liveBars: Bar[] = data.bars;
      const closedBars = liveBars.length > 3 ? liveBars.slice(0, -1) : liveBars;
      const lastBar = closedBars[closedBars.length - 1];
      const fetchedAtUtc: string = data.fetchedAtUtc || new Date().toISOString();
      const freshnessSec = Math.max(
        0,
        Math.round((Date.now() - Date.parse(lastBar.timestampUtc)) / 1000)
      );

      const state: Record<string, unknown> = {};
      const params = Object.freeze({ ...selectedVersion.defaultParams });
      let simCash = initialCapital;
      let simPos: { side: 'long' | 'short'; qty: number; entryPrice: number } | null = null;
      let signalCount = 0;
      let closedTrades = 0;
      let wins = 0;
      let lastIntent: StrategySignalIntent | null = null;
      const curve: Array<{ label: string; returnPct: number; close: number }> = [];
      const evalStart = Math.max(0, closedBars.length - 220);

      for (let i = 0; i < closedBars.length; i++) {
        const b = closedBars[i];
        const prevSlice = Object.freeze(closedBars.slice(0, i + 1));
        if (i >= evalStart && lastIntent) {
          const pending = lastIntent;
          lastIntent = null;
          if (pending.action === 'flat' || pending.action === 'partial_exit') {
            if (simPos) {
              const unitDiff =
                simPos.side === 'long' ? b.open - simPos.entryPrice : simPos.entryPrice - b.open;
              const pctDiff = unitDiff / simPos.entryPrice;
              const pnl = simCash * 0.25 * pctDiff;
              simCash += pnl;
              closedTrades += 1;
              if (pnl > 0) wins += 1;
              simPos = null;
            }
          } else if (pending.action === 'buy' || pending.action === 'sell') {
            const desiredSide = pending.action === 'buy' ? 'long' : 'short';
            if (simPos && simPos.side !== desiredSide) {
              const unitDiff =
                simPos.side === 'long' ? b.open - simPos.entryPrice : simPos.entryPrice - b.open;
              const pctDiff = unitDiff / simPos.entryPrice;
              const pnl = simCash * 0.25 * pctDiff;
              simCash += pnl;
              closedTrades += 1;
              if (pnl > 0) wins += 1;
              simPos = null;
            }
            if (!simPos) {
              simPos = { side: desiredSide, qty: Math.max(1, orderQty), entryPrice: b.open };
            }
          }
        }

        const intent = fn({
          bar: b,
          barIndex: i,
          bars: prevSlice,
          positionQty: simPos ? (simPos.side === 'long' ? simPos.qty : -simPos.qty) : 0,
          avgEntryPrice: simPos ? simPos.entryPrice : 0,
          equity: simCash,
          dayTradeCount: closedTrades,
          params,
          state,
          helpers: buildStrategyHelpers(closedBars, i),
        }) as StrategySignalIntent | null | void;

        if (intent && intent.action) {
          signalCount += 1;
          lastIntent = intent;
        }

        if (i >= evalStart && (i % 3 === 0 || i === closedBars.length - 1)) {
          const unreal = simPos
            ? simCash *
              0.25 *
              ((simPos.side === 'long' ? b.close - simPos.entryPrice : simPos.entryPrice - b.close) /
                simPos.entryPrice)
            : 0;
          const retPct = ((simCash + unreal - initialCapital) / initialCapital) * 100;
          curve.push({
            label: b.timestampUtc.slice(5, 16).replace('T', ' '),
            returnPct: Number(retPct.toFixed(3)),
            close: b.close,
          });
        }
      }

      const finalUnreal = simPos
        ? simCash *
          0.25 *
          ((simPos.side === 'long'
            ? lastBar.close - simPos.entryPrice
            : simPos.entryPrice - lastBar.close) /
            simPos.entryPrice)
        : 0;
      const shadowReturnPct = ((simCash + finalUnreal - initialCapital) / initialCapital) * 100;
      const shadowWinPct = closedTrades > 0 ? (wins / closedTrades) * 100 : 0;
      const signalRatePer100 = (signalCount / Math.max(1, closedBars.length)) * 100;

      let latestGateway: 'ALLOW' | 'BLOCK' | 'HOLD' = 'HOLD';
      let latestRule = 'NO_ACTIVE_SIGNAL';
      let latestAction = 'HOLD';
      let latestReason = 'No actionable signal on newest closed bar.';

      if (
        lastIntent &&
        (lastIntent.action === 'buy' || lastIntent.action === 'sell' || lastIntent.action === 'flat')
      ) {
        latestAction = lastIntent.action.toUpperCase();
        const isEntry = lastIntent.action === 'buy' || lastIntent.action === 'sell';
        if (!isEntry) {
          latestGateway = 'ALLOW';
          latestRule = 'EXIT_PASSTHROUGH';
          latestReason = lastIntent.reason || 'Risk-reducing exit permitted.';
        } else if (killSwitchActive) {
          latestGateway = 'BLOCK';
          latestRule = 'KILL_SWITCH_LOCK';
          latestReason = 'Emergency kill switch is ENGAGED — entries blocked.';
        } else if (staleFeedInjected) {
          latestGateway = 'BLOCK';
          latestRule = 'STALE_FEED_GUARD';
          latestReason = 'Manual stale-feed fault injected.';
        } else if (isInMacroBlackout(lastBar.timestampUtc, macroRules).blocked) {
          const mc = isInMacroBlackout(lastBar.timestampUtc, macroRules);
          latestGateway = 'BLOCK';
          latestRule = 'MACRO_BLACKOUT';
          latestReason = `Blocked by ${mc.eventLabel} (${mc.action === 'flatten' ? 'flatten' : 'block_entry'} window).`;
        } else if (orderQty > limits.maxOrderQty) {
          latestGateway = 'BLOCK';
          latestRule = 'MAX_ORDER_QTY';
          latestReason = `Order qty ${orderQty} exceeds limit ${limits.maxOrderQty}.`;
        } else {
          latestGateway = 'ALLOW';
          latestRule = 'PRE_TRADE_OK';
          latestReason = `Cleared ${latestAction} ${orderQty} ${shadowSymbol} (shadow mode, no live routing).`;
        }
      }

      setShadowStats({
        symbol: data.symbol || shadowSymbol,
        interval: shadowInterval,
        barCount: closedBars.length,
        lastBarUtc: lastBar.timestampUtc,
        lastClose: lastBar.close,
        fetchedAtUtc,
        freshnessSec,
        signalCount,
        signalRatePer100,
        shadowTrades: closedTrades,
        shadowWinPct,
        shadowReturnPct,
        shadowEquityCurve: curve,
        latestAction,
        latestGateway,
        latestRule,
      });

      setShadowLog((prev) => [
        {
          id: makeId('SHD'),
          polledAtUtc: fetchedAtUtc,
          barTimeUtc: lastBar.timestampUtc,
          symbol: data.symbol || shadowSymbol,
          interval: shadowInterval,
          close: lastBar.close,
          signal: latestAction,
          gateway: latestGateway,
          rule: latestRule,
          reason: latestReason,
          simReturnPct: shadowReturnPct,
        },
        ...prev.slice(0, 79),
      ]);
      setHeartbeatUtc(lastBar.timestampUtc);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setShadowError(msg);
      pushToast(`Shadow feed poll failed: ${msg}`, 'error');
    } finally {
      setShadowPolling(false);
    }
  }, [
    initialCapital,
    killSwitchActive,
    limits.maxOrderQty,
    macroRules,
    orderQty,
    pushToast,
    selectedStrategy,
    selectedVersion,
    setHeartbeatUtc,
    shadowInterval,
    shadowSymbol,
    staleFeedInjected,
  ]);

  useEffect(() => {
    if (deskMode !== 'shadow' || !shadowAutoPoll) return;
    pollShadowLiveFeed();
    const id = window.setInterval(pollShadowLiveFeed, 60_000);
    return () => window.clearInterval(id);
  }, [deskMode, shadowAutoPoll, pollShadowLiveFeed]);

  return {
    shadowSymbol,
    setShadowSymbol,
    shadowInterval,
    setShadowInterval,
    shadowAutoPoll,
    setShadowAutoPoll,
    shadowPolling,
    shadowError,
    shadowStats,
    shadowLog,
    pollShadowLiveFeed,
  };
}
