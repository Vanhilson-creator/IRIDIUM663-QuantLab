import { Bar, RiskGatewayLimits } from '../../types/quant';
import { futuresGrossPnlCents, toCents } from '../../core/math';

export interface PaperPosition {
  side: 'long' | 'short';
  qty: number;
  entryPrice: number;
  entryTimeUtc: string;
  assetClass: 'futures' | 'cfd';
  multiplier: number;
  contractSize: number;
  tickSize: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
}

export function calcPositionGrossCents(pos: PaperPosition, markPrice: number): number {
  if (pos.assetClass === 'cfd') {
    const diff = pos.side === 'long' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
    return toCents(diff * pos.contractSize * pos.qty);
  }
  return futuresGrossPnlCents(
    pos.entryPrice,
    markPrice,
    pos.qty,
    pos.side,
    pos.tickSize,
    pos.multiplier
  );
}

export interface ReplayEquityPt {
  step: number;
  label: string;
  equity: number;
  close: number;
}

export interface ShadowPollEvent {
  id: string;
  polledAtUtc: string;
  barTimeUtc: string;
  symbol: string;
  interval: string;
  close: number;
  signal: string;
  gateway: 'ALLOW' | 'BLOCK' | 'HOLD';
  rule: string;
  reason: string;
  simReturnPct: number;
}

export interface ShadowDriftStats {
  symbol: string;
  interval: string;
  barCount: number;
  lastBarUtc: string;
  lastClose: number;
  fetchedAtUtc: string;
  freshnessSec: number;
  signalCount: number;
  signalRatePer100: number;
  shadowTrades: number;
  shadowWinPct: number;
  shadowReturnPct: number;
  shadowEquityCurve: Array<{ label: string; returnPct: number; close: number }>;
  latestAction: string;
  latestGateway: 'ALLOW' | 'BLOCK' | 'HOLD';
  latestRule: string;
}

export const SHADOW_TICKERS = ['ES=F', 'NQ=F', 'SPY', 'QQQ', 'GC=F', 'BTC-USD'];

export interface ScanAlertRow {
  id: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  interval: string;
  barTimeUtc: string;
  close: number;
  ker14: number;
  regime: 'TREND' | 'MIXED' | 'CHOP';
  signal: 'BUY' | 'SELL' | 'FLAT' | 'HOLD';
  gateway: 'ALLOW' | 'BLOCK' | 'HOLD';
  rule: string;
  reason: string;
}

export function calcKer14(bars: Bar[]): number {
  if (bars.length < 16) return 0;
  const end = bars.length - 1;
  const start = end - 14;
  const netMove = Math.abs(bars[end].close - bars[start].close);
  let sumPath = 0;
  for (let i = start + 1; i <= end; i++) {
    sumPath += Math.abs(bars[i].close - bars[i - 1].close);
  }
  return sumPath > 1e-8 ? netMove / sumPath : 0;
}

export const DEFAULT_LIMITS: RiskGatewayLimits = {
  maxOrderQty: 2,
  maxPositionQty: 4,
  maxDailyLoss: 750,
  maxOrdersPerSession: 6,
  allowedSymbols: ['MES', 'MNQ', 'ES', 'NQ'],
  staleFeedTimeoutSec: 30,
  killSwitchPolicy: 'cancel_and_flatten',
};

export const isCfdStrat = (s: { id: string; name: string; description: string }): boolean =>
  s.id.startsWith('strat-cfd-') ||
  /\bCFD\b/i.test(s.name) ||
  /\b(XAUUSD|EURUSD|GBPUSD|USDJPY|US30|NAS100)\b/i.test(`${s.name} ${s.description}`);
