import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { HealthCheckStatus, ReconciliationReport, RunHealthReport } from '../../types/quant';
import { formatCurrency } from '../../core/math';

export interface DataRunHealthPanelProps {
  healthReport?: RunHealthReport;
  reconciliation?: ReconciliationReport;
  legacyReconciled?: boolean;
  legacyDiffCents?: number;
  title?: string;
  compact?: boolean;
}

const STATUS_META: Record<
  HealthCheckStatus,
  { label: string; colorVar: string; icon: React.ReactNode }
> = {
  passed: {
    label: 'PASSED',
    colorVar: 'var(--t-gain)',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
  },
  warn: {
    label: 'WARN',
    colorVar: 'var(--t-warn)',
    icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" />,
  },
  failed: {
    label: 'FAILED',
    colorVar: 'var(--t-loss)',
    icon: <XCircle className="w-3.5 h-3.5 shrink-0" />,
  },
  not_checked: {
    label: 'NOT CHECKED',
    colorVar: 'var(--t-muted)',
    icon: <HelpCircle className="w-3.5 h-3.5 shrink-0" />,
  },
};

export const DataRunHealthPanel: React.FC<DataRunHealthPanelProps> = ({
  healthReport,
  reconciliation,
  legacyReconciled,
  legacyDiffCents = 0,
  title = 'Data & Run Health',
  compact = false,
}) => {
  const hasIssue = Boolean(
    healthReport && (healthReport.counts.failed > 0 || healthReport.counts.warn > 0)
  );
  const [expanded, setExpanded] = useState<boolean>(hasIssue || !healthReport);

  const overall: HealthCheckStatus = healthReport
    ? healthReport.overall
    : legacyReconciled === false
      ? 'failed'
      : 'not_checked';
  const meta = STATUS_META[overall];

  const items = healthReport?.items ?? [
    {
      id: 'legacy_health',
      category: 'data_gate' as const,
      label: 'Pre-Run Data Gate & Roll Checks',
      status: 'not_checked' as HealthCheckStatus,
      summary: 'NOT CHECKED — legacy run predates reliability health reporting',
    },
    {
      id: 'legacy_recon',
      category: 'reconciliation' as const,
      label: 'Ledger Reconciliation (Legacy)',
      status: (legacyReconciled === undefined
        ? 'not_checked'
        : legacyReconciled
          ? 'passed'
          : 'failed') as HealthCheckStatus,
      summary:
        legacyReconciled === undefined
          ? 'NOT CHECKED'
          : legacyReconciled
            ? `Cash ledger exact (diff ${legacyDiffCents}¢)`
            : `Diff detected (${legacyDiffCents}¢)`,
    },
  ];

  const counts = healthReport?.counts ?? {
    passed: items.filter((i) => i.status === 'passed').length,
    warn: items.filter((i) => i.status === 'warn').length,
    failed: items.filter((i) => i.status === 'failed').length,
    notChecked: items.filter((i) => i.status === 'not_checked').length,
  };

  return (
    <div className="border border-[var(--t-border)] bg-[var(--t-panel)]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className={`w-full flex flex-wrap items-center justify-between gap-2 ${
          compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
        } text-left hover:bg-[var(--t-panel-alt)] transition-colors`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--t-muted)] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[var(--t-muted)] shrink-0" />
          )}
          {overall === 'failed' ? (
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" style={{ color: meta.colorVar }} />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: meta.colorVar }} />
          )}
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--t-text)]">
            {title}
          </span>
          <span
            className="text-[10px] font-bold font-num px-1.5 py-0.5 border inline-flex items-center gap-1"
            style={{ color: meta.colorVar, borderColor: meta.colorVar }}
          >
            {meta.label}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[10px] font-num">
          <span style={{ color: 'var(--t-gain)' }}>PASS {counts.passed}</span>
          <span style={{ color: 'var(--t-warn)' }}>WARN {counts.warn}</span>
          <span style={{ color: 'var(--t-loss)' }}>FAIL {counts.failed}</span>
          <span className="text-[var(--t-muted)]">N/C {counts.notChecked}</span>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-[var(--t-border)]">
          <div className="divide-y divide-[var(--t-border)]">
            {items.map((item) => {
              const sm = STATUS_META[item.status];
              return (
                <div
                  key={item.id}
                  className="px-3 py-1.5 flex flex-col sm:flex-row sm:items-start gap-1.5 sm:gap-3 text-[10.5px]"
                >
                  <div
                    className="flex items-center gap-1.5 w-32 shrink-0 font-bold font-num"
                    style={{ color: sm.colorVar }}
                  >
                    {sm.icon}
                    <span>{sm.label}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-[var(--t-text)]">{item.label}</span>
                      <span className="text-[var(--t-muted)] font-num">{item.summary}</span>
                    </div>
                    {item.detail && (
                      <div className="text-[10px] text-[var(--t-dim)] font-num mt-0.5 break-words">
                        {item.detail}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {reconciliation && (
            <div className="border-t border-[var(--t-border)] bg-[var(--t-bg)] px-3 py-2 text-[10px] font-num flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-bold uppercase text-[var(--t-accent)]">Equity Proof:</span>
              <span className="text-[var(--t-muted)]">
                Start <span className="text-[var(--t-text)]">{formatCurrency(reconciliation.startingCapital)}</span>
              </span>
              <span className="text-[var(--t-muted)]">
                + Closed <span className="text-[var(--t-text)]">{formatCurrency(reconciliation.closedNetPnl, true)}</span>
              </span>
              <span className="text-[var(--t-muted)]">
                + Open <span className="text-[var(--t-text)]">{formatCurrency(reconciliation.openUnrealisedPnl, true)}</span>
              </span>
              <span className="text-[var(--t-muted)]">
                + Other Cash{' '}
                <span className="text-[var(--t-text)]">{formatCurrency(reconciliation.otherCashItems, true)}</span>
              </span>
              <span className="text-[var(--t-muted)]">
                = <span className="text-[var(--t-text)] font-bold">{formatCurrency(reconciliation.finalEquity)}</span>
              </span>
              <span
                className="font-bold"
                style={{ color: reconciliation.passed ? 'var(--t-gain)' : 'var(--t-loss)' }}
              >
                ({reconciliation.passed ? 'EXACT' : `DIFF ${reconciliation.diffCents}¢`})
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
