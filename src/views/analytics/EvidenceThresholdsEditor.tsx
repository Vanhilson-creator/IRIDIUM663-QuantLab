import React from 'react';
import { RotateCcw } from 'lucide-react';
import { Panel } from '../../components/terminal';
import {
  DEFAULT_EVIDENCE_THRESHOLDS,
  SCORECARD_CRITERIA_LABEL,
  saveEvidenceThresholds,
  type EvidenceThresholds,
} from '../../core/analytics';

interface EvidenceThresholdsEditorProps {
  thresholds: EvidenceThresholds;
  onChange: (next: EvidenceThresholds) => void;
  title?: string;
  compact?: boolean;
}

const FIELDS: Array<{
  key: keyof EvidenceThresholds;
  label: string;
  step: number;
  min?: number;
}> = [
  { key: 'minTradesPass', label: 'Min Trades (Pass)', step: 10, min: 1 },
  { key: 'minTradesWarn', label: 'Min Trades (Warn)', step: 5, min: 1 },
  { key: 'minExpectancyPassUsd', label: 'Min Expectancy ($)', step: 5 },
  { key: 'minBootstrapLowerBoundUsd', label: 'Min Bootstrap LB ($)', step: 5 },
  { key: 'minProfitFactorPass', label: 'Min Profit Factor (Pass)', step: 0.05, min: 0 },
  { key: 'minProfitFactorWarn', label: 'Min Profit Factor (Warn)', step: 0.05, min: 0 },
  { key: 'maxMcP95DrawdownPct', label: 'Max MC P95 DD (%)', step: 1, min: 1 },
  { key: 'minHoldoutToIsRatio', label: 'Min Holdout/IS Ratio', step: 0.05, min: 0 },
  { key: 'minWalkForwardEfficiency', label: 'Min WF Efficiency', step: 0.05, min: 0 },
  { key: 'minOosProfitablePct', label: 'Min OOS Windows Profit (%)', step: 5, min: 0 },
  { key: 'minExpectancy2xCostsUsd', label: 'Min Exp @ 2× Costs ($)', step: 5 },
  { key: 'minExpectancyExclTop3Usd', label: 'Min Exp Excl Top 3 ($)', step: 5 },
  { key: 'minPsrPct', label: 'Min PSR (%)', step: 1, min: 0 },
  { key: 'minDsrPct', label: 'Min DSR (%)', step: 1, min: 0 },
  { key: 'minProfitableYearsPct', label: 'Min Profitable Years (%)', step: 5, min: 0 },
  { key: 'minParamStabilityScore', label: 'Min Param Stability', step: 0.05, min: 0 },
  { key: 'minPaperWeeksPass', label: 'Min Paper Weeks (Pass)', step: 1, min: 1 },
];

export const EvidenceThresholdsEditor: React.FC<EvidenceThresholdsEditorProps> = ({
  thresholds,
  onChange,
  title = 'Evidence Scorecard Thresholds',
  compact = false,
}) => {
  const updateField = (key: keyof EvidenceThresholds, raw: number) => {
    const val = Number.isFinite(raw) ? raw : DEFAULT_EVIDENCE_THRESHOLDS[key];
    const next = { ...thresholds, [key]: val };
    saveEvidenceThresholds(next);
    onChange(next);
  };

  const resetDefaults = () => {
    const next = { ...DEFAULT_EVIDENCE_THRESHOLDS };
    saveEvidenceThresholds(next);
    onChange(next);
  };

  return (
    <Panel
      code="CRT"
      title={title}
      subtitle={SCORECARD_CRITERIA_LABEL}
      headerRight={
        <button
          type="button"
          onClick={resetDefaults}
          className="term-btn-secondary py-0.5 px-2 text-[9.5px] inline-flex items-center gap-1"
        >
          <RotateCcw className="w-2.5 h-2.5" /> Reset Defaults
        </button>
      }
    >
      <div className="text-[10px] font-num text-[var(--t-accent)] mb-2 uppercase">
        Label: {SCORECARD_CRITERIA_LABEL}
      </div>
      <div
        className={`grid gap-1.5 font-num text-[9.5px] uppercase text-[var(--t-muted)] ${
          compact ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6' : 'grid-cols-2 sm:grid-cols-3'
        }`}
      >
        {FIELDS.map((f) => (
          <label key={f.key} className="block">
            <span className="truncate block">{f.label}</span>
            <input
              type="number"
              step={f.step}
              min={f.min}
              value={thresholds[f.key]}
              onChange={(e) => updateField(f.key, Number(e.target.value))}
              className="term-input w-full mt-0.5 text-right py-0.5"
            />
          </label>
        ))}
      </div>
    </Panel>
  );
};
