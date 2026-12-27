import {
  buildAlpacaCacheKey,
  computeCorporateActionAdjustmentFactors,
  normalizeAlpacaTimeframe,
  parseAlpacaBars,
  parseAlpacaCorporateActions,
  runEquityDataChecks,
} from './alpacaEngine';
import { classifyUsEquityGap, getUsEquityDayInfo, isWithinUsEquityWindow } from './usEquityCalendar';
import type { Bar, GoldenTestResult } from '../types/quant';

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
    blueprintRef: 'EQUITIES-STAGE-A',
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

export function runAlpacaGoldenTests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // GT-EQ-01: Timeframe normalization & bar parsing (vwap + tradeCount)
  {
    const okTf =
      normalizeAlpacaTimeframe('1m') === '1m' &&
      normalizeAlpacaTimeframe('1h') === '1h' &&
      normalizeAlpacaTimeframe('1d') === '1d' &&
      normalizeAlpacaTimeframe('3m') === null;
    const bars = parseAlpacaBars(
      [
        { t: '2026-06-08T13:30:00Z', o: 210.0, h: 211.2, l: 209.8, c: 210.9, v: 54000, n: 612, vw: 210.55 },
        { t: '2026-06-08T13:31:00Z', o: 210.9, h: 211.5, l: 210.7, c: 211.3, v: 42000, n: 480, vw: 211.1 },
      ],
      '1m',
      'RTH'
    );
    const passed =
      okTf &&
      bars.length === 2 &&
      bars[0].vwap === 210.55 &&
      bars[0].tradeCount === 612 &&
      bars[0].sessionId === 'RTH';
    results.push(
      makeResult(
        'GT-EQ-01',
        'Alpaca timeframe normalization & bar parsing (vwap, tradeCount)',
        passed,
        '2 RTH bars with vwap=210.55 & tradeCount=612',
        `${bars.length} bars, vwap=${bars[0]?.vwap}, n=${bars[0]?.tradeCount}, okTf=${okTf}`
      )
    );
  }

  // GT-EQ-02: RTH vs Extended Hours filtering across DST spring-forward/fall-back
  {
    // In EDT (summer): 09:30 ET = 13:30 UTC, 04:00 ET = 08:00 UTC, 19:59 ET = 23:59 UTC
    // In EST (winter): 09:30 ET = 14:30 UTC, 08:59 ET = 13:59 UTC
    const summerPre = '2026-07-06T12:00:00Z'; // 08:00 EDT
    const summerRth = '2026-07-06T13:30:00Z'; // 09:30 EDT
    const winterPre = '2026-01-12T13:30:00Z'; // 08:30 EST (NOT RTH!)
    const winterRth = '2026-01-12T14:30:00Z'; // 09:30 EST
    const afterClose = '2026-01-12T21:00:00Z'; // 16:00 EST (closed RTH, inside ETH)

    const passed =
      !isWithinUsEquityWindow(summerPre, 'RTH') &&
      isWithinUsEquityWindow(summerPre, 'ETH') &&
      isWithinUsEquityWindow(summerRth, 'RTH') &&
      !isWithinUsEquityWindow(winterPre, 'RTH') &&
      isWithinUsEquityWindow(winterPre, 'ETH') &&
      isWithinUsEquityWindow(winterRth, 'RTH') &&
      !isWithinUsEquityWindow(afterClose, 'RTH') &&
      isWithinUsEquityWindow(afterClose, 'ETH');

    results.push(
      makeResult(
        'GT-EQ-02',
        'US Equity RTH (09:30-16:00 ET) vs ETH (04:00-20:00 ET) DST filtering',
        passed,
        'Exact EDT/EST session boundaries',
        `winterPreRTH=${isWithinUsEquityWindow(winterPre, 'RTH')}, summerRth=${isWithinUsEquityWindow(summerRth, 'RTH')}`
      )
    );
  }

  // GT-EQ-03: NYSE/Nasdaq holidays & 13:00 ET early closes
  {
    const thanksgiving = getUsEquityDayInfo('2026-11-26'); // Thu holiday
    const blackFriday = getUsEquityDayInfo('2026-11-27'); // Fri 13:00 ET early close
    const xmasEve = getUsEquityDayInfo('2026-12-24'); // Thu 13:00 ET early close
    const juneteenth = getUsEquityDayInfo('2026-06-19'); // Fri holiday
    const goodFriday = getUsEquityDayInfo('2026-04-03'); // Fri Good Friday
    const earlyGap = classifyUsEquityGap(
      '2026-11-27T17:55:00Z', // 12:55 EST
      '2026-11-30T14:30:00Z', // Mon 09:30 EST
      '5m',
      'RTH'
    );
    const passed =
      thanksgiving.isHoliday &&
      blackFriday.isEarlyClose &&
      blackFriday.rthCloseMin === 780 &&
      xmasEve.isEarlyClose &&
      juneteenth.isHoliday &&
      goodFriday.isHoliday &&
      earlyGap === 'early_close';
    results.push(
      makeResult(
        'GT-EQ-03',
        'NYSE/Nasdaq holiday & 13:00 ET early-close calendar',
        passed,
        'Holidays + early close=780m + gap=early_close',
        `tg=${thanksgiving.isHoliday}, bfEarly=${blackFriday.isEarlyClose}/${blackFriday.rthCloseMin}, gap=${earlyGap}`
      )
    );
  }

  // GT-EQ-04: Corporate actions parsing & backward adjustment factors (4:1 split + $1 dividend)
  {
    const actions = parseAlpacaCorporateActions(
      {
        corporate_actions: {
          forward_splits: [
            { id: 'sp1', symbol: 'TEST', ex_date: '2026-06-10', old_rate: 1, new_rate: 4 },
          ],
          cash_dividends: [
            { id: 'dv1', symbol: 'TEST', ex_date: '2026-06-12', payable_date: '2026-06-25', rate: 1.0 },
          ],
        },
      },
      'TEST'
    );
    const bars: Bar[] = [
      { timestampUtc: '2026-06-09T20:00:00Z', timeSec: 1, open: 400, high: 400, low: 400, close: 400, volume: 1000, sessionId: 'RTH' },
      { timestampUtc: '2026-06-10T20:00:00Z', timeSec: 2, open: 100, high: 100, low: 100, close: 100, volume: 4000, sessionId: 'RTH' },
      { timestampUtc: '2026-06-11T20:00:00Z', timeSec: 3, open: 100, high: 100, low: 100, close: 100, volume: 4000, sessionId: 'RTH' },
      { timestampUtc: '2026-06-12T20:00:00Z', timeSec: 4, open: 99, high: 99, low: 99, close: 99, volume: 4000, sessionId: 'RTH' },
    ];
    const factors = computeCorporateActionAdjustmentFactors(bars, actions, 'all');
    // Hand calc:
    // After 2026-06-12 dividend ($1 on prior close $100): bars 0,1,2 *= (100-1)/100 = 0.99
    // After 2026-06-10 4:1 split: bar 0 *= 0.25 -> 0.2475 total
    // Adjusted closes: 400*0.2475 = 99, 100*0.99 = 99, 100*0.99 = 99, 99*1 = 99 (perfectly flat!)
    const adjCloses = bars.map((b, i) => Number((b.close * factors[i]).toFixed(6)));
    const passed =
      actions.length === 2 &&
      Math.abs(adjCloses[0] - 99) < 1e-5 &&
      Math.abs(adjCloses[1] - 99) < 1e-5 &&
      Math.abs(adjCloses[2] - 99) < 1e-5 &&
      Math.abs(adjCloses[3] - 99) < 1e-5;
    results.push(
      makeResult(
        'GT-EQ-04',
        'Corporate actions parsing & backward adjustment (4:1 split + $1 dividend)',
        passed,
        'Adjusted closes [99, 99, 99, 99]',
        `adjCloses=[${adjCloses.join(', ')}]`
      )
    );
  }

  // GT-EQ-05: Cache key isolation (feed + adjustment) & equity Data Gate split reconciliation
  {
    const kSipRaw = buildAlpacaCacheKey({ symbol: 'AAPL', timeframe: '1d', startDate: '2026-01-01', endDate: '2026-06-30', feed: 'sip', adjustment: 'raw' });
    const kIexRaw = buildAlpacaCacheKey({ symbol: 'AAPL', timeframe: '1d', startDate: '2026-01-01', endDate: '2026-06-30', feed: 'iex', adjustment: 'raw' });
    const kSipAll = buildAlpacaCacheKey({ symbol: 'AAPL', timeframe: '1d', startDate: '2026-01-01', endDate: '2026-06-30', feed: 'sip', adjustment: 'all' });

    const splitAction = parseAlpacaCorporateActions(
      { corporate_actions: { forward_splits: [{ id: 's1', symbol: 'NVDA', ex_date: '2026-06-10', old_rate: 1, new_rate: 4 }] } },
      'NVDA'
    );
    const barsWithSplit: Bar[] = [
      { timestampUtc: '2026-06-09T20:00:00Z', timeSec: 1749499200, open: 400, high: 405, low: 398, close: 400, volume: 1000, sessionId: 'RTH' },
      { timestampUtc: '2026-06-10T20:00:00Z', timeSec: 1749585600, open: 100, high: 102, low: 99, close: 101, volume: 4000, sessionId: 'RTH' },
    ];
    const checkWithSplit = runEquityDataChecks(barsWithSplit, '1d', 'RTH', splitAction);
    const checkWithoutSplit = runEquityDataChecks(barsWithSplit, '1d', 'RTH', []);

    const passed =
      kSipRaw !== kIexRaw &&
      kSipRaw !== kSipAll &&
      checkWithSplit.errors.length === 0 &&
      checkWithSplit.warnings.length === 0 &&
      checkWithoutSplit.warnings.length >= 1;

    results.push(
      makeResult(
        'GT-EQ-05',
        'Alpaca cache key isolation & equity Data Gate split reconciliation',
        passed,
        'Unique keys; 0 warnings with split event, >=1 warning without',
        `withSplitWarn=${checkWithSplit.warnings.length}, withoutSplitWarn=${checkWithoutSplit.warnings.length}`
      )
    );
  }

  return results;
}
