import {
  computeEquityFees,
  DEFAULT_EQUITY_EXECUTION_CONFIG,
  runEquityBacktest,
} from './equityBacktestEngine';
import type { Bar, CorporateActionEvent, GoldenTestResult } from '../types/quant';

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
    blueprintRef: 'EQUITIES-STAGE-B',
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

function barAt(ts: string, o: number, h: number, l: number, c: number, v = 100000): Bar {
  return {
    timestampUtc: ts,
    timeSec: Math.floor(Date.parse(ts) / 1000),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
    sessionId: 'RTH',
  };
}

const ZERO_FRICTION = {
  commissionPerShare: 0,
  minCommissionPerOrder: 0,
  secFeePerMillion: 0,
  tafPerShare: 0,
  catPerShare: 0,
  spreadBps: 0,
  slippageBps: 0,
  maxParticipationPct: 0,
};

export function runEquityExecutionGoldenTests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // GT-EQ-06: 4:1 forward split on open long — 4x shares, 1/4 cost basis, zero fake P&L, no fake SMA crash
  {
    const bars: Bar[] = [
      barAt('2026-06-08T20:00:00Z', 400, 400, 400, 400),
      barAt('2026-06-09T20:00:00Z', 400, 400, 400, 400),
      barAt('2026-06-10T20:00:00Z', 100, 100, 100, 100), // 4:1 split ex-date
      barAt('2026-06-11T20:00:00Z', 100, 100, 100, 100),
    ];
    const actions: CorporateActionEvent[] = [
      { id: 'sp-4-1', symbol: 'NVDA', type: 'forward_split', exDate: '2026-06-10', oldRate: 1, newRate: 4, rate: 4, source: 'alpaca' },
    ];
    const res = runEquityBacktest({
      symbol: 'NVDA',
      timeframe: '1d',
      bars,
      corporateActions: actions,
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 0, side: 'buy', qty: 10, reason: 'BUY_PRE_SPLIT' }],
      config: { ...ZERO_FRICTION, startingCapital: 10000 },
    });
    const passed =
      res.openPositionQty === 40 &&
      Math.abs(res.openPositionAvgPrice - 100) < 1e-6 &&
      Math.abs(res.netPnl) < 0.01 &&
      res.reconciliation.reconciled &&
      res.corporateActionLogs.length === 1;
    results.push(
      makeResult(
        'GT-EQ-06',
        'Forward split (4:1): 4x shares, 1/4 cost basis, zero fake P&L',
        passed,
        'qty=40, avg=$100.00, netPnl=$0.00, reconciled=true',
        `qty=${res.openPositionQty}, avg=$${res.openPositionAvgPrice.toFixed(2)}, netPnl=$${res.netPnl.toFixed(2)}, rec=${res.reconciliation.reconciled}`
      )
    );
  }

  // GT-EQ-07: Reverse split (1:5) with whole-share rounding & cash-in-lieu reconciled
  {
    const bars: Bar[] = [
      barAt('2026-06-08T20:00:00Z', 10, 10, 10, 10),
      barAt('2026-06-09T20:00:00Z', 10, 10, 10, 10),
      barAt('2026-06-10T20:00:00Z', 55, 55, 55, 55), // 1:5 reverse split, post-split price $55 (up 10% from $50)
    ];
    const actions: CorporateActionEvent[] = [
      { id: 'rsp-1-5', symbol: 'REV', type: 'reverse_split', exDate: '2026-06-10', oldRate: 5, newRate: 1, rate: 0.2, source: 'alpaca' },
    ];
    const res = runEquityBacktest({
      symbol: 'REV',
      timeframe: '1d',
      bars,
      corporateActions: actions,
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 0, side: 'buy', qty: 12, reason: 'BUY_12' }],
      config: { ...ZERO_FRICTION, startingCapital: 5000, allowFractionalShares: false },
    });
    // 12 * 0.2 = 2.4 shares -> 2 whole shares + 0.4 * $55 = $22 CIL. Total value = 2*55 + 22 = $132 vs cost $120 -> +$12 netPnl!
    const cil = res.corporateActionLogs[0]?.cashFlow ?? 0;
    const passed =
      res.openPositionQty === 2 &&
      Math.abs(cil - 22) < 1e-6 &&
      Math.abs(res.netPnl - 12) < 0.01 &&
      res.reconciliation.reconciled;
    results.push(
      makeResult(
        'GT-EQ-07',
        'Reverse split (1:5): whole-share rounding & cash-in-lieu reconciliation',
        passed,
        'qty=2, CIL=$22.00, netPnl=+$12.00, reconciled=true',
        `qty=${res.openPositionQty}, CIL=$${cil.toFixed(2)}, netPnl=$${res.netPnl.toFixed(2)}, rec=${res.reconciliation.reconciled}`
      )
    );
  }

  // GT-EQ-08: Cash dividend accrual on long (+) and dividend-in-lieu on short (-)
  {
    const bars: Bar[] = [
      barAt('2026-06-08T20:00:00Z', 100, 100, 100, 100),
      barAt('2026-06-09T20:00:00Z', 100, 100, 100, 100),
      barAt('2026-06-10T20:00:00Z', 99, 99, 99, 99), // $1 dividend ex-date
    ];
    const divAction: CorporateActionEvent[] = [
      { id: 'dv-1', symbol: 'DIV', type: 'cash_dividend', exDate: '2026-06-10', rate: 1.0, source: 'alpaca' },
    ];
    const longRes = runEquityBacktest({
      symbol: 'DIV',
      timeframe: '1d',
      bars,
      corporateActions: divAction,
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 0, side: 'buy', qty: 100 }],
      config: { ...ZERO_FRICTION, startingCapital: 20000 },
    });
    const shortRes = runEquityBacktest({
      symbol: 'DIV',
      timeframe: '1d',
      bars,
      corporateActions: divAction,
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 0, side: 'sell', qty: 100 }],
      config: { ...ZERO_FRICTION, startingCapital: 20000, allowShort: true },
    });
    const passed =
      Math.abs(longRes.totalDividendsNet - 100) < 1e-6 &&
      Math.abs(longRes.netPnl) < 0.01 &&
      longRes.reconciliation.reconciled &&
      Math.abs(shortRes.totalDividendsNet - -100) < 1e-6 &&
      Math.abs(shortRes.netPnl) < 0.01 &&
      shortRes.reconciliation.reconciled;
    results.push(
      makeResult(
        'GT-EQ-08',
        'Cash dividend accrual (long +$100) & short dividend-in-lieu (-$100)',
        passed,
        'long div=+100 net=0; short div=-100 net=0',
        `long div=${longRes.totalDividendsNet.toFixed(2)} net=${longRes.netPnl.toFixed(2)}; short div=${shortRes.totalDividendsNet.toFixed(2)} net=${shortRes.netPnl.toFixed(2)}`
      )
    );
  }

  // GT-EQ-09: Short borrow cost accrual (HTB 36.5%/yr) & non-shortable rejection
  {
    const bars: Bar[] = [
      barAt('2026-06-01T20:00:00Z', 100, 100, 100, 100),
      barAt('2026-06-02T20:00:00Z', 100, 100, 100, 100), // short enters here
      barAt('2026-06-12T20:00:00Z', 100, 100, 100, 100), // 10 calendar days later
    ];
    // 100 sh * $100 * 36.5% * (10 / 365) = $100.00 borrow cost!
    const htbRes = runEquityBacktest({
      symbol: 'HTB',
      timeframe: '1d',
      bars,
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 0, side: 'sell', qty: 100 }],
      config: { ...ZERO_FRICTION, startingCapital: 20000, allowShort: true, borrowRateAnnualPct: 36.5 },
    });
    const noShortRes = runEquityBacktest({
      symbol: 'LOCK',
      timeframe: '1d',
      bars,
      assetFlags: {
        symbol: 'LOCK',
        name: 'Locked Test Stock',
        exchange: 'NASDAQ',
        tradable: true,
        shortable: false,
        easyToBorrow: false,
        fractionable: true,
        marginable: true,
        snapshotAtUtc: '2026-06-01T00:00:00Z',
      },
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 0, side: 'sell', qty: 100 }],
      config: { ...ZERO_FRICTION, startingCapital: 20000, allowShort: true, enforceShortableFlag: true },
    });
    const passed =
      Math.abs(htbRes.totalBorrowCost - 100) < 0.01 &&
      Math.abs(htbRes.netPnl - -100) < 0.01 &&
      htbRes.reconciliation.reconciled &&
      noShortRes.openPositionQty === 0 &&
      noShortRes.rejectedForShortable === 1;
    results.push(
      makeResult(
        'GT-EQ-09',
        'Short borrow cost accrual (HTB 36.5%/yr × 10d = $100) & non-shortable gate',
        passed,
        'borrow=$100.00, net=-$100.00, nonShortable rejected=1',
        `borrow=$${htbRes.totalBorrowCost.toFixed(2)}, net=$${htbRes.netPnl.toFixed(2)}, rej=${noShortRes.rejectedForShortable}`
      )
    );
  }

  // GT-EQ-10: Whole vs fractional shares & RAW $5 price filter (even when split-adjusted < $5)
  {
    const bars: Bar[] = [
      barAt('2026-06-08T20:00:00Z', 10, 10, 10, 10), // raw $10 (after 4:1 split -> adj $2.50 < $5!)
      barAt('2026-06-09T20:00:00Z', 10, 10, 10, 10),
      barAt('2026-06-10T20:00:00Z', 2.5, 2.5, 2.5, 2.5), // 4:1 split; now raw price IS $2.50 (< $5!)
    ];
    const actions: CorporateActionEvent[] = [
      { id: 'sp-raw', symbol: 'RAW', type: 'forward_split', exDate: '2026-06-10', oldRate: 1, newRate: 4, rate: 4, source: 'alpaca' },
    ];
    const wholeRes = runEquityBacktest({
      symbol: 'RAW',
      timeframe: '1d',
      bars,
      corporateActions: actions,
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 0, side: 'buy', qty: 10.75 }],
      config: { ...ZERO_FRICTION, startingCapital: 5000, allowFractionalShares: false, minSharePrice: 5 },
    });
    const fracRes = runEquityBacktest({
      symbol: 'RAW',
      timeframe: '1d',
      bars,
      corporateActions: actions,
      strategyId: 'custom_orders',
      customOrders: [
        { barIndex: 0, side: 'buy', qty: 10.75 },
        { barIndex: 1, side: 'buy', qty: 10 }, // executes on bar 2 where RAW open = $2.50 -> REJECTED!
      ],
      config: { ...ZERO_FRICTION, startingCapital: 5000, allowFractionalShares: true, minSharePrice: 5 },
    });
    const passed =
      wholeRes.fills[0]?.filledQty === 10 &&
      fracRes.fills[0]?.filledQty === 10.75 &&
      fracRes.rejectedForPriceFilter === 1;
    results.push(
      makeResult(
        'GT-EQ-10',
        'Whole vs fractional shares & RAW traded price filter ($5 min)',
        passed,
        'whole=10, frac=10.75, post-split raw $2.50 rejected=1',
        `whole=${wholeRes.fills[0]?.filledQty}, frac=${fracRes.fills[0]?.filledQty}, rej=${fracRes.rejectedForPriceFilter}`
      )
    );
  }

  // GT-EQ-11: SEC/TAF/CAT regulatory sell fees + half-spread + slippage exact reconciliation
  {
    const cfg = {
      ...DEFAULT_EQUITY_EXECUTION_CONFIG,
      commissionPerShare: 0.01,
      minCommissionPerOrder: 0,
      secFeePerMillion: 27.8,
      tafPerShare: 0.000166,
      tafMaxPerTrade: 8.3,
      catPerShare: 0.000035,
      spreadBps: 10, // 5 bps per side
      slippageBps: 5, // 5 bps adverse per side -> 10 bps total adverse per side
      maxParticipationPct: 0,
      startingCapital: 100000,
    };
    const buyFees = computeEquityFees('buy', 100, 100, cfg);
    const sellFees = computeEquityFees('sell', 100, 100, cfg);
    const res = runEquityBacktest({
      symbol: 'FEE',
      timeframe: '1d',
      bars: [
        barAt('2026-06-08T20:00:00Z', 100, 100, 100, 100),
        barAt('2026-06-09T20:00:00Z', 100, 100, 100, 100), // buy 100 @ 100.10
        barAt('2026-06-10T20:00:00Z', 100, 100, 100, 100), // sell 100 @ 99.90
      ],
      strategyId: 'custom_orders',
      customOrders: [
        { barIndex: 0, side: 'buy', qty: 100 },
        { barIndex: 1, side: 'sell', qty: 100, isExit: true },
      ],
      config: cfg,
    });
    const expectedSec = (9990 / 1_000_000) * 27.8;
    const passed =
      buyFees.secFee === 0 &&
      buyFees.tafFee === 0 &&
      sellFees.secFee > 0 &&
      Math.abs(res.totalSecFees - expectedSec) < 1e-6 &&
      Math.abs(res.totalCommissions - 2.0) < 1e-6 &&
      Math.abs(res.totalSpreadCost - 10.0) < 1e-4 &&
      Math.abs(res.totalSlippageCost - 10.0) < 1e-4 &&
      res.reconciliation.reconciled;
    results.push(
      makeResult(
        'GT-EQ-11',
        'SEC/TAF/CAT sell-only reg fees + spread/slippage reconciliation',
        passed,
        `buy SEC=0, sell SEC=${expectedSec.toFixed(4)}, comm=$2, spread=$10, slip=$10`,
        `sec=${res.totalSecFees.toFixed(4)}, comm=${res.totalCommissions.toFixed(2)}, spr=${res.totalSpreadCost.toFixed(2)}, rec=${res.reconciliation.reconciled}`
      )
    );
  }

  // GT-EQ-12: Gap-through stop fill at bar.open & same-bar stop-first rule
  {
    const bars: Bar[] = [
      barAt('2026-06-08T20:00:00Z', 100, 100, 100, 100),
      barAt('2026-06-09T20:00:00Z', 100, 101, 99, 100), // entry @ 100; 2% stop=$98, 4% TP=$104
      barAt('2026-06-10T20:00:00Z', 94, 106, 93, 105), // gaps open to $94 (< $98 stop) AND hits $106 (> $104 TP)!
    ];
    const res = runEquityBacktest({
      symbol: 'GAP',
      timeframe: '1d',
      bars,
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 0, side: 'buy', qty: 10 }],
      config: { ...ZERO_FRICTION, startingCapital: 10000, stopLossPct: 2, takeProfitPct: 4 },
    });
    const trade = res.trades[0];
    const passed =
      trade !== undefined &&
      Math.abs(trade.exitPrice - 94) < 1e-6 &&
      Math.abs(trade.netPnl - -60) < 0.01 &&
      trade.exitReason.includes('STOP_GAP_THROUGH') &&
      res.reconciliation.reconciled;
    results.push(
      makeResult(
        'GT-EQ-12',
        'Gap-through stop fills at bar.open ($94, not $98) & stop-first over TP',
        passed,
        'exit=$94.00, net=-$60.00, STOP_GAP_THROUGH',
        `exit=$${trade?.exitPrice.toFixed(2)}, net=$${trade?.netPnl.toFixed(2)}, reason=${trade?.exitReason}`
      )
    );
  }

  // GT-EQ-13: Volume participation partial fill & zero-volume halt no-fill
  {
    const bars: Bar[] = [
      barAt('2026-06-08T20:00:00Z', 50, 50, 50, 50, 10000),
      barAt('2026-06-09T20:00:00Z', 50, 50, 50, 50, 1000), // 5% cap = 50 shares -> partial fill of 200!
      barAt('2026-06-10T20:00:00Z', 50, 50, 50, 50, 0), // zero volume -> HALT / no_fill!
    ];
    const res = runEquityBacktest({
      symbol: 'LIQ',
      timeframe: '1d',
      bars,
      strategyId: 'custom_orders',
      customOrders: [
        { barIndex: 0, side: 'buy', qty: 200 },
        { barIndex: 1, side: 'buy', qty: 50 },
      ],
      config: { ...ZERO_FRICTION, startingCapital: 50000, maxParticipationPct: 5, treatZeroVolumeAsHalt: true },
    });
    const passed =
      res.partialFillCount === 1 &&
      res.noFillCount === 1 &&
      res.fills[0]?.filledQty === 50 &&
      res.fills[0]?.status === 'partial_fill' &&
      res.fills[1]?.filledQty === 0 &&
      res.fills[1]?.status === 'no_fill' &&
      res.openPositionQty === 50;
    results.push(
      makeResult(
        'GT-EQ-13',
        'Volume participation partial fill (50/200) & zero-volume halt no-fill',
        passed,
        'partial=1 (50 sh), noFill=1 (halt)',
        `partial=${res.partialFillCount} (${res.fills[0]?.filledQty}), noFill=${res.noFillCount}`
      )
    );
  }

  // GT-EQ-14: NYSE/Nasdaq early close (Black Friday 2026-11-27 13:00 ET) EOD flatten & RTH/ETH gating
  {
    const bars: Bar[] = [
      // 2026-11-27 is EST (UTC-5): 08:30 EST=13:30Z (ETH only), 09:30 EST=14:30Z, 12:45 EST=17:45Z, 12:55 EST=17:55Z
      barAt('2026-11-27T13:30:00Z', 100, 100, 100, 100), // pre-market (skipped in RTH!)
      barAt('2026-11-27T14:30:00Z', 100, 101, 99, 100),
      barAt('2026-11-27T15:00:00Z', 100, 102, 100, 101), // entry
      barAt('2026-11-27T17:45:00Z', 102, 103, 102, 103), // 12:45 EST = 15m before 13:00 ET early close -> FLATTEN!
      barAt('2026-11-27T17:55:00Z', 103, 104, 103, 104),
    ];
    const res = runEquityBacktest({
      symbol: 'SPY',
      timeframe: '15m',
      bars,
      strategyId: 'custom_orders',
      customOrders: [{ barIndex: 1, side: 'buy', qty: 10 }],
      config: { ...ZERO_FRICTION, startingCapital: 10000, session: 'RTH', flattenBeforeCloseMinutes: 15 },
    });
    const passed =
      res.skippedOutOfSessionBars === 1 &&
      res.earlyCloseDaysSeen === 1 &&
      res.openPositionQty === 0 &&
      res.trades.length === 1 &&
      res.trades[0].exitReason.includes('EARLY_CLOSE_FLATTEN');
    results.push(
      makeResult(
        'GT-EQ-14',
        'Black Friday 13:00 ET early-close flatten & RTH/ETH session gating',
        passed,
        'skippedETH=1, earlyCloseDays=1, flattened=EARLY_CLOSE_FLATTEN',
        `skipped=${res.skippedOutOfSessionBars}, early=${res.earlyCloseDaysSeen}, exit=${res.trades[0]?.exitReason}`
      )
    );
  }

  // GT-EQ-15: Rule 4210 Intraday Margin on $5,000 account (< $25k!) — 4x intraday BP, 5+ day trades, NO PDT block
  {
    const bars: Bar[] = [];
    const customOrders = [];
    // Same trading day (2026-06-08 EDT): 12 intraday bars -> 5 full round trips on a $5,000 account!
    for (let i = 0; i < 12; i++) {
      const totalMin = 13 * 60 + 30 + i * 15;
      const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
      const mm = String(totalMin % 60).padStart(2, '0');
      bars.push(barAt(`2026-06-08T${hh}:${mm}:00Z`, 100, 100, 100, 100));
    }
    // 5 intraday round trips of 150 shares = $15,000 notional (3x leverage on $5,000 equity — allowed under 4x!)
    for (let t = 0; t < 5; t++) {
      customOrders.push({ barIndex: t * 2, side: 'buy' as const, qty: 150 });
      customOrders.push({ barIndex: t * 2 + 1, side: 'sell' as const, qty: 150, isExit: true });
    }
    // Final order exceeding 4x intraday BP ($25,000 > $20,000 cap) -> REJECTED for margin!
    customOrders.push({ barIndex: 10, side: 'buy' as const, qty: 250 });

    const res = runEquityBacktest({
      symbol: 'INTRA',
      timeframe: '15m',
      bars,
      strategyId: 'custom_orders',
      customOrders,
      config: {
        ...ZERO_FRICTION,
        startingCapital: 5000,
        accountMode: 'margin_4210',
        minMarginEquity: 2000,
        overnightLeverage: 2,
        intradayLeverage: 4,
      },
    });
    const passed =
      res.pdtRuleApplied === false &&
      res.intradayRoundTrips === 5 &&
      res.rejectedForMargin === 1 &&
      res.reconciliation.reconciled;
    results.push(
      makeResult(
        'GT-EQ-15',
        'Rule 4210 intraday margin ($5k acct, 5 day trades, 4x BP, NO $25k PDT)',
        passed,
        'pdtRuleApplied=false, intradayRoundTrips=5, rejectedForMargin=1',
        `pdt=${res.pdtRuleApplied}, rt=${res.intradayRoundTrips}, rejMargin=${res.rejectedForMargin}`
      )
    );
  }

  return results;
}
