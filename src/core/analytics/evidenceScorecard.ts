/**
 * Pure Evidence Scorecard evaluation and editable threshold persistence.
 *
 * Thresholds are personal user criteria stored in localStorage:
 *   "my criteria; defaults are rules of thumb, not industry standards"
 *
 * Disclaimer (always shown with scorecard & tear sheet):
 *   "Passing every check is evidence, not proof. Past performance does not guarantee future results."
 */
import type { HoldoutLockState } from './holdoutLock';

export const SCORECARD_CRITERIA_LABEL =
  'my criteria; defaults are rules of thumb, not industry standards';

export const SCORECARD_DISCLAIMER =
  'Passing every check is evidence, not proof. Past performance does not guarantee future results.';

export const EVIDENCE_THRESHOLDS_KEY = 'iridium663_evidence_thresholds_v1';
export const PAPER_CHECKLIST_KEY = 'iridium663_paper_checklist_v1';

export type CheckStatus = 'PASS' | 'WARNING' | 'FAIL' | 'MISSING';
export type EvidenceLevel = 'Insufficient' | 'Preliminary' | 'Strong';

export interface EvidenceThresholds {
  minTradesPass: number;
  minTradesWarn: number;
  minExpectancyPassUsd: number;
  minBootstrapLowerBoundUsd: number;
  minProfitFactorPass: number;
  minProfitFactorWarn: number;
  maxMcP95DrawdownPct: number;
  minHoldoutToIsRatio: number;
  minWalkForwardEfficiency: number;
  minOosProfitablePct: number;
  minExpectancy2xCostsUsd: number;
  minExpectancyExclTop3Usd: number;
  minPsrPct: number;
  minDsrPct: number;
  minProfitableYearsPct: number;
  minParamStabilityScore: number;
  minPaperWeeksPass: number;
}

export const DEFAULT_EVIDENCE_THRESHOLDS: EvidenceThresholds = {
  minTradesPass: 100,
  minTradesWarn: 30,
  minExpectancyPassUsd: 0,
  minBootstrapLowerBoundUsd: 0,
  minProfitFactorPass: 1.3,
  minProfitFactorWarn: 1.1,
  maxMcP95DrawdownPct: 15,
  minHoldoutToIsRatio: 0.5,
  minWalkForwardEfficiency: 0.5,
  minOosProfitablePct: 60,
  minExpectancy2xCostsUsd: 0,
  minExpectancyExclTop3Usd: 0,
  minPsrPct: 95,
  minDsrPct: 90,
  minProfitableYearsPct: 66,
  minParamStabilityScore: 0.7,
  minPaperWeeksPass: 8,
};

export interface PaperTradingChecklist {
  weeksCompleted: number;
  liveTradeCount: number;
  liveNetPnl: number;
  notes: string;
  updatedAtUtc: string;
}

export const DEFAULT_PAPER_CHECKLIST: PaperTradingChecklist = {
  weeksCompleted: 0,
  liveTradeCount: 0,
  liveNetPnl: 0,
  notes: '',
  updatedAtUtc: '',
};

export interface ScorecardCheckItem {
  id: string;
  category: string;
  label: string;
  status: CheckStatus;
  measured: string;
  threshold: string;
  detail: string;
}

export interface ScorecardInputs {
  tradeCount: number;
  expectancyUsd: number | null;
  bootstrapExpLower95Usd: number | null;
  profitFactor: number | null;
  mcP95DrawdownPct: number | null;
  holdoutLock: Pick<HoldoutLockState, 'sealed' | 'firstViewedAtUtc'> | null;
  holdoutToIsRatio: number | null;
  walkForwardEfficiency: number | null;
  oosProfitablePct: number | null;
  expectancyAt2xCostsUsd: number | null;
  expectancyExclTop3Usd: number | null;
  psrPct: number | null;
  dsrPct: number | null;
  dsrTrialsN: number | null;
  dsrNaReason?: string | null;
  profitableYearsPct: number | null;
  yearCount: number;
  paramStabilityScore: number | null;
  paramClassification?: 'PLATEAU' | 'MIXED' | 'SPIKE' | 'INSUFFICIENT';
  paperChecklist: PaperTradingChecklist;
}

export interface EvidenceScorecardResult {
  level: EvidenceLevel;
  checks: ScorecardCheckItem[];
  counts: { pass: number; warning: number; fail: number; missing: number; total: number };
  criteriaLabel: string;
  disclaimer: string;
}

const fmtUsd = (v: number) => `${v >= 0 ? '+' : '−'}$${Math.abs(v).toFixed(2)}`;

/**
 * Evaluates all 14 institutional evidence checks and summarizes the overall evidence level.
 *
 * Level rules (documented, deterministic):
 *   - Insufficient: sample size is FAIL, OR fail >= 2, OR evaluated checks < 6, OR pass ratio < 0.50.
 *   - Strong:       0 fails, 0 missing critical checks, sample size PASS, passCount/total >= 0.80,
 *                   AND paper-trading checklist is PASS.
 *   - Preliminary:  everything else (solid evidence with warnings, pending paper weeks, or missing inputs).
 */
export function evaluateEvidenceScorecard(
  inputs: ScorecardInputs,
  thresholds: EvidenceThresholds
): EvidenceScorecardResult {
  const checks: ScorecardCheckItem[] = [];

  // 1. Sample size
  {
    const n = inputs.tradeCount;
    const status: CheckStatus =
      n >= thresholds.minTradesPass ? 'PASS' : n >= thresholds.minTradesWarn ? 'WARNING' : 'FAIL';
    checks.push({
      id: 'sample_size',
      category: 'Sample',
      label: 'Sample size (closed trades)',
      status,
      measured: `n = ${n}`,
      threshold: `≥ ${thresholds.minTradesPass} (warn ≥ ${thresholds.minTradesWarn})`,
      detail:
        status === 'PASS'
          ? 'Meets minimum trade count criterion.'
          : status === 'WARNING'
          ? 'Usable for exploration, below full evidence threshold.'
          : 'Too few closed trades for reliable inference.',
    });
  }

  // 2. Expectancy after costs
  {
    const e = inputs.expectancyUsd;
    const status: CheckStatus =
      e === null ? 'MISSING' : e > thresholds.minExpectancyPassUsd ? 'PASS' : 'FAIL';
    checks.push({
      id: 'expectancy',
      category: 'Edge',
      label: 'Expectancy after costs',
      status,
      measured: e === null ? '—' : fmtUsd(e),
      threshold: `> ${fmtUsd(thresholds.minExpectancyPassUsd)}`,
      detail: e === null ? 'No closed trades.' : 'Average net P&L per trade after fees and slippage.',
    });
  }

  // 3. Bootstrap lower bound of expectancy
  {
    const lb = inputs.bootstrapExpLower95Usd;
    const status: CheckStatus =
      lb === null
        ? 'MISSING'
        : lb > thresholds.minBootstrapLowerBoundUsd
        ? 'PASS'
        : lb > thresholds.minBootstrapLowerBoundUsd - 5
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'bootstrap_lb',
      category: 'Confidence',
      label: 'Bootstrap 95% lower bound (Expectancy)',
      status,
      measured: lb === null ? 'Not run' : fmtUsd(lb),
      threshold: `> ${fmtUsd(thresholds.minBootstrapLowerBoundUsd)}`,
      detail:
        lb === null
          ? 'Run Bootstrap Web Worker to populate 2.5th percentile bound.'
          : 'Lower tail of resampled mean net P&L per trade.',
    });
  }

  // 4. Profit factor after costs
  {
    const pf = inputs.profitFactor;
    const status: CheckStatus =
      pf === null
        ? 'MISSING'
        : pf >= thresholds.minProfitFactorPass
        ? 'PASS'
        : pf >= thresholds.minProfitFactorWarn
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'profit_factor',
      category: 'Edge',
      label: 'Profit factor after costs',
      status,
      measured: pf === null ? '—' : pf.toFixed(2),
      threshold: `≥ ${thresholds.minProfitFactorPass.toFixed(2)} (warn ≥ ${thresholds.minProfitFactorWarn.toFixed(2)})`,
      detail: pf === null ? 'Undefined (no losing trades or zero trades).' : 'Gross wins divided by gross losses.',
    });
  }

  // 5. Monte Carlo 95th-percentile drawdown vs limit
  {
    const dd95 = inputs.mcP95DrawdownPct;
    const status: CheckStatus =
      dd95 === null
        ? 'MISSING'
        : dd95 <= thresholds.maxMcP95DrawdownPct
        ? 'PASS'
        : dd95 <= thresholds.maxMcP95DrawdownPct * 1.25
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'mc_dd95',
      category: 'Risk',
      label: 'Monte Carlo P95 max drawdown',
      status,
      measured: dd95 === null ? 'Not run' : `${dd95.toFixed(2)}%`,
      threshold: `≤ ${thresholds.maxMcP95DrawdownPct.toFixed(1)}%`,
      detail:
        dd95 === null
          ? 'Run Monte Carlo Web Worker to populate P95 drawdown.'
          : '95th percentile peak-to-trough drawdown across resampled paths.',
    });
  }

  // 6. Holdout vs in-sample
  {
    const ratio = inputs.holdoutToIsRatio;
    const contaminated = Boolean(inputs.holdoutLock?.firstViewedAtUtc);
    const sealed = Boolean(inputs.holdoutLock?.sealed);
    let status: CheckStatus = 'MISSING';
    let measured = 'Sealed';
    let detail = 'Holdout remains sealed (good practice before final evaluation).';
    if (ratio !== null && !sealed) {
      status =
        ratio >= thresholds.minHoldoutToIsRatio
          ? contaminated
            ? 'WARNING'
            : 'PASS'
          : ratio > 0
          ? 'WARNING'
          : 'FAIL';
      measured = `${(ratio * 100).toFixed(1)}%`;
      detail = contaminated
        ? `Holdout was viewed on ${inputs.holdoutLock!.firstViewedAtUtc!.slice(0, 10)}; further tuning contaminates it.`
        : 'Out-of-sample holdout ratio relative to in-sample performance.';
    } else if (contaminated) {
      status = 'WARNING';
      measured = 'Viewed';
      detail = `Holdout was viewed on ${inputs.holdoutLock!.firstViewedAtUtc!.slice(0, 10)}; further tuning contaminates it.`;
    }
    checks.push({
      id: 'holdout',
      category: 'Out-of-Sample',
      label: 'Holdout result vs in-sample',
      status,
      measured,
      threshold: `≥ ${(thresholds.minHoldoutToIsRatio * 100).toFixed(0)}% of IS`,
      detail,
    });
  }

  // 7. Walk-forward efficiency
  {
    const wfe = inputs.walkForwardEfficiency;
    const status: CheckStatus =
      wfe === null
        ? 'MISSING'
        : wfe >= thresholds.minWalkForwardEfficiency
        ? 'PASS'
        : wfe >= thresholds.minWalkForwardEfficiency * 0.5
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'wf_efficiency',
      category: 'Out-of-Sample',
      label: 'Walk-forward efficiency (OOS/IS)',
      status,
      measured: wfe === null ? 'No WF run' : `${(wfe * 100).toFixed(1)}%`,
      threshold: `≥ ${(thresholds.minWalkForwardEfficiency * 100).toFixed(0)}%`,
      detail: wfe === null ? 'Run Optimization in Walk-Forward mode.' : 'Stitched OOS P&L divided by total IS P&L.',
    });
  }

  // 8. OOS window profitability
  {
    const oosPct = inputs.oosProfitablePct;
    const status: CheckStatus =
      oosPct === null
        ? 'MISSING'
        : oosPct >= thresholds.minOosProfitablePct
        ? 'PASS'
        : oosPct >= 50
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'oos_windows',
      category: 'Out-of-Sample',
      label: 'OOS windows profitable',
      status,
      measured: oosPct === null ? 'No WF run' : `${oosPct.toFixed(1)}%`,
      threshold: `≥ ${thresholds.minOosProfitablePct.toFixed(0)}%`,
      detail: oosPct === null ? 'Run Optimization in Walk-Forward mode.' : 'Share of walk-forward OOS windows with net profit > 0.',
    });
  }

  // 9. Profitability at 2x costs
  {
    const e2x = inputs.expectancyAt2xCostsUsd;
    const status: CheckStatus =
      e2x === null
        ? 'MISSING'
        : e2x > thresholds.minExpectancy2xCostsUsd
        ? 'PASS'
        : e2x >= thresholds.minExpectancy2xCostsUsd - 5
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'cost_2x',
      category: 'Robustness',
      label: 'Profitability at 2× fees (+1t slip)',
      status,
      measured: e2x === null ? '—' : fmtUsd(e2x),
      threshold: `> ${fmtUsd(thresholds.minExpectancy2xCostsUsd)}`,
      detail: 'Expectancy remaining when fees double and slippage worsens by 1 tick.',
    });
  }

  // 10. Performance without top 3 trades
  {
    const ex3 = inputs.expectancyExclTop3Usd;
    const status: CheckStatus =
      ex3 === null ? 'MISSING' : ex3 > thresholds.minExpectancyExclTop3Usd ? 'PASS' : 'FAIL';
    checks.push({
      id: 'excl_top3',
      category: 'Robustness',
      label: 'Expectancy excl. top 3 trades',
      status,
      measured: ex3 === null ? '—' : fmtUsd(ex3),
      threshold: `> ${fmtUsd(thresholds.minExpectancyExclTop3Usd)}`,
      detail: 'Checks whether strategy depends on a handful of outlier wins.',
    });
  }

  // 11. PSR
  {
    const psr = inputs.psrPct;
    const status: CheckStatus =
      psr === null
        ? 'MISSING'
        : psr >= thresholds.minPsrPct
        ? 'PASS'
        : psr >= 80
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'psr',
      category: 'Confidence',
      label: 'Probabilistic Sharpe Ratio (PSR)',
      status,
      measured: psr === null ? 'N/A' : `${psr.toFixed(1)}%`,
      threshold: `≥ ${thresholds.minPsrPct.toFixed(0)}%`,
      detail: 'Probability true Sharpe exceeds 0 accounting for T, skew, and non-excess kurtosis.',
    });
  }

  // 12. DSR
  {
    const dsr = inputs.dsrPct;
    const status: CheckStatus =
      dsr === null
        ? 'MISSING'
        : dsr >= thresholds.minDsrPct
        ? 'PASS'
        : dsr >= 70
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'dsr',
      category: 'Confidence',
      label: `Deflated Sharpe Ratio (DSR${inputs.dsrTrialsN !== null ? `, N=${inputs.dsrTrialsN}` : ''})`,
      status,
      measured: dsr === null ? 'N/A' : `${dsr.toFixed(1)}%`,
      threshold: `≥ ${thresholds.minDsrPct.toFixed(0)}%`,
      detail:
        dsr === null
          ? inputs.dsrNaReason || 'Not applicable (requires N ≥ 2 logged variants with finite Sharpes).'
          : 'Adjusted for raw count N of logged strategy variants and variance V.',
    });
  }

  // 13. Consistency across years
  {
    const yp = inputs.profitableYearsPct;
    const status: CheckStatus =
      yp === null || inputs.yearCount < 2
        ? 'MISSING'
        : yp >= thresholds.minProfitableYearsPct
        ? 'PASS'
        : yp >= 50
        ? 'WARNING'
        : 'FAIL';
    checks.push({
      id: 'yearly_consistency',
      category: 'Consistency',
      label: 'Consistency across calendar years',
      status,
      measured: yp === null ? '—' : `${yp.toFixed(0)}% (${inputs.yearCount} yr${inputs.yearCount === 1 ? '' : 's'})`,
      threshold: `≥ ${thresholds.minProfitableYearsPct.toFixed(0)}% (min 2 yrs)`,
      detail:
        inputs.yearCount < 2
          ? 'Requires trades spanning at least 2 calendar years.'
          : 'Percentage of calendar years ending with net profit > 0.',
    });
  }

  // 14. Parameter stability
  {
    const stab = inputs.paramStabilityScore;
    const status: CheckStatus =
      stab === null
        ? 'MISSING'
        : inputs.paramClassification === 'PLATEAU' || stab >= thresholds.minParamStabilityScore
        ? 'PASS'
        : inputs.paramClassification === 'SPIKE' || stab < 0.4
        ? 'FAIL'
        : 'WARNING';
    checks.push({
      id: 'param_stability',
      category: 'Robustness',
      label: 'Parameter neighbourhood stability',
      status,
      measured:
        stab === null
          ? 'No grid run'
          : `${stab.toFixed(2)} (${inputs.paramClassification || 'MIXED'})`,
      threshold: `≥ ${thresholds.minParamStabilityScore.toFixed(2)} (PLATEAU)`,
      detail:
        stab === null
          ? 'Run a 2-parameter Grid Optimization to measure stability.'
          : 'Ratio of mean 1-step neighbor expectancy to chosen parameters.',
    });
  }

  // 15. Manual paper-trading checklist
  {
    const p = inputs.paperChecklist;
    const liveExp = p.liveTradeCount > 0 ? p.liveNetPnl / p.liveTradeCount : null;
    const status: CheckStatus =
      p.weeksCompleted >= thresholds.minPaperWeeksPass
        ? liveExp === null || liveExp >= 0
          ? 'PASS'
          : 'WARNING'
        : p.weeksCompleted > 0
        ? 'WARNING'
        : 'MISSING';
    checks.push({
      id: 'paper_trading',
      category: 'Live Check',
      label: 'Paper-trading weeks & live vs backtest',
      status,
      measured: `${p.weeksCompleted} wk${p.weeksCompleted === 1 ? '' : 's'}${liveExp !== null ? ` · ${fmtUsd(liveExp)}/tr` : ''}`,
      threshold: `≥ ${thresholds.minPaperWeeksPass} wks`,
      detail:
        p.weeksCompleted === 0
          ? 'Manual checklist item — record live paper-trading weeks below.'
          : p.notes || `Recorded ${p.liveTradeCount} live/paper trades, net ${fmtUsd(p.liveNetPnl)}.`,
    });
  }

  const pass = checks.filter((c) => c.status === 'PASS').length;
  const warning = checks.filter((c) => c.status === 'WARNING').length;
  const fail = checks.filter((c) => c.status === 'FAIL').length;
  const missing = checks.filter((c) => c.status === 'MISSING').length;
  const total = checks.length;
  const evaluated = pass + warning + fail;
  const sampleCheck = checks.find((c) => c.id === 'sample_size')!;
  const paperCheck = checks.find((c) => c.id === 'paper_trading')!;

  let level: EvidenceLevel = 'Preliminary';
  if (sampleCheck.status === 'FAIL' || fail >= 2 || evaluated < 6 || pass / Math.max(1, evaluated) < 0.5) {
    level = 'Insufficient';
  } else if (fail === 0 && sampleCheck.status === 'PASS' && pass / total >= 0.8 && paperCheck.status === 'PASS') {
    level = 'Strong';
  }

  return {
    level,
    checks,
    counts: { pass, warning, fail, missing, total },
    criteriaLabel: SCORECARD_CRITERIA_LABEL,
    disclaimer: SCORECARD_DISCLAIMER,
  };
}

export function loadEvidenceThresholds(): EvidenceThresholds {
  if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_EVIDENCE_THRESHOLDS };
  try {
    const raw = window.localStorage.getItem(EVIDENCE_THRESHOLDS_KEY);
    if (!raw) return { ...DEFAULT_EVIDENCE_THRESHOLDS };
    return { ...DEFAULT_EVIDENCE_THRESHOLDS, ...(JSON.parse(raw) as Partial<EvidenceThresholds>) };
  } catch {
    return { ...DEFAULT_EVIDENCE_THRESHOLDS };
  }
}

export function saveEvidenceThresholds(next: EvidenceThresholds): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(EVIDENCE_THRESHOLDS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

export function loadPaperChecklist(strategyId: string): PaperTradingChecklist {
  if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_PAPER_CHECKLIST };
  try {
    const raw = window.localStorage.getItem(PAPER_CHECKLIST_KEY);
    if (!raw) return { ...DEFAULT_PAPER_CHECKLIST };
    const map = JSON.parse(raw) as Record<string, PaperTradingChecklist>;
    return map[strategyId] ? { ...DEFAULT_PAPER_CHECKLIST, ...map[strategyId] } : { ...DEFAULT_PAPER_CHECKLIST };
  } catch {
    return { ...DEFAULT_PAPER_CHECKLIST };
  }
}

export function savePaperChecklist(strategyId: string, item: PaperTradingChecklist): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(PAPER_CHECKLIST_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, PaperTradingChecklist>) : {};
    map[strategyId] = { ...item, updatedAtUtc: new Date().toISOString() };
    window.localStorage.setItem(PAPER_CHECKLIST_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}
