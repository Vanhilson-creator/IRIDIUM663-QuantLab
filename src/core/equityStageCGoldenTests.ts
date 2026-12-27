import {
  buildAlpacaStreamUrl,
  computeEquityPortfolioRisk,
  getAlpacaFeedBadge,
  matchFillsToExpectedTrades,
  parseAlpacaFillActivities,
  SURVIVORSHIP_BIAS_WARNING,
} from './equityPortfolioAndJournal';
import type { GoldenTestResult } from '../types/quant';

function makeResult(
  id: string,
  name: string,
  passed: boolean,
  expectedSummary: string,
  actualSummary: string
): GoldenTestResult {
  return {
    id,
    name,
    blueprintRef: 'EQUITIES-STAGE-C',
    description: name,
    passed,
    expectedSummary,
    actualSummary,
    expectedNetPnl: null,
    actualNetPnl: null,
    diffCents: 0,
    details: [passed ? `OK: ${actualSummary}` : `Expected ${expectedSummary}, got ${actualSummary}`],
  };
}

export function runEquityStageCGoldenTests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // GT-EQ-16: Portfolio risk, Rule 4210 combined buying power, concentration breach & survivorship warning
  {
    const risk = computeEquityPortfolioRisk({
      accountEquity: 10000,
      positions: [
        { symbol: 'AAPL', shares: 40, lastPrice: 200 }, // $8,000 long (80% of equity -> breaches 50% cap!)
        { symbol: 'SPY', shares: -10, lastPrice: 500 }, // -$5,000 short (50% of equity)
      ],
      overnightLeverage: 2,
      intradayLeverage: 4,
      concentrationLimitPct: 50,
    });
    const passed =
      risk.grossExposure === 13000 &&
      risk.netExposure === 3000 &&
      risk.overnightBuyingPower === 20000 &&
      risk.intradayBuyingPower === 40000 &&
      risk.pdtRuleApplied === false &&
      risk.maxPositionSymbol === 'AAPL' &&
      risk.concentrationBreaches.length === 1 &&
      risk.survivorshipWarning === SURVIVORSHIP_BIAS_WARNING;
    results.push(
      makeResult(
        'GT-EQ-16',
        'Equity portfolio risk, Rule 4210 buying power & survivorship bias warning',
        passed,
        'gross=$13k, net=+$3k, IDBP=$40k, breaches=1, pdt=false',
        `gross=${risk.grossExposure}, net=${risk.netExposure}, IDBP=${risk.intradayBuyingPower}, breaches=${risk.concentrationBreaches.length}`
      )
    );
  }

  // GT-EQ-17: Read-only Alpaca FILL activities parser
  {
    const fills = parseAlpacaFillActivities([
      { id: 'c1', activity_type: 'DIV', symbol: 'AAPL', qty: 10, price: 0.25, transaction_time: '2026-06-10T14:00:00Z' },
      { id: 'f2', activity_type: 'FILL', order_id: 'o2', symbol: 'SPY', side: 'sell', qty: '5', price: '502.10', transaction_time: '2026-06-10T15:00:00Z', type: 'fill' },
      { id: 'f1', activity_type: 'FILL', order_id: 'o1', symbol: 'SPY', side: 'buy', qty: '5', price: '500.05', transaction_time: '2026-06-10T14:30:00Z', type: 'fill' },
      { id: 'bad', activity_type: 'FILL', symbol: 'BAD', side: 'buy', qty: -1, price: 10, transaction_time: 'bad' },
    ]);
    const passed =
      fills.length === 2 &&
      fills[0].activityId === 'f1' &&
      fills[1].activityId === 'f2' &&
      fills[0].price === 500.05 &&
      fills[1].side === 'sell';
    results.push(
      makeResult(
        'GT-EQ-17',
        'Read-only Alpaca FILL parser (filters non-FILL, sorts chronologically)',
        passed,
        '2 valid fills sorted [f1, f2]',
        `${fills.length} fills [${fills.map((f) => f.activityId).join(', ')}]`
      )
    );
  }

  // GT-EQ-18: Fill-vs-expected slippage reconciliation ($, bps, cents/sh; buy & sell sign convention)
  {
    const actual = parseAlpacaFillActivities([
      { id: 'a1', activity_type: 'FILL', symbol: 'SPY', side: 'buy', qty: 100, price: 500.10, transaction_time: '2026-06-10T14:30:05Z', type: 'fill' },
      { id: 'a2', activity_type: 'FILL', symbol: 'SPY', side: 'sell', qty: 100, price: 499.90, transaction_time: '2026-06-10T15:30:05Z', type: 'fill' },
    ]);
    const expected = [
      { id: 'e1', symbol: 'SPY', side: 'buy' as const, qty: 100, price: 500.0, timestampUtc: '2026-06-10T14:30:00Z' },
      { id: 'e2', symbol: 'SPY', side: 'sell' as const, qty: 100, price: 500.0, timestampUtc: '2026-06-10T15:30:00Z' },
    ];
    const cmp = matchFillsToExpectedTrades(actual, expected);
    // Both paid/received $0.10/sh worse -> +$10 adverse each = +$20 total, +2 bps avg, +10¢/sh
    const passed =
      cmp.matchedCount === 2 &&
      cmp.partialDriftCount === 0 &&
      Math.abs(cmp.totalAdverseSlippageDollars - 20) < 1e-6 &&
      Math.abs((cmp.avgSlippageBps ?? 0) - 2.0) < 1e-6 &&
      Math.abs((cmp.rows[0].slippageCentsPerShare ?? 0) - 10) < 1e-6;
    results.push(
      makeResult(
        'GT-EQ-18',
        'Fill-vs-expected slippage reconciliation ($20 adverse, +2 bps, +10¢/sh)',
        passed,
        'matched=2, adverse=$20.00, avgBps=+2.00',
        `matched=${cmp.matchedCount}, adverse=$${cmp.totalAdverseSlippageDollars.toFixed(2)}, avgBps=${cmp.avgSlippageBps?.toFixed(2)}`
      )
    );
  }

  // GT-EQ-19: Partial-fill quantity drift & unmatched actual/expected fills
  {
    const actual = parseAlpacaFillActivities([
      { id: 'p1', activity_type: 'FILL', symbol: 'QQQ', side: 'buy', qty: 60, price: 450, transaction_time: '2026-06-10T14:30:00Z', type: 'partial_fill', leaves_qty: 40 },
      { id: 'u1', activity_type: 'FILL', symbol: 'IWM', side: 'buy', qty: 10, price: 200, transaction_time: '2026-06-10T14:35:00Z', type: 'fill' },
    ]);
    const expected = [
      { id: 'e1', symbol: 'QQQ', side: 'buy' as const, qty: 100, price: 450, timestampUtc: '2026-06-10T14:30:00Z' },
      { id: 'e2', symbol: 'MSFT', side: 'sell' as const, qty: 20, price: 420, timestampUtc: '2026-06-10T14:40:00Z' },
    ];
    const cmp = matchFillsToExpectedTrades(actual, expected);
    const passed =
      cmp.partialDriftCount === 1 &&
      cmp.unmatchedActualCount === 1 &&
      cmp.unmatchedExpectedCount === 1 &&
      cmp.rows[0].qtyDrift === -40;
    results.push(
      makeResult(
        'GT-EQ-19',
        'Partial-fill qty drift (-40) & unmatched actual/expected tracking',
        passed,
        'drift=1 (-40), unmActual=1, unmExp=1',
        `drift=${cmp.partialDriftCount} (${cmp.rows[0]?.qtyDrift}), unmActual=${cmp.unmatchedActualCount}, unmExp=${cmp.unmatchedExpectedCount}`
      )
    );
  }

  // GT-EQ-20: Explicit Alpaca live feed stream URLs & badges (no silent SIP->IEX fallback)
  {
    const passed =
      buildAlpacaStreamUrl('sip') === 'wss://stream.data.alpaca.markets/v2/sip' &&
      buildAlpacaStreamUrl('iex') === 'wss://stream.data.alpaca.markets/v2/iex' &&
      buildAlpacaStreamUrl('delayed_sip') === 'wss://stream.data.alpaca.markets/v2/delayed_sip' &&
      getAlpacaFeedBadge('sip') === 'LIVE · SIP' &&
      getAlpacaFeedBadge('iex') === 'LIVE · IEX' &&
      getAlpacaFeedBadge('delayed_sip') === 'DELAYED SIP';
    results.push(
      makeResult(
        'GT-EQ-20',
        'Alpaca live stream URL allowlist & explicit feed labels (SIP/IEX/DELAYED)',
        passed,
        'Distinct wss://stream.data.alpaca.markets/v2/{feed} URLs & badges',
        `sip=${getAlpacaFeedBadge('sip')}, iex=${getAlpacaFeedBadge('iex')}, delayed=${getAlpacaFeedBadge('delayed_sip')}`
      )
    );
  }

  return results;
}
