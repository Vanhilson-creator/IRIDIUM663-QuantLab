import { useCallback, useEffect, useState } from 'react';
import {
  buildStrategyHelpers,
  compileStrategyCode,
  StrategySignalIntent,
} from '../../core/strategies';
import { isInMacroBlackout, MacroBlackoutRule } from '../../core/macroCalendar';
import { Bar, RiskGatewayLimits, Strategy } from '../../types/quant';
import { calcKer14, ScanAlertRow, SHADOW_TICKERS } from './paperShared';

interface UsePaperScannerArgs {
  deskMode: 'replay' | 'shadow' | 'scan' | 'live';
  strategies: Strategy[];
  initialCapital: number;
  orderQty: number;
  limits: RiskGatewayLimits;
  killSwitchActive: boolean;
  staleFeedInjected: boolean;
  macroRules: MacroBlackoutRule[];
}

export function usePaperScanner(args: UsePaperScannerArgs) {
  const {
    deskMode,
    strategies,
    initialCapital,
    orderQty,
    limits,
    killSwitchActive,
    staleFeedInjected,
    macroRules,
  } = args;

  const [scanInterval, setScanInterval] = useState<'5m' | '15m' | '1h'>('15m');
  const [scanRunning, setScanRunning] = useState(false);
  const [scanAuto, setScanAuto] = useState(false);
  const [scanRows, setScanRows] = useState<ScanAlertRow[]>([]);
  const [scanUpdatedUtc, setScanUpdatedUtc] = useState<string>('—');
  const [scanError, setScanError] = useState<string | null>(null);

  const runLiveScanner = useCallback(async () => {
    if (strategies.length === 0) return;
    setScanRunning(true);
    setScanError(null);
    try {
      const compiledStrategies = strategies
        .map((s) => {
          const v = s.versions.find((ver) => ver.id === s.activeVersionId) || s.versions[0];
          if (!v) return null;
          const res = compileStrategyCode(v.code);
          if (!res.fn || res.errors.length > 0) return null;
          return { strategy: s, version: v, fn: res.fn };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const range = scanInterval === '1h' ? '1mo' : '5d';
      const fetched = await Promise.allSettled(
        SHADOW_TICKERS.map(async (sym) => {
          const r = await fetch(
            `/api/market-data?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(
              scanInterval
            )}&range=${encodeURIComponent(range)}`
          );
          const json = await r.json();
          if (!r.ok || !Array.isArray(json.bars) || json.bars.length < 25) {
            throw new Error(json.error || `No bars for ${sym}`);
          }
          return { sym, bars: json.bars as Bar[] };
        })
      );

      const alerts: ScanAlertRow[] = [];
      let failedFeeds = 0;

      for (const item of fetched) {
        if (item.status !== 'fulfilled') {
          failedFeeds += 1;
          continue;
        }
        const { sym, bars: rawBars } = item.value;
        const closedBars = rawBars.length > 3 ? rawBars.slice(0, -1) : rawBars;
        const lastIdx = closedBars.length - 1;
        const lastBar = closedBars[lastIdx];
        const ker14 = calcKer14(closedBars);
        const regime: ScanAlertRow['regime'] =
          ker14 >= 0.45 ? 'TREND' : ker14 <= 0.25 ? 'CHOP' : 'MIXED';

        for (const cs of compiledStrategies) {
          const state: Record<string, unknown> = {};
          const params = Object.freeze({ ...cs.version.defaultParams });
          let lastSig: StrategySignalIntent | null = null;
          let sigBarIdx = -1;
          const warmStart = Math.max(0, closedBars.length - 140);

          for (let i = warmStart; i <= lastIdx; i++) {
            const out = cs.fn({
              bar: closedBars[i],
              barIndex: i,
              bars: Object.freeze(closedBars.slice(0, i + 1)),
              positionQty: 0,
              avgEntryPrice: 0,
              equity: initialCapital,
              dayTradeCount: 0,
              params,
              state,
              helpers: buildStrategyHelpers(closedBars, i),
            }) as StrategySignalIntent | null | void;
            if (out && (out.action === 'buy' || out.action === 'sell' || out.action === 'flat')) {
              lastSig = out;
              sigBarIdx = i;
            }
          }

          const isFresh = sigBarIdx >= lastIdx - 1 && lastSig !== null;
          const signal: ScanAlertRow['signal'] = isFresh
            ? (lastSig!.action.toUpperCase() as ScanAlertRow['signal'])
            : 'HOLD';

          let gateway: ScanAlertRow['gateway'] = 'HOLD';
          let rule = 'NO_ACTIVE_SIGNAL';
          let reason =
            sigBarIdx >= 0
              ? `Last signal ${lastIdx - sigBarIdx} bars ago (${lastSig?.action.toUpperCase()})`
              : 'No recent trigger.';

          if (signal === 'FLAT') {
            gateway = 'ALLOW';
            rule = 'EXIT_PASSTHROUGH';
            reason = lastSig?.reason || 'Risk-reducing flat alert.';
          } else if (signal === 'BUY' || signal === 'SELL') {
            if (killSwitchActive) {
              gateway = 'BLOCK';
              rule = 'KILL_SWITCH_LOCK';
              reason = 'Kill switch ENGAGED.';
            } else if (staleFeedInjected) {
              gateway = 'BLOCK';
              rule = 'STALE_FEED_GUARD';
              reason = 'Stale-feed fault active.';
            } else if (isInMacroBlackout(lastBar.timestampUtc, macroRules).blocked) {
              const mc = isInMacroBlackout(lastBar.timestampUtc, macroRules);
              gateway = 'BLOCK';
              rule = 'MACRO_BLACKOUT';
              reason = `${mc.eventLabel} (${mc.action === 'flatten' ? 'flatten' : 'block_entry'} window).`;
            } else if (orderQty > limits.maxOrderQty) {
              gateway = 'BLOCK';
              rule = 'MAX_ORDER_QTY';
              reason = `Qty ${orderQty} > max ${limits.maxOrderQty}`;
            } else {
              gateway = 'ALLOW';
              rule = 'PRE_TRADE_OK';
              reason = lastSig?.reason || `Fresh ${signal} trigger on closed bar.`;
            }
          }

          alerts.push({
            id: `${cs.strategy.id}-${sym}`,
            strategyId: cs.strategy.id,
            strategyName: cs.strategy.name,
            symbol: sym,
            interval: scanInterval,
            barTimeUtc: lastBar.timestampUtc,
            close: lastBar.close,
            ker14,
            regime,
            signal,
            gateway,
            rule,
            reason,
          });
        }
      }

      const rank = (s: ScanAlertRow['signal']) =>
        s === 'BUY' || s === 'SELL' ? 0 : s === 'FLAT' ? 1 : 2;
      alerts.sort((a, b) => rank(a.signal) - rank(b.signal) || b.ker14 - a.ker14);
      setScanRows(alerts);
      setScanUpdatedUtc(new Date().toISOString());
      if (failedFeeds > 0) {
        setScanError(`${failedFeeds}/${SHADOW_TICKERS.length} ticker feeds unavailable during scan.`);
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanRunning(false);
    }
  }, [
    initialCapital,
    killSwitchActive,
    limits.maxOrderQty,
    macroRules,
    orderQty,
    scanInterval,
    staleFeedInjected,
    strategies,
  ]);

  useEffect(() => {
    if (deskMode !== 'scan' || !scanAuto) return;
    runLiveScanner();
    const id = window.setInterval(runLiveScanner, 60_000);
    return () => window.clearInterval(id);
  }, [deskMode, scanAuto, runLiveScanner]);

  return {
    scanInterval,
    setScanInterval,
    scanRunning,
    scanAuto,
    setScanAuto,
    scanRows,
    scanUpdatedUtc,
    scanError,
    runLiveScanner,
  };
}
