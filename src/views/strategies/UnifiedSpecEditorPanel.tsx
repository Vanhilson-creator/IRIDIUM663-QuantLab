import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, HelpCircle, RefreshCw, Save, Sparkles, XCircle } from 'lucide-react';
import { Panel } from '../../components/terminal';
import {
  ALL_SPEC_WEEKDAYS,
  buildSpecReadback,
  ENGINE_UNSUPPORTED_CAPABILITIES,
  hashStrategySpec,
  type SpecExitMode,
  type SpecWeekday,
  type UnifiedStrategySpec,
  validateStrategySpec,
} from '../../core/strategySpec';
import type { TranslationProposal } from '../../core/strategyTranslator';
import type { Strategy, StrategyVersion } from '../../types/quant';

export interface UnifiedSpecEditorPanelProps {
  strategy: Strategy;
  activeVersion: StrategyVersion;
  initialSpec: UnifiedStrategySpec;
  onConfirmSaveSpec: (
    nextSpec: UnifiedStrategySpec,
    meta: { sourcePrompt?: string; changelog: string; noStopConfirmed: boolean }
  ) => void;
}

export const UnifiedSpecEditorPanel: React.FC<UnifiedSpecEditorPanelProps> = ({
  strategy,
  activeVersion,
  initialSpec,
  onConfirmSaveSpec,
}) => {
  const [draft, setDraft] = useState<UnifiedStrategySpec>(() => JSON.parse(JSON.stringify(initialSpec)));
  const [promptText, setPromptText] = useState('');
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<TranslationProposal | null>(null);
  const [proposalNoStopAck, setProposalNoStopAck] = useState(false);
  const [showLimits, setShowLimits] = useState(false);

  useEffect(() => {
    setDraft(JSON.parse(JSON.stringify(initialSpec)));
    setProposal(null);
    setTranslateError(null);
    setProposalNoStopAck(false);
  }, [activeVersion.id, strategy.id]);

  const draftValidation = validateStrategySpec(draft);
  const draftReadback = buildSpecReadback(draft);

  const handleTranslate = async (overrideText?: string) => {
    const q = (overrideText ?? promptText).trim();
    if (!q) {
      setTranslateError('Enter a plain-English rule change before translating.');
      return;
    }
    setTranslating(true);
    setTranslateError(null);
    try {
      const res = await fetch('/api/strategies/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: q, spec: draft }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTranslateError(data?.error || `Translation failed (HTTP ${res.status}).`);
        setProposal(null);
      } else {
        setProposal(data as TranslationProposal);
        setProposalNoStopAck(false);
      }
    } catch (err) {
      setTranslateError(`Network error calling translator: ${err instanceof Error ? err.message : String(err)}`);
      setProposal(null);
    } finally {
      setTranslating(false);
    }
  };

  const handleConfirmProposal = () => {
    if (!proposal) return;
    const finalSpec: UnifiedStrategySpec = JSON.parse(JSON.stringify(proposal.proposedSpec));
    if (finalSpec.management.stopLoss.kind === 'none') {
      finalSpec.management.noStopConfirmed = proposalNoStopAck;
    }
    const check = validateStrategySpec(finalSpec);
    if (!check.valid || proposal.clarifyingQuestions.length > 0 || proposal.diffs.length === 0) return;

    onConfirmSaveSpec(finalSpec, {
      sourcePrompt: proposal.originalPrompt,
      changelog: `Plain-English edit: ${proposal.summary}`,
      noStopConfirmed: finalSpec.management.noStopConfirmed,
    });
    setDraft(finalSpec);
    setProposal(null);
    setPromptText('');
    setProposalNoStopAck(false);
  };

  const handleSaveForm = () => {
    if (!draftValidation.valid) return;
    onConfirmSaveSpec(draft, {
      changelog: `Unified spec edit (${hashStrategySpec(draft).slice(0, 6)})`,
      noStopConfirmed: draft.management.noStopConfirmed,
    });
  };

  const toggleWeekday = (day: SpecWeekday) => {
    setDraft((prev) => {
      const has = prev.setup.allowedWeekdays.includes(day);
      const nextDays = has
        ? prev.setup.allowedWeekdays.filter((d) => d !== day)
        : [...prev.setup.allowedWeekdays, day];
      return { ...prev, setup: { ...prev.setup, allowedWeekdays: nextDays } };
    });
  };

  const effectiveProposalSpec = proposal
    ? ({
        ...proposal.proposedSpec,
        management: {
          ...proposal.proposedSpec.management,
          noStopConfirmed:
            proposal.proposedSpec.management.stopLoss.kind === 'none'
              ? proposalNoStopAck
              : proposal.proposedSpec.management.noStopConfirmed,
        },
      } as UnifiedStrategySpec)
    : null;
  const effectiveProposalValidation = effectiveProposalSpec ? validateStrategySpec(effectiveProposalSpec) : null;
  const canConfirmProposal = Boolean(
    proposal &&
      effectiveProposalValidation?.valid &&
      proposal.clarifyingQuestions.length === 0 &&
      proposal.diffs.length > 0
  );

  return (
    <div className="space-y-3">
      {/* 1. Plain-English Translator Panel */}
      <Panel
        code="AI-EDIT"
        title="Plain-English Strategy Editor (Preview Before Apply)"
        subtitle="Translates text into typed fields only · Deterministic engine · Never executes AI code"
        headerRight={
          <button
            type="button"
            onClick={() => setShowLimits((v) => !v)}
            className="text-[10px] font-num text-[var(--t-cyan)] hover:underline cursor-pointer"
          >
            {showLimits ? 'Hide Engine Limits' : `Engine Limits (${ENGINE_UNSUPPORTED_CAPABILITIES.length})`}
          </button>
        }
      >
        <div className="space-y-2.5">
          {showLimits && (
            <div className="border border-[var(--t-border)] bg-[var(--t-bg)] p-2.5 font-num text-[10.5px] space-y-1">
              <div className="text-[var(--t-cyan)] font-bold uppercase">What the deterministic bar engine cannot do yet</div>
              {ENGINE_UNSUPPORTED_CAPABILITIES.map((cap) => (
                <div key={cap.id} className="text-[var(--t-muted)]">
                  • <span className="text-[var(--t-text)] font-semibold">{cap.label}:</span> {cap.reason}
                </div>
              ))}
            </div>
          )}

          <textarea
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            rows={3}
            placeholder='Example: "take half off at 1R, move the stop to breakeven, no entries after 11:30 New York, max 2 trades a day, flatten at EOD"'
            className="term-input w-full text-[12px] leading-relaxed p-2.5"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[10px] font-num text-[var(--t-muted)]">
              Vague words (e.g. &ldquo;strong candle&rdquo;, &ldquo;near VWAP&rdquo;) trigger clarifying questions — never guessed.
            </div>
            <button
              type="button"
              onClick={() => void handleTranslate()}
              disabled={translating}
              className="term-btn-primary inline-flex items-center gap-1.5"
            >
              {translating ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              {translating ? 'Translating...' : 'Translate (Preview Only)'}
            </button>
          </div>

          {translateError && (
            <div className="border border-[var(--t-loss)] bg-[var(--t-panel-alt)] p-2.5 font-num text-[11px] text-[var(--t-loss)] flex items-start gap-2">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{translateError}</span>
            </div>
          )}

          {proposal && (
            <div className="border border-[var(--t-accent)] bg-[var(--t-bg)] p-3 space-y-3 font-num text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--t-border)] pb-2">
                <div>
                  <div className="text-[var(--t-accent)] font-bold uppercase text-[10.5px]">Proposed Change — Not Yet Applied</div>
                  <div className="text-[var(--t-text)] mt-0.5">{proposal.summary}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setProposal(null);
                      setProposalNoStopAck(false);
                    }}
                    className="term-btn-secondary py-1 px-2.5 text-[10.5px]"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    disabled={!canConfirmProposal}
                    onClick={handleConfirmProposal}
                    className="term-btn-primary py-1 px-2.5 text-[10.5px] inline-flex items-center gap-1 disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Confirm &amp; Create Version
                  </button>
                </div>
              </div>

              {proposal.clarifyingQuestions.length > 0 && (
                <div className="border border-[var(--t-cyan)] bg-[var(--t-panel-alt)] p-2.5 space-y-2">
                  <div className="text-[var(--t-cyan)] font-bold flex items-center gap-1.5">
                    <HelpCircle className="w-3.5 h-3.5" />
                    Clarification Needed (Nothing Guessed)
                  </div>
                  {proposal.clarifyingQuestions.map((q, idx) => (
                    <div key={idx} className="space-y-1">
                      <div className="text-[var(--t-text)]">{q.question}</div>
                      <div className="flex flex-wrap gap-1.5">
                        {q.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => {
                              const nextPrompt = `${promptText.trim()} (Define "${q.term}" as: ${opt})`;
                              setPromptText(nextPrompt);
                            }}
                            className="px-2 py-0.5 border border-[var(--t-border)] bg-[var(--t-bg)] text-[10px] text-[var(--t-text)] hover:border-[var(--t-cyan)] cursor-pointer"
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="text-[10px] text-[var(--t-muted)]">
                    Pick an option above or edit your sentence, then click &ldquo;Translate (Preview Only)&rdquo; again.
                  </div>
                </div>
              )}

              {proposal.unsupportedRequests.length > 0 && (
                <div className="border border-[#f59e0b] bg-[var(--t-panel-alt)] p-2.5 space-y-1">
                  <div className="text-[#f59e0b] font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Engine Cannot Do Yet
                  </div>
                  {proposal.unsupportedRequests.map((u, idx) => (
                    <div key={idx} className="text-[var(--t-text)] text-[10.5px]">
                      • <span className="font-bold">{u.phrase}</span> — {u.reason}
                    </div>
                  ))}
                </div>
              )}

              <div>
                <div className="text-[10px] uppercase text-[var(--t-muted)] font-bold mb-1">
                  Before / After Diff ({proposal.diffs.length} changed field{proposal.diffs.length === 1 ? '' : 's'})
                </div>
                {proposal.diffs.length === 0 ? (
                  <div className="text-[var(--t-muted)] text-[10.5px] italic">No field changes proposed yet.</div>
                ) : (
                  <div className="overflow-x-auto border border-[var(--t-border)]">
                    <table className="term-table text-[10.5px]">
                      <thead>
                        <tr>
                          <th>Section</th>
                          <th>Field</th>
                          <th>Before</th>
                          <th>After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {proposal.diffs.map((d) => (
                          <tr key={d.path}>
                            <td className="uppercase text-[var(--t-muted)]">{d.section}</td>
                            <td className="text-[var(--t-text)] font-semibold">{d.label}</td>
                            <td className="text-[var(--t-loss)]">{d.before}</td>
                            <td className="text-[var(--t-gain)]">{d.after}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <div className="text-[10px] uppercase text-[var(--t-muted)] font-bold mb-1">Plain-English Readback</div>
                <pre className="whitespace-pre-wrap text-[10.5px] text-[var(--t-text)] bg-[var(--t-panel-alt)] border border-[var(--t-border)] p-2 leading-relaxed">
                  {effectiveProposalSpec ? buildSpecReadback(effectiveProposalSpec) : proposal.readback}
                </pre>
              </div>

              {effectiveProposalValidation && (effectiveProposalValidation.errors.length > 0 || effectiveProposalValidation.warnings.length > 0) && (
                <div className="space-y-1.5">
                  {effectiveProposalValidation.requiresNoStopConfirmation && (
                    <label className="flex items-center gap-2 text-[#f59e0b] font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={proposalNoStopAck}
                        onChange={(e) => setProposalNoStopAck(e.target.checked)}
                        className="accent-[#f59e0b]"
                      />
                      I understand this strategy has NO stop-loss and accept uncapped risk per trade.
                    </label>
                  )}
                  {effectiveProposalValidation.errors.map((e, idx) => (
                    <div key={idx} className="text-[var(--t-loss)] text-[10.5px]">• Error ({e.field}): {e.message}</div>
                  ))}
                  {effectiveProposalValidation.warnings.map((w, idx) => (
                    <div key={idx} className="text-[#f59e0b] text-[10.5px]">• Warning ({w.field}): {w.message}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Panel>

      {/* 2. Editable Unified Strategy Spec Form (All 5 Sections + Exit Mode) */}
      <Panel
        code="SPEC"
        title="Unified Strategy Format (Editable Fields)"
        subtitle={`schema v${draft.schemaVersion} · hash ${hashStrategySpec(draft).slice(0, 8)}`}
        headerRight={
          <button
            type="button"
            disabled={!draftValidation.valid}
            onClick={handleSaveForm}
            className="term-btn-primary py-1 px-2.5 text-[10.5px] inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" />
            Save New Version
          </button>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 font-num text-[11px]">
          {/* Setup & Filters */}
          <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 space-y-2">
            <div className="text-[10px] font-bold uppercase text-[var(--t-accent)]">1 · Setup &amp; Filters</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Session</span>
                <select
                  value={draft.setup.session}
                  onChange={(e) => setDraft({ ...draft, setup: { ...draft.setup, session: e.target.value as any } })}
                  className="term-input w-full py-1"
                >
                  <option value="RTH">RTH</option>
                  <option value="ETH">ETH</option>
                  <option value="NY">NY</option>
                  <option value="LONDON">LONDON</option>
                  <option value="ALL">ALL</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Timezone</span>
                <input
                  value={draft.setup.timezone}
                  onChange={(e) => setDraft({ ...draft, setup: { ...draft.setup, timezone: e.target.value } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Entry Start (HH:MM)</span>
                <input
                  placeholder="09:45"
                  value={draft.setup.entryWindowStart ?? ''}
                  onChange={(e) => setDraft({ ...draft, setup: { ...draft.setup, entryWindowStart: e.target.value.trim() || null } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Entry End (HH:MM)</span>
                <input
                  placeholder="11:30"
                  value={draft.setup.entryWindowEnd ?? ''}
                  onChange={(e) => setDraft({ ...draft, setup: { ...draft.setup, entryWindowEnd: e.target.value.trim() || null } })}
                  className="term-input w-full py-1"
                />
              </label>
            </div>
            <div className="space-y-1">
              <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Allowed Weekdays</span>
              <div className="flex flex-wrap gap-1">
                {ALL_SPEC_WEEKDAYS.map((day) => {
                  const active = draft.setup.allowedWeekdays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => toggleWeekday(day)}
                      className={`px-2 py-0.5 border text-[10px] cursor-pointer ${
                        active
                          ? 'bg-[var(--t-accent)] text-[var(--t-bg)] border-[var(--t-accent)] font-bold'
                          : 'border-[var(--t-border)] text-[var(--t-muted)]'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Entry */}
          <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 space-y-2">
            <div className="text-[10px] font-bold uppercase text-[var(--t-accent)]">2 · Entry</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5 col-span-2">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Trigger</span>
                <input value={draft.entry.trigger} readOnly className="term-input w-full py-1 opacity-80" />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Direction</span>
                <select
                  value={draft.entry.direction}
                  onChange={(e) => setDraft({ ...draft, entry: { ...draft.entry, direction: e.target.value as any } })}
                  className="term-input w-full py-1"
                >
                  <option value="both">Both (Long &amp; Short)</option>
                  <option value="long_only">Long Only</option>
                  <option value="short_only">Short Only</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Order Type</span>
                <select
                  value={draft.entry.orderType}
                  onChange={(e) => setDraft({ ...draft, entry: { ...draft.entry, orderType: e.target.value as any } })}
                  className="term-input w-full py-1"
                >
                  <option value="market">Market</option>
                  <option value="limit">Limit</option>
                  <option value="stop">Stop</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Order Expiry (bars)</span>
                <input
                  type="number"
                  min={1}
                  value={draft.entry.orderExpiryBars ?? 5}
                  onChange={(e) => setDraft({ ...draft, entry: { ...draft.entry, orderExpiryBars: Number(e.target.value) || null } })}
                  className="term-input w-full py-1"
                />
              </label>
            </div>
          </div>

          {/* Management + Exit Mode Selector */}
          <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 space-y-2 lg:col-span-2">
            <div className="text-[10px] font-bold uppercase text-[var(--t-accent)]">3 · Management &amp; Exit Mode</div>
            <div className="flex flex-wrap gap-1.5">
              {([
                ['target_or_eod', 'Target or EOD Flatten (Whichever First)'],
                ['target_only', 'Target Set (Hold Overnight)'],
                ['eod_flatten_only', 'EOD Flatten Only (No Fixed Target)'],
              ] as Array<[SpecExitMode, string]>).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      management: {
                        ...draft.management,
                        exitMode: mode,
                        takeProfit:
                          mode === 'eod_flatten_only'
                            ? { kind: 'none', value: 0 }
                            : draft.management.takeProfit.kind === 'none'
                            ? { kind: 'r_multiple', value: 2 }
                            : draft.management.takeProfit,
                      },
                    })
                  }
                  className={`px-2.5 py-1 border text-[10.5px] cursor-pointer ${
                    draft.management.exitMode === mode
                      ? 'bg-[var(--t-accent)] text-[var(--t-bg)] border-[var(--t-accent)] font-bold'
                      : 'border-[var(--t-border)] text-[var(--t-muted)] hover:text-[var(--t-text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Stop Kind</span>
                <select
                  value={draft.management.stopLoss.kind}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, stopLoss: { ...draft.management.stopLoss, kind: e.target.value as any }, noStopConfirmed: false } })}
                  className="term-input w-full py-1"
                >
                  <option value="atr">ATR Multiple</option>
                  <option value="points">Points</option>
                  <option value="ticks">Ticks</option>
                  <option value="pct">Percent (%)</option>
                  <option value="none">None (Requires Confirm)</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Stop Value</span>
                <input
                  type="number"
                  step="0.25"
                  value={draft.management.stopLoss.value}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, stopLoss: { ...draft.management.stopLoss, value: Number(e.target.value) } } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Target Kind</span>
                <select
                  value={draft.management.takeProfit.kind}
                  disabled={draft.management.exitMode === 'eod_flatten_only'}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, takeProfit: { ...draft.management.takeProfit, kind: e.target.value as any } } })}
                  className="term-input w-full py-1 disabled:opacity-40"
                >
                  <option value="r_multiple">R-Multiple</option>
                  <option value="atr">ATR Multiple</option>
                  <option value="points">Points</option>
                  <option value="ticks">Ticks</option>
                  <option value="pct">Percent (%)</option>
                  <option value="none">None</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Target Value</span>
                <input
                  type="number"
                  step="0.25"
                  disabled={draft.management.exitMode === 'eod_flatten_only'}
                  value={draft.management.takeProfit.value}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, takeProfit: { ...draft.management.takeProfit, value: Number(e.target.value) } } })}
                  className="term-input w-full py-1 disabled:opacity-40"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">EOD / Clock Exit</span>
                <input
                  placeholder="15:55"
                  value={draft.management.timeExit.exitClockTime ?? ''}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, timeExit: { ...draft.management.timeExit, exitClockTime: e.target.value.trim() || null } } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Max Bars Held</span>
                <input
                  type="number"
                  min={1}
                  placeholder="off"
                  value={draft.management.timeExit.maxBarsHeld ?? ''}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, timeExit: { ...draft.management.timeExit, maxBarsHeld: e.target.value === '' ? null : Number(e.target.value) } } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Trailing Mode</span>
                <select
                  value={draft.management.trailingStop.mode}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, trailingStop: { ...draft.management.trailingStop, mode: e.target.value as any } } })}
                  className="term-input w-full py-1"
                >
                  <option value="none">Off</option>
                  <option value="atr">ATR</option>
                  <option value="fixed_points">Fixed Points</option>
                  <option value="fixed_ticks">Fixed Ticks</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Trailing Value</span>
                <input
                  type="number"
                  step="0.25"
                  value={draft.management.trailingStop.value}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, trailingStop: { ...draft.management.trailingStop, value: Number(e.target.value) } } })}
                  className="term-input w-full py-1"
                />
              </label>
            </div>

            {draft.management.stopLoss.kind === 'none' && (
              <label className="flex items-center gap-2 text-[#f59e0b] font-semibold cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={draft.management.noStopConfirmed}
                  onChange={(e) => setDraft({ ...draft, management: { ...draft.management, noStopConfirmed: e.target.checked } })}
                  className="accent-[#f59e0b]"
                />
                I understand this strategy has NO protective stop-loss.
              </label>
            )}
          </div>

          {/* Risk */}
          <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 space-y-2">
            <div className="text-[10px] font-bold uppercase text-[var(--t-accent)]">4 · Risk</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Sizing Mode</span>
                <select
                  value={draft.risk.riskMode}
                  onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, riskMode: e.target.value as any } })}
                  className="term-input w-full py-1"
                >
                  <option value="fixed_size">Fixed Size</option>
                  <option value="pct_equity">% Equity Risk</option>
                  <option value="fixed_usd">Fixed $ Risk</option>
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Max Trades / Day</span>
                <input
                  type="number"
                  min={0}
                  value={draft.risk.maxTradesPerDay}
                  onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, maxTradesPerDay: Number(e.target.value) } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Daily Loss Limit ($)</span>
                <input
                  type="number"
                  min={0}
                  value={draft.risk.dailyLossLimitUsd}
                  onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, dailyLossLimitUsd: Number(e.target.value) } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Stop After N Losses</span>
                <input
                  type="number"
                  min={0}
                  value={draft.risk.maxConsecutiveLosses}
                  onChange={(e) => setDraft({ ...draft, risk: { ...draft.risk, maxConsecutiveLosses: Number(e.target.value) } })}
                  className="term-input w-full py-1"
                />
              </label>
            </div>
          </div>

          {/* Costs */}
          <div className="border border-[var(--t-border)] bg-[var(--t-panel-alt)] p-2.5 space-y-2">
            <div className="text-[10px] font-bold uppercase text-[var(--t-accent)]">5 · Costs</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Commission / Side ($)</span>
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  value={draft.costs.commissionPerSide}
                  onChange={(e) => setDraft({ ...draft, costs: { ...draft.costs, commissionPerSide: Number(e.target.value) } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Exchange Fee / Side ($)</span>
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  value={draft.costs.exchangeFeePerSide}
                  onChange={(e) => setDraft({ ...draft, costs: { ...draft.costs, exchangeFeePerSide: Number(e.target.value) } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Spread (pts)</span>
                <input
                  type="number"
                  step="0.05"
                  min={0}
                  value={draft.costs.spreadPoints}
                  onChange={(e) => setDraft({ ...draft, costs: { ...draft.costs, spreadPoints: Number(e.target.value) } })}
                  className="term-input w-full py-1"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[9.5px] text-[var(--t-muted)] uppercase">Slippage (ticks)</span>
                <input
                  type="number"
                  step="1"
                  min={0}
                  value={draft.costs.slippageTicks}
                  onChange={(e) => setDraft({ ...draft, costs: { ...draft.costs, slippageTicks: Number(e.target.value) } })}
                  className="term-input w-full py-1"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Live Readback + Safety Validator Summary */}
        <div className="mt-3 space-y-2 font-num text-[10.5px]">
          <pre className="whitespace-pre-wrap text-[var(--t-text)] bg-[var(--t-bg)] border border-[var(--t-border)] p-2.5 leading-relaxed">
            {draftReadback}
          </pre>
          {draftValidation.errors.map((e, idx) => (
            <div key={idx} className="text-[var(--t-loss)]">• Error ({e.field}): {e.message}</div>
          ))}
          {draftValidation.warnings.map((w, idx) => (
            <div key={idx} className="text-[#f59e0b]">• Warning ({w.field}): {w.message}</div>
          ))}
        </div>
      </Panel>
    </div>
  );
};
