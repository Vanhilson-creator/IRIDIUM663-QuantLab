export type AnalyticsTab =
  | 'institutional'
  | 'confidence'
  | 'scorecard'
  | 'pitch'
  | 'performance'
  | 'chartmap'
  | 'breakdowns'
  | 'calendar'
  | 'sizing'
  | 'stress'
  | 'prop'
  | 'ledger'
  | 'compare'
  | 'glossary';

export type LedgerSub = 'trades' | 'fills' | 'orders';

export const fmtPx = (px: number): string =>
  Math.abs(px) > 0 && Math.abs(px) < 10 ? px.toFixed(5) : px.toFixed(2);

/** Shared flat terminal tooltip style for Recharts charts. */
export const CHART_TOOLTIP_STYLE = {
  background: 'var(--t-panel-alt)',
  border: '1px solid var(--t-border)',
  borderRadius: '0px',
  boxShadow: 'none',
  fontSize: 10.5,
  fontFamily: 'var(--t-font-num)',
  color: 'var(--t-text)',
};

export const CHART_TICK_STYLE = {
  fill: 'var(--t-muted)',
  fontSize: 10,
  fontFamily: 'var(--t-font-num)',
};

export const CHART_GRID_STROKE = 'var(--t-rule)';

export function getAnalyticsTabs(tradeCount: number): Array<[AnalyticsTab, string]> {
  return [
    ['institutional', 'DASHBOARD'],
    ['confidence', 'CONFIDENCE'],
    ['scorecard', 'SCORECARD'],
    ['pitch', 'PITCH DECK'],
    ['performance', 'EQUITY & DIST'],
    ['chartmap', 'MAP'],
    ['breakdowns', 'BREAKDOWNS'],
    ['calendar', 'CALENDAR'],
    ['sizing', 'SIZING'],
    ['stress', 'STRESS'],
    ['prop', 'PROP SIM'],
    ['ledger', `LEDGERS (${tradeCount})`],
    ['compare', 'COMPARE'],
    ['glossary', 'GLOSSARY'],
  ];
}
