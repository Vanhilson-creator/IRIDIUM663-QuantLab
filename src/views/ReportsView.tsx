import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileText, Trash2 } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { Panel, SmallSampleBanner } from '../components/terminal';
import { downloadTextFile, generateHtmlReport } from '../core/reportExporter';
import { formatUtcShort, shortHash } from '../core/math';

export interface ReportsViewProps {
  envMode?: 'futures' | 'cfd' | 'equity';
}

export const ReportsView: React.FC<ReportsViewProps> = ({ envMode = 'futures' }) => {
  const { meta, addReport, deleteReport, getArtifacts, pushToast } = useWorkspace();

  const isCfdRun = (runId: string): boolean => {
    const r = meta.runs.find((x) => x.id === runId);
    if (!r) return false;
    if (r.spreadSource !== undefined) return true;
    const inst = meta.instruments.find((i) => i.id === r.instrumentId);
    return inst?.assetClass === 'cfd';
  };

  const isEquityRun = (runId: string): boolean => {
    const r = meta.runs.find((x) => x.id === runId);
    if (!r) return false;
    if (r.assetClass === 'equity' || r.assetClass === 'etf' || r.alpacaFeed !== undefined || r.equityExecutionSummary !== undefined) return true;
    const inst = meta.instruments.find((i) => i.id === r.instrumentId);
    return inst?.assetClass === 'equity' || inst?.assetClass === 'etf';
  };

  const visibleRuns = useMemo(() => {
    if (envMode === 'cfd') return meta.runs.filter((r) => isCfdRun(r.id));
    if (envMode === 'equity') return meta.runs.filter((r) => isEquityRun(r.id));
    return meta.runs.filter((r) => !isCfdRun(r.id) && !isEquityRun(r.id));
  }, [envMode, meta.runs, meta.instruments]);

  const visibleReports = useMemo(() => {
    if (envMode === 'cfd') {
      return meta.reports.filter((rpt) => {
        if (rpt.reproducibilityManifest.configSnapshot?.spreadSource !== undefined) return true;
        return isCfdRun(rpt.runId);
      });
    }
    if (envMode === 'equity') {
      return meta.reports.filter((rpt) => isEquityRun(rpt.runId));
    }
    return meta.reports.filter((rpt) => {
      if (rpt.reproducibilityManifest.configSnapshot?.spreadSource !== undefined) return false;
      return !isCfdRun(rpt.runId) && !isEquityRun(rpt.runId);
    });
  }, [envMode, meta.reports, meta.runs, meta.instruments]);

  const [selectedRunId, setSelectedRunId] = useState(visibleRuns[0]?.id || '');
  const [title, setTitle] = useState('');
  const [hypothesisText, setHypothesisText] = useState('');
  const [methodologyText, setMethodologyText] = useState(
    envMode === 'cfd'
      ? 'Event-driven bid/ask bar simulation with frozen historical slice (zero look-ahead), next-bar open execution, broker contract spec margin checks, and conservative intrabar stop-first ambiguity handling.'
      : envMode === 'equity'
      ? 'Event-driven US equity/ETF bar simulation with sealed holdout enforcement, split-adjusted indicators alongside raw traded sizing/fills, Rule 4210 buying power (no $25k PDT rule), and NYSE/Nasdaq early-close awareness.'
      : 'Event-driven bar-by-bar simulation with frozen historical slice (zero look-ahead), next-bar open execution, and conservative intrabar stop-first ambiguity handling.'
  );
  const [assumptionsText, setAssumptionsText] = useState(
    envMode === 'cfd'
      ? 'Explicit CFD spread policy (bar/floor/fixed × multiplier), broker commission per lot/side, overnight rollover swap (triple Wednesday), and leverage-based margin.'
      : envMode === 'equity'
      ? 'Explicit Alpaca feed/adjustment/session metadata, SEC/TAF/CAT regulatory fees, dividend/cash-in-lieu credits, short borrow accrual, and half-spread + slippage friction.'
      : 'Explicit commission, exchange/clearing fees, and tick-rounded adverse slippage applied once per filled side.'
  );
  const [limitationsText, setLimitationsText] = useState(
    'Backtest evidence is conditional on dataset quality, modeled friction, and sample size. Past simulated performance is not proof of future live profitability.'
  );
  const [conclusionText, setConclusionText] = useState('');

  useEffect(() => {
    if (!visibleRuns.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(visibleRuns[0]?.id || '');
    }
  }, [visibleRuns, selectedRunId]);

  const handleCreateReport = (e: React.FormEvent) => {
    e.preventDefault();
    const run = visibleRuns.find((r) => r.id === selectedRunId);
    if (!run) {
      pushToast(
        envMode === 'cfd'
          ? 'Run a CFD backtest first to generate a CFD report.'
          : envMode === 'equity'
          ? 'Run an equity backtest first to generate an equity report.'
          : 'Select a valid backtest run to generate a report.',
        'error'
      );
      return;
    }
    addReport({
      title: title.trim() || `Research Report — ${run.label}`,
      runId: run.id,
      hypothesisText: hypothesisText.trim() || 'Systematic evaluation of strategy rules and risk-adjusted expectancy.',
      methodologyText,
      assumptionsText,
      limitationsText,
      conclusionText: conclusionText.trim() || 'Pending independent review and out-of-sample confirmatory testing.',
      reproducibilityManifest: {
        engineVersion: run.engineVersion,
        datasetFingerprint: run.datasetFingerprint,
        strategyCodeHash: run.strategyCodeHash,
        strategyVersion: run.strategyVersion,
        randomSeed: run.config.randomSeed,
        configSnapshot: run.config,
      },
    });
    setTitle('');
    setHypothesisText('');
    setConclusionText('');
  };

  const handleExportHtml = async (reportId: string) => {
    const rpt = meta.reports.find((r) => r.id === reportId);
    const run = meta.runs.find((x) => x.id === rpt?.runId);
    if (!rpt || !run) return;
    const artifacts = await getArtifacts(run.id);
    const html = generateHtmlReport(rpt, run, artifacts);
    downloadTextFile(`${rpt.id}_${run.symbol}_research_report.html`, html, 'text/html');
    pushToast('Exported standalone printable HTML report (open & Print → PDF).', 'success');
  };

  const handleExportJsonBundle = async (reportId: string) => {
    const rpt = meta.reports.find((r) => r.id === reportId);
    const run = meta.runs.find((x) => x.id === rpt?.runId);
    if (!rpt || !run) return;
    const artifacts = await getArtifacts(run.id);
    const trades = artifacts?.trades || [];
    const totalSwap = trades.reduce((acc, t) => acc + (t.swap ?? 0), 0);
    const inst = meta.instruments.find((i) => i.id === run.instrumentId);
    downloadTextFile(
      `${rpt.id}_reproducibility_bundle.json`,
      JSON.stringify(
        {
          report: rpt,
          deskMode: run.spreadSource !== undefined ? 'cfd' : isEquityRun(run.id) ? 'equity' : 'futures',
          spreadPolicy:
            run.spreadSource !== undefined
              ? {
                  spreadSource: run.spreadSource || run.config.spreadSource,
                  spreadFloor: run.config.spreadFloor,
                  fixedSpread: run.config.fixedSpread,
                  spreadMultiplier: run.spreadMultiplier ?? run.config.spreadMultiplier ?? 1,
                }
              : null,
          totalSwap,
          instrumentSpec: inst || null,
          runSummary: run,
          tradesCount: trades.length,
          trades,
        },
        null,
        2
      ),
      'application/json'
    );
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-2">
      <Panel
        code="RPT+"
        title={
          envMode === 'cfd'
            ? 'Generate CFD Research Report'
            : envMode === 'equity'
            ? 'Generate Equity Research Report'
            : 'Generate Research Report (Blueprint §4.8)'
        }
        className="xl:col-span-5"
        headerRight={
          envMode === 'cfd' ? (
            <span className="font-num text-[9.5px] font-bold px-1.5 py-0.5 border border-[var(--t-cyan)] text-[var(--t-cyan)]">
              CFD
            </span>
          ) : envMode === 'equity' ? (
            <span className="font-num text-[9.5px] font-bold px-1.5 py-0.5 border border-[#818CF8] text-[#818CF8]">
              EQ
            </span>
          ) : null
        }
      >
        <form onSubmit={handleCreateReport} className="space-y-2.5">
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">
              {envMode === 'cfd' ? 'Linked CFD Backtest Run' : envMode === 'equity' ? 'Linked Equity Backtest Run' : 'Linked Backtest Run'}
            </label>
            <select
              value={selectedRunId}
              onChange={(e) => setSelectedRunId(e.target.value)}
              className="term-input w-full"
            >
              {visibleRuns.length === 0 ? (
                <option value="">{envMode === 'cfd' ? 'No CFD runs available' : envMode === 'equity' ? 'No equity runs available' : 'No runs available'}</option>
              ) : (
                visibleRuns.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} — {r.label}
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Report Title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                envMode === 'cfd'
                  ? 'e.g. XAUUSD London/NY Spread Stress Report'
                  : envMode === 'equity'
                  ? 'e.g. SPY ORB Holdout Evaluation'
                  : 'e.g. MES ORB Out-of-Sample Evaluation'
              }
              className="term-input w-full"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Hypothesis</label>
            <textarea value={hypothesisText} onChange={(e) => setHypothesisText(e.target.value)} rows={2} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Methodology</label>
            <textarea value={methodologyText} onChange={(e) => setMethodologyText(e.target.value)} rows={2} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Explicit Assumptions</label>
            <textarea value={assumptionsText} onChange={(e) => setAssumptionsText(e.target.value)} rows={2} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Limitations &amp; Statistical Caution</label>
            <textarea value={limitationsText} onChange={(e) => setLimitationsText(e.target.value)} rows={2} className="term-input w-full" />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-[var(--t-muted)] mb-1">Conclusion</label>
            <textarea value={conclusionText} onChange={(e) => setConclusionText(e.target.value)} rows={2} className="term-input w-full" />
          </div>
          <button type="submit" className="term-btn-primary w-full" disabled={visibleRuns.length === 0}>
            Save Report to Archive
          </button>
        </form>
      </Panel>

      <Panel
        code="ARCH"
        title={
          envMode === 'cfd'
            ? 'Saved CFD Research Reports'
            : envMode === 'equity'
            ? 'Saved Equity Research Reports'
            : 'Saved Research Reports Archive'
        }
        subtitle={`${visibleReports.length} reports`}
        bodyClassName="p-0"
        className="xl:col-span-7"
      >
        <div className="divide-y divide-[var(--t-rule)]">
          {visibleReports.map((rpt) => {
            const cfdBadge =
              rpt.reproducibilityManifest.configSnapshot?.spreadSource !== undefined || isCfdRun(rpt.runId);
            const eqBadge = !cfdBadge && isEquityRun(rpt.runId);
            const badgeColor = cfdBadge ? 'var(--t-cyan)' : eqBadge ? '#818CF8' : 'var(--t-accent)';
            return (
              <div key={rpt.id} className="p-3 space-y-1.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 font-num text-[10px] text-[var(--t-dim)]">
                      <span className="font-bold" style={{ color: badgeColor }}>
                        {rpt.id}
                      </span>
                      <span
                        className="text-[9.5px] font-bold px-1 border"
                        style={{ borderColor: badgeColor, color: badgeColor }}
                      >
                        {cfdBadge ? 'CFD' : eqBadge ? 'EQ' : 'FUT'}
                      </span>
                      <span>· Run {rpt.runId}</span>
                      <span>· {formatUtcShort(rpt.createdAtUtc)}</span>
                    </div>
                    <h3 className="text-[12.5px] font-bold text-[var(--t-text)] mt-0.5">{rpt.title}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleExportHtml(rpt.id)}
                      className="term-btn-primary inline-flex items-center gap-1"
                    >
                      <FileText className="w-3 h-3" /> HTML / PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportJsonBundle(rpt.id)}
                      className="term-btn-secondary inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> Manifest JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteReport(rpt.id)}
                      className="p-1 text-[var(--t-muted)] hover:text-[var(--t-loss)] cursor-pointer"
                      title="Delete report"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-[var(--t-muted)]">{rpt.conclusionText}</p>
                <div className="font-num text-[9.5px] text-[var(--t-dim)] flex flex-wrap gap-x-4 gap-y-0.5">
                  <span>data_hash={shortHash(rpt.reproducibilityManifest.datasetFingerprint)}</span>
                  <span>code_hash={shortHash(rpt.reproducibilityManifest.strategyCodeHash)}</span>
                  <span>engine={rpt.reproducibilityManifest.engineVersion}</span>
                  <span>seed={rpt.reproducibilityManifest.randomSeed}</span>
                </div>
              </div>
            );
          })}
          {visibleReports.length === 0 && (
            <div className="p-4">
              <SmallSampleBanner
                count={0}
                insufficient
                reason={
                  envMode === 'cfd'
                    ? 'No CFD research reports archived yet.'
                    : envMode === 'equity'
                    ? 'No equity research reports archived yet.'
                    : 'No research reports archived yet.'
                }
              />
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
};
