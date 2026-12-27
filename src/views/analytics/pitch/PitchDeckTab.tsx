import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Edit3,
  Grid,
  HelpCircle,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  Sun,
} from 'lucide-react';
import {
  buildStandalonePitchDeckHtml,
  computeInvestorAllocationModel,
  loadPitchMeta,
  savePitchMeta,
  type PitchDeckMeta,
  type PitchExportMode,
} from '../../../core/analytics';
import { downloadTextFile } from '../../../core/reportExporter';
import type {
  BacktestRunArtifacts,
  BacktestRunSummary,
  Bar as OhlcBar,
  DatasetManifest,
  Experiment,
  Strategy,
} from '../../../types/quant';
import { PITCH_PALETTES, type PitchTheme } from './pitchStyles';
import { usePitchDeckData } from './usePitchDeckData';
import { PitchMetaDrawer } from './PitchMetaDrawer';
import { SlideCover, SlideProblemAndEdge, SlideRulesPlainEnglish } from './PitchSlidesIntro';
import { SlideResultsVsBenchmark, SlideRiskWorstCase } from './PitchSlidesPerformance';
import { SlideEvidence, SlideWhyItMightFail } from './PitchSlidesRigor';
import {
  SlideAppendixAudit,
  SlideAppendixDistribution,
  SlideAppendixMonthly,
  SlideTeam,
  SlideTheAsk,
  type AllocationControlsState,
} from './PitchSlidesInvestor';

export interface PitchDeckTabProps {
  run: BacktestRunSummary;
  strategy?: Strategy;
  dataset?: DatasetManifest;
  artifacts: BacktestRunArtifacts | null;
  bars: OhlcBar[];
  runs: BacktestRunSummary[];
  experiments: Experiment[];
  trialRuns?: BacktestRunSummary[];
  trialExperiments?: Experiment[];
  isCfd: boolean;
  tickValue: number;
}

interface SlideDef {
  id: string;
  num: string;
  title: string;
  speakerNote: string;
}

const SLIDES: SlideDef[] = [
  {
    id: 'cover',
    num: '01',
    title: 'Cover',
    speakerNote:
      'State the strategy name, instrument, exact date window, and data source right away. Confirm closed-trade P&L, open-position P&L, and total account P&L reconcile before moving on.',
  },
  {
    id: 'problem',
    num: '02',
    title: 'Problem & Edge',
    speakerNote:
      'Keep this slide to one clear message: who is on the other side of the trade and why the imbalance might persist.',
  },
  {
    id: 'rules',
    num: '03',
    title: 'Rules in Plain English',
    speakerNote:
      'Walk through entry/exit assumptions, session filter, fill timing, stop-first tie-breaking, and modeled fees/slippage. Only discuss risk controls that are actually implemented.',
  },
  {
    id: 'results',
    num: '04',
    title: 'Results vs Benchmark',
    speakerNote:
      'Compare net simulated equity against buy-and-hold on the same dates and data source. Point directly to closed-trade vs open-position P&L.',
  },
  {
    id: 'risk',
    num: '05',
    title: 'Risk & Worst Case',
    speakerNote:
      'Lead with peak-to-trough drawdown and Monte Carlo P95 drawdown if available. Remind listeners that historical drawdowns are routinely exceeded live.',
  },
  {
    id: 'fail',
    num: '06',
    title: 'Why It Might Fail',
    speakerNote:
      'Own the weaknesses upfront: synthetic data warnings, small sample sizes, cost sensitivity, unsealed holdouts, or regime fragility.',
  },
  {
    id: 'evidence',
    num: '07',
    title: 'Evidence',
    speakerNote:
      'Summarize the Evidence Scorecard level, PSR, DSR (noting raw N excludes unlogged ideas), walk-forward efficiency, bootstrap bounds, and holdout status.',
  },
  {
    id: 'team',
    num: '08',
    title: 'Team',
    speakerNote:
      'Present only verified team background, role, and contact details entered in Edit Details.',
  },
  {
    id: 'ask',
    num: '09',
    title: 'The Ask',
    speakerNote:
      'Review only the terms you filled in (raise, minimum, fees, redemption, custodian). Toggle the live allocation simulator only if prospective counterparties ask to model ticket scaling.',
  },
  {
    id: 'app_monthly',
    num: 'A',
    title: 'App A · Monthly Matrix',
    speakerNote:
      'Reference appendix for detailed month-by-month net P&L and annual return consistency.',
  },
  {
    id: 'app_dist',
    num: 'B',
    title: 'App B · Distribution',
    speakerNote:
      'Reference appendix for trade P&L distribution histogram, tail metrics, side split, and top 5 historical drawdown episodes.',
  },
  {
    id: 'app_audit',
    num: 'C',
    title: 'App C · Audit & Legal',
    speakerNote:
      'Reference appendix for cost stress, outlier concentration, complete scorecard checks, due-diligence Q&A, provenance hashes, and disclosures.',
  },
];

export const PitchDeckTab: React.FC<PitchDeckTabProps> = ({
  run,
  strategy,
  dataset,
  artifacts,
  bars,
  runs,
  experiments,
  trialRuns,
  trialExperiments,
  isCfd,
  tickValue,
}) => {
  const [meta, setMeta] = useState<PitchDeckMeta>(() => loadPitchMeta(run.strategyId));
  const [theme, setTheme] = useState<PitchTheme>('paper');
  const [exportMode, setExportMode] = useState<PitchExportMode>('internal_draft');
  const [viewMode, setViewMode] = useState<'deck' | 'continuous'>('deck');
  const [slideIdx, setSlideIdx] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [showQaDrawer, setShowQaDrawer] = useState(false);
  const [openQaId, setOpenQaId] = useState<string>('');
  const [periodsInput, setPeriodsInput] = useState<string>(isCfd ? '' : '250');

  const [allocControls, setAllocControls] = useState<AllocationControlsState>(() => ({
    allocationUsd: meta.minAllocationUsd ?? Math.max(10_000, run.config.initialCapital),
    riskScale: 1.0,
    mgmtFeeAnnualPct: meta.mgmtFeeAnnualPct ?? 0,
    perfFeePct: meta.perfFeePct ?? 0,
    highWaterMark: true,
  }));

  useEffect(() => {
    const loaded = loadPitchMeta(run.strategyId);
    setMeta(loaded);
    setPeriodsInput(isCfd ? '' : '250');
    setAllocControls((prev) => ({
      ...prev,
      allocationUsd: loaded.minAllocationUsd ?? Math.max(10_000, run.config.initialCapital),
      mgmtFeeAnnualPct: loaded.mgmtFeeAnnualPct ?? 0,
      perfFeePct: loaded.perfFeePct ?? 0,
    }));
  }, [run.strategyId, run.config.initialCapital, isCfd]);

  const handleMetaChange = (next: PitchDeckMeta) => {
    setMeta(next);
    savePitchMeta(run.strategyId, next);
    setAllocControls((prev) => ({
      ...prev,
      allocationUsd: next.minAllocationUsd ?? prev.allocationUsd,
      mgmtFeeAnnualPct: next.mgmtFeeAnnualPct ?? prev.mgmtFeeAnnualPct,
      perfFeePct: next.perfFeePct ?? prev.perfFeePct,
    }));
  };

  const parsedPeriods = periodsInput.trim() === '' ? null : Number(periodsInput);
  const data = usePitchDeckData({
    run,
    strategy,
    dataset,
    artifacts,
    bars,
    runs,
    experiments,
    trialRuns,
    trialExperiments,
    isCfd,
    tickValue,
    meta,
    periodsPerYearInput: parsedPeriods,
  });

  const allocationModel = useMemo(
    () =>
      computeInvestorAllocationModel({
        allocationUsd: allocControls.allocationUsd,
        baseInitialCapital: data.initialCapital,
        riskScale: allocControls.riskScale,
        mgmtFeeAnnualPct: allocControls.mgmtFeeAnnualPct,
        perfFeePct: allocControls.perfFeePct,
        highWaterMark: allocControls.highWaterMark,
        equityPoints: data.curve.map((pt) => ({ timestampUtc: pt.timestampUtc, equity: pt.equity })),
      }),
    [allocControls, data.initialCapital, data.curve]
  );

  // Keyboard shortcuts for presenter mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (viewMode === 'deck') {
        if (e.key === 'ArrowRight' || e.key === ' ') {
          e.preventDefault();
          setSlideIdx((i) => Math.min(SLIDES.length - 1, i + 1));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setSlideIdx((i) => Math.max(0, i - 1));
        }
      }
      if (e.key === 'Escape') {
        setFullscreen(false);
        setShowGrid(false);
        setShowQaDrawer(false);
      } else if (e.key.toLowerCase() === 'f') {
        setFullscreen((v) => !v);
      } else if (e.key.toLowerCase() === 't') {
        setTheme((prev) => (prev === 'paper' ? 'dark' : 'paper'));
      } else if (e.key.toLowerCase() === 'n') {
        setShowNotes((v) => !v);
      } else if (e.key.toLowerCase() === 'g') {
        setShowGrid((v) => !v);
      } else if (e.key.toLowerCase() === 'q') {
        setShowQaDrawer((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewMode]);

  const palette = PITCH_PALETTES[theme];
  const currentSlide = SLIDES[slideIdx];
  const isInvestorBlocked = exportMode === 'investor' && !data.exportGate.canExportInvestor;
  const showDraftWatermark = exportMode === 'internal_draft';

  const handleExportHtml = () => {
    if (isInvestorBlocked) return;
    const payload = data.buildExportPayload(allocationModel);
    const html = buildStandalonePitchDeckHtml(payload, exportMode);
    const suffix = exportMode === 'internal_draft' ? 'Internal_Draft_Pitch_Deck' : 'Investor_Pitch_Deck';
    downloadTextFile(`${run.id}_${suffix}.html`, html, 'text/html');
  };

  const renderSlide = (id: string) => {
    switch (id) {
      case 'cover':
        return <SlideCover run={run} strategy={strategy} data={data} meta={meta} palette={palette} />;
      case 'problem':
        return <SlideProblemAndEdge run={run} strategy={strategy} data={data} meta={meta} palette={palette} />;
      case 'rules':
        return <SlideRulesPlainEnglish run={run} strategy={strategy} data={data} meta={meta} palette={palette} />;
      case 'results':
        return <SlideResultsVsBenchmark run={run} data={data} palette={palette} />;
      case 'risk':
        return <SlideRiskWorstCase run={run} data={data} palette={palette} />;
      case 'fail':
        return <SlideWhyItMightFail data={data} meta={meta} palette={palette} />;
      case 'evidence':
        return <SlideEvidence data={data} palette={palette} />;
      case 'team':
        return <SlideTeam meta={meta} palette={palette} />;
      case 'ask':
        return (
          <SlideTheAsk
            meta={meta}
            palette={palette}
            controls={allocControls}
            model={allocationModel}
            onChangeControls={setAllocControls}
          />
        );
      case 'app_monthly':
        return <SlideAppendixMonthly data={data} palette={palette} />;
      case 'app_dist':
        return <SlideAppendixDistribution data={data} palette={palette} />;
      case 'app_audit':
        return <SlideAppendixAudit run={run} data={data} palette={palette} />;
      default:
        return null;
    }
  };

  const toolbarBtnStyle = (active = false, disabled = false): React.CSSProperties => ({
    background: disabled ? palette.surfaceAlt : active ? palette.accent : palette.surface,
    color: disabled ? palette.dim : active ? palette.accentText : palette.text,
    border: `1px solid ${disabled ? palette.rule : active ? palette.accent : palette.border}`,
    padding: '5px 9px',
    fontSize: 10.5,
    fontWeight: 600,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    cursor: disabled ? 'not-allowed' : 'pointer',
    whiteSpace: 'nowrap',
    opacity: disabled ? 0.65 : 1,
  });

  const draftWatermarkEl = showDraftWatermark ? (
    <div
      aria-hidden="true"
      className="pointer-events-none select-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden"
    >
      <div
        className="font-num font-extrabold uppercase tracking-[0.12em] whitespace-nowrap text-[20px] md:text-[34px]"
        style={{
          color: theme === 'paper' ? 'rgba(180, 83, 9, 0.13)' : 'rgba(245, 158, 11, 0.14)',
          transform: 'rotate(-24deg)',
        }}
      >
        INTERNAL DRAFT — NOT FOR INVESTOR DISTRIBUTION
      </div>
    </div>
  ) : null;

  const shellClass = fullscreen
    ? 'fixed inset-0 z-50 overflow-y-auto p-4 md:p-6'
    : 'space-y-3';

  return (
    <div
      className={shellClass}
      style={fullscreen ? { background: palette.bg, color: palette.text } : undefined}
    >
      {/* Presentation Control Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border"
        style={{ background: palette.surface, borderColor: palette.border, color: palette.text }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-num font-bold uppercase tracking-[0.05em] mr-1" style={{ color: palette.accent }}>
            Pitch Deck
          </span>

          {/* Two Modes: Internal Draft vs Investor */}
          <div className="inline-flex border mr-1" style={{ borderColor: palette.border }}>
            <button
              type="button"
              onClick={() => setExportMode('internal_draft')}
              className="px-2 py-1 text-[10px] font-num font-bold cursor-pointer"
              style={{
                background: exportMode === 'internal_draft' ? '#B45309' : palette.surface,
                color: exportMode === 'internal_draft' ? '#FFFFFF' : palette.muted,
              }}
            >
              Internal Draft
            </button>
            <button
              type="button"
              onClick={() => setExportMode('investor')}
              className="px-2 py-1 text-[10px] font-num font-bold inline-flex items-center gap-1 cursor-pointer"
              style={{
                background: exportMode === 'investor' ? (data.exportGate.canExportInvestor ? palette.gain : palette.loss) : palette.surface,
                color: exportMode === 'investor' ? '#FFFFFF' : palette.muted,
              }}
            >
              {!data.exportGate.canExportInvestor && <Lock className="w-2.5 h-2.5" />}
              Investor
            </button>
          </div>

          <button type="button" onClick={() => setViewMode('deck')} style={toolbarBtnStyle(viewMode === 'deck')}>
            16:9 Deck
          </button>
          <button type="button" onClick={() => setViewMode('continuous')} style={toolbarBtnStyle(viewMode === 'continuous')}>
            All Slides
          </button>
          {viewMode === 'deck' && (
            <>
              <button type="button" onClick={() => setShowGrid((v) => !v)} style={toolbarBtnStyle(showGrid)}>
                <Grid className="w-3.5 h-3.5" /> Overview
              </button>
              <button type="button" onClick={() => setShowNotes((v) => !v)} style={toolbarBtnStyle(showNotes)}>
                <MessageSquare className="w-3.5 h-3.5" /> Notes
              </button>
            </>
          )}
          <button type="button" onClick={() => setShowQaDrawer((v) => !v)} style={toolbarBtnStyle(showQaDrawer)}>
            <HelpCircle className="w-3.5 h-3.5" /> Q&amp;A
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-num">
          <label className="inline-flex items-center gap-1 text-[10px] mr-1" style={{ color: palette.muted }}>
            Per/Yr
            <input
              type="number"
              min={1}
              max={100000}
              value={periodsInput}
              placeholder="CFD"
              onChange={(e) => setPeriodsInput(e.target.value)}
              className="w-14 px-1.5 py-0.5 text-right border"
              style={{ background: palette.surfaceAlt, borderColor: palette.border, color: palette.text }}
            />
          </label>
          <button type="button" onClick={() => setShowEditor((v) => !v)} style={toolbarBtnStyle(showEditor)}>
            <Edit3 className="w-3.5 h-3.5" /> Edit Details
          </button>
          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === 'paper' ? 'dark' : 'paper'))}
            style={toolbarBtnStyle(false)}
            title="Toggle Paper (light) vs Dark theme (T)"
          >
            {theme === 'paper' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            {theme === 'paper' ? 'Dark' : 'Paper'}
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            style={toolbarBtnStyle(fullscreen)}
            title="Toggle Fullscreen Presenter View (F)"
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {fullscreen ? 'Exit' : 'Present'}
          </button>
          <button
            type="button"
            disabled={isInvestorBlocked}
            onClick={handleExportHtml}
            style={toolbarBtnStyle(!isInvestorBlocked, isInvestorBlocked)}
            title={
              isInvestorBlocked
                ? `Investor export blocked: ${data.exportGate.blockers.join(' ')}`
                : exportMode === 'internal_draft'
                ? 'Export watermarked Internal Draft HTML (16:9, 1 slide per printed page)'
                : 'Export Investor Edition HTML (16:9, 1 slide per printed page)'
            }
          >
            {isInvestorBlocked ? <Lock className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
            {exportMode === 'internal_draft' ? 'Export Draft HTML' : isInvestorBlocked ? 'Export Blocked' : 'Export Investor HTML'}
          </button>
        </div>
      </div>

      {/* Explicit Blocker Banner in Investor Mode */}
      {isInvestorBlocked && (
        <div
          className="border px-4 py-3 text-[12px] space-y-2"
          style={{
            background: theme === 'paper' ? 'rgba(166,29,36,0.08)' : 'rgba(255,77,77,0.1)',
            borderColor: palette.loss,
            color: palette.text,
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-[12px]" style={{ color: palette.loss }}>
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Investor Export Blocked ({data.exportGate.blockers.length} reason{data.exportGate.blockers.length === 1 ? '' : 's'})
            </div>
            <button
              type="button"
              onClick={() => setExportMode('internal_draft')}
              className="px-2.5 py-1 text-[10.5px] font-num font-semibold border cursor-pointer"
              style={{ borderColor: palette.border, background: palette.surface, color: palette.text }}
            >
              Switch to Internal Draft
            </button>
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-[11.5px]" style={{ color: palette.muted }}>
            {data.exportGate.blockers.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      )}

      {showEditor && (
        <div className="mt-3">
          <PitchMetaDrawer
            meta={meta}
            palette={palette}
            onChange={handleMetaChange}
            onClose={() => setShowEditor(false)}
          />
        </div>
      )}

      {/* Clickable Q&A Drawer (available on any slide during Presenter mode) */}
      {showQaDrawer && (
        <div
          className="border p-3.5 space-y-2 max-w-[1280px] mx-auto"
          style={{ background: palette.surface, borderColor: palette.accent, color: palette.text }}
        >
          <div className="flex items-center justify-between">
            <div className="text-[10.5px] font-num font-bold uppercase tracking-[0.06em]" style={{ color: palette.accent }}>
              Clickable Presenter Q&amp;A (Measured Run Data)
            </div>
            <button
              type="button"
              onClick={() => setShowQaDrawer(false)}
              className="text-[10px] font-num px-2 py-0.5 border cursor-pointer"
              style={{ borderColor: palette.border, color: palette.muted }}
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {data.qaItems.map((q) => {
              const isOpen = openQaId === q.id;
              return (
                <div key={q.id} style={{ border: `1px solid ${isOpen ? palette.accent : palette.border}`, background: palette.surfaceAlt }}>
                  <button
                    type="button"
                    onClick={() => setOpenQaId(isOpen ? '' : q.id)}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="text-[11.5px] font-semibold leading-snug">{q.question}</span>
                    <span className="flex items-center gap-1.5 shrink-0 font-num text-[9.5px]" style={{ color: palette.accent }}>
                      {q.metricBadge}
                      {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="px-3 pb-2.5 pt-1 text-[11px] leading-[1.5]" style={{ color: palette.muted, borderTop: `1px solid ${palette.rule}` }}>
                      {q.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 16:9 Slide Deck Mode */}
      {viewMode === 'deck' && (
        <div className="mt-2 space-y-2.5">
          {showGrid && (
            <div
              className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-px border max-w-[1280px] mx-auto"
              style={{ background: palette.border, borderColor: palette.border }}
            >
              {SLIDES.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setSlideIdx(idx);
                    setShowGrid(false);
                  }}
                  className="p-2.5 text-left cursor-pointer"
                  style={{
                    background: idx === slideIdx ? palette.accent : palette.surface,
                    color: idx === slideIdx ? palette.accentText : palette.text,
                  }}
                >
                  <div className="text-[10px] font-num opacity-80">{s.num}</div>
                  <div className="text-[11.5px] font-semibold truncate">{s.title}</div>
                </button>
              ))}
            </div>
          )}

          {/* Progress rail */}
          <div className="h-[3px] w-full max-w-[1280px] mx-auto" style={{ background: palette.rule }}>
            <div
              className="h-full"
              style={{
                width: `${((slideIdx + 1) / SLIDES.length) * 100}%`,
                background: exportMode === 'internal_draft' ? '#B45309' : palette.accent,
              }}
            />
          </div>

          {/* 16:9 Slide Canvas */}
          <div
            className="relative border px-6 py-6 md:px-10 md:py-8 max-w-[1280px] mx-auto md:aspect-[16/9] overflow-y-auto"
            style={{ background: palette.bg, borderColor: palette.border, color: palette.text }}
          >
            {draftWatermarkEl}
            <div className="relative z-20 h-full">
              {renderSlide(currentSlide.id)}
            </div>
          </div>

          {/* Slide Footer Navigation */}
          <div
            className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-2 px-3 py-2 border font-num text-[11px]"
            style={{ background: palette.surface, borderColor: palette.border, color: palette.muted }}
          >
            <button
              type="button"
              disabled={slideIdx === 0}
              onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
              style={toolbarBtnStyle(false, slideIdx === 0)}
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>

            <div className="flex flex-wrap items-center gap-1">
              {SLIDES.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSlideIdx(idx)}
                  className="px-2 py-1 text-[10px] border cursor-pointer"
                  title={s.title}
                  style={{
                    background: idx === slideIdx ? palette.accent : palette.surfaceAlt,
                    color: idx === slideIdx ? palette.accentText : palette.muted,
                    borderColor: idx === slideIdx ? palette.accent : palette.border,
                  }}
                >
                  {s.num}
                </button>
              ))}
              <span className="ml-2 text-[10.5px]">
                {slideIdx + 1} / {SLIDES.length} · {currentSlide.title}
              </span>
            </div>

            <button
              type="button"
              disabled={slideIdx === SLIDES.length - 1}
              onClick={() => setSlideIdx((i) => Math.min(SLIDES.length - 1, i + 1))}
              style={toolbarBtnStyle(false, slideIdx === SLIDES.length - 1)}
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {showNotes && (
            <div
              className="max-w-[1280px] mx-auto border p-3.5 text-[12px] leading-[1.6]"
              style={{ background: palette.surfaceAlt, borderColor: palette.accent, color: palette.text }}
            >
              <div className="text-[10px] font-num font-bold uppercase tracking-[0.06em] mb-1" style={{ color: palette.accent }}>
                Speaker Notes — Slide {currentSlide.num}: {currentSlide.title}
              </div>
              {currentSlide.speakerNote}
            </div>
          )}

          <div className="max-w-[1280px] mx-auto text-[10px] font-num text-right" style={{ color: palette.dim }}>
            Shortcuts: ← / → / Space navigate · F fullscreen · G overview · N notes · Q Q&amp;A · T theme · Esc exit
          </div>
        </div>
      )}

      {/* Continuous All Slides Mode */}
      {viewMode === 'continuous' && (
        <div className="mt-3 space-y-6 max-w-[1280px] mx-auto">
          {SLIDES.map((s) => (
            <section
              key={s.id}
              className="relative border px-6 py-6 md:px-10 md:py-8 md:aspect-[16/9] overflow-y-auto"
              style={{ background: palette.bg, borderColor: palette.border, color: palette.text }}
            >
              {draftWatermarkEl}
              <div className="relative z-20 h-full">
                {renderSlide(s.id)}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
