/**
 * Server-side Plain-English Strategy Translator using @google/genai Interactions API.
 *
 * Strict guarantees:
 *   - Uses `gemini-helium` server-side only (no client API key, no key UI).
 *   - `store: false` stateless single-turn request.
 *   - Structured JSON output only — NEVER generates or executes strategy JS/Python code.
 *   - Never silently substitutes heuristic/mock output on API errors; errors surface loudly.
 */
import { GoogleGenAI } from '@google/genai';
import { ENGINE_UNSUPPORTED_CAPABILITIES, type UnifiedStrategySpec } from '../src/core/strategySpec';
import {
  buildTranslationProposal,
  TRANSLATION_RESPONSE_JSON_SCHEMA,
  type StrategySpecPatch,
  type TranslationModelOutput,
  type TranslationProposal,
} from '../src/core/strategyTranslator';

export class StrategyTranslateError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

const SYSTEM_INSTRUCTIONS = [
  'You translate plain-English trading rule edits into typed JSON patches for UnifiedStrategySpec.',
  'STRICT RULES:',
  '1. NEVER write JavaScript, Python, or executable code.',
  '2. ONLY set fields inside patchJson that the user EXPLICITLY requested to change.',
  '3. NEVER guess numeric thresholds for vague or subjective terms (e.g. "strong candle", "near VWAP", "tight stop", "high volume", "good trend", "big move", "quick exit"). Put those terms in clarifyingQuestions with 2-4 concrete numeric options, and omit them from patchJson.',
  '4. If the user asks for something the bar-based engine cannot do (e.g. order book/DOM depth, Level-2 imbalance, CVD/volume delta, options/Greeks, multi-leg spreads, news/social sentiment, queue priority, intra-bar tick paths), put it verbatim in unsupportedRequests with a short reason.',
  '5. Valid enums:',
  '   - setup.session: "RTH" | "ETH" | "LONDON" | "NY" | "ALL"',
  '   - setup.allowedWeekdays: array of "Mon" | "Tue" | "Wed" | "Thu" | "Fri"',
  '   - setup.entryWindowStart / entryWindowEnd: "HH:MM" (24h) or null',
  '   - setup.trendFilter.kind: "none" | "ema_above" | "ema_below" | "ema_aligned" | "htf_aligned"',
  '   - setup.volumeFilter.kind: "none" | "min_volume" | "relative_volume"',
  '   - setup.volatilityFilter.kind: "none" | "atr_range" | "bb_width"',
  '   - entry.orderType: "market" | "limit" | "stop"',
  '   - entry.direction: "long_only" | "short_only" | "both"',
  '   - management.exitMode: "target_only" | "eod_flatten_only" | "target_or_eod"',
  '   - management.stopLoss.kind: "none" | "points" | "ticks" | "pct" | "atr"',
  '   - management.takeProfit.kind: "none" | "points" | "ticks" | "pct" | "atr" | "r_multiple"',
  '   - management.partialExits: array of { "fraction": 0..1, "atR": number } (e.g. "take half off at 1R" -> [{ "fraction": 0.5, "atR": 1 }])',
  '   - management.breakeven: { "enabled": boolean, "triggerUnit": "r_multiple"|"points"|"ticks", "triggerValue": number, "offsetTicks": number }',
  '   - management.trailingStop: { "mode": "none"|"fixed_points"|"fixed_ticks"|"atr", "value": number, "activateAtR": number }',
  '   - management.timeExit: { "maxBarsHeld": number|null, "exitClockTime": "HH:MM"|null }',
  '   - management.scaling: { "enabled": boolean, "maxAddOns": number, "addOnSpacingR": number, "addOnFraction": number }',
  '   - risk.riskMode: "fixed_size" | "pct_equity" | "fixed_usd"',
  '   - risk.consecutiveLossScope: "day" | "run"',
  '6. If the user says "flatten at EOD" or "close by EOD" without keeping a target, set management.exitMode="eod_flatten_only" and management.takeProfit={"kind":"none","value":0}. If they keep a target AND want EOD flatten, set management.exitMode="target_or_eod". If they want to hold overnight until target hits, set management.exitMode="target_only".',
  '7. NEVER set management.noStopConfirmed=true (only the human user can confirm running without a stop).',
  `Known unsupported engine capabilities: ${ENGINE_UNSUPPORTED_CAPABILITIES.map((c) => c.label).join('; ')}.`,
].join('\n');

export async function translateStrategyEdit(
  text: string,
  baseSpec: UnifiedStrategySpec
): Promise<TranslationProposal> {
  const cleanText = String(text ?? '').trim();
  if (!cleanText) {
    throw new StrategyTranslateError('Please enter a plain-English rule change to translate.', 400);
  }
  if (cleanText.length > 2000) {
    throw new StrategyTranslateError('Plain-English instruction is too long (max 2,000 characters).', 400);
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new StrategyTranslateError(
      'Server-side AI translation key (GEMINI_API_KEY) is not configured in this environment.',
      503
    );
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const prompt = [
    SYSTEM_INSTRUCTIONS,
    '',
    'Current strategy spec (JSON):',
    JSON.stringify(baseSpec),
    '',
    `User request: "${cleanText}"`,
    '',
    'Respond with JSON matching the required schema. Put only the changed nested fields inside patchJson as a valid JSON object string (or "{}" if nothing is concrete enough to change).',
  ].join('\n');

  let rawText: string | undefined;
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      store: false,
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: TRANSLATION_RESPONSE_JSON_SCHEMA,
      },
    });
    rawText = interaction.output_text;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new StrategyTranslateError(`AI translation service failed: ${msg}`, 502);
  }

  if (!rawText || typeof rawText !== 'string') {
    throw new StrategyTranslateError('AI translation service returned an empty response.', 502);
  }

  let parsedEnvelope: {
    summary?: string;
    patchJson?: string;
    clarifyingQuestions?: Array<{ term: string; question: string; options: string[] }>;
    unsupportedRequests?: Array<{ phrase: string; reason: string }>;
  };
  try {
    parsedEnvelope = JSON.parse(rawText);
  } catch {
    throw new StrategyTranslateError('AI translation response was not valid JSON.', 502);
  }

  let patchObj: StrategySpecPatch = {};
  if (typeof parsedEnvelope.patchJson === 'string' && parsedEnvelope.patchJson.trim()) {
    try {
      const parsedPatch = JSON.parse(parsedEnvelope.patchJson);
      if (parsedPatch && typeof parsedPatch === 'object' && !Array.isArray(parsedPatch)) {
        patchObj = parsedPatch as StrategySpecPatch;
      }
    } catch {
      throw new StrategyTranslateError('AI translation returned an invalid patch JSON object.', 502);
    }
  }

  const modelOutput: TranslationModelOutput = {
    summary: typeof parsedEnvelope.summary === 'string' ? parsedEnvelope.summary : '',
    patch: patchObj,
    clarifyingQuestions: Array.isArray(parsedEnvelope.clarifyingQuestions)
      ? parsedEnvelope.clarifyingQuestions
      : [],
    unsupportedRequests: Array.isArray(parsedEnvelope.unsupportedRequests)
      ? parsedEnvelope.unsupportedRequests
      : [],
  };

  return buildTranslationProposal(baseSpec, cleanText, modelOutput);
}
