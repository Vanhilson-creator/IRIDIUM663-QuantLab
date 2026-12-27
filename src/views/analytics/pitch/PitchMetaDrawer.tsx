import React from 'react';
import { X } from 'lucide-react';
import { DEFAULT_PITCH_META, type PitchDeckMeta } from '../../../core/analytics';
import type { PitchPalette } from './pitchStyles';

export interface PitchMetaDrawerProps {
  meta: PitchDeckMeta;
  palette: PitchPalette;
  onChange: (next: PitchDeckMeta) => void;
  onClose: () => void;
}

export const PitchMetaDrawer: React.FC<PitchMetaDrawerProps> = ({ meta, palette, onChange, onClose }) => {
  const field = <K extends keyof PitchDeckMeta>(key: K, value: PitchDeckMeta[K]) => {
    onChange({ ...meta, [key]: value });
  };

  const parseNullableNum = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const inputStyle: React.CSSProperties = {
    background: palette.surfaceAlt,
    border: `1px solid ${palette.border}`,
    color: palette.text,
    padding: '6px 8px',
    fontSize: 12,
    width: '100%',
  };

  return (
    <div
      className="border p-4 space-y-3"
      style={{ background: palette.surface, borderColor: palette.accent }}
    >
      <div className="flex items-center justify-between gap-2 pb-2" style={{ borderBottom: `1px solid ${palette.border}` }}>
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.06em]" style={{ color: palette.accent }}>
            Edit Pitch Details (User-Entered Only)
          </div>
          <div className="text-[11px]" style={{ color: palette.muted }}>
            Saved locally per strategy. All terms are optional — empty fields are hidden and never invented.
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_PITCH_META })}
            className="px-2.5 py-1 text-[10.5px] border cursor-pointer"
            style={{ borderColor: palette.border, color: palette.muted }}
          >
            Clear All
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 border cursor-pointer"
            style={{ borderColor: palette.border, color: palette.text }}
            aria-label="Close pitch metadata editor"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-[11px]">
        <label className="space-y-1 md:col-span-4">
          <span style={{ color: palette.muted }}>Problem &amp; Thesis Headline (Slides 01 &amp; 02)</span>
          <input
            type="text"
            value={meta.thesisHeadline}
            onChange={(e) => field('thesisHeadline', e.target.value)}
            placeholder="Optional one-sentence takeaway"
            style={inputStyle}
          />
        </label>

        <label className="space-y-1 md:col-span-2">
          <span style={{ color: palette.muted }}>Executive Summary</span>
          <textarea
            rows={2}
            value={meta.executiveSummary}
            onChange={(e) => field('executiveSummary', e.target.value)}
            placeholder="Optional summary paragraph"
            style={inputStyle}
          />
        </label>

        <label className="space-y-1 md:col-span-2">
          <span style={{ color: palette.muted }}>Edge Hypothesis (Slide 02)</span>
          <textarea
            rows={2}
            value={meta.edgeHypothesis}
            onChange={(e) => field('edgeHypothesis', e.target.value)}
            placeholder="Who is on the other side and why might this persist?"
            style={inputStyle}
          />
        </label>

        <label className="space-y-1 md:col-span-2">
          <span style={{ color: palette.muted }}>Why It Might Fail — Your Note (Slide 06)</span>
          <textarea
            rows={2}
            value={meta.whyItMightFailNote}
            onChange={(e) => field('whyItMightFailNote', e.target.value)}
            placeholder="Optional manager note on live risks or regimes"
            style={inputStyle}
          />
        </label>

        <label className="space-y-1 md:col-span-2">
          <span style={{ color: palette.muted }}>Risk Controls Note (Slide 03)</span>
          <textarea
            rows={2}
            value={meta.riskGovernanceNote}
            onChange={(e) => field('riskGovernanceNote', e.target.value)}
            placeholder="Only fill in controls actually enforced in production"
            style={inputStyle}
          />
        </label>

        <div className="md:col-span-4 pt-2 text-[10px] font-bold uppercase tracking-[0.06em]" style={{ color: palette.accent, borderTop: `1px solid ${palette.rule}` }}>
          Team (Slide 08 — blank fields are hidden)
        </div>
        <label className="space-y-1">
          <span style={{ color: palette.muted }}>Firm / Desk Name</span>
          <input type="text" value={meta.firmName} onChange={(e) => field('firmName', e.target.value)} style={inputStyle} />
        </label>
        <label className="space-y-1">
          <span style={{ color: palette.muted }}>Presenter Name</span>
          <input type="text" value={meta.presenterName} onChange={(e) => field('presenterName', e.target.value)} style={inputStyle} />
        </label>
        <label className="space-y-1">
          <span style={{ color: palette.muted }}>Role / Title</span>
          <input type="text" value={meta.presenterTitle} onChange={(e) => field('presenterTitle', e.target.value)} style={inputStyle} />
        </label>
        <label className="space-y-1">
          <span style={{ color: palette.muted }}>Contact Email</span>
          <input type="text" value={meta.contactEmail} onChange={(e) => field('contactEmail', e.target.value)} style={inputStyle} />
        </label>
        <label className="space-y-1 md:col-span-4">
          <span style={{ color: palette.muted }}>Team Background / Bio</span>
          <textarea rows={2} value={meta.teamBio} onChange={(e) => field('teamBio', e.target.value)} style={inputStyle} />
        </label>

        <div className="md:col-span-4 pt-2 text-[10px] font-bold uppercase tracking-[0.06em]" style={{ color: palette.accent, borderTop: `1px solid ${palette.rule}` }}>
          The Ask / Terms (Slide 09 — blank fields are hidden)
        </div>
        <label className="space-y-1">
          <span style={{ color: palette.muted }}>Target Raise</span>
          <input type="text" value={meta.targetRaiseLabel} onChange={(e) => field('targetRaiseLabel', e.target.value)} placeholder="Leave blank if N/A" style={inputStyle} />
        </label>
        <label className="space-y-1">
          <span style={{ color: palette.muted }}>Minimum Allocation ($)</span>
          <input
            type="number"
            min={0}
            step={5000}
            value={meta.minAllocationUsd ?? ''}
            onChange={(e) => field('minAllocationUsd', parseNullableNum(e.target.value))}
            placeholder="Blank = hidden"
            style={inputStyle}
          />
        </label>
        <label className="space-y-1">
          <span style={{ color: palette.muted }}>Mgmt Fee (%/yr)</span>
          <input
            type="number"
            min={0}
            max={10}
            step={0.25}
            value={meta.mgmtFeeAnnualPct ?? ''}
            onChange={(e) => field('mgmtFeeAnnualPct', parseNullableNum(e.target.value))}
            placeholder="Blank = hidden"
            style={inputStyle}
          />
        </label>
        <label className="space-y-1">
          <span style={{ color: palette.muted }}>Perf Fee (%)</span>
          <input
            type="number"
            min={0}
            max={50}
            step={1}
            value={meta.perfFeePct ?? ''}
            onChange={(e) => field('perfFeePct', parseNullableNum(e.target.value))}
            placeholder="Blank = hidden"
            style={inputStyle}
          />
        </label>
        <label className="space-y-1 md:col-span-2">
          <span style={{ color: palette.muted }}>Redemption / Liquidity Terms</span>
          <input type="text" value={meta.liquidityTerms} onChange={(e) => field('liquidityTerms', e.target.value)} style={inputStyle} />
        </label>
        <label className="space-y-1 md:col-span-2">
          <span style={{ color: palette.muted }}>Custodian / Executing Broker</span>
          <input type="text" value={meta.custodianBroker} onChange={(e) => field('custodianBroker', e.target.value)} style={inputStyle} />
        </label>
        <label className="space-y-1 md:col-span-4">
          <span style={{ color: palette.muted }}>Mandate / Use of Allocation Note</span>
          <textarea rows={2} value={meta.allocationUseNote} onChange={(e) => field('allocationUseNote', e.target.value)} style={inputStyle} />
        </label>
      </div>
    </div>
  );
};
