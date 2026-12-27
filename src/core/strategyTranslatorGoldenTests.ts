/**
 * Stage 3 Golden Tests — Plain-English Strategy Translation Contract,
 * Vague-Term Clarification, Unsupported Capabilities, Security Allow-List & Safety Gates.
 */
import { createDefaultStrategySpec, hashStrategySpec } from './strategySpec';
import { applySpecPatch, buildTranslationProposal } from './strategyTranslator';

export interface GoldenTestResult {
  id: string;
  name: string;
  passed: boolean;
  expectedSummary: string;
  actualSummary: string;
}

export function runStrategyTranslatorStage3Tests(): GoldenTestResult[] {
  const results: GoldenTestResult[] = [];

  // GT-TRN-01: Clear multi-rule edit (non-mutating preview + exact diffs + readback)
  {
    const base = createDefaultStrategySpec({ name: 'ORB Test' });
    const baseHash = hashStrategySpec(base);
    const proposal = buildTranslationProposal(
      base,
      'take half off at 1R, move the stop to breakeven, no entries after 11:30 New York, max 2 trades a day',
      {
        summary: 'Add 50% partial at 1R, breakeven move at 1R, 11:30 NY cutoff, max 2 trades/day.',
        patch: {
          setup: { timezone: 'America/New_York', entryWindowEnd: '11:30' },
          management: {
            partialExits: [{ fraction: 0.5, atR: 1 }],
            breakeven: { enabled: true, triggerUnit: 'r_multiple', triggerValue: 1, offsetTicks: 0 },
          },
          risk: { maxTradesPerDay: 2 },
        },
        clarifyingQuestions: [],
        unsupportedRequests: [],
      }
    );
    const baseUnchanged = hashStrategySpec(base) === baseHash;
    const diffPaths = new Set(proposal.diffs.map((d) => d.path));
    const passed =
      baseUnchanged &&
      proposal.canApply &&
      proposal.validation.valid &&
      proposal.clarifyingQuestions.length === 0 &&
      diffPaths.has('setup.entryWindowEnd') &&
      diffPaths.has('management.partialExits') &&
      diffPaths.has('management.breakeven') &&
      diffPaths.has('risk.maxTradesPerDay') &&
      proposal.readback.includes('50% at 1R') &&
      proposal.readback.includes('11:30') &&
      proposal.readback.includes('max 2 trades/day');

    results.push({
      id: 'GT-TRN-01',
      name: 'Plain-English multi-rule edit: exact diffs, readback, zero mutation before confirm',
      passed,
      expectedSummary: 'canApply=true, base unchanged, 4 rule diffs & matching readback',
      actualSummary: `canApply=${proposal.canApply} baseUnchanged=${baseUnchanged} diffs=${Array.from(diffPaths).join(',')}`,
    });
  }

  // GT-TRN-02: Vague terms trigger clarifying questions and block auto-apply
  {
    const base = createDefaultStrategySpec({ name: 'Vague Test' });
    const proposal = buildTranslationProposal(
      base,
      'Enter on a strong candle near VWAP with high volume and a tight stop',
      {
        summary: 'Multiple subjective terms require clarification.',
        patch: {},
        clarifyingQuestions: [],
        unsupportedRequests: [],
      }
    );
    const terms = new Set(proposal.clarifyingQuestions.map((q) => q.term.toLowerCase()));
    const passed =
      !proposal.canApply &&
      proposal.diffs.length === 0 &&
      proposal.clarifyingQuestions.length >= 4 &&
      terms.has('strong candle') &&
      terms.has('near level') &&
      terms.has('high volume') &&
      terms.has('tight stop');
    results.push({
      id: 'GT-TRN-02',
      name: 'Vague requests ("strong candle", "near VWAP", "high volume", "tight stop") ask instead of guessing',
      passed,
      expectedSummary: 'canApply=false, 0 guessed diffs, >=4 clarifying questions with concrete options',
      actualSummary: `canApply=${proposal.canApply} diffs=${proposal.diffs.length} terms=${Array.from(terms).join(',')}`,
    });
  }

  // GT-TRN-03: Unsupported capabilities surfaced honestly
  {
    const base = createDefaultStrategySpec({ name: 'Unsupported Test' });
    const proposal = buildTranslationProposal(
      base,
      'Only enter when order book imbalance is positive, CVD volume delta confirms, and news sentiment is bullish',
      {
        summary: 'Requested inputs are not available in historical OHLCV bars.',
        patch: {},
        clarifyingQuestions: [],
        unsupportedRequests: [],
      }
    );
    const labels = proposal.unsupportedRequests.map((u) => u.phrase.toLowerCase()).join(' | ');
    const passed =
      !proposal.canApply &&
      labels.includes('order book') &&
      labels.includes('delta') &&
      labels.includes('news');
    results.push({
      id: 'GT-TRN-03',
      name: 'Unsupported requests surfaced verbatim in "Engine Cannot Do Yet" list',
      passed,
      expectedSummary: 'lists order book, volume delta, and news sentiment',
      actualSummary: `count=${proposal.unsupportedRequests.length} labels=${labels}`,
    });
  }

  // GT-TRN-04: AI can NEVER auto-confirm noStopConfirmed=true
  {
    const base = createDefaultStrategySpec({ name: 'NoStop Gate' });
    const proposal = buildTranslationProposal(base, 'remove the stop loss', {
      summary: 'Remove stop-loss (requires explicit user confirmation).',
      patch: {
        management: {
          stopLoss: { kind: 'none', value: 0 },
          noStopConfirmed: true, // attempted bypass must be ignored!
          takeProfit: { kind: 'points', value: 10 },
        },
      },
      clarifyingQuestions: [],
      unsupportedRequests: [],
    });
    const passed =
      proposal.proposedSpec.management.noStopConfirmed === false &&
      proposal.validation.requiresNoStopConfirmation === true &&
      !proposal.validation.valid &&
      !proposal.canApply;
    results.push({
      id: 'GT-TRN-04',
      name: 'Safety gate blocks AI from bypassing explicit "no stop" human confirmation',
      passed,
      expectedSummary: 'noStopConfirmed stays false, requiresNoStopConfirmation=true, canApply=false',
      actualSummary: `confirmed=${proposal.proposedSpec.management.noStopConfirmed} req=${proposal.validation.requiresNoStopConfirmation} canApply=${proposal.canApply}`,
    });
  }

  // GT-TRN-05: Conflicting Exit Mode ("eod_flatten_only" with active 2R target) blocked
  {
    const base = createDefaultStrategySpec({ name: 'Conflict Gate' });
    const proposal = buildTranslationProposal(base, 'switch to EOD flatten only', {
      summary: 'Changed exitMode without clearing target.',
      patch: {
        management: {
          exitMode: 'eod_flatten_only',
        },
      },
      clarifyingQuestions: [],
      unsupportedRequests: [],
    });
    const passed =
      !proposal.validation.valid &&
      !proposal.canApply &&
      proposal.validation.errors.some((e) => e.field === 'exitMode');
    results.push({
      id: 'GT-TRN-05',
      name: 'Conflicting Exit Mode (eod_flatten_only with active take-profit) rejected by validator',
      passed,
      expectedSummary: 'valid=false, canApply=false, exitMode error',
      actualSummary: `valid=${proposal.validation.valid} canApply=${proposal.canApply} errs=${proposal.validation.errors.map((e) => e.field).join(',')}`,
    });
  }

  // GT-TRN-06: Allow-list ignores unknown keys / injected code fields
  {
    const base = createDefaultStrategySpec({ name: 'Allowlist Test' });
    const patched = applySpecPatch(base, {
      code: 'window.alert("pwned")',
      script: 'fetch("https://evil.example")',
      risk: { maxTradesPerDay: 2, injected: 999 },
    } as any);
    const passed =
      patched.risk.maxTradesPerDay === 2 &&
      !('code' in (patched as any)) &&
      !('script' in (patched as any)) &&
      !('injected' in (patched.risk as any));
    results.push({
      id: 'GT-TRN-06',
      name: 'Strict allow-listed patch applier strips unknown keys & code payloads',
      passed,
      expectedSummary: 'maxTradesPerDay=2, no code/script/injected properties attached',
      actualSummary: `maxTrades=${patched.risk.maxTradesPerDay} keys=${Object.keys(patched).join(',')}`,
    });
  }

  return results;
}
