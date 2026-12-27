import React from 'react';
import { Download, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Panel } from '../../components/terminal';
import { evaluateStrategyGates } from '../../core/propSimEngine';
import { downloadTextFile } from '../../core/reportExporter';
import { PromotionStage, Strategy, StrategyVersion } from '../../types/quant';

export const PROMOTION_STAGES: Array<{ id: PromotionStage; label: string }> = [
  { id: 'draft', label: 'Draft' },
  { id: 'research_candidate', label: 'Research Candidate' },
  { id: 'backtest_validated', label: 'Backtest Validated' },
  { id: 'robustness_reviewed', label: 'Robustness Reviewed' },
  { id: 'paper_approved', label: 'Paper-Trading Ready' },
  { id: 'suspended', label: 'Suspended' },
];

export interface StrategyPythonTabProps {
  strategy: Strategy;
  activeVersion: StrategyVersion;
  pySpec: string;
}

export const StrategyPythonTab: React.FC<StrategyPythonTabProps> = ({
  strategy,
  activeVersion,
  pySpec,
}) => (
  <Panel
    code="PY"
    title="Python Strategy API Specification"
    bodyClassName="p-0"
    headerRight={
      <button
        type="button"
        onClick={() =>
          downloadTextFile(
            `${strategy.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_v${activeVersion.version}.py`,
            pySpec,
            'text/x-python'
          )
        }
        className="term-btn-primary py-0.5 px-2 text-[10px] inline-flex items-center gap-1"
      >
        <Download className="w-3 h-3" /> Download .py Spec
      </button>
    }
  >
    <pre className="p-3.5 bg-[var(--t-bg)] text-[var(--t-text)] font-num text-[11px] leading-relaxed overflow-x-auto max-h-[500px]">
      {pySpec}
    </pre>
  </Panel>
);

export interface StrategyGatesTabProps {
  strategy: Strategy;
  audit: ReturnType<typeof evaluateStrategyGates>;
  onUpdateStage: (stage: PromotionStage, gateId?: string, passed?: boolean) => void;
}

export const StrategyGatesTab: React.FC<StrategyGatesTabProps> = ({
  strategy,
  audit,
  onUpdateStage,
}) => {
  const verdictColor =
    audit.verdict === 'PAPER_READY'
      ? 'var(--t-gain)'
      : audit.verdict === 'RESEARCH_ONLY'
      ? 'var(--t-warn)'
      : 'var(--t-loss)';

  return (
    <div className="space-y-3">
      <Panel
        code="AUDIT"
        title="Automated Evidence Readiness Scorecard"
        bodyClassName="p-0"
        headerRight={
          <span
            className="text-[10px] font-num font-bold px-2 py-0.5 border"
            style={{ borderColor: verdictColor, color: verdictColor }}
          >
            {audit.passed}/{audit.total} PASS · {audit.verdict.replace(/_/g, ' ')}
          </span>
        }
      >
        <div className="overflow-x-auto">
          <table className="term-table font-num">
            <thead>
              <tr>
                <th>Gate</th>
                <th>Observed Evidence</th>
                <th>Threshold</th>
                <th className="text-right">Result</th>
              </tr>
            </thead>
            <tbody>
              {audit.gates.map((g) => (
                <tr key={g.id}>
                  <td className="text-[var(--t-text)]">{g.label}</td>
                  <td className="text-[var(--t-accent)] font-bold">{g.observed}</td>
                  <td className="text-[var(--t-muted)]">{g.threshold}</td>
                  <td
                    className="text-right font-bold"
                    style={{
                      color:
                        g.status === 'PASS'
                          ? 'var(--t-gain)'
                          : g.status === 'FAIL'
                          ? 'var(--t-loss)'
                          : 'var(--t-muted)',
                    }}
                  >
                    {g.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        code="STAGE"
        title="Strategy Lifecycle & Promotion Evidence Checklist"
        subtitle="A positive backtest alone never justifies live capital."
        headerRight={
          <select
            value={strategy.promotionStage}
            onChange={(e) => onUpdateStage(e.target.value as PromotionStage)}
            className="term-input font-bold"
          >
            {PROMOTION_STAGES.map((st) => (
              <option key={st.id} value={st.id}>
                {st.label}
              </option>
            ))}
          </select>
        }
      >
        <div className="space-y-1.5">
          {strategy.gateChecklist.map((g) => (
            <label
              key={g.id}
              className="flex items-start gap-2.5 p-2 bg-[var(--t-panel-alt)] border border-[var(--t-border)] cursor-pointer hover:border-[var(--t-accent)]"
            >
              <input
                type="checkbox"
                checked={g.passed}
                onChange={(e) => onUpdateStage(strategy.promotionStage, g.id, e.target.checked)}
                className="mt-0.5 accent-[var(--t-accent)]"
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-bold text-[var(--t-text)]">{g.label}</span>
                  <span
                    className="font-num text-[9.5px] font-bold"
                    style={{ color: g.passed ? 'var(--t-gain)' : 'var(--t-dim)' }}
                  >
                    {g.passed ? 'PASSED' : 'PENDING'} · {g.gate}
                  </span>
                </div>
                {g.note && <div className="text-[10.5px] text-[var(--t-muted)] mt-0.5">{g.note}</div>}
              </div>
            </label>
          ))}
        </div>
      </Panel>

      <div className="border border-[var(--t-warn)] bg-[var(--t-panel-alt)] p-3 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-[var(--t-warn)] shrink-0 mt-0.5" />
        <div className="text-[11px] text-[var(--t-text)] leading-relaxed">
          <strong className="text-[var(--t-warn)]">Live-Trading Separation Gate:</strong> This research workstation does not connect to live brokerage accounts or capital. Future live deployment requires a separate pre-trade risk gateway, broker reconciliation service, emergency kill switch, and mandatory paper-trading validation period.
        </div>
      </div>

      <div className="text-[10.5px] font-num text-[var(--t-muted)] flex items-center gap-1.5">
        <ShieldCheck className="w-3.5 h-3.5 text-[var(--t-gain)]" />
        {strategy.gateChecklist.filter((g) => g.passed).length}/{strategy.gateChecklist.length} manual promotion evidence checks satisfied.
      </div>
    </div>
  );
};
